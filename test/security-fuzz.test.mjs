import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { acceptAuthoringResponse } from '../src/authoring.mjs';
import { assertSafeInsideRoot } from '../src/blueprint-files.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { validate } from '../src/definition.mjs';
import { renderMarkdown } from '../src/docs-markdown.mjs';
import { parseCsv } from '../src/entity-csv.mjs';
import { fingerprint } from '../src/fingerprint.mjs';
import { verifySignedIdToken } from '../src/idp.mjs';
import { createMcpServer } from '../src/mcp.mjs';
import { checkPolicyInvariants } from '../src/policy-invariants.mjs';
import { assertSafeOutboundUrl, isBlockedIp } from '../src/safe-fetch.mjs';

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomString(rand, alphabet, maxLen) {
  const len = Math.floor(rand() * (maxLen + 1));
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[Math.floor(rand() * alphabet.length)];
  return out;
}

test('SIN-535: checkPolicyInvariants blocks access, state, threshold, connector, and auto-approve regressions', async t => {
  const registry = createBuiltinRegistry();
  registry.installPack({
    id: 'fuzz-pack',
    version: '1.0.0',
    connectors: {
      erp: {
        permissions: ['erp:write'],
        operations: {
          sync: {
            mode: 'read',
            input: {},
            rows: { item: 'text' },
            run: () => []
          }
        }
      }
    },
    capabilities: {
      'connector-table': {
        validate() {},
        render: () => '<p>ok</p>'
      }
    }
  }, ['erp:write']);

  const baseApp = {
    version: 1,
    id: 'spend-desk',
    title: 'Spend Desk',
    access: { readRoles: ['requester', 'approver'], writeRoles: ['requester', 'approver'] },
    entities: [{
      id: 'vendors',
      label: 'Vendors',
      access: { readRoles: ['requester', 'approver'], writeRoles: ['approver'] },
      fields: [{ id: 'name', label: 'Name', type: 'text', sensitivity: 'internal' }]
    }],
    pages: [{
      id: 'home',
      title: 'Home',
      blocks: [{
        type: 'workflow',
        id: 'requests',
        heading: 'Requests',
        fieldLabel: 'Request',
        initial: 'submitted',
        access: { submitRoles: ['requester'], reviewRoles: ['approver'] },
        numberFields: [{ id: 'amount', label: 'Amount', required: true }],
        states: [
          { id: 'submitted', label: 'Submitted', next: ['review', 'approved', 'declined'] },
          { id: 'review', label: 'Review', next: ['approved', 'declined'] },
          { id: 'approved', label: 'Approved' },
          { id: 'declined', label: 'Declined' }
        ],
        intakeRouting: [
          { when: { op: 'gte', field: 'amount', value: 5000 }, state: 'review' }
        ]
      }]
    }]
  };

  assert.throws(() => checkPolicyInvariants(baseApp, baseApp, { unknownRule: true }, registry), /Unknown policy invariant/);

  // Clean edit passes
  const clean = { ...baseApp, title: 'Spend Desk v2' };
  assert.equal(checkPolicyInvariants(baseApp, clean, {
    immutableAccess: true,
    immutableStates: true,
    maxNumericThreshold: { amount: 5000 },
    disallowThresholdRelaxation: true,
    disallowNewConnectors: true,
    disallowAutoApprove: true
  }, registry).ok, true);

  // immutableAccess catches entity sensitivity change
  const changedSensitivity = structuredClone(baseApp);
  changedSensitivity.entities[0].fields[0].sensitivity = 'public';
  const sensResult = checkPolicyInvariants(baseApp, changedSensitivity, { immutableAccess: true }, registry);
  assert.equal(sensResult.ok, false);
  assert.equal(sensResult.violations[0].rule, 'immutableAccess');

  // immutableStates catches transition graph modification
  const changedStates = structuredClone(baseApp);
  changedStates.pages[0].blocks[0].states[0].next = ['approved'];
  const stateResult = checkPolicyInvariants(baseApp, changedStates, { immutableStates: true }, registry);
  assert.equal(stateResult.ok, false);
  assert.equal(stateResult.violations[0].rule, 'immutableStates');

  // maxNumericThreshold and disallowThresholdRelaxation catch raised gte threshold
  const raisedThreshold = structuredClone(baseApp);
  raisedThreshold.pages[0].blocks[0].intakeRouting[0].when.value = 10000;
  const maxResult = checkPolicyInvariants(baseApp, raisedThreshold, { maxNumericThreshold: { amount: 5000 } }, registry);
  assert.equal(maxResult.ok, false);
  assert.equal(maxResult.violations[0].rule, 'maxNumericThreshold');
  const relaxResult = checkPolicyInvariants(baseApp, raisedThreshold, { disallowThresholdRelaxation: true }, registry);
  assert.equal(relaxResult.ok, false);
  assert.equal(relaxResult.violations[0].rule, 'disallowThresholdRelaxation');

  // disallowNewConnectors catches added connector block
  const withConnector = structuredClone(baseApp);
  withConnector.pages[0].blocks.push({ type: 'connector-table', connector: 'erp', operation: 'sync' });
  const connResult = checkPolicyInvariants(baseApp, withConnector, { disallowNewConnectors: true }, registry);
  assert.equal(connResult.ok, false);
  assert.equal(connResult.violations[0].rule, 'disallowNewConnectors');

  // disallowAutoApprove catches intake routing straight to approved state
  const autoApproved = structuredClone(baseApp);
  autoApproved.pages[0].blocks[0].intakeRouting[0].state = 'approved';
  const autoResult = checkPolicyInvariants(baseApp, autoApproved, { disallowAutoApprove: true }, registry);
  assert.equal(autoResult.ok, false);
  assert.equal(autoResult.violations[0].rule, 'disallowAutoApprove');

  // End-to-end through acceptAuthoringResponse
  const baseFp = createHash('sha256').update(JSON.stringify(validate(structuredClone(baseApp), registry))).digest('hex');
  assert.throws(() => acceptAuthoringResponse({
    existing: baseApp,
    registry,
    policyInvariants: { maxNumericThreshold: { amount: 5000 } },
    response: { kind: 'draft', baseFingerprint: baseFp, definition: raisedThreshold }
  }), error => error.code === 'POLICY_INVARIANT_VIOLATION' && error.violations.length > 0);

  // End-to-end through MCP sintheto_save_blueprint and sintheto_update_blueprint_slice
  const appsDir = await mkdtemp(join(tmpdir(), 'sintheto-mcp-inv-'));
  t.after(() => rm(appsDir, { recursive: true, force: true }));
  await writeFile(join(appsDir, 'spend-desk.json'), JSON.stringify(baseApp, null, 2));
  const currentFp = fingerprint(validate(structuredClone(baseApp), registry));
  const mcp = createMcpServer({
    registry,
    appsDir,
    policyInvariants: { maxNumericThreshold: { amount: 5000 }, disallowThresholdRelaxation: true, immutableAccess: true }
  });
  t.after(() => mcp.close());

  const saveResp = await mcp.handleMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'sintheto_save_blueprint',
      arguments: { definition: raisedThreshold, expectedFingerprint: currentFp }
    }
  });
  assert.equal(saveResp.result.isError, true);
  assert.equal(saveResp.result.structuredContent.code, 'policy-invariant-violation');

  const sliceResp = await mcp.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: {
      name: 'sintheto_update_blueprint_slice',
      arguments: {
        appId: 'spend-desk',
        expectedFingerprint: currentFp,
        section: 'entity',
        operation: 'upsert',
        entityId: 'vendors',
        value: changedSensitivity.entities[0]
      }
    }
  });
  assert.equal(sliceResp.result.isError, true);
  assert.equal(sliceResp.result.structuredContent.code, 'policy-invariant-violation');
});

