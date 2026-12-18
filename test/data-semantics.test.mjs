import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWebhookErpPack, dispatchApprovedOrder } from '../examples/webhook-connector/webhook-erp-pack.mjs';
import { workflowFields } from '../scripts/workflow-form-fixture.mjs';
import { createBuiltinRegistry } from '../src/capabilities/builtins.mjs';
import { createConnectionStore } from '../src/connections.mjs';
import { evaluateComputedField, parseDecimalValue, roundDecimal, sumCurrency, validTimeZone } from '../src/data-semantics.mjs';
import { validate } from '../src/definition.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import { localize } from '../src/localization.mjs';
import { createMemoryStorage } from '../src/preview.mjs';
import { createAppServer } from '../src/server.mjs';
import { loadStarter } from '../src/starter-templates.mjs';

const registry = createBuiltinRegistry();

test('currency arithmetic, rounding, and time zone validation follow documented boundary rules', () => {
  assert.equal(sumCurrency([0.1, 0.2], 'USD'), 0.3);
  assert.equal(roundDecimal(19.995, 2), 20);
  assert.equal(roundDecimal(-19.995, 2), -20);
  assert.equal(roundDecimal(-0.0001, 2), 0);

  assert.equal(parseDecimalValue('12.34', { currency: 'USD', label: 'Amount' }).value, 12.34);
  assert.match(parseDecimalValue('12.345', { currency: 'USD', label: 'Amount' }).error, /at most 2 decimal places/);
  assert.match(parseDecimalValue('1e-3', { currency: 'EUR', label: 'Amount' }).error, /at most 2 decimal places/);

  assert.equal(evaluateComputedField({ op: 'multiply', fields: ['qty', 'price'], currency: 'USD' }, { qty: 3, price: 19.995 }), 59.99);
  assert.equal(evaluateComputedField({ op: 'divide', fields: ['total', 'qty'], precision: 2 }, { total: 10, qty: 0 }), undefined);
  assert.equal(evaluateComputedField({ op: 'add', fields: ['a', 'b'], currency: 'USD' }, { a: 5 }), undefined);
  assert.equal(evaluateComputedField({ op: 'concat', fields: ['code', 'note'], separator: ' - ' }, { code: 'INV-1' }), 'INV-1');

  assert.equal(validTimeZone('America/Chicago'), true);
  assert.equal(validTimeZone('Mars/Olympus'), false);
  assert.throws(() => validate({
    version: 1, id: 'bad-tz', title: 'Bad TZ', timeZone: 'Invalid/Zone',
    blocks: [{ type: 'text', heading: 'Hi', body: 'World' }]
  }, registry), /valid IANA time zone/);

  const localized = localize({ timeZone: 'America/Chicago' }, 'en-US');
  // Check winter (CST) vs summer (CDT) formatting from fixed UTC instants without shifting calendar dates.
  assert.match(localized.dateLabel(Date.parse('2026-01-15T18:00:00Z')), /Jan 15, 2026.*12:00 PM.*CST/);
  assert.match(localized.dateLabel(Date.parse('2026-07-15T18:00:00Z')), /Jul 15, 2026.*1:00 PM.*CDT/);
  assert.equal(localized.dateOnly('2026-07-15'), 'Jul 15, 2026');
});

