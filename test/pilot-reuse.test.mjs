import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAppServer, createBuiltinRegistry } from '../src/index.mjs';
import { createProductionAudit } from '../src/audit.mjs';
import { bundleBlueprint } from '../src/blueprint-files.mjs';
import { validate } from '../src/definition.mjs';
import { createDeliveryQueue } from '../src/delivery-jobs.mjs';
import { createOperatorDeliveryController } from '../src/delivery-operator.mjs';
import { createNotificationDispatcher } from '../src/notifications.mjs';
import { capturePilotBackup, restorePilotBackup } from '../src/pilot-recovery.mjs';
import { publishRelease } from '../src/releases.mjs';
import { createCoordinatedStorage } from '../src/storage-coordinated.mjs';
import { createWorkflowDeliveryBridge } from '../src/workflow-effects.mjs';

test('SIN-031: reuses access boundaries, deadlines, notifications, delivery tracing, and recovery on Hospital Facilities and Meridian Ops', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'sintheto-sin031-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));

  const registry = createBuiltinRegistry();
  const dataDir = join(scratch, 'data');
  const queueDir = join(scratch, 'queue');
  const auditDir = join(scratch, 'audit');
  const releaseDir = join(scratch, 'releases');
  const draftsDir = join(scratch, 'drafts');
  const backupDir = join(scratch, 'backup');
  const restoreDir = join(scratch, 'restored');

  const storage = createCoordinatedStorage(dataDir);
  const queue = createDeliveryQueue({ directory: queueDir });
  const audit = createProductionAudit({ directory: auditDir });
  let clock = Date.parse('2026-07-01T09:00:00.000Z');
  const sent = [];
  const notifications = createNotificationDispatcher({
    storage,
    now: () => clock,
    send: msg => sent.push(msg)
  });
  const deliveryController = createOperatorDeliveryController({
    deliveryQueue: queue,
    audit,
    allowedRoles: ['ops-lead', 'global-admin']
  });

  // 1) Configure Hospital Facilities declaratively (zero app-specific code)
  const facilities = JSON.parse(await readFile('apps/hospital-facilities.json', 'utf8'));
  facilities.access = {
    readRoles: ['clinician', 'facilities-tech', 'facilities-lead', 'global-admin'],
    writeRoles: ['clinician', 'facilities-tech', 'facilities-lead', 'global-admin']
  };
  const repairsWf = facilities.pages.find(p => p.id === 'queue').blocks.find(b => b.type === 'workflow' && b.id === 'repairs');
  repairsWf.access = {
    submitRoles: ['clinician'],
    reviewRoles: ['facilities-tech', 'facilities-lead', 'global-admin'],
    scopeField: 'unit',
    globalReviewRoles: ['global-admin'],
    stateReviewRoles: {
      reported: ['facilities-tech', 'global-admin'],
      'release-review': ['facilities-lead', 'global-admin']
    }
  };
  repairsWf.deadline = { hours: 48, activeStates: ['reported', 'triaged', 'in-repair', 'release-review'] };

  // 2) Configure Meridian Ops declaratively (bundled multi-file blueprint)
  const meridian = (await bundleBlueprint('apps/meridian-ops')).app;
  meridian.access = {
    readRoles: ['driver', 'dispatcher', 'safety-lead', 'global-admin'],
    writeRoles: ['driver', 'dispatcher', 'safety-lead', 'global-admin']
  };
  const fleetWf = meridian.pages.find(p => p.id === 'repairs').blocks.find(b => b.type === 'workflow' && b.id === 'fleet-repairs');
  fleetWf.access = {
    submitRoles: ['driver'],
    reviewRoles: ['dispatcher', 'safety-lead', 'global-admin'],
    scopeField: 'system',
    globalReviewRoles: ['global-admin'],
    stateReviewRoles: {
      reported: ['dispatcher', 'global-admin'],
      'safety-check': ['safety-lead', 'global-admin']
    }
  };
  fleetWf.deadline = { hours: 24, activeStates: ['reported', 'assigned', 'in-repair', 'safety-check'] };
  const partsWf = meridian.pages.find(p => p.id === 'parts-queue').blocks.find(b => b.type === 'workflow' && b.id === 'parts-orders');
  if (partsWf) {
    if (Array.isArray(partsWf.events?.created)) {
      partsWf.events.created = partsWf.events.created.filter(rule => !JSON.stringify(rule).includes('set-state'));
    }
    partsWf.access = {
      submitRoles: ['driver'],
      reviewRoles: ['dispatcher', 'safety-lead', 'global-admin']
    };
  }

  const validatedFacilities = validate(facilities, registry);
  const validatedMeridian = validate(meridian, registry);

  await mkdir(draftsDir, { recursive: true });
  await writeFile(join(draftsDir, 'hospital-facilities.json'), JSON.stringify(facilities, null, 2));
  await writeFile(join(draftsDir, 'meridian-ops.json'), JSON.stringify(meridian, null, 2));
  await publishRelease({ drafts: draftsDir, directory: releaseDir, registry, storage });

  // Seed entity references for both apps (matching Sintheto entity record shape)
  storage.save('entity', 'hospital-facilities', 'equipment', [
    { id: 'eq-pump-1', revision: 1, values: { name: 'Infusion Pump A', tag: 'PUMP-101', unit: 'Ward-A', location: 'Room 204' } },
    { id: 'eq-pump-2', revision: 1, values: { name: 'Monitor B', tag: 'MON-202', unit: 'Ward-B', location: 'Room 308' } }
  ]);
  storage.save('entity', 'meridian-ops', 'sites', [
    { id: 'site-north', revision: 1, values: { name: 'North Depot', code: 'NTH', region: 'North' } },
    { id: 'site-south', revision: 1, values: { name: 'South Depot', code: 'STH', region: 'South' } }
  ]);
  storage.save('entity', 'meridian-ops', 'vehicles', [
    { id: 'veh-10', revision: 1, values: { name: 'Van 10', unitNumber: 'V-10', site: 'site-north', status: 'Active' } }
  ]);
  storage.save('entity', 'meridian-ops', 'technicians', [
    { id: 'tech-1', revision: 1, values: { name: 'Sam Cruz', team: 'Hydraulics', site: 'site-north' } }
  ]);

  const bridgeFacilities = createWorkflowDeliveryBridge({
    deliveryQueue: queue,
    connector: 'cmms-webhook',
    operation: 'sync-work-order',
    approveStates: ['triaged', 'released'],
    mapRecord: record => ({ ref: record.id, unit: record.values.unit, asset: record.values.asset })
  });
  const bridgeMeridian = createWorkflowDeliveryBridge({
    deliveryQueue: queue,
    connector: 'fleet-webhook',
    operation: 'sync-fleet-ticket',
    approveStates: ['assigned', 'released'],
    mapRecord: record => ({ ref: record.id, site: record.values.site, vehicle: record.values.vehicle })
  });

  const actors = new Map([
    ['clinician-a', { id: 'clinician-a', roles: ['clinician'], scopes: { unit: 'Ward-A' } }],
    ['tech-a', { id: 'tech-a', roles: ['facilities-tech'], scopes: { unit: 'Ward-A' } }],
    ['tech-b', { id: 'tech-b', roles: ['facilities-tech'], scopes: { unit: 'Ward-B' } }],
    ['driver-n', { id: 'driver-n', roles: ['driver'], scopes: { system: 'Hydraulics' } }],
    ['disp-n', { id: 'disp-n', roles: ['dispatcher'], scopes: { system: 'Hydraulics' } }],
    ['disp-s', { id: 'disp-s', roles: ['dispatcher'], scopes: { system: 'Electrical' } }],
    ['ops-lead', { id: 'ops-lead', roles: ['ops-lead'] }]
  ]);

  const apps = new Map([
    [validatedFacilities.id, validatedFacilities],
    [validatedMeridian.id, validatedMeridian]
  ]);
  const server = createAppServer({
    registry,
    storage,
    getDefinitions: () => ({ apps, errors: [] }),
    authenticate: req => actors.get(req.headers['x-actor']) ?? null,
    onWorkflowTransition: event => {
      if (event.appId === 'hospital-facilities') bridgeFacilities.handleTransition(event);
      if (event.appId === 'meridian-ops') bridgeMeridian.handleTransition(event);
    }
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const origin = 'http://127.0.0.1:' + server.address().port;

  // Submit Hospital Facilities fault
  const facSubmit = await fetch(origin + '/hospital-facilities/repairs', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'clinician-a' },
    body: new URLSearchParams({ text: 'Pump alarm', asset: 'eq-pump-1', unit: 'Ward-A', priority: 'Priority' }),
    redirect: 'manual'
  });
  assert.equal(facSubmit.status, 303);

  // Submit Meridian Ops fleet repair
  const merSubmit = await fetch(origin + '/meridian-ops/fleet-repairs', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'driver-n' },
    body: new URLSearchParams({ text: 'Hydraulic hose leak', vehicle: 'veh-10', site: 'site-north', urgency: 'Priority', system: 'Hydraulics' }),
    redirect: 'manual'
  });
  assert.equal(merSubmit.status, 303);

  const facRecord = storage.read('workflow', 'hospital-facilities', 'repairs')[0];
  const merRecord = storage.read('workflow', 'meridian-ops', 'fleet-repairs')[0];
  assert.ok(facRecord && merRecord);

  // Cross-unit / cross-depot reviewers must be rejected (403)
  const badFac = await fetch(origin + '/hospital-facilities/repairs/' + facRecord.id, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'tech-b' },
    body: new URLSearchParams({ state: 'triaged', revision: String(facRecord.revision) }),
    redirect: 'manual'
  });
  assert.equal(badFac.status, 403);

  const badMer = await fetch(origin + '/meridian-ops/fleet-repairs/' + merRecord.id, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'disp-s' },
    body: new URLSearchParams({ state: 'assigned', revision: String(merRecord.revision) }),
    redirect: 'manual'
  });
  assert.equal(badMer.status, 403);

  // Same-scope reviewers can advance both workflows
  const facQueue = await (await fetch(origin + '/hospital-facilities/queue', { headers: { 'x-actor': 'tech-a' } })).text();
  const facForms = [...facQueue.matchAll(new RegExp('<form[^>]*action="/hospital-facilities/repairs/' + facRecord.id + '[^"]*"[^>]*>([\\s\\S]*?)</form>', 'g'))];
  const facForm = facForms.find(f => f[1].includes('triaged')) ?? facForms[0];
  assert.ok(facForm, 'Expected Facilities triage form for same-unit reviewer');
  const facBody = {};
  for (const [, name, value] of facForm[1].matchAll(/<input\s+type="hidden"\s+name="([^"]+)"\s+value="([^"]*)"/g)) facBody[name] = value;
  const facBtn = /<button[^>]*\sname="([^"]+)"\s+value="([^"]*)"/.exec(facForm[1]);
  if (facBtn) facBody[facBtn[1]] = facBtn[2];
  const okFac = await fetch(origin + '/hospital-facilities/repairs/' + facRecord.id, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'tech-a' },
    body: new URLSearchParams(facBody),
    redirect: 'manual'
  });
  assert.equal(okFac.status, 303, 'facForm=' + facForm[1] + ' body=' + await okFac.text());

  const merQueue = await (await fetch(origin + '/meridian-ops/repairs', { headers: { 'x-actor': 'disp-n' } })).text();
  const merForms = [...merQueue.matchAll(new RegExp('<form[^>]*action="/meridian-ops/fleet-repairs/' + merRecord.id + '[^"]*"[^>]*>([\\s\\S]*?)</form>', 'g'))];
  const assignForm = merForms.find(f => f[1].includes('_sintheto_assignee'));
  assert.ok(assignForm, 'Expected Meridian technician assign form for same-depot dispatcher');
  const assignBody = {};
  for (const [, name, value] of assignForm[1].matchAll(/<input\s+type="hidden"\s+name="([^"]+)"\s+value="([^"]*)"/g)) assignBody[name] = value;
  assignBody._sintheto_assignee = 'tech-1';
  const okAssign = await fetch(origin + '/meridian-ops/fleet-repairs/' + merRecord.id, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'disp-n' },
    body: new URLSearchParams(assignBody),
    redirect: 'manual'
  });
  assert.equal(okAssign.status, 303);

  const merQueueAfter = await (await fetch(origin + '/meridian-ops/repairs', { headers: { 'x-actor': 'disp-n' } })).text();
  const merFormsAfter = [...merQueueAfter.matchAll(new RegExp('<form[^>]*action="/meridian-ops/fleet-repairs/' + merRecord.id + '[^"]*"[^>]*>([\\s\\S]*?)</form>', 'g'))];
  const merForm = merFormsAfter.find(f => f[1].includes('value="assigned"'));
  assert.ok(merForm, 'Expected Meridian assign state form for same-depot dispatcher');
  const merBody = {};
  for (const [, name, value] of merForm[1].matchAll(/<input\s+type="hidden"\s+name="([^"]+)"\s+value="([^"]*)"/g)) merBody[name] = value;
  const merBtn = /<button[^>]*\sname="([^"]+)"\s+value="([^"]*)"/.exec(merForm[1]);
  if (merBtn) merBody[merBtn[1]] = merBtn[2];
  const okMer = await fetch(origin + '/meridian-ops/fleet-repairs/' + merRecord.id, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin, 'x-actor': 'disp-n' },
    body: new URLSearchParams(merBody),
    redirect: 'manual'
  });
  assert.equal(okMer.status, 303, 'merForm=' + merForm[1] + ' body=' + await okMer.text());

  // Notifications & overdue deadlines reuse cleanly across both apps
  const facLatest = storage.read('workflow', 'hospital-facilities', 'repairs')[0];
  const merLatest = storage.read('workflow', 'meridian-ops', 'fleet-repairs')[0];
  await notifications.notifySubmission({ appId: 'hospital-facilities', workflow: repairsWf, record: facLatest, recipients: ['tech-a'] });
  await notifications.notifySubmission({ appId: 'meridian-ops', workflow: fleetWf, record: merLatest, recipients: ['disp-n'] });
  clock = Date.now() + 49 * 3_600_000;
  await notifications.scanOverdueReminders({
    appId: 'hospital-facilities',
    workflow: repairsWf,
    records: [facLatest],
    resolveRecipients: () => ['tech-a']
  });
  await notifications.scanOverdueReminders({
    appId: 'meridian-ops',
    workflow: fleetWf,
    records: [merLatest],
    resolveRecipients: () => ['disp-n']
  });
  assert.equal(notifications.sentCount(), 4);

  // Delivery bridge enqueued 1 job per app; operator trace reads audit.readEntries()
  const jobs = queue.listJobs();
  assert.equal(jobs.length, 2);
  audit.record({ eventType: 'pilot.reuse-check', actor: 'ops-lead', appId: 'hospital-facilities', recordId: facRecord.id });
  const traces = deliveryController.listTraces({}, { actor: { id: 'ops-lead', roles: ['ops-lead'] } });
  assert.equal(traces.length, 2);
  assert.ok(traces.some(tr => tr.auditTrail.length >= 1));

  // Shared backup & isolated restore preserve both apps and audit chain
  const manifest = capturePilotBackup({ backupDir, dataDir, releaseDir, queueDir, auditDir });
  assert.equal(manifest.counts.jobs, 2);
  const restored = restorePilotBackup({ backupDir, targetDir: restoreDir });
  assert.equal(restored.auditChain.ok, true);
  const restoredStorage = createCoordinatedStorage(restored.dataDir);
  assert.equal(restoredStorage.read('workflow', 'hospital-facilities', 'repairs')[0].state, 'triaged');
  assert.equal(restoredStorage.read('workflow', 'meridian-ops', 'fleet-repairs')[0].state, 'assigned');
});