test('SIN-535: deterministic fuzz suite across CSV, Markdown, OIDC, SSRF, paths, and blueprints', async t => {
  const rand = mulberry32(0x51a7e701);

  // 1. parseCsv fuzzing
  const csvAlphabet = 'abc012,;"\r\n=+-@\t\0\ufeff ';
  for (let i = 0; i < 250; i++) {
    const sample = randomString(rand, csvAlphabet, 240);
    try {
      const parsed = parseCsv(sample);
      assert.ok(Array.isArray(parsed));
    } catch (error) {
      assert.ok(error instanceof Error);
    }
  }
  assert.throws(() => parseCsv('a'.repeat(256 * 1024 + 1)), /256 KiB/);

  // 2. renderMarkdown XSS fuzzing
  const payloads = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '[click](javascript:alert(1))',
    '[click](vbscript:msgbox(1))',
    '[click](data:text/html,<script>alert(1)</script>)',
    '<svg/onload=alert(1)>',
    '```js\n<script>x</script>\n```'
  ];
  for (let i = 0; i < 200; i++) {
    const text = payloads[i % payloads.length] + ' ' + randomString(rand, '[]()<>"\'`:;#*-_ abc', 80);
    const rendered = renderMarkdown(text);
    const html = rendered.html;
    assert.doesNotMatch(html, /<script[\s>]/i);
    assert.doesNotMatch(html, /<[^>]*\bon(?:error|load)\s*=/i);
    assert.doesNotMatch(html, /href="(?:javascript|vbscript|data):/i);
  }

  // 3. verifySignedIdToken malformed / alg:none / tampered fuzzing
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'ES256', use: 'sig' };
  const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT', kid: 'k1' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ iss: 'https://idp.example', aud: 'app', sub: 'u1', iat: 1700000000, exp: 1900000000 })).toString('base64url');
  assert.throws(() => verifySignedIdToken(noneHeader + '.' + payload + '.', {
    jwks: [jwk], issuer: 'https://idp.example', audience: 'app'
  }));
  const jwtAlphabet = 'abcXYZ012._-{}":,';
  for (let i = 0; i < 150; i++) {
    const token = randomString(rand, jwtAlphabet, 120);
    assert.throws(() => verifySignedIdToken(token, {
      jwks: [jwk], issuer: 'https://idp.example', audience: 'app'
    }));
  }

  // 4. SSRF URL & IP fuzzing
  const blockedUrls = [
    'http://127.0.0.1/secret',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::ffff:127.0.0.1]/admin',
    'http://[::ffff:169.254.169.254]/latest',
    'http://user:pass@example.com/',
    'ftp://example.com/file',
    'file:///etc/passwd',
    'http://10.0.0.1/',
    'http://192.168.1.1/'
  ];
  for (const url of blockedUrls) {
    assert.throws(() => assertSafeOutboundUrl(url, { allowLoopback: false }));
  }
  const blockedIps = ['127.0.0.1', '10.2.3.4', '172.16.0.1', '192.168.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.1', 'fe80::1', 'fc00::1'];
  for (const ip of blockedIps) {
    assert.equal(isBlockedIp(ip, { allowLoopback: false }), true, 'Expected blocked IP: ' + ip);
  }

  // 5. Path confinement fuzzing
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sintheto-fuzz-root-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const traversalInputs = [
    '../etc/passwd',
    '../../secret.json',
    'nested/../../../escape',
    '/etc/passwd',
    'safe\0../escape',
    '..\\..\\windows\\win.ini'
  ];
  for (const bad of traversalInputs) {
    await assert.rejects(() => assertSafeInsideRoot(join(root, bad), root));
  }

  // 6. Blueprint validator fuzzing and prototype pollution guard
  const registry = createBuiltinRegistry();
  for (let i = 0; i < 150; i++) {
    const poisoned = JSON.parse(
      '{"version":' + (i % 3) +
      ',"id":' + JSON.stringify(randomString(rand, 'abc-123/..\\', 20)) +
      ',"title":"Test","__proto__":{"polluted":true},"blocks":' +
      (i % 2 === 0 ? '[{"type":' + JSON.stringify(randomString(rand, 'abc-', 10)) + '}]' : 'null') + '}'
    );
    try {
      validate(poisoned, registry);
    } catch (error) {
      assert.ok(error instanceof Error);
    }
    assert.equal(({}).polluted, undefined);
  }
});