test('calculated fields, currency precision, defaults, and date bounds stay consistent across forms, overview, detail, and CSV', async t => {
  const definition = validate({
    version: 1,
    id: 'orders',
    title: 'Supply Orders',
    timeZone: 'America/Chicago',
    entities: [{
      id: 'items',
      label: 'Line items',
      fields: [
        { id: 'sku', label: 'SKU', type: 'text', required: true },
        { id: 'item', label: 'Item name', type: 'text', required: true },
        { id: 'qty', label: 'Quantity', type: 'number', required: true, default: 1 },
        { id: 'unit-price', label: 'Unit price', type: 'number', currency: 'USD', required: true },
        { id: 'delivery-date', label: 'Delivery date', type: 'date' },
        { id: 'window-start', label: 'Delivery time', type: 'time' }
      ],
      computed: [
        { id: 'summary', label: 'Line summary', op: 'concat', fields: ['sku', 'item'], separator: ' - ' },
        { id: 'line-total', label: 'Line total', op: 'multiply', fields: ['qty', 'unit-price'], currency: 'USD' }
      ]
    }],
    pages: [{
      id: 'home', title: 'Orders',
      blocks: [
        {
          type: 'operations-overview', eyebrow: 'ORDERS', heading: 'Order totals', body: 'Exact minor-unit totals.',
          entitySource: 'items',
          links: [{ page: 'home', label: 'All orders' }],
          metrics: [
            { label: 'Active lines' },
            { label: 'Total order value', sum: 'line-total', currency: 'USD' }
          ]
        },
        { type: 'entity-form', id: 'add-item', heading: 'Add line item', entity: 'items' },
        {
          type: 'entity-list', id: 'lines', heading: 'Order lines', entity: 'items',
          columns: ['summary', 'qty', 'unit-price', 'line-total', 'delivery-date', 'window-start'],
          editable: true, portability: true
        }
      ]
    }]
  }, registry);

  const storage = createMemoryStorage();
  const server = createAppServer({ registry, storage, getDefinitions: () => ({ apps: new Map([[definition.id, definition]]), errors: [] }) });
  const ready = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await ready;
  const origin = 'http://127.0.0.1:' + server.address().port;

  const get = async path => {
    const res = await fetch(origin + path);
    assert.equal(res.status, 200);
    return res.text();
  };
  const post = async (path, fields) => {
    const res = await fetch(origin + path, {
      method: 'POST', headers: { origin }, body: new URLSearchParams(fields), redirect: 'manual'
    });
    return { status: res.status, html: await res.text() };
  };

  // Reject extra currency decimals and boundary-invalid leap-day / 24:00 times.
  const badCents = await post('/orders/add-item', { sku: 'A1', item: 'Cable', qty: '2', 'unit-price': '12.345' });
  assert.equal(badCents.status, 422);
  assert.match(badCents.html, /at most 2 decimal places for USD/);
  assert.equal((await post('/orders/add-item', { sku: 'A1', item: 'Cable', 'unit-price': '10.10', 'delivery-date': '2026-02-29' })).status, 422);
  assert.equal((await post('/orders/add-item', { sku: 'A1', item: 'Cable', 'unit-price': '10.10', 'delivery-date': '2024-02-29', 'window-start': '24:00' })).status, 422);

  // Submit 0.10 and 0.20 rows (with qty default=1 on first row, qty=3 on second row) to verify exact $0.70 sum and formatting.
  assert.equal((await post('/orders/add-item', { sku: 'A1', item: 'Washer', 'unit-price': '0.10', 'delivery-date': '2024-02-29', 'window-start': '23:59' })).status, 303);
  assert.equal((await post('/orders/add-item', { sku: 'B2', item: 'Bolt', qty: '3', 'unit-price': '0.20', 'window-start': '00:00' })).status, 303);

  const page = await get('/orders');
  assert.match(page, /Total order value<\/dt><dd>\$0\.70<\/dd>/);
  assert.match(page, /<td>A1 - Washer<\/td><td>1<\/td><td>\$0\.10<\/td><td>\$0\.10<\/td><td>Feb 29, 2024<\/td><td>23:59<\/td>/);
  assert.match(page, /<td>B2 - Bolt<\/td><td>3<\/td><td>\$0\.20<\/td><td>\$0\.60<\/td>/);

  // Detail view displays calculated values cleanly without storing them in entity storage.
  const storedRows = storage.read('entity', 'orders', 'items');
  assert.equal(Object.hasOwn(storedRows[0].values, 'line-total'), false);
  const detail = await get('/orders?lines.record=' + storedRows[1].id);
  assert.match(detail, /<dt>Line total<\/dt><dd>\$0\.60<\/dd>/);

  // CSV preview rejects computed columns as non-importable AND rejects >2 decimal currency cells.
  const computedCsv = await post('/orders/lines/import', {
    stage: 'preview',
    csv: 'sku,item,qty,unit-price,line-total\nC3,Nut,2,1.50,3.00'
  });
  assert.equal(computedCsv.status, 422);
  assert.match(computedCsv.html, /Computed field &quot;line-total&quot; is calculated automatically/);

  const badCsvCents = await post('/orders/lines/import', {
    stage: 'preview',
    csv: 'sku,item,qty,unit-price\nC3,Nut,2,1.999'
  });
  assert.equal(badCsvCents.status, 200);
  assert.match(badCsvCents.html, /Row 2: Unit price must use at most 2 decimal places for USD/);

  // Export CSV with computed columns includes exact evaluated totals.
  const exported = await get('/orders/lines/export.csv?includeComputed=1');
  assert.match(exported, /^sku,item,qty,unit-price,delivery-date,window-start,summary,line-total\r\n/);
  assert.match(exported, /B2,Bolt,3,0\.2,,00:00,B2 - Bolt,0\.6\r\n/);
});

