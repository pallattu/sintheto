import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [project, output, driver] = process.argv.slice(2);
assert.ok(project && output && driver, 'Usage: node scripts/check-builder-browser.mjs <repo> <screenshots> <directory-with-browser-packages>');

const requireDriver = createRequire(resolve(driver, 'package.json'));
const { chromium } = requireDriver('playwright');

async function resolveLaunchOptions() {
  if (process.env.SINTHETO_CHROME_PATH) {
    return { executablePath: process.env.SINTHETO_CHROME_PATH, headless: true };
  }
  try {
    const { default: chrome } = await import(requireDriver.resolve('@sparticuz/chromium'));
    return { executablePath: await chrome.executablePath(), args: chrome.args, headless: true };
  } catch (error) {
    if (error?.code === 'MODULE_NOT_FOUND' || error?.code === 'ERR_MODULE_NOT_FOUND') {
      return { headless: true };
    }
    throw error;
  }
}

async function startServer(args, label) {
  const child = spawn(process.execPath, args, { cwd: project, stdio: ['ignore', 'pipe', 'inherit'] });
  const origin = await new Promise((resolveOrigin, reject) => {
    let stdout = '';
    const timer = setTimeout(() => reject(new Error(label + ' startup timed out')), 5000);
    child.once('error', reject);
    child.once('exit', code => reject(new Error(label + ' exited early with code ' + code)));
    child.stdout.on('data', chunk => {
      stdout += chunk;
      const match = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (match) {
        clearTimeout(timer);
        resolveOrigin(match);
      }
    });
  });
  return { child, origin };
}

async function stopServer(child) {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  }
}

async function saveShot(page, shotsDir, name) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name + ' has horizontal page overflow');
  await page.screenshot({ path: resolve(shotsDir, name + '.png') });
}

const shots = resolve(output);
await mkdir(shots, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'sintheto-builder-browser-'));
const studioDraftDir = join(scratch, 'studio-drafts');
const draftAppsDir = join(scratch, 'draft-apps');
const releaseDir = join(scratch, 'releases');
const releaseDataDir = join(scratch, 'release-data');
await mkdir(draftAppsDir, { recursive: true });

