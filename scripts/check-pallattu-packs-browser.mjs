import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { validate } from '../src/definition.mjs';
import { enablePallattuShowcasePacks } from '../src/packs/pallattu-enhancements.mjs';
import { createAppServer } from '../src/server.mjs';
import { createCoordinatedStorage } from '../src/storage-coordinated.mjs';

const [project, output, driver, customPallattuDir] = process.argv.slice(2);
assert.ok(project && output && driver, 'Usage: node scripts/check-pallattu-packs-browser.mjs <repo> <screenshots> <driver-dir> [pallattu-dir]');

const pallattuDir = resolve(customPallattuDir || process.env.SINTHETO_PALLATTU_DIR || resolve(project, '../pallattu-deck/packages'));
const requireDriver = createRequire(resolve(driver, 'package.json'));
const { chromium } = requireDriver('playwright');

const seededDepartments = [
  { id: 'dept-ops', createdAt: '2026-01-01T00:00:00.000Z', values: { name: 'Operations' } },
  { id: 'dept-tech', createdAt: '2026-01-01T00:00:00.000Z', values: { name: 'Technology' } },
  { id: 'dept-fac', createdAt: '2026-01-01T00:00:00.000Z', values: { name: 'Facilities' } }
];

const blueprint = {
  version: 1,
  id: 'pack-parity',
  title: 'Pallattu Pack Parity',
  entities: [
    {
      id: 'departments',
      label: 'Department',
      fields: [{ id: 'name', label: 'Department name', type: 'text', required: true }]
    },
    {
      id: 'work-items',
      label: 'Work item',
      fields: [
        { id: 'title', label: 'Title', type: 'text', required: true },
        { id: 'due', label: 'Due date', type: 'date', required: true },
        { id: 'department', label: 'Department', type: 'reference', target: 'departments', required: true },
        { id: 'amount', label: 'Budget (USD)', type: 'number', currency: 'USD', required: true }
      ]
    }
  ],
  pages: [
    {
      id: 'home',
      title: 'Work intake',
      selections: [{ id: 'selected-item', entity: 'work-items' }],
      blocks: [
        { type: 'entity-form', id: 'create-item', heading: 'Log work item', entity: 'work-items' },
        {
          type: 'entity-list',
          id: 'work-list',
          heading: 'Work items',
          entity: 'work-items',
          selection: 'selected-item',
          columns: ['title', 'due', 'department', 'amount']
        },
        { type: 'entity-detail', heading: 'Work item details', selection: 'selected-item' }
      ]
    },
    {
      id: 'queue',
      title: 'Approval queue',
      blocks: [
        {
          type: 'workflow',
          id: 'requests',
          heading: 'Approval queue',
          fieldLabel: 'Request title',
          initial: 'submitted',
          detailPage: 'approval-detail',
          textFields: [{ id: 'team', label: 'Department', choices: ['Operations', 'Technology', 'Facilities'], required: true }],
          numberFields: [{ id: 'amount', label: 'Budget (USD)', currency: 'USD', required: true }],
          states: [
            { id: 'submitted', label: 'Submitted', next: ['approved'] },
            { id: 'escalated', label: 'Escalated review', next: ['approved'] },
            { id: 'approved', label: 'Approved' }
          ],
          events: {
            created: [
              { type: 'require', when: { op: 'gt', field: 'amount', value: 0 }, message: 'Budget must be greater than $0.' },
              { type: 'if', when: { op: 'gte', field: 'amount', value: 5000 }, then: [{ type: 'set-state', state: 'escalated' }] }
            ]
          }
        }
      ]
    },
    {
      id: 'board',
      title: 'Approval board',
      blocks: [
        {
          type: 'kanban-board',
          heading: 'Approval board',
          source: 'requests',
          detailPage: 'approval-detail',
          fields: ['team', 'amount']
        }
      ]
    },
    {
      id: 'approval-detail',
      title: 'Approval details',
      recordSource: 'requests',
      blocks: [{ type: 'record', heading: 'Approval summary', columns: ['team', 'amount'] }]
    }
  ]
};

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

async function saveShot(page, shotsDir, name) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name + ' has horizontal page overflow');
  await page.screenshot({ path: resolve(shotsDir, name + '.png') });
}