test('SIN-027: Northline enforces USD precision before routing spend and aligns register, totals, and ERP cents', async t => {
  const blueprint = JSON.parse(readFileSync('apps/northline.json', 'utf8'));
  const spendBlock = blueprint.pages
    .flatMap(page => page.blocks ?? [])
    .find(block => block.type === 'workflow' && block.id === 'spend');
  const amountField = spendBlock.numberFields.find(field => field.id === 'amount');
  assert.equal(amountField.currency, 'USD');

  const starter = await loadStarter('purchase-approvals', Date.now(), { preset: 'blank' });
  const starterAmount = starter.definition.pages
    .flatMap(page => page.blocks ?? [])
    .find(block => block.type === 'workflow' && block.id === 'spend')
    .numberFields.find(field => field.id === 'amount');
  assert.equal(starterAmount.currency, 'USD');

  const validated = validate(starter.definition, registry);
  const storage = createMemoryStorage();
  const server = createAppServer({
    registry,
    storage,
    getDefinitions: () => ({ apps: new Map([[validated.id, validated]]), errors: [] })
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const get = async path => (await fetch(origin + path)).text();
  const post = async (path, body) => {
    const res = await fetch(origin + path, {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams(body),
      redirect: 'manual'
    });
    return { status: res.status, location: res.headers.get('location'), html: await res.text() };
  };

  // Intake form declares step="0.01" for USD precision.
  const intakeHtml = await get('/northline/intake');
  assert.match(intakeHtml, /name="amount"[^>]*step="0\.01"/);

  // Reject >2 decimal places before routing spend.
  const rejected = await post('/northline/spend', {
    text: 'Sub-cent test item',
    team: 'Facilities',
    supplier: 'Acme Tools',
    amount: '4999.999'
  });
  assert.equal(rejected.status, 422);
  assert.match(rejected.html, /Estimated cost \(USD\) must use at most 2 decimal places for USD/);
  assert.equal(storage.read('workflow', 'northline', 'spend').length, 0);

  // $4,999.99 routes to standard-review; $5,000.00 routes to escalated-review.
  const standardSubmit = await post('/northline/spend', {
    text: 'Standard threshold boundary',
    team: 'Facilities',
    supplier: 'Acme Tools',
    amount: '4999.99'
  });
  assert.equal(standardSubmit.status, 303);

  const escalatedSubmit = await post('/northline/spend', {
    text: 'Escalated threshold boundary',
    team: 'Technology',
    supplier: 'Northwind Hardware',
    amount: '5000.00'
  });
  assert.equal(escalatedSubmit.status, 303);

  const savedRows = storage.read('workflow', 'northline', 'spend');
  assert.equal(savedRows.length, 2);
  const standardRow = savedRows.find(row => row.text === 'Standard threshold boundary');
  const escalatedRow = savedRows.find(row => row.text === 'Escalated threshold boundary');
  assert.equal(standardRow.values.amount, 4999.99);
  assert.equal(standardRow.state, 'standard-review');
  assert.equal(escalatedRow.values.amount, 5000);
  assert.equal(escalatedRow.state, 'escalated-review');

  // Approve both purchases via HTTP POST.
  const queueHtml = await get('/northline/requests');
  const approveStdPath = '/northline/spend/' + standardRow.id;
  const stdForm = workflowFields(queueHtml, approveStdPath, { current: 'standard-review', decision: 'approve-standard' });
  const stdDecision = await post(approveStdPath, { ...stdForm, approved: 'yes', decisionReason: 'Within standard threshold' });
  assert.equal(stdDecision.status, 303);

  const approveEscPath = '/northline/spend/' + escalatedRow.id;
  const escForm = workflowFields(queueHtml, approveEscPath, { current: 'escalated-review', decision: 'approve-escalated' });
  const escDecision = await post(approveEscPath, { ...escForm, approved: 'yes', decisionReason: 'Director signed off' });
  assert.equal(escDecision.status, 303);

  // Verify register, detail views, and overview totals agree ($9,999.99).
  const registerHtml = await get('/northline/register');
  assert.match(registerHtml, /\$4,999\.99/);
  assert.match(registerHtml, /\$5,000\.00/);
  assert.match(await get('/northline/purchase/' + standardRow.id), /\$4,999\.99/);
  assert.match(await get('/northline/purchase/' + escalatedRow.id), /\$5,000\.00/);

  const overviewHtml = await get('/northline');
  assert.match(overviewHtml, /Approved spend<\/dt><dd>\$9,999\.99<\/dd>/);
  assert.equal(sumCurrency([standardRow.values.amount, escalatedRow.values.amount], 'USD'), 9999.99);

  // Verify ERP mapping delivers exact integer USD cents without floating-point drift.
  const erpPayloads = [];
  const erpServer = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'POST' && req.url === '/orders') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      erpPayloads.push(body);
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ externalId: 'ERP-' + erpPayloads.length, status: 'created' }));
      return;
    }
    res.writeHead(404).end();
  });
  await once(erpServer.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { erpServer.close(done); erpServer.closeAllConnections(); }));

  const workDir = mkdtempSync(join(tmpdir(), 'sintheto-sin027-erp-'));
  t.after(() => rmSync(workDir, { recursive: true, force: true }));
  const scope = { workspaceId: 'northline', appId: 'northline', environment: 'staging', connectorId: 'erp-webhook' };
  const connectionStore = createConnectionStore({ directory: join(workDir, 'connections'), secretKey: 'sin027-test-secret' });
  connectionStore.connect({
    ...scope,
    endpoint: 'http://127.0.0.1:' + erpServer.address().port,
    authType: 'bearer',
    secret: 'test-token',
    ownerRole: 'finance-ops'
  });
  await connectionStore.testConnection(scope);
  const deliveryQueue = createDeliveryQueue({ directory: join(workDir, 'queue') });
  const pack = createWebhookErpPack({ connectionStore });

  for (const row of [standardRow, escalatedRow]) {
    const dispatched = await dispatchApprovedOrder({
      deliveryQueue,
      pack,
      connectionStore,
      scope,
      recordId: row.id,
      order: {
        supplier: row.values.supplier,
        costCenter: row.values.team,
        amountCents: Math.round(roundDecimal(row.values.amount, 2) * 100)
      }
    });
    assert.equal(dispatched.job.status, 'delivered');
  }

  assert.deepEqual(
    erpPayloads.map(item => ({ ref: item.ref, amountCents: item.amountCents })),
    [
      { ref: standardRow.id, amountCents: 499999 },
      { ref: escalatedRow.id, amountCents: 500000 }
    ]
  );
});