const browser = await chromium.launch(await resolveLaunchOptions());
let studioServer;
let studioServerOrigin;
let releasedServer;
let releasedOrigin;
let page;
const consoleErrors = [];
const pageErrors = [];

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on?.('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on?.('pageerror', err => pageErrors.push(err?.message || String(err)));

  ({ child: studioServer, origin: studioServerOrigin } = await startServer(
    ['src/cli.mjs', 'studio', '--port', '0', '--draft-dir', studioDraftDir],
    'Studio'
  ));
  await page.goto(studioServerOrigin + '/__sintheto/studio/builder');
  await page.locator('#builder-starter-select').selectOption('purchase-approvals');
  await page.locator('#builder-pages-list button.page-btn', { hasText: 'Review queue' }).click();
  await page.locator('#builder-canvas-content').getByText('Purchase requests').first().click();

  const inspector = page.locator('#builder-inspector');
  const headingInput = inspector.getByLabel('Heading');
  await headingInput.fill('Updated purchase requests');
  await headingInput.press('Tab');

  const fieldLabelInput = inspector.getByLabel('Primary field label');
  await fieldLabelInput.fill('Equipment request title');
  await fieldLabelInput.press('Tab');

  await page.locator('#builder-validity.is-valid').waitFor();
  await page.locator('#builder-save-server').click();
  const previewLink = page.locator('#builder-open-preview:not([hidden])');
  await previewLink.waitFor();
  const previewHref = await previewLink.getAttribute('href');
  assert.ok(previewHref, 'Saved draft should reveal a preview href');

  await page.goto(studioServerOrigin + '/__sintheto/studio/builder');
  await page.locator('#builder-pages-list button.page-btn', { hasText: 'Review queue' }).click();
  await page.locator('#builder-canvas-content').getByText('Updated purchase requests').first().click();
  assert.equal(await inspector.getByLabel('Heading').inputValue(), 'Updated purchase requests');
  assert.equal(await inspector.getByLabel('Primary field label').inputValue(), 'Equipment request title');

  await page.goto(new URL(previewHref, studioServerOrigin).toString());
  const previewFrame = page.frameLocator('iframe.desktop');
  await previewFrame.getByRole('link', { name: 'Request a purchase' }).first().click();
  await previewFrame.getByLabel('Equipment request title').waitFor();
  await saveShot(page, shots, 'builder-lifecycle-preview');

  const exportRes = await context.request.get(studioServerOrigin + '/__sintheto/studio/export');
  assert.equal(exportRes.status(), 200);
  const exportedText = await exportRes.text();
  const exportedJson = JSON.parse(exportedText);
  assert.equal(exportedJson.id, 'northline');
  await writeFile(join(draftAppsDir, 'northline.json'), exportedText, 'utf8');
  await stopServer(studioServer);
  studioServer = null;

  const publishOut = execFileSync(
    process.execPath,
    ['src/cli.mjs', 'publish', draftAppsDir, '--release-dir', releaseDir],
    { cwd: project, encoding: 'utf8' }
  );
  assert.match(publishOut, /Active release:/);

  ({ child: releasedServer, origin: releasedOrigin } = await startServer(
    ['src/cli.mjs', 'serve', '--release-dir', releaseDir, '--data-dir', releaseDataDir, '--port', '0'],
    'Released app'
  ));

  await page.goto(releasedOrigin + '/northline/intake');
  await page.getByLabel('Equipment request title').fill('Released pump controller');
  await page.getByLabel('Department').selectOption('Facilities');
  await page.getByLabel('Supplier').fill('Acme Tools');
  await page.getByLabel('Estimated cost (USD)').fill('4999.99');
  await Promise.all([
    page.waitForNavigation(),
    page.getByRole('button', { name: 'Submit and view request' }).click()
  ]);
  assert.match(await page.locator('.app-body').innerText(), /Status: Standard review/);

  await page.goto(releasedOrigin + '/northline/requests');
  await page.getByRole('heading', { name: 'Updated purchase requests' }).waitFor();
  const summary = page.locator('summary[aria-label="Approve purchase · Released pump controller"]');
  await summary.click();
  const openDecision = page.locator('.workflow-decision-options details[open] form');
  await openDecision.locator('textarea[name="decisionReason"]').fill('Approved after builder release publish');
  await openDecision.locator('input[name="approved"]').check();
  await Promise.all([
    page.waitForNavigation(),
    openDecision.getByRole('button', { name: 'Approve purchase' }).click()
  ]);
  await page.goto(releasedOrigin + '/northline/register');
  const register = page.locator('.workflow-register-table');
  await register.getByRole('link', { name: 'Released pump controller' }).click();
  assert.match(await page.locator('.app-body').innerText(), /Status: Approved/);
  assert.match(
    await page.locator('.workflow-history').innerText(),
    /Approve purchase[\s\S]*Approved after builder release publish/
  );
  await saveShot(page, shots, 'builder-lifecycle-released');

  assert.deepEqual(consoleErrors, [], 'Unexpected console errors: ' + consoleErrors.join('; '));
  assert.deepEqual(pageErrors, [], 'Unexpected page errors: ' + pageErrors.join('; '));
  console.log('Builder lifecycle: edit, validate, save, reopen, preview, publish, execute');
} catch (error) {
  if (page) {
    await page.screenshot({ path: resolve(shots, 'failure-builder.png'), fullPage: true }).catch(() => {});
  }
  await writeFile(
    resolve(shots, 'failure-builder.json'),
    JSON.stringify({
      url: page ? page.url() : null,
      consoleErrors,
      pageErrors,
      error: error?.stack || error?.message || String(error),
      timestamp: new Date().toISOString()
    }, null, 2) + '\n',
    'utf8'
  ).catch(() => {});
  throw error;
} finally {
  try {
    await browser.close();
  } finally {
    await stopServer(studioServer);
    await stopServer(releasedServer);
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}