async function pickEnhancedDate(page, targetIso) {
  const trigger = page.locator('[data-pui-dp-trigger]').first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dayButton = page.locator('[data-pui-dp-date="' + targetIso + '"]');
  for (let i = 0; i < 24 && !(await dayButton.isVisible()); i++) {
    const [targetYear, targetMonth] = targetIso.split('-').map(Number);
    const now = new Date();
    const forward = targetYear * 12 + targetMonth >= now.getUTCFullYear() * 12 + (now.getUTCMonth() + 1);
    await page.locator('[data-pui-dp-nav="' + (forward ? '1' : '-1') + '"]').click();
  }
  await dayButton.click();
  assert.equal(await page.locator('.pallattu-input-mount input[type="hidden"][name="due"]').inputValue(), targetIso);
}

async function pickEnhancedCombobox(page, labelText, optionLabel) {
  const mount = page.locator('.pallattu-input-mount').filter({ has: page.getByRole('combobox', { name: labelText }) });
  const comboboxInput = mount.locator('[data-pui-cb-input]');
  await comboboxInput.click();
  await comboboxInput.fill(optionLabel);
  await mount.locator('[data-pui-cb-option]', { hasText: optionLabel }).first().click();
}

function normalizeEntities(rows) {
  return rows.map(({ id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest }) => rest);
}

function normalizeWorkflows(rows) {
  return rows.map(({ id: _id, createdAt: _createdAt, updatedAt: _updatedAt, history = [], ...rest }) => ({
    ...rest,
    history: history.map(({ at: _at, ...entry }) => entry)
  }));
}

async function runMode(browser, shotsDir, mode, scratchDir) {
  const registry = createBuiltinRegistry();
  const usePacks = mode !== 'disabled';
  const assets = usePacks ? enablePallattuShowcasePacks(registry, { searchDirs: [pallattuDir] }) : undefined;
  if (usePacks) {
    assert.ok(assets.has('/__sintheto/pallattu-ui-client.mjs'), mode + ': expected @pallattu/ui pack script to register');
  }
  const app = validate(structuredClone(blueprint), registry);
  const dataDir = join(scratchDir, 'data-' + mode);
  const storage = createCoordinatedStorage(dataDir);
  storage.save('entity', app.id, 'departments', structuredClone(seededDepartments));

  const server = createAppServer({
    registry,
    assets,
    storage,
    getDefinitions: () => ({ apps: new Map([[app.id, app]]), errors: [] })
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;

  const consoleErrors = [];
  const pageErrors = [];
  let page;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on?.('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on?.('pageerror', err => pageErrors.push(err?.message || String(err)));
    if (mode === 'failed-mount') {
      await page.route('**/__sintheto/pallattu-*', route => route.abort('failed'));
    }

    await page.goto(origin + '/pack-parity');
    if (mode === 'enhanced') {
      await page.locator('.pallattu-input-mount [data-pui-dp-trigger]').waitFor();
      await page.locator('.pallattu-input-mount [data-pui-cb-input]').waitFor();
      assert.equal(await page.locator('input[name="due"][type="date"]').isHidden(), true);
      assert.equal(await page.locator('select[name="department"]').isHidden(), true);
    } else {
      assert.equal(await page.locator('input[name="due"][type="date"]').isVisible(), true);
      assert.equal(await page.locator('select[name="department"]').isVisible(), true);
      assert.equal(await page.locator('select[name="department"]').isDisabled(), false);
    }

    const titleField = page.getByLabel('Title');
    await titleField.focus();
    await page.keyboard.type('Server rack upgrade');
    if (mode === 'enhanced') {
      await pickEnhancedDate(page, '2026-12-20');
      await pickEnhancedCombobox(page, 'Department', 'Technology');
    } else {
      await page.locator('input[name="due"]').fill('2026-12-20');
      await page.locator('select[name="department"]').selectOption({ label: 'Technology' });
    }
    await page.getByLabel('Budget (USD)').fill('4999.99');
    await Promise.all([
      page.waitForNavigation(),
      page.getByRole('button', { name: 'Create record' }).click()
    ]);

    const workRow = page.locator('table tbody tr', { hasText: 'Server rack upgrade' });
    await workRow.getByRole('link').click();
    const detailText = await page.locator('.entity-detail').innerText();
    assert.match(detailText, /Server rack upgrade/);
    assert.match(detailText, /Dec 20, 2026/);
    assert.match(detailText, /Technology/);
    assert.match(detailText, /\$4,999\.99/);
    await saveShot(page, shotsDir, mode + '-home');

    await page.goto(origin + '/pack-parity/queue');
    await page.getByLabel('Request title').focus();
    await page.keyboard.type('UPS battery replacement');
    if (mode === 'enhanced') {
      await pickEnhancedCombobox(page, 'Department', 'Operations');
    } else {
      await page.locator('select[name="team"]').selectOption('Operations');
    }
    await page.getByLabel('Budget (USD)').fill('-5');
    const [invalidRes] = await Promise.all([
      page.waitForNavigation(),
      page.getByRole('button', { name: 'Submit' }).click()
    ]);
    assert.equal(invalidRes.status(), 422);
    assert.equal(await page.getByLabel('Request title').inputValue(), 'UPS battery replacement');
    if (mode === 'enhanced') {
      assert.equal(await page.locator('.pallattu-input-mount input[type="hidden"][name="team"]').inputValue(), 'Operations');
    } else {
      assert.equal(await page.locator('select[name="team"]').inputValue(), 'Operations');
    }
    await page.getByLabel('Budget (USD)').fill('5000.00');
    await Promise.all([
      page.waitForNavigation(),
      page.getByRole('button', { name: 'Submit' }).click()
    ]);
    assert.match(await page.locator('.workflow-rows').innerText(), /UPS battery replacement[\s\S]*Escalated review/);

    await page.goto(origin + '/pack-parity/board');
    if (mode === 'enhanced') {
      await page.locator('[data-kanban-mount]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('[data-kanban-fallback]').isHidden(), true);
    } else {
      assert.equal(await page.locator('[data-kanban-fallback]').isVisible(), true);
    }
    await saveShot(page, shotsDir, mode + '-board');
    await Promise.all([
      page.waitForNavigation(),
      page.getByRole('link', { name: 'UPS battery replacement' }).first().click()
    ]);
    assert.match(page.url(), /\/pack-parity\/approval-detail\/[^/#]+/);
    const recordText = await page.locator('.app-body').innerText();
    assert.match(recordText, /Status: Escalated review/);
    assert.match(recordText, /UPS battery replacement[\s\S]*Operations[\s\S]*\$5,000\.00/);

    assert.deepEqual(pageErrors, [], mode + ' page errors: ' + pageErrors.join('; '));
    const unexpectedConsoleErrors = consoleErrors.filter(text => !text.includes('422 (Unprocessable Entity)'));
    if (mode !== 'failed-mount') {
      assert.deepEqual(unexpectedConsoleErrors, [], mode + ' console errors: ' + unexpectedConsoleErrors.join('; '));
    }

    return {
      entities: normalizeEntities(storage.read('entity', app.id, 'work-items')),
      workflows: normalizeWorkflows(storage.read('workflow', app.id, 'requests'))
    };
  } catch (error) {
    if (page) {
      await page.screenshot({ path: resolve(shotsDir, 'failure-' + mode + '.png'), fullPage: true }).catch(() => {});
    }
    await writeFile(
      resolve(shotsDir, 'failure-' + mode + '.json'),
      JSON.stringify({
        mode,
        url: page ? page.url() : null,
        pageErrors,
        consoleErrors,
        error: error?.stack || error?.message || String(error),
        timestamp: new Date().toISOString()
      }, null, 2) + '\n',
      'utf8'
    ).catch(() => {});
    throw error;
  } finally {
    await new Promise(done => { server.close(done); server.closeAllConnections(); });
  }
}

const shotsDir = resolve(output);
await mkdir(shotsDir, { recursive: true });
const scratchDir = await mkdtemp(join(tmpdir(), 'sintheto-packs-browser-'));
const browser = await chromium.launch(await resolveLaunchOptions());
try {
  const results = {};
  for (const mode of ['enhanced', 'disabled', 'failed-mount']) {
    results[mode] = await runMode(browser, shotsDir, mode, scratchDir);
  }
  assert.deepEqual(results.enhanced, results.disabled);
  assert.deepEqual(results.enhanced, results['failed-mount']);
  assert.equal(results.enhanced.entities.length, 1);
  assert.equal(results.enhanced.workflows.length, 1);
  console.log('Pallattu packs parity: enhanced, disabled, failed-mount (records identical)');
} finally {
  try {
    await browser.close();
  } finally {
    await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
  }
}
