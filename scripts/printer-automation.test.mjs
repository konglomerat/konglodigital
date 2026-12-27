import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as fflate from 'fflate';
import * as xml from 'fast-xml-parser';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';

function compile(file, mocks = {}, globals = {}, extraSource = '') {
  const exports = {};
  if (file.endsWith('/print-monitor.ts')) mocks['./local-state'] ??= { recordVisionUsage: async () => {}, saveCompletionPhoto: async () => {} };
  if (file.endsWith('/print-monitor.ts')) mocks['./telegram-status'] ??= { syncTelegramCards: async () => {} };
  if (file.endsWith('/print-monitor.ts')) mocks['./production-observer'] ??= { recordFinishedPrint: async () => {}, syncProductionHistory: async () => {} };
  const source = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8') + extraSource, {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  runInNewContext(source, { exports, Buffer, Date, console, URL, AbortSignal, ...globals,
    require(name) { assert.ok(Object.hasOwn(mocks, name), `Unexpected import: ${name}`); return mocks[name]; },
  });
  return exports;
}
const materials = compile('src/lib/printer-automation/material.ts');
const types = compile('src/lib/printer-automation/types.ts');
const decisions = compile('src/lib/printer-automation/decision.ts', { './types': types });
const native = compile('src/lib/printer-automation/native-detection.ts', { './decision': decisions });
const now = Date.parse('2026-10-24T12:00:00Z');
const iso = ms => new Date(ms).toISOString();
const printer = { id: 'p1', status: 'idle', statusSource: 'live', statusObservedAt: iso(now), statusStale: false, liveStateConfirmed: true };
const automation = { idle_since: iso(now - types.IDLE_MS), last_observed_at: iso(now - 30_000) };
const empty = { state: 'empty', confidence: 0.99, fullBedVisible: true, platePresent: true, personOrHandVisible: false, reason: 'Frei' };

test('MQTT waits for subscription acknowledgement and rejects retained or incomplete printer states', async () => {
  const client = new EventEmitter();
  const acknowledgements = [];
  const published = [];
  const timers = new Set();
  let ended = false;
  client.subscribe = (topic, options, acknowledge) => acknowledgements.push(acknowledge);
  client.publish = (topic, payload) => published.push({ topic, payload });
  client.end = () => { ended = true; };
  const cloud = compile('src/lib/bambu-cloud.ts', {
    '@/lib/printer-automation/native-detection': native,
    'node:crypto': { randomUUID }, 'node:fs/promises': {}, 'node:path': {},
    mqtt: { default: { connect: () => client } },
    '@/lib/printer-automation/material': materials, 'next/cache': { unstable_cache: fn => fn }, '@/lib/supabase/admin': {},
  }, {
    process: { env: {} },
    setTimeout: fn => { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn),
  }, '\nexport { collectPushStatuses };');
  const result = cloud.collectPushStatuses('test-token', 'test-user', ['p1', 'p2']);
  client.emit('connect');
  assert.equal(published.length, 0);
  acknowledgements.forEach(acknowledge => acknowledge());
  assert.equal(published.length, 2);
  const report = (id, print, retain = false) => client.emit('message', `device/${id}/report`, Buffer.from(JSON.stringify({ print })), { retain });
  report('p1', { gcode_state: 'IDLE', subtask_name: 'retained' }, true);
  report('p2', { gcode_state: 'IDLE' }, true);
  assert.equal(ended, false);
  report('p1', { mc_percent: 0 });
  report('p2', { mc_percent: 0 });
  assert.equal(ended, false);
  report('p1', { command: 'project_file', gcode_state: 'IDLE' });
  report('p2', { command: 'push_status', gcode_state: 'IDLE' });
  assert.equal(ended, false);
  report('p1', { command: 'push_status', gcode_state: 'RUNNING' });
  report('p1', { nozzle_diameter: '0.4', ams: {} });
  report('p2', { nozzle_diameter: '0.4', ams: {} });
  const statuses = await result;
  assert.equal(ended, true);
  assert.equal(statuses.get('p1').gcode_state, 'RUNNING');
  assert.equal(statuses.get('p1').subtask_name, undefined);
  assert.equal(statuses.get('p2').gcode_state, 'IDLE');
  assert.equal(timers.size, 0);
});

test('repair recheck acknowledges only the exact idle task error and verifies the subsequent live hardware report', async () => {
  const hardware = [{ attr: 0x03000D00, code: 0x00020005 }];
  const expected = { taskId: '51', code: 0x03004000 };
  let report = { gcode_state: 'IDLE', print_error: expected.code, subtask_id: '51', hms: hardware };
  let cleared = false;
  const commands = [];
  const mqtt = {
    connect() {
      const client = new EventEmitter();
      client.subscribe = (_topic, _options, cb) => cb();
      client.publish = () => client.emit('message', 'device/p1/report', Buffer.from(JSON.stringify({ print: {
        ...report, command: 'push_status', nozzle_diameter: '0.4', ams: {},
      } })), { retain: false });
      client.end = () => {};
      queueMicrotask(() => client.emit('connect'));
      return client;
    },
    connectAsync: async () => ({
      publishAsync: async (topic, body) => { commands.push([topic, JSON.parse(body).print]); report = { ...report, print_error: 0, hms: cleared ? [] : hardware }; },
      endAsync: async () => {},
    }),
  };
  const env = { BAMBULAB_UID: 'uid', PRINTER_AUTOMATION_LIVE_ENABLED: 'true' };
  const cloud = compile('src/lib/bambu-cloud.ts', {
    '@/lib/printer-automation/native-detection': native, 'node:crypto': { randomUUID }, 'node:fs/promises': {}, 'node:path': {},
    mqtt: { default: mqtt }, '@/lib/printer-automation/material': materials, 'next/cache': { unstable_cache: fn => fn }, '@/lib/supabase/admin': {},
  }, { process: { env }, setTimeout: () => 1, clearTimeout() {} }, '\ntokenCache = {token:"test",expiresAt:Date.now()+3600000}; storedTokensLoaded = true;');
  assert.equal((await cloud.recheckPrinter('p1', { ...expected, taskId: '50' })).ready, false);
  await cloud.recheckPrinter('p1', { ...expected, code: 12 });
  report.gcode_state = 'RUNNING'; await cloud.recheckPrinter('p1', expected);
  assert.equal(commands.length, 0);
  report.gcode_state = 'IDLE';
  const after = await cloud.recheckPrinter('p1', expected);
  assert.equal(after.ready, false); assert.match(after.message, /Bauplatte/);
  assert.equal(commands.length, 1);const [topic, command] = commands[0];
  assert.equal(topic, 'device/p1/request');assert.equal(command.command, 'clean_print_error');
  assert.equal(command.print_error, expected.code);assert.equal(command.subtask_id, '51');
  cleared = true; report.print_error = expected.code;
  assert.equal((await cloud.recheckPrinter('p1', expected)).ready, true);
  await cloud.recheckPrinter('p1', expected); assert.equal(commands.length, 2);
});

test('15 minutes of continuously observed idle are required', () => {
  assert.equal(decisions.observeIdle(automation, printer, now).ready, true);
  assert.equal(decisions.observeIdle({ ...automation, idle_since: iso(now - types.IDLE_MS + 1) }, printer, now).ready, false);
  for (const patch of [{ last_observed_at: null }, { last_observed_at: iso(now - 180_001) }, { last_observed_at: iso(now + 1) }, { idle_since: iso(now + 1) }]) {
    const result = decisions.observeIdle({ ...automation, ...patch }, printer, now);
    assert.equal(result.ready, false); assert.equal(result.idleSince, iso(now));
  }
});
test('counts idle time between device observations even when processing is delayed', () => {
  const start = decisions.observeIdle({}, printer, now + 2000);
  const last = { idle_since: start.idleSince, last_observed_at: printer.statusObservedAt };
  for (let seconds = 30; seconds <= 900; seconds += 30) {
    const time = now + seconds * 1000;
    const result = decisions.observeIdle(last, { ...printer, statusObservedAt: iso(time) }, time + 2000);
    assert.equal(result.idleSince, iso(now));
    assert.equal(result.ready, seconds === 900);
    last.last_observed_at = iso(time);
  }
});
test('cached, cloud-only, stale, missing and non-idle status never starts the timer', () => {
  for (const patch of [{ liveStateConfirmed: false }, { statusSource: 'cloud' }, { statusStale: true }, { statusObservedAt: iso(now - 30_001) }, { statusObservedAt: 'bad' },
    { statusObservedAt: iso(now + 3_000) }, ...['printing', 'paused', 'offline', 'error', 'unknown'].map(status => ({ status }))]) {
    assert.equal(decisions.observeIdle(automation, { ...printer, ...patch }, now).idleSince, null);
  }
  assert.equal(decisions.isFreshIdle(undefined, now), false);
});
test('bed decisions fail closed for low confidence, invisible plate, hands and invalid values', () => {
  assert.equal(decisions.isClearBed({ ...empty, confidence: 0.95 }), true);
  for (const patch of [{ state: 'occupied' }, { state: 'uncertain' }, { confidence: .949 }, { confidence: NaN }, { confidence: 2 },
    { fullBedVisible: false }, { platePresent: false }, { personOrHandVisible: true }]) assert.equal(decisions.isClearBed({ ...empty, ...patch }), false);
});
test('two distinct recent captures separated by 20 seconds are needed', () => {
  const first = decisions.confirmClearBed({}, empty, { capturedAt: iso(now), hash: 'first' }, now);
  assert.equal(first.ready, false);
  const state = { clear_since: iso(now - 30_000), last_image_hash: 'first', last_verdict: empty };
  assert.equal(decisions.confirmClearBed(state, empty, { capturedAt: iso(now), hash: 'second' }, now).ready, true);
  for (const image of [{ capturedAt: iso(now), hash: 'first' }, { capturedAt: iso(now - 20_000), hash: 'second' },
    { capturedAt: iso(now - 60_001), hash: 'second' }, { capturedAt: iso(now + 3_000), hash: 'second' }]) {
    assert.equal(decisions.confirmClearBed(state, empty, image, now).ready, false);
  }
  assert.equal(decisions.confirmClearBed({ ...state, clear_since: iso(now - 180_001) }, empty, { capturedAt: iso(now), hash: 'second' }, now).ready, false);
});

const NextResponse = { json: (data, init) => ({ data, status: init?.status ?? 200, headers: new Headers() }) };
const roleConfig = compile('src/lib/access/role-config.ts', {});
const accessChecks = compile('src/lib/access/access.ts', { '@/lib/access/role-config': roleConfig });
const accessForRoles = roles => ({ userId: 'u', assignments: roles.filter(role => roleConfig.isRoleName(role)).map(role => ({ userId: 'u', role, scopeId: null })) });

function authFor(user, roles, calls = [], env = {}) {
  return compile('src/lib/printer-automation/auth.ts', {
    'node:crypto': { timingSafeEqual }, 'next/server': { NextResponse },
    '@/lib/access/access': accessChecks,
    '@/lib/access/server': { loadUserAccess: async () => accessForRoles(roles) },
    '@/lib/supabase/route': { createSupabaseRouteClient: () => ({ supabase: { auth: { getUser: async () => ({ data: { user } }) } }, response: {} }),
      withSupabaseCookies: target => { calls.push('cookies'); return target; } },
  }, { process: { env }, URL });
}
const request = (method = 'GET', origin = 'https://app.test') => ({ method, headers: new Headers({ origin }), nextUrl: new URL('https://app.test/api/admin/printer-automation') });
const presentation = compile('src/lib/printer-automation/presentation.ts');
test('dashboard only attributes a fresh matching active job to the loop, including after switching it off', () => {
  const loop = { mode: 'off', last_run_id: '12345678-1234-1234-1234-123456789abc' };
  const printing = { ...printer, status: 'printing', progress: 45, jobName: `konglo-${loop.last_run_id}` };
  assert.equal(presentation.currentPrint(printing, loop, now).fromLoop, true);
  for (const patch of [{ jobName: 'manually-started-file' }, { status: 'idle' }, { status: 'error' },
    { statusStale: true }, { liveStateConfirmed: false }, { statusSource: 'cloud' },
    { statusObservedAt: iso(now - 90_001) }, { statusObservedAt: 'bad' }]) {
    assert.equal(presentation.currentPrint({ ...printing, ...patch }, loop, now).fromLoop, false);
  }
  assert.equal(presentation.loopPhase(undefined, false), 'Nicht abrufbar');
  assert.equal(presentation.loopPhase(undefined, true), 'Nicht eingerichtet');
  assert.equal(presentation.loopPhase(loop, true), 'Ausgeschaltet');
});

function overviewRoute({ load, live, metadata, user = { id: 'u' }, roles = ['admin'] }) {
  return compile('src/app/api/admin/printer-automation/route.ts', {
    'next/server': { NextResponse },
    '@/lib/bambu-cloud': { fetchPrintersFromCloud: live, fetchPrinterMetadataCached: metadata },
    '@/lib/supabase/admin': {}, '@/lib/printer-automation/auth': authFor(user, roles),
    '@/lib/printer-automation/bridge': { getBridgeHealth: async () => ({ connected: false, printers: [], message: 'Not configured' }) },
    '@/lib/printer-automation/material': materials, '@/lib/printer-automation/decision': decisions,
    '@/lib/printer-automation/print-monitor': { monitorSummary: async () => null },
    '@/lib/printer-automation/template-choice': { preparedChoices: async () => [] },
    '@/lib/printer-automation/store': { loadAutomationData: load }, '@/lib/printer-automation/templates': {},
  }, { process: { env: {} } });
}
test('dashboard keeps live status available without automation tables and never exposes raw database errors', async () => {
  const route = overviewRoute({
    load: async () => { throw new Error('private database details'); },
    live: async () => [{ ...printer, name: 'P1S', model: 'P1S', serial: 'private-serial' }],
    metadata: async () => { throw new Error('should not need metadata'); },
  });
  const { data, status } = await route.GET(request());
  assert.equal(status, 200);
  assert.equal(data.storage.available, false);
  assert.equal(data.printerStatus.available, true);
  assert.equal(data.printers[0].status, 'idle');
  assert.equal(data.printers[0].serial, undefined);
  assert.equal(JSON.stringify(data).includes('private'), false);
});
test('dashboard keeps saved loops during a cloud outage and protects the live data with admin auth', async () => {
  const fixtures = {
    load: async () => ({ templates: [{ id: 't1', name: 'Bracket', storage_path: 'private-file' }], automations: [{ printer_id: 'p1', template_id: 't1', mode: 'armed' }], runs: [] }),
    live: async () => { throw new Error('private cloud details'); },
    metadata: async () => [{ id: 'p1', name: 'P1S', model: 'P1S', serial: 'serial' }],
  };
  const { data } = await overviewRoute(fixtures).GET(request());
  assert.equal(data.storage.available, true);
  assert.equal(data.printerStatus.available, false);
  assert.equal(data.templates[0].storage_path, undefined);
  assert.equal(data.automations[0].template_id, 't1');
  assert.equal(data.printers[0].status, 'unknown');
  assert.equal(data.printers[0].statusSource, 'unavailable');
  for (const [user, roles, expected] of [[null, [], 401], [{ id: 'u' }, ['member'], 403]]) {
    let reads = 0;
    const blocked = overviewRoute({ ...fixtures, user, roles, load: async () => { reads++; }, live: async () => { reads++; } });
    assert.equal((await blocked.GET(request())).status, expected);
    assert.equal(reads, 0);
  }
});
test('all automation actions require an authenticated admin before executing', async () => {
  for (const method of ['GET', 'PUT', 'POST']) for (const [user, roles, expected] of [[null, [], 401], [{ id: 'u' }, ['member'], 403], [{ id: 'u' }, ['backend'], 403], [{ id: 'u' }, ['vhc'], 403], [{ id: 'u' }, ['admin'], 200]]) {
    let reached = false;
    const response = await authFor(user, roles).adminAutomationRequest(request(method), async () => { reached = true; return NextResponse.json({ ok: true }); });
    assert.equal(response.status, expected); assert.equal(reached, expected === 200);
  }
});
test('printer actions behind the proxy require the configured public origin', async () => {
  const auth = authFor({ id: 'u' }, ['admin'], [], { NEXT_PUBLIC_SITE_URL: 'https://digital.example/' });
  for (const [origin, expected] of [['https://digital.example', 200], ['https://app.test', 403]]) {
    const result = await auth.adminAutomationRequest(request('POST', origin), async () => NextResponse.json({ ok: true }));
    assert.equal(result.status, expected);
  }
});
test('cross-origin admin writes are rejected and worker secrets fail closed', async () => {
  const auth = authFor({ id: 'u' }, ['admin']);
  const result = await auth.adminAutomationRequest(request('PUT', 'https://attacker.test'), () => { throw new Error('must not execute'); });
  assert.equal(result.status, 403);
  for (const [header, secret] of [[null, undefined], ['Bearer x', 'x'], ['Bearer wrong', 's'.repeat(32)], ['Basic x', 's'.repeat(32)]]) assert.equal(auth.validWorkerSecret(header, secret), false);
  assert.equal(auth.validWorkerSecret(`Bearer ${'s'.repeat(32)}`, 's'.repeat(32)), true);
});

const auth = authFor({ id: 'u' }, ['admin']);
const templates = compile('src/lib/printer-automation/templates.ts', { 'fast-xml-parser': xml, 'node:crypto': { createHash }, fflate, './auth': auth, './decision': decisions, './types': types });
test('history is filtered per printer and a task from another printer cannot be selected', async () => {
  let payload = { hits: [{ id: 123, deviceId: 'p1', title: 'Own', cover: 'https://example.test/plate.png', plateIndex: 3, amsMapping: [1, -1] }, { id: 456, deviceId: 'p2', title: 'Other' }], total: 22 };
  let requested;
  const cloud = compile('src/lib/bambu-cloud.ts', {
    '@/lib/printer-automation/native-detection': native,
    'node:crypto': { randomUUID }, 'node:fs/promises': {}, 'node:path': {}, mqtt: {},
    '@/lib/printer-automation/material': materials, 'next/cache': { unstable_cache: fn => fn }, '@/lib/supabase/admin': {},
  }, { process: { env: {} }, fetch: async url => { requested = url; return { ok: true, text: async () => JSON.stringify(payload) }; } },
  '\nstoredTokensLoaded = true; tokenCache = { token: "test", expiresAt: Infinity };');
  const page = await cloud.fetchPrinterHistory('p1');
  assert.equal(new URL(requested).searchParams.get('deviceId'), 'p1');
  assert.equal(page.jobs.length, 1); assert.equal(page.jobs[0].plate, 3);
  assert.equal(page.jobs[0].imageUrl, 'https://example.test/plate.png');
  assert.equal(page.jobs[0].amsMapping[1], -1); assert.equal(page.nextOffset, 2);
  payload = { id: 456, deviceId: 'p2' };
  assert.equal(await cloud.fetchPrinterHistoryJob('p1', '456'), null);
  payload = { id: 999, deviceId: 'p1' };
  assert.equal(await cloud.fetchPrinterHistoryJob('p1', '456'), null);
  assert.equal(await cloud.fetchPrinterHistoryJob('p1', '../private'), null);
});

test('current previews follow the reported task and printer even when the cloud status lags', async () => {
  const live = { task_id: '123', subtask_name: 'Part' };
  const old = { task_id: '122', task_name: 'Part', thumbnail: 'https://example.test/old.png' };
  let task = { id: 123, deviceId: 'p1', cover: 'https://example.test/current.png' };
  const cloud = compile('src/lib/bambu-cloud.ts', {
    '@/lib/printer-automation/native-detection': native,
    'node:crypto': { randomUUID }, 'node:fs/promises': {}, 'node:path': {}, mqtt: {},
    '@/lib/printer-automation/material': materials, 'next/cache': { unstable_cache: fn => fn }, '@/lib/supabase/admin': {},
  }, { process: { env: {} }, fetch: async () => Response.json(task) },
  '\nexport { currentTaskPreview }; storedTokensLoaded = true; tokenCache = { token: "test", expiresAt: Infinity };');
  assert.equal(await cloud.currentTaskPreview('p1', live, old), task.cover);
  task = { ...task, deviceId: 'other' };
  assert.equal(await cloud.currentTaskPreview('p1', live, old), undefined);
  assert.equal(await cloud.currentTaskPreview('p1', undefined, old), old.thumbnail);
  assert.equal(await cloud.currentTaskPreview('p1', { subtask_name: 'Different' }, old), undefined);
});

test('history drafts and photos persist privately per printer; changed selections and old photos cannot overwrite newer data', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'printer-ui-'));
  const makeStore = () => compile('src/lib/printer-automation/local-state.ts', {
    'node:crypto': { createHash, randomUUID }, 'node:fs/promises': { default: fs }, 'node:path': { default: path }, sharp: { default: sharp },
  }, { process: { env: { PRINTER_AUTOMATION_DATA_DIR: directory } } });
  try {
    const store = makeStore();
    const job = { printerId: 'p1', id: '123', title: 'Own', plate: 1 };
    await store.saveHistoryDraft(job);
    assert.equal(await store.readHistoryDraft('p2'), null);
    const bytes = Buffer.from('test-file');
    const file = { fileName: 'part.gcode.3mf', model: 'P1S', plate: 1, sha256: createHash('sha256').update(bytes).digest('hex'), useAms: true, amsMapping: [1, -1] };
    const draft = await store.attachHistoryDraftFile('p1', '123', bytes, file);
    assert.deepEqual(await store.readHistoryDraftFile(draft.file), bytes);
    const restored = await makeStore().readHistoryDraft('p1');
    assert.equal(restored.file.id, draft.file.id);
    await store.saveHistoryDraft(job);
    assert.equal((await store.readHistoryDraft('p1')).file.id, draft.file.id);
    await store.saveHistoryDraft({ ...job, id: '124' });
    await assert.rejects(store.attachHistoryDraftFile('p1', '123', bytes, file), /changed/);
    await assert.rejects(store.clearHistoryDraft('p1', '123'), /changed/);
    assert.equal((await store.readHistoryDraft('p1')).file, null);
    await store.clearHistoryDraft('p1', '124');
    assert.equal(await store.readHistoryDraft('p1'), null);
    const jpeg = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#222222' } }).jpeg().toBuffer();
    await store.saveLastPrinterPhoto('p1', jpeg, iso(now), 'cloud-test');
    await store.saveLastPrinterPhoto('p1', jpeg, iso(now - 60_000), 'cloud-test');
    assert.equal((await makeStore().readLastPrinterPhoto('p1')).capturedAt, iso(now));
    assert.equal(await store.readLastPrinterPhoto('p2'), null);
    const photo = await store.readLastPrinterPhoto('p1');
    const check = { imageHash: photo.sha256, capturedAt: photo.capturedAt, checkedAt: iso(now), model: 'test', verdict: empty };
    assert.equal(await store.savePhotoBedCheck('p1', check), true);
    assert.equal((await makeStore().readPrinterPhotoView('p1')).check.verdict.state, 'empty');
    await store.saveLastPrinterPhoto('p1', jpeg, iso(now + 1_000), 'camera-service');
    assert.equal(await store.savePhotoBedCheck('p1', check), false);
    assert.equal((await store.readPrinterPhotoView('p1')).check, null);
    await store.saveLastPrinterPhoto('p1', jpeg, iso(now + 2000), 'camera-service', { checkedAt: iso(now + 2000), model: 'test', verdict: empty });
    const workerPhoto = await makeStore().readPrinterPhotoView('p1');
    assert.equal(workerPhoto.check.imageHash, workerPhoto.sha256);
    assert.equal(workerPhoto.check.capturedAt, workerPhoto.capturedAt);
    assert.equal(workerPhoto.check.verdict.state, 'empty');
    await Promise.all(['worker', 'dashboard', 'clearance', 'print-monitor'].map((trigger, i) =>
      store.recordVisionUsage('p' + i, trigger, { id: 'response' + i, model: 'test', status: 'completed', usage: { input_tokens: 123, output_tokens: 4 } })));
    const usageDir = path.join(directory, 'vision-usage');
    const entries = (await fs.readFile(path.join(usageDir, (await fs.readdir(usageDir))[0]), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(entries.sort((a, b) => a.printerId.localeCompare(b.printerId)).map(e => [e.printerId, e.trigger, e.input_tokens, e.output_tokens]),
      ['worker', 'dashboard', 'clearance', 'print-monitor'].map((trigger, i) => ['p' + i, trigger, 123, 4]));
    await assert.rejects(store.saveLastPrinterPhoto('p1', jpeg, 'invalid', 'cloud-test'), /Invalid/);
    for (const name of await fs.readdir(directory)) assert.equal((await fs.stat(path.join(directory, name))).mode & 0o077, 0);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('history, draft uploads and camera photos reject non-admin reads and writes before touching private data', async () => {
  const mocks = { 'next/server': { NextResponse }, '@/lib/bambu-cloud': {},
    '@/lib/printer-automation/local-state': {}, '@/lib/printer-automation/templates': {},
    '@/lib/printer-automation/photo-check': {}, '@/lib/printer-automation/bridge': {}, 'node:crypto': { createHash },
    '@/lib/printer-automation/types': types, '@/lib/printer-automation/save-template': {} };
  for (const [file, methods] of [['history', ['GET', 'POST', 'DELETE']], ['history/file', ['POST', 'PUT']], ['history/import', ['POST']], ['photo', ['GET']], ['photo/check', ['POST']], ['camera', ['POST']]]) {
    for (const [user, roles, code] of [[null, [], 401], [{ id: 'u' }, ['member'], 403]]) {
      const route = compile(`src/app/api/admin/printer-automation/${file}/route.ts`, {
        ...mocks, '@/lib/printer-automation/auth': authFor(user, roles),
      });
      for (const method of methods) assert.equal((await route[method](request(method))).status, code);
    }
  }
});

test('a manual snapshot returns a fresh saved photo without starting the bed check', async () => {
  const sources = [];
  const checks = [];
  let stored = { capturedAt: iso(now) };
  const route = compile('src/app/api/admin/printer-automation/camera/route.ts', {
    'next/server': { NextResponse }, 'node:crypto': { createHash },
    '@/lib/printer-automation/auth': auth,
    '@/lib/bambu-cloud': { fetchPrinterMetadataCached: async () => [printer] },
    '@/lib/printer-automation/bridge': { capturePrinterImage: async (id, source) => {
      sources.push([id, source]);
      return { jpeg: Buffer.from('current frame'), capturedAt: iso(now) };
    } },
    '@/lib/printer-automation/photo-check': { checkSavedPrinterPhoto: async id => { checks.push(id); } },
    '@/lib/printer-automation/local-state': { readPrinterPhotoView: async () => stored },
  });
  const post = query => route.POST({ ...request('POST'), nextUrl: new URL('https://app.test/?printerId=p1' + query) });
  assert.equal((await post('&mode=snapshot')).data.photo, stored);
  assert.deepEqual(sources, [['p1', 'manual-snapshot']]);
  assert.deepEqual(checks, []);
  assert.equal((await post('')).status, 200);
  assert.deepEqual(sources[1], ['p1', 'camera-service']);
  assert.deepEqual(checks, ['p1']);
  stored = { capturedAt: iso(now - 1000) };
  assert.equal((await post('&mode=snapshot')).status, 503);
  stored = null;
  assert.equal((await post('&mode=snapshot')).status, 503);
});

test('opening the dashboard reuses photos up to five minutes old and coalesces new snapshots', async () => {
  let stored;
  let captures = 0;
  let fail = false;
  const route = compile('src/app/api/admin/printer-automation/camera/route.ts', {
    'next/server': { NextResponse }, 'node:crypto': { createHash },
    '@/lib/printer-automation/auth': auth,
    '@/lib/bambu-cloud': { fetchPrinterMetadataCached: async () => [printer] },
    '@/lib/printer-automation/bridge': { capturePrinterImage: async (id, source) => {
      assert.equal(source, 'manual-snapshot'); captures++;
      if (fail) throw Error('unreachable');
      stored = { capturedAt: iso(now) };
      return { ...stored, jpeg: Buffer.from('new frame') };
    } },
    '@/lib/printer-automation/photo-check': { checkSavedPrinterPhoto: () => assert.fail('Unexpected bed check') },
    '@/lib/printer-automation/local-state': { readPrinterPhotoView: async () => stored },
  }, { Date: class extends Date { static now() { return now; } } });
  const open = () => route.POST({ ...request('POST'), nextUrl: new URL('https://app.test/?printerId=p1&mode=refresh-on-open') });
  stored = { capturedAt: iso(now - 300_000) };
  assert.equal((await open()).data.photo, stored);
  assert.equal(captures, 0);
  stored = { capturedAt: iso(now - 300_001) };
  const views = await Promise.all([open(), open()]);
  assert.equal(captures, 1);
  assert.ok(views.every(result => result.data.photo.capturedAt === iso(now)));
  await open();
  assert.equal(captures, 1);
  stored = null;
  fail = true;
  assert.equal((await open()).status, 503);
  fail = false;
  assert.equal((await open()).data.photo.capturedAt, iso(now));
  assert.equal(captures, 3);
});

test('draft uploads reject a changed history selection, wrong printer model and unsliced project files', async () => {
  let selection = { job: { id: '123' } };
  let saved = 0;
  const route = compile('src/app/api/admin/printer-automation/history/file/route.ts', {
    'next/server': { NextResponse }, '@/lib/bambu-cloud': { fetchPrinterMetadataCached: async () => [{ id: 'p1', model: 'P1S' }] },
    '@/lib/printer-automation/auth': auth, '@/lib/printer-automation/types': types,
    '@/lib/printer-automation/local-state': { readHistoryDraft: async () => selection, attachHistoryDraftFile: async () => { saved++; } },
    '@/lib/printer-automation/templates': templates,
  });
  const uploadRequest = (fileName, bytes) => ({ ...request('POST'), nextUrl: new URL(`https://app.test/?printerId=p1&taskId=123&fileName=${fileName}&plate=1&useAms=false`), body: new Blob([bytes]).stream() });
  selection = { job: { id: 'changed' } };
  assert.equal((await route.POST(uploadRequest('part.gcode.3mf', zip()))).status, 409);
  selection = { job: { id: '123' } };
  assert.equal((await route.POST(uploadRequest('part.gcode.3mf', zip('Bambu Lab A1 mini')))).status, 400);
  assert.equal((await route.POST(uploadRequest('project.3mf', zip()))).status, 400);
  assert.equal(saved, 0);
  assert.equal((await route.POST(uploadRequest('part.gcode.3mf', zip()))).status, 201);
  assert.equal(saved, 1);
});
test('history archive lookup binds profile and device, ignores absent G-code and downloads without account credentials', async () => {
  const task = { id: '123', deviceId: 'p1', modelId: 'model', profileId: 456, plateIndex: 2 };
  const file = 'https://s3.us-west-2.amazonaws.com/or-cloud-model-prod/archive.3mf';
  const profile = { model_id: 'model', profile_id: '456', url: '', context: { plates: [{ index: 2, gcode: { url: '' } }] } };
  const downloads = [];
  const cloud = compile('src/lib/bambu-cloud.ts', {
    '@/lib/printer-automation/native-detection': native,
    'node:crypto': { randomUUID }, 'node:fs/promises': {}, 'node:path': {}, mqtt: {},
    '@/lib/printer-automation/material': materials, 'next/cache': { unstable_cache: fn => fn }, '@/lib/supabase/admin': {},
  }, { process: { env: {} }, fetch: async (url, init) => {
    if (String(url) === file) { downloads.push(init); return new Response('archive'); }
    assert.equal(new URL(url).hostname, 'api.bambulab.com');
    return Response.json(String(url).includes('/my/task/') ? task : profile);
  } }, '\nstoredTokensLoaded = true; tokenCache = { token: "test", expiresAt: Infinity };');
  assert.equal(await cloud.fetchHistoryPrintArchive('p2', '123'), null);
  assert.equal(await cloud.fetchHistoryPrintArchive('p1', '123'), null);
  profile.url = 'https://example.test/wrong.3mf';
  assert.equal(await cloud.fetchHistoryPrintArchive('p1', '123'), null);
  profile.context.plates[0].gcode.url = file;
  profile.profile_id = '999';
  assert.equal(await cloud.fetchHistoryPrintArchive('p1', '123'), null);
  profile.profile_id = '456';
  const archive = await cloud.fetchHistoryPrintArchive('p1', '123');
  assert.equal(archive.plate, 2);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].headers, undefined);
  assert.equal(downloads[0].redirect, 'error');
});

test('history import only attaches a matching sliced file to the selected draft', async () => {
  let bytes, attachment;
  const draft = { job: { id: '123' }, file: null };
  const route = compile('src/app/api/admin/printer-automation/history/file/route.ts', {
    'next/server': { NextResponse }, '@/lib/printer-automation/auth': auth,
    '@/lib/printer-automation/types': types, '@/lib/printer-automation/templates': templates,
    '@/lib/bambu-cloud': { fetchPrinterMetadataCached: async () => [{ id: 'p1', model: 'P2S' }],
      fetchHistoryPrintArchive: async () => bytes && { body: new Blob([bytes]).stream(), plate: 1 } },
    '@/lib/printer-automation/local-state': { readHistoryDraft: async () => draft,
      attachHistoryDraftFile: async (...args) => { attachment = args; return draft; } },
  });
  const put = (id = '123') => route.PUT({ ...request('PUT'), nextUrl: new URL('https://app.test/?printerId=p1&taskId=' + id) });
  assert.equal((await put('456')).status, 409);
  assert.equal((await put()).status, 422);
  bytes = zip('P1S');
  assert.equal((await put()).status, 400);
  bytes = zip('P2S', { 'Metadata/plate_1.gcode': new Uint8Array() });
  assert.equal((await put()).status, 400);
  assert.equal(attachment, undefined);
  bytes = zip('P2S');
  assert.equal((await put()).status, 200);
  assert.equal(attachment[3].sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(attachment[4], true);
});
const zip = (model = 'Bambu Lab P1S', files = {}) => fflate.zipSync({
  'Metadata/project_settings.config': fflate.strToU8(JSON.stringify({ printer_model: model })),
  'Metadata/plate_1.gcode': fflate.strToU8('G28\n'), ...files,
});
test('templates must be sliced for the selected printer and plate', () => {
  const bytes = zip();
  const result = templates.inspectPrintFile(bytes, 'test.gcode.3mf', 'P1S', 1);
  assert.equal(result.model, 'Bambu Lab P1S');
  assert.equal(result.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.throws(() => templates.inspectPrintFile(bytes, 'project.3mf', 'P1S', 1));
  assert.throws(() => templates.inspectPrintFile(bytes, 'test.gcode.3mf', 'A1 Mini', 1));
  assert.throws(() => templates.inspectPrintFile(bytes, 'test.gcode.3mf', 'P1S', 2));
  assert.throws(() => templates.inspectPrintFile(Buffer.from('not a zip'), 'test.gcode.3mf', 'P1S', 1));
  assert.throws(() => templates.inspectPrintFile(zip(undefined, { '../escape': fflate.strToU8('x') }), 'test.gcode.3mf', 'P1S', 1));
  assert.throws(() => templates.inspectPrintFile(zip(undefined, { 'Metadata/project_settings.config': new Uint8Array(1024 * 1024 + 1) }), 'test.gcode.3mf', 'P1S', 1));
});
test('streamed request bodies cannot exceed the configured maximum', async () => {
  let cancelled = false;
  const stream = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(16)); }, cancel() { cancelled = true; } });
  await assert.rejects(templates.readLimitedBody(stream, 20), /groß/);
  assert.equal(cancelled, true);
});

test('page and worker enforce access even when middleware is bypassed', async () => {
  for (const [user, roles, expected] of [[null, [], 'redirect'], [{ id: 'u' }, ['member'], 'section'], [{ id: 'u' }, ['admin'], 'ui']]) {
    const page = compile('src/app/[lang]/printers/automation/page.tsx', {
      'react/jsx-runtime': { jsx: type => type, jsxs: type => type }, './AutomationClient': { default: 'ui' }, 'next/link': { default: 'link' },
      'next/navigation': { redirect: () => { throw new Error('redirect'); } },
      '@/lib/access/access': accessChecks,
      '@/lib/server-session': { getServerSession: async () => ({ user }), getServerAccess: async () => accessForRoles(roles) },
    });
    if (expected === 'redirect') await assert.rejects(page.default(), /redirect/); else assert.equal(await page.default(), expected);
  }
  let ran = false;
  const worker = compile('src/app/api/internal/printer-automation/tick/route.ts', {
    'next/server': { NextResponse }, '@/lib/printer-automation/auth': auth,
    '@/lib/printer-automation/runner': { runAutomationTick: async () => { ran = true; return []; } },
  }, { process: { env: { PRINTER_AUTOMATION_WORKER_SECRET: 's'.repeat(32) } } });
  assert.equal((await worker.POST({ headers: new Headers() })).status, 401); assert.equal(ran, false);
  assert.equal((await worker.POST({ headers: new Headers({ authorization: `Bearer ${'s'.repeat(32)}` }) })).status, 200); assert.equal(ran, true);
});

test('runner never dispatches in test mode or after stale status, revoked rights, failed vision or a lost lease', async () => {
  for (const scenario of ['backoff', 'occupied-again', 'position', 'position-again', 'position-pending', 'position-busy', 'position-unknown', 'material-missing', 'material-changed', 'file-mismatch', 'observe', 'stale', 'revoked', 'vision-error', 'lease-lost', 'changed-config', 'good', 'ambiguous', 'waiting-start']) {
    const time = Date.now(); let dispatched = 0; const patches = []; let reserved = false;
    const a = { ...automation, printer_id: 'p1', template_id: 't1', mode: scenario === 'observe' ? 'observe' : 'armed',
      phase: scenario === 'waiting-start' ? 'awaiting_start' : 'watching', remaining_runs: 1, authorized_by: 'admin', revision: 1,
      idle_since: iso(time - types.IDLE_MS), last_observed_at: iso(time - 30_000), clear_since: iso(time - 30_000),
      last_image_hash: 'old', last_verdict: empty, dispatched_at: iso(time), last_run_id: 'previous' };
    if (['occupied-again', 'backoff'].includes(scenario)) Object.assign(a, { last_verdict: { ...empty, state: 'occupied', occupiedChecks: 1 },
      clear_since: null, last_image_at: iso(time - (scenario === 'backoff' ? 5000 : 60_000)) });
    const photos = [];
    let captures = 0;
    const positioning = scenario.startsWith('position');
    if (scenario === 'position-again') a.camera_position = 'done:previous:1';
    if (scenario === 'position-pending') a.camera_position = 'pending:previous:1';
    let fetches = 0, moves = 0;
    const inventory = materials.parseMaterialInventory(externalReport(), 'P1S', iso(time), true);
    const live = { materialInventory: scenario === 'material-missing' ? undefined : inventory, ...printer, model: positioning ? 'A1 mini' : 'P1S', statusObservedAt: iso(time), ...(scenario === 'stale' ? { statusStale: true } : {}) };
    const db = {
      auth: { admin: { getUserById: async () => ({ data: { user: { id: 'admin' } } }) } },
      rpc: async name => name === 'claim_printer_automation' ? { data: a } : (reserved = scenario !== 'changed-config', { data: reserved }),
      storage: { from: () => ({ download: async () => ({ data: new Blob([materialZip(scenario === 'file-mismatch' ? { filament_type: ['PLA'] } : {})]) }) }) },
      from: table => {
        let patch = null;
        const query = { select: () => query, neq: () => query, eq: () => query, gt: () => query,
          update: value => { patch = value; patches.push(value); return query; }, single: () => query,
          then: resolve => resolve({ data: table === 'printer_automation_templates'
            ? { id: 't1', printer_id: 'p1', model: 'P1S', storage_path: 'test', file_name: 'part.gcode.3mf', plate: 1 }
            : patch ? scenario === 'lease-lost' ? [] : [{ printer_id: 'p1' }] : [{ printer_id: 'p1' }] }),
        }; return query;
      },
    };
    const runner = compile('src/lib/printer-automation/runner.ts', {
      './local-state': { saveLastPrinterPhoto: async (...args) => { photos.push(args); } },
      './print-monitor': {},
      'node:crypto': { randomUUID }, '@/lib/bambu-cloud': { fetchPrintersFromCloud: async () => [++fetches > 1 && scenario === 'material-changed' ? { ...live, materialInventory: undefined } : fetches > 1 && scenario === 'position-busy' ? { ...live, status: 'printing' } : live] },
      '@/lib/access/access': accessChecks,
      '@/lib/access/server': { loadAccessOf: async () => accessForRoles(scenario === 'revoked' ? [] : ['admin']) },
      '@/lib/supabase/admin': { createSupabaseAdminClient: () => db }, './decision': decisions, './types': types,
      './material': materials, './templates': templates,
      './vision': { printerBedVisionModel: () => 'test', inspectPrinterBed: async (_jpeg, id, trigger) => { assert.equal(id, 'p1'); assert.equal(trigger, 'worker'); if (scenario === 'occupied-again') return { ...empty, state: 'occupied' }; if (scenario === 'vision-error') throw new Error('down'); return positioning ? { ...empty, state: 'uncertain', cameraView: 'clearTravel' } : empty; } },
      './bridge': { getBridgeHealth: async () => ({ connected: true, printers: [{ id: 'p1', camera: true, canStart: true, canPosition: positioning }] }),
        capturePrinterImage: async (_id, source) => { captures++; assert.equal(source, 'worker'); return { jpeg: Buffer.from('image'), hash: 'new', capturedAt: iso(time) }; },
        positionForCamera: async () => { moves++; assert.equal(patches.at(-1).camera_position, 'pending:previous:1'); return scenario === 'position-unknown' ? 'unknown' : 'accepted'; },
        dispatchPrint: async () => { assert.equal(reserved, true); dispatched++; if (scenario === 'ambiguous') throw new Error('timeout'); return 'accepted'; } },
    }, { process: { env: { PRINTER_AUTOMATION_LIVE_ENABLED: 'true' } } });
    const result = await runner.runAutomationTick();
    if (scenario === 'backoff') {
      assert.equal(result[0].result, 'waiting-occupied');
      assert.equal(captures, 0);
      assert.ok(patches.some(p => p.last_observed_at === live.statusObservedAt && p.clear_since === null));
    }
    if (scenario === 'occupied-again') {
      assert.equal(photos.length, 1);
      assert.equal(photos[0][4].verdict.state, 'occupied');
      assert.ok(patches.some(p => p.last_verdict?.occupiedChecks === 2));
    }
    assert.equal(moves, ['position', 'position-unknown'].includes(scenario) ? 1 : 0, scenario);
    if (scenario === 'position') assert.ok(patches.some(p => p.camera_position === 'done:previous:1' && p.camera_settle_until));
    if (['position-pending', 'position-unknown'].includes(scenario)) assert.ok(patches.some(p => p.mode === 'off' && p.phase === 'blocked'));
    if (scenario === 'observe') assert.equal(result[0].result, 'would-start');
    if (scenario === 'material-missing') assert.equal(result[0].result, 'material-unavailable');
    if (['material-changed', 'file-mismatch'].includes(scenario)) assert.equal(result[0].result, 'material-recheck-failed');
    assert.equal(dispatched, ['good', 'ambiguous'].includes(scenario) ? 1 : 0, scenario);
    if (scenario === 'ambiguous') assert.ok(patches.some(p => p.mode === 'off' && p.phase === 'blocked'));
  }
});

test('occupied checks wait one, two, then five minutes, including after a worker restart', () => {
  for (const [occupiedChecks, minutes] of [[undefined, 1], [1, 1], [2, 2], [3, 5], [4, 5]]) {
    const saved = { last_image_at: iso(now), last_verdict: { ...empty, state: 'occupied', occupiedChecks } };
    assert.equal(decisions.occupiedCheckDueAt(JSON.parse(JSON.stringify(saved))), now + minutes * 60_000);
  }
  for (const verdict of [null, empty, { ...empty, state: 'uncertain' }]) {
    assert.equal(decisions.occupiedCheckDueAt({ last_image_at: iso(now), last_verdict: verdict }), 0);
  }
});

test('uncertain retry limits include unsafe empty results and survive persisted legacy verdicts', () => {
  for (const patch of [{ state: 'uncertain' }, { confidence: 0.94 }, { fullBedVisible: false },
    { platePresent: false }, { personOrHandVisible: true }]) {
    const raw = { ...empty, ...patch };
    assert.equal(decisions.uncertainRetryMinutes(raw), 2);
    const second = decisions.recordBedVerdict(raw, raw);
    assert.equal(second.state, 'uncertain');
    assert.equal(decisions.uncertainRetryMinutes(second), 10);
    const third = decisions.recordBedVerdict(second, raw);
    assert.equal(decisions.uncertainRetryMinutes(JSON.parse(JSON.stringify(third))), null);
    for (const definite of [empty, { ...empty, state: 'occupied' }]) {
      const next = decisions.recordBedVerdict(second, definite);
      assert.equal(decisions.uncertainRetryMinutes(next), 0);
      assert.equal(decisions.uncertainRetryMinutes(decisions.recordBedVerdict(next, raw)), 2);
    }
  }
});

test('limited A1 mini view stops after three checks and waits for manual clearance across restarts', async () => {
  let time = now, captures = 0, starts = 0, moves = 0, hasMaterial = true, fail = false;
  const calls = [];
  const a = { ...automation, printer_id: printer.id, mode: 'armed', phase: 'watching', remaining_runs: 8,
    last_run_id: 'run', authorized_by: 'admin', revision: 1, clear_since: iso(now - 30_000), last_verdict: empty };
  const db = {
    auth: { admin: { getUserById: async () => ({ data: { user: { id: 'admin' } } }) } },
    rpc: async name => {
      if (name !== 'claim_printer_automation') { starts++; return { data: false }; }
      return { data: JSON.parse(JSON.stringify(a)) };
    },
    from() {
      let patch;
      return { select() { return this; }, neq() { return this; }, eq() { return this; }, gt() { return this; },
        update(value) { patch = value; return this; },
        then(resolve) { if (patch) Object.assign(a, patch); resolve({ data: [{ printer_id: printer.id }] }); } };
    },
  };
  const startWorker = () => compile('src/lib/printer-automation/runner.ts', {
    'node:crypto': { randomUUID }, '@/lib/supabase/admin': { createSupabaseAdminClient: () => db },
    '@/lib/access/access': accessChecks, '@/lib/access/server': { loadAccessOf: async () => accessForRoles(['admin']) },
    '@/lib/bambu-cloud': { fetchPrintersFromCloud: async () => [{ ...printer, model: 'A1 mini', statusObservedAt: iso(time),
      materialInventory: hasMaterial ? materials.parseMaterialInventory(externalReport(), 'A1 mini', iso(time), true) : undefined }] },
    './decision': decisions, './types': types, './material': materials, './templates': templates, './print-monitor': {},
    './local-state': { saveLastPrinterPhoto: async () => {} },
    './bridge': {
      getBridgeHealth: async () => ({ connected: true, printers: [{ id: printer.id, camera: true, canStart: true, canPosition: true }] }),
      capturePrinterImage: async () => ({ jpeg: Buffer.from('mock'), hash: String(++captures), capturedAt: iso(time) }),
      positionForCamera: async () => { moves++; }, dispatchPrint: async () => { starts++; },
    },
    './vision': { printerBedVisionModel: () => 'mock', inspectPrinterBed: async (_jpeg, _id, trigger) => {
      calls.push([trigger, (time - now) / 60_000]);
      if (fail) throw new Error('incomplete');
      return { ...empty, state: 'uncertain', confidence: 0.55, fullBedVisible: false, cameraView: 'limitedTravel' };
    } },
  }, { Date: class extends Date { static now() { return time; } }, process: { env: { PRINTER_AUTOMATION_LIVE_ENABLED: 'true' } } });
  let worker = startWorker();
  const tick = async minutes => {
    time = now + minutes * 60_000;
    return (await worker.runAutomationTick())[0].result;
  };
  assert.equal(await tick(0), 'checked');
  assert.equal(a.clear_since, null);
  assert.equal(await tick(1), 'waiting-uncertain');
  assert.equal(await tick(2), 'checked');
  worker = startWorker();
  hasMaterial = false;
  assert.equal(await tick(3), 'material-unavailable');
  hasMaterial = true;
  for (let minute = 4; minute < 12; minute++) assert.equal(await tick(minute), 'waiting-uncertain');
  assert.equal(await tick(12), 'checked');
  assert.match(a.last_message, /Bildprüfung gestoppt/);
  worker = startWorker();
  for (let minute = 13; minute < 24 * 60; minute++) assert.equal(await tick(minute), 'waiting-confirmation');
  assert.deepEqual(calls, [['worker', 0], ['worker', 2], ['worker', 12]]);
  assert.equal(captures, 3);
  a.clearance_check = 'pending:run:1';
  assert.equal(await tick(1440), 'clearance-checked');
  assert.equal(a.last_verdict.uncertainChecks, 1);
  assert.equal(await tick(1441), 'waiting-uncertain');
  assert.equal(calls.at(-1)[0], 'clearance');
  fail = true;
  a.clearance_check = 'pending:run:1';
  assert.equal(await tick(1472), 'failed');
  assert.equal(await tick(1473), 'waiting');
  assert.equal(calls.length, 5);
  assert.equal(starts, 0);
  assert.equal(moves, 0);
  assert.equal(a.remaining_runs, 8);
});

test('optical status never presents old, mismatched or inconclusive photos as currently clear', () => {
  const { photoBedStatus } = compile('src/lib/printer-automation/photo-presentation.ts', { './decision': decisions, './types': types });
  const check = { imageHash: 'hash', capturedAt: iso(now), checkedAt: iso(now), verdict: empty };
  const photo = { sha256: 'hash', capturedAt: iso(now), check };
  assert.equal(photoBedStatus(photo, now).current, 'empty');
  assert.equal(photoBedStatus(photo, now + 60_001).current, null);
  assert.equal(photoBedStatus(photo, now + 60_001).result, 'empty');
  assert.equal(photoBedStatus(photo, now - 3_000).current, null);
  assert.equal(photoBedStatus({ ...photo, sha256: 'new' }, now).result, null);
  assert.equal(photoBedStatus({ ...photo, capturedAt: iso(now + 1_000) }, now).result, null);
  assert.equal(photoBedStatus(null, now).current, null);
  for (const patch of [{ confidence: 0.949 }, { fullBedVisible: false }, { platePresent: false }, { personOrHandVisible: true }, { state: 'uncertain' }]) {
    assert.equal(photoBedStatus({ ...photo, check: { ...check, verdict: { ...empty, ...patch } } }, now).current, 'uncertain');
  }
  assert.equal(photoBedStatus({ ...photo, check: { ...check, verdict: { ...empty, state: 'occupied' } } }, now).current, 'occupied');
});

test('photo checks deduplicate concurrent requests, persist results and reject replaced photos', async () => {
  let photo = { sha256: 'hash', capturedAt: iso(now), jpeg: Buffer.from('jpeg').toString('base64') };
  let saved = null; let calls = 0; let writes = 0; let replaced = false; let fail = false;
  const { checkSavedPrinterPhoto } = compile('src/lib/printer-automation/photo-check.ts', {
    './auth': auth,
    './local-state': {
      readLastPrinterPhoto: async () => photo, readPhotoBedCheck: async () => saved,
      savePhotoBedCheck: async (id, check) => { writes++; if (replaced) return false; saved = check; return true; },
    },
    './vision': { printerBedVisionModel: () => 'test', inspectPrinterBed: async (bytes, id, trigger) => {
      assert.equal(id, 'p1'); assert.equal(trigger, 'dashboard');
      calls++; assert.equal(bytes.toString(), 'jpeg'); if (fail) throw new Error('secret upstream details'); return empty;
    } },
  }, { process: { env: { OPENAI_API_KEY: 'test' } } });
  await Promise.all([checkSavedPrinterPhoto('p1', 'hash'), checkSavedPrinterPhoto('p1', 'hash')]);
  assert.equal(calls, 1); assert.equal(writes, 1);
  await checkSavedPrinterPhoto('p1', 'hash');
  assert.equal(calls, 1);
  await assert.rejects(checkSavedPrinterPhoto('p1', 'wrong'), e => e.status === 409);
  photo.check = saved;
  saved = null;
  assert.equal(await checkSavedPrinterPhoto('p1', 'hash'), photo.check);
  assert.equal(calls, 1);
  delete photo.check;
  replaced = true;
  await assert.rejects(checkSavedPrinterPhoto('p1', 'hash'), e => e.status === 409);
  fail = true;
  await assert.rejects(checkSavedPrinterPhoto('p1', 'hash'), e => e.status === 503 && !e.message.includes('secret'));
  photo = null;
  await assert.rejects(checkSavedPrinterPhoto('p1', 'hash'), e => e.status === 404);
});

test('OpenAI vision sends the camera image and rejects incomplete or malformed decisions', async () => {
  let result = { status: 'completed', output_text: JSON.stringify(empty) }; let input;
  const usage = [];
  const vision = compile('src/lib/printer-automation/vision.ts', {
    sharp: { default: sharp },
    './local-state': { recordVisionUsage: async (...args) => usage.push(args), readPlateLogoReference: async id => id === 'right' ? Buffer.from('logo') : null },
    '@/lib/openai': { createOpenAIClient: () => ({ responses: { create: async value => { input = value; return result; } } }) },
  }, { process: { env: {} } });
  const frame = value => sharp({ create: { width: 100, height: 80, channels: 3, background: { r: value, g: value, b: value } } }).jpeg().toBuffer();
  const bright = await frame(170), dark = await frame(20);
  const url = bytes => 'data:image/jpeg;base64,' + bytes.toString('base64');
  assert.equal((await vision.inspectPrinterBed(bright, 'other', 'worker')).state, 'empty');
  assert.equal(input.store, false);
  assert.equal(input.input[1].content[0].image_url, url(bright));
  assert.equal(input.input[1].content.length, 1);
  await vision.inspectPrinterBed(bright, 'right', 'worker');
  assert.deepEqual(Array.from(input.input[1].content.filter(part => part.type === 'input_image'), part => part.image_url),
    ['data:image/jpeg;base64,bG9nbw==', url(bright)]);
  await vision.inspectPrinterBed(dark, 'right', 'worker');
  const photos = input.input[1].content.filter(part => part.type === 'input_image');
  assert.equal(photos.length, 3);
  assert.ok(photos.every(photo => photo.detail === 'low'));
  assert.equal(photos[1].image_url, url(dark));
  const lifted = sharp(Buffer.from(photos[2].image_url.split(',')[1], 'base64'));
  assert.equal((await lifted.metadata()).width, 100);
  assert.equal((await lifted.metadata()).height, 80);
  assert.ok((await lifted.stats()).channels[0].mean > 50);
  for (const bad of [{ status: 'incomplete', output_text: JSON.stringify(empty) }, { status: 'completed', output_text: '{' },
    ...[{ confidence: 2 }, { fullBedVisible: 'true' }, { state: 'clear' }].map(patch => ({ status: 'completed', output_text: JSON.stringify({ ...empty, ...patch }) }))]) {
    result = bad; await assert.rejects(vision.inspectPrinterBed(bright, 'other', 'worker'));
    assert.deepEqual(usage.at(-1), ['other', 'worker', bad]);
  }
});

function externalReport() {
  return { nozzle_diameter: '0.4', hw_switch_state: 1, ams: { tray_now: '254' },
    vt_tray: { id: 254, tray_type: 'PETG', tray_color: '000000FF', tray_info_idx: 'GFG00' } };
}
function materialZip(patch = {}) {
  return zip(undefined, { 'Metadata/project_settings.config': fflate.strToU8(JSON.stringify({
    printer_model: 'P1S', filament_type: ['PETG'], filament_ids: ['GFG00'], nozzle_diameter: ['0.4'], ...patch,
  })) });
}
test('material selection checks physical presence, loaded external spool, color, nozzle and fresh reports', () => {
  const required = materials.DEFAULT_MATERIAL;
  const check = (raw, time = now, confirmed = true) => materials.selectMaterial(materials.parseMaterialInventory(raw, 'P1S', iso(time), confirmed), required, now);
  const raw = externalReport();
  assert.equal(check(raw).slot.id, 254);
  for (const patch of [{ nozzle_diameter: '0.6' }, { nozzle_diameter: undefined }, { hw_switch_state: 0 }, { ams: { tray_now: '255' } },
    { vt_tray: { ...raw.vt_tray, tray_color: '515151FF' } }, { vt_tray: { ...raw.vt_tray, tray_type: 'PLA' } }])
    assert.equal(check({ ...raw, ...patch }).ready, false);
  assert.equal(check(raw, now - 30001).ready, false); assert.equal(check(raw, now, false).ready, false);
  const ams = { ...raw, ams: { ams_exist_bits: '1', tray_exist_bits: '2', tray_now: '255', ams: [{ id: '0', tray: [{ ...raw.vt_tray, id: '1' }] }] } };
  assert.equal(check(ams).slot.id, 1);
  assert.equal(check({ ...ams, ams: { ...ams.ams, tray_exist_bits: '0' } }).ready, false);
  assert.equal(materials.colorMatches('161616', '000000'), true);
  const merged = materials.mergePrinterReport(ams, { ams: { tray_now: '1' } });
  assert.equal(check(merged).slot.id, 1);
  assert.equal(check(materials.mergePrinterReport(merged, { ams: { ams: [{ id: '0', tray: [{ id: '1' }] }] } })).ready, false);
});
test('dual-extruder material uses the bound nozzle and never guesses external routing', () => {
  const raw = { ...externalReport(), device: { extruder: { info: [{ id: 0, hnow: 1, info: 8 }] }, nozzle: { info: [{ id: 1, diameter: 0.6 }] } },
    ams: { ams_exist_bits: '1', tray_exist_bits: '1', ams: [{ id: '0', info: '10001003', tray: [{ ...externalReport().vt_tray, id: '0' }] }] } };
  const inv = materials.parseMaterialInventory(raw, 'H2D', iso(now), true);
  assert.equal(inv.slots.length, 1); assert.equal(inv.slots[0].nozzle, 0.6);
  assert.equal(materials.selectMaterial(inv, materials.DEFAULT_MATERIAL, now).ready, false);
});
test('sliced file must match single-material type, preset and nozzle', () => {
  const slot = materials.parseMaterialInventory(externalReport(), 'P1S', iso(now), true).slots[0];
  const check = patch => templates.validatePrintMaterial(materialZip(patch), 'part.gcode.3mf', 'P1S', 1, materials.DEFAULT_MATERIAL, slot);
  assert.equal(check({}), null);
  for (const patch of [{ filament_type: ['PLA'] }, { filament_type: ['PETG', 'PETG'] }, { filament_ids: ['GFG02'] }, { nozzle_diameter: ['0.6'] }, { nozzle_diameter: null }]) assert.equal(typeof check(patch), 'string');
});

test('H2D uses the filament consumed on the selected plate and its fixed physical tool', () => {
  const model = 'Bambu Lab H2D';
  const build = (maps, dynamic = 'false', extra = '') => zip(model, {
    'Metadata/project_settings.config': fflate.strToU8(JSON.stringify({ printer_model: model, filament_ids: ['unused', 'GFG03'],
      filament_type: ['PLA', 'PETG'], nozzle_diameter: ['0.8', '0.4'] })),
    'Metadata/slice_info.config': fflate.strToU8(`<config><plate><metadata key="index" value="1"/>
      <metadata key="filament_maps" value="${maps}"/><metadata key="enable_filament_dynamic_map" value="${dynamic}"/>
      <metadata key="nozzle_volume_type" value="0 0"/><filament id="2" type="PETG" color="#000000" tray_info_idx="GFG03" used_g="3"/>${extra}</plate></config>`),
  });
  const slot = { ...materials.parseMaterialInventory(externalReport(), 'P1S', iso(now), true).slots[0], profile: 'GFG03', extruder: 0 };
  const b = build('1 2');
  const layout = templates.plateMaterial(b, model, 1);
  assert.equal(layout.extruder, 0); assert.equal(layout.nozzle, 0.4);
  assert.equal(templates.validatePrintMaterial(b, 'part.gcode.3mf', model, 1, materials.DEFAULT_MATERIAL, slot), null);
  assert.ok(templates.validatePrintMaterial(b, 'part.gcode.3mf', model, 1, materials.DEFAULT_MATERIAL, { ...slot, extruder: 1 }));
  const slicedNozzle = tool => `<nozzle extruder_id="${tool}" nozzle_diameter="0.4" volume_type="Standard"/>`;
  assert.deepEqual(templates.plateMaterial(build('1 2', 'false', slicedNozzle('2')), model, 1), layout);
  assert.equal(templates.plateMaterial(build('1 2', 'false', slicedNozzle('1') + slicedNozzle('2')), model, 1), null);
  assert.equal(templates.plateMaterial(build('1 0'), model, 1), null);
  assert.equal(templates.plateMaterial(build('1 2', 'true'), model, 1), null);
  assert.equal(templates.plateMaterial(build('1 2', 'false', '<filament id="1" used_m="1"/>'), model, 1), null);
});

test('ordinary printer endpoint does not expose admin material inventory', async () => {
  const route = compile('src/app/api/bambu/printers/route.ts', {
    'next/server': { NextResponse }, '@/lib/bambu-cloud': { fetchPrintersFromCloud: async () => [{ id: 'p1', materialInventory: { slots: ['private'] } }] },
  });
  const result = (await route.GET()).data;
  assert.equal(result.printers[0].id, 'p1');
  assert.equal(result.printers[0].materialInventory, undefined);
});

test('prepared choices keep model-specific plate images and verify the slicer profile again on save', async () => {
  const row = { id: 'demo-P2S', group: 'paper 7', part: 'Demo', model: 'Bambu Lab P2S',
    ready: true, plate: 2, automationProfileSupported: true, file: 'demo.gcode.3mf' };
  const bytes = Buffer.from(fflate.zipSync({
    'Metadata/plate_2.gcode': Buffer.from('G28'),
    'Metadata/project_settings.config': Buffer.from(JSON.stringify({ printer_model: row.model })),
  }));
  let saved;
  const query = { select() { return this; }, eq() { return this; }, limit() { return this; },
    async maybeSingle() { return { data: saved ? { id: 'saved' } : null }; } };
  const registry = compile('src/lib/printer-automation/template-choice.ts', {
    fflate,
    'node:fs/promises': { default: { readFile: async () => bytes } }, 'node:path': { default: path },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ from: () => query }) },
    './auth': { AutomationError: Error }, './decision': decisions, './templates': templates, './types': types,
    './save-template': { savePrintTemplate: async (_, spec) => { assert.equal(saved, undefined); saved = spec; return 'saved'; } },
    './prepared-templates': { preparedDirectory: () => '/catalog', readPreparedTemplates: async () => [row, { ...row, ready: false }] },
  });
  const choices = await registry.preparedChoices();
  assert.equal(choices.length, 1);
  assert.match(choices[0].image, /id=demo-P2S&format=image/);
  const target = { id: 'right', model: 'P2S' };
  await assert.rejects(registry.resolveTemplate(choices[0].id, { ...target, model: 'P1S' }, 'user'));
  assert.equal(await registry.resolveTemplate(choices[0].id, target, 'user'), 'saved');
  assert.equal(saved.printer_id, 'right');
  assert.equal(saved.plate, 2);
  assert.equal(await registry.resolveTemplate(choices[0].id, target, 'user'), 'saved');
  row.automationProfileSupported = false;
  await assert.rejects(registry.resolveTemplate(choices[0].id, target, 'user'));
  row.automationProfileSupported = true;
  row.model = 'P1S';
  await assert.rejects(registry.resolveTemplate(choices[0].id, { ...target, model: 'P1S' }, 'user'), /geslicet/);
});

test('a one-off completion photo waits for its own finished task and retries the camera after the printer goes idle', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'print-completion-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'druckueberwachung');
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'completion-watch-123.json'), JSON.stringify({
    printerId: printer.id, jobName: 'expected', caption: 'H2D · 15 Batteriefächer fertig.',
  }));
  let finishedJobId = '456', captures = 0, deliveries = 0, history = 0;
  const monitor = compile('src/lib/printer-automation/print-monitor.ts', {
    './native-detection': native, 'node:fs/promises': { default: fs }, 'node:path': { default: path }, 'node:crypto': { randomUUID },
    'node:timers/promises': {}, '@/lib/openai': {}, './vision': {}, './decision': decisions,
    '@/lib/bambu-cloud': {
      fetchPrintersFromCloud: async () => [{ ...printer, model: 'H2D', statusObservedAt: new Date().toISOString(), finishedJobId }],
      fetchPrinterHistoryJob: async () => { history++; return { title: 'expected', status: '4' }; },
    },
    './bridge': { capturePrinterImage: async id => { assert.equal(id, printer.id); if (++captures === 1) throw Error('offline');
      return { capturedAt: new Date().toISOString(), jpeg: Buffer.from('after completion') }; } },
  }, { process: { env: { PRINTER_AUTOMATION_DATA_DIR: root, PRINTER_TELEGRAM_BOT_TOKEN: 'test',
    PRINTER_TELEGRAM_CHAT_ID: '-1001234', PRINTER_TELEGRAM_THREAD_ID: '42' } }, FormData, Blob, fetch: async (url, { body }) => {
    assert.ok(url.endsWith('/sendPhoto')); assert.equal(body.get('message_thread_id'), '42');
    assert.match(body.get('caption'), /15 Batteriefächer/); assert.equal(await body.get('photo').text(), 'after completion');
    deliveries++; return { ok: true, json: async () => ({ ok: true }) };
  } });
  async function tick() {
    await fs.rm(path.join(dir, 'status.json'), { force: true });
    await monitor.monitorTick();
  }
  await tick(); assert.equal(captures, 0);
  finishedJobId = '123'; await tick(); assert.equal(captures, 1); assert.equal(deliveries, 0);
  finishedJobId = undefined; await tick(); await tick();
  assert.equal(history, 1); assert.equal(captures, 2); assert.equal(deliveries, 1);
});

test('all printers send a single completion photo for each successful job including local repeats and final series jobs', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'all-print-completions-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'druckueberwachung');
  const models = ['A1 mini', 'P1S', 'P2S', 'H2D'];
  const idle = { status: 'idle' };
  let reports = models.map(() => ({ ...idle, finishedJobId: '10' }));
  const sent = [], captures = [], archived = [];
  const monitor = compile('src/lib/printer-automation/print-monitor.ts', {
    './local-state': { saveCompletionPhoto: async (id, target, frame) => archived.push([id, target.key, frame.jpeg.toString()]) },
    './native-detection': native, 'node:fs/promises': { default: fs }, 'node:path': { default: path }, 'node:crypto': { randomUUID },
    'node:timers/promises': {}, '@/lib/openai': {}, './vision': {}, './decision': decisions,
    '@/lib/bambu-cloud': {
      fetchPrintersFromCloud: async () => reports.map((r, i) => ({ ...printer, model: models[i], id: models[i], name: models[i],
        statusObservedAt: new Date().toISOString(), ...r })),
      fetchPrinterHistoryJob: async () => null,
    },
    './bridge': { capturePrinterImage: async id => { captures.push(id); return { capturedAt: new Date().toISOString(), jpeg: Buffer.from(id) }; } },
  }, { process: { env: { PRINTER_AUTOMATION_DATA_DIR: root, PRINTER_TELEGRAM_BOT_TOKEN: 'test',
    PRINTER_TELEGRAM_CHAT_ID: '-1001234', PRINTER_TELEGRAM_THREAD_ID: '42' } }, FormData, Blob, fetch: async (url, { body }) => {
    assert.ok(url.endsWith('/sendPhoto')); assert.equal(body.get('message_thread_id'), '42');
    assert.match(JSON.parse(body.get('reply_markup')).inline_keyboard[0][0].url, /digital.konglomerat.org/);
    sent.push(await body.get('photo').text()); return { ok: true, json: async () => ({ ok: true }) };
  } });
  async function tick() {
    await monitor.monitorTick();
    const file = path.join(dir,'status.json');
    const state = JSON.parse(await fs.readFile(file));
    await fs.writeFile(file, JSON.stringify({ ...state, startedAt: Date.now(), nativeCheckedAt: 0 }));
  }
  await tick(); assert.equal(sent.length, 0); // Already finished before activation.
  reports = models.map((m,i) => ({ status: 'printing', jobName: 'Teil', jobId: i ? String(i + 100) : undefined }));
  await tick();
  reports = models.map((m,i) => ({ ...idle, finishedJobName: 'Teil', finishedJobId: i ? String(i + 100) : undefined }));
  await tick(); await tick();
  assert.deepEqual([...sent].sort(), [...models].sort());
  reports[0] = { status: 'printing', jobName: 'Teil' }; await tick();
  reports[0] = { ...idle, finishedJobName: 'Teil' }; await tick();
  assert.equal(sent.filter(name => name === 'A1 mini').length, 2);
  reports[1] = { status: 'printing', jobId: '876', jobName: 'Fehlversuch' }; await tick();
  reports[1] = { status: 'error', rawStatus: 'FAILED', jobId: '876' }; await tick();
  assert.equal(sent.length, 5); assert.equal(captures.length, 5);
  assert.equal(archived.length, 5);
  assert.equal(new Set(archived.map(([id,key]) => key)).size, 5);
  assert.ok(archived.every(([id,key,photo]) => id === photo && (id === 'A1 mini' ? key.startsWith('local') : key === 'task:' + (100 + models.indexOf(id)))));
  assert.ok(!(await fs.readdir(dir)).includes('completion-watch-876.json'));
});

test('camera monitor checks only live prints and retries the matching Telegram photo without repeating a continuous incident', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'print-monitor-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let active = true, captures = 0, sent = 0, attempts = 0;
  let observation = 'spaghetti';
  let model = 'Bambu Lab A1 mini', jobId = '7', onWait = () => {};
  const waits = [];
  const env = { PRINTER_AUTOMATION_DATA_DIR: directory, PRINTER_AUTOMATION_LIVE_ENABLED: 'true',
    PRINTER_TELEGRAM_BOT_TOKEN: 'test', PRINTER_TELEGRAM_CHAT_ID: '-1001234', PRINTER_TELEGRAM_THREAD_ID: '42' };
  let jpeg;
  const monitor = compile('src/lib/printer-automation/print-monitor.ts', {
    './native-detection': native,
    'node:fs/promises': { default: fs }, 'node:path': { default: path }, 'node:crypto': { randomUUID },
    'node:timers/promises': { setTimeout: async ms => { waits.push(ms); onWait(); } },
    '@/lib/bambu-cloud': { fetchPrintersFromCloud: async () => [
      { ...printer, status: active ? 'printing' : 'paused', statusObservedAt: new Date().toISOString(), name: 'Werkstattdrucker', model, progress: 44, jobId, controlJobKey: 'task:' + jobId },
      { ...printer, id: 'idle', status: 'idle', statusObservedAt: new Date().toISOString() },
      { ...printer, id: 'stale', status: 'printing', statusObservedAt: new Date(0).toISOString() },
    ] },
    '@/lib/openai': { createOpenAIClient: () => ({ responses: { create: async request => {
      assert.equal(request.input[1].content[0].detail, 'low');
      assert.equal(request.input[0].content.includes('Y-Achse'), model.includes('A1'));
      assert.deepEqual([...request.text.format.schema.properties.observation.enum], ['normal', 'poor_visibility', 'uncertain', 'spaghetti', 'detached_part', 'shifted_layers']);
      return { status: 'completed', output_text: JSON.stringify({ observation, reason: 'Bildbefund' }) };
    } } }) },
    './bridge': { capturePrinterImage: async id => { assert.equal(id, printer.id); jpeg = Buffer.from('camera frame ' + ++captures); return { jpeg, capturedAt: new Date().toISOString() }; } },
    './decision': decisions, './vision': { printerBedVisionModel: () => 'mock' },
  }, { process: { env }, FormData, Blob, fetch: async (url, options) => {
    assert.ok(url.endsWith('/sendPhoto'));
    assert.equal(options.body.get('chat_id'), '-1001234');
    assert.equal(options.body.get('message_thread_id'), '42');
    const keyboard = JSON.parse(options.body.get('reply_markup')).inline_keyboard;
    assert.deepEqual(keyboard[0].map(b => b.text), ['Druck pausieren', 'Druck abbrechen']);
    const alertId = keyboard[0][0].callback_data.split(':')[2];
    assert.equal(keyboard[0][1].callback_data, 'pc:ask:' + alertId);
    const target = JSON.parse(await fs.readFile(path.join(directory, 'druckueberwachung', 'control-target-' + alertId + '.json')));
    assert.deepEqual(target, { printerId: printer.id, jobKey: 'task:' + jobId, name: 'Werkstattdrucker' });
    assert.equal(keyboard[1][0].url, 'https://digital.konglomerat.org/printers/automation#drucker-Werkstattdrucker');
    assert.equal(await options.body.get('photo').text(), jpeg.toString());
    assert.match(options.body.get('caption'), /Werkstattdrucker/);
    if (++attempts === 1) return { ok: false };
    sent++; return { ok: true, json: async () => ({ ok: true }) };
  } });
  await assert.rejects(monitor.monitorTick(), /Telegram/);
  assert.equal((await monitor.monitorSummary()).pending, 1);
  await Promise.all([monitor.monitorTick(), monitor.monitorTick()]);
  assert.equal(sent, 1);
  assert.equal(captures, 1);
  const advance = async () => {
    const file = path.join(directory, 'druckueberwachung', 'status.json');
    const state = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...state, startedAt: Date.now() - 900_000 }));
    await monitor.monitorTick();
  };
  await advance();
  assert.equal(captures, 2); assert.equal(sent, 1);
  observation = 'uncertain'; await advance(); assert.equal(sent, 1);
  observation = 'normal'; await advance(); assert.equal(sent, 1);
  observation = 'shifted_layers'; await advance(); assert.equal(sent, 2);
  observation = 'normal'; await advance();
  observation = 'tilted_bed'; await advance(); assert.equal(sent, 2);
  observation = 'detached_part'; await advance(); assert.equal(sent, 3);
  active = false; await advance(); assert.equal(captures, 8);
  assert.deepEqual(waits, []);

  active = true;
  observation = 'poor_visibility';
  await advance();
  assert.equal(captures, 10); assert.equal(sent, 3);
  assert.deepEqual(waits, [15_000]);
  await monitor.monitorTick();
  assert.equal(captures, 10);

  onWait = () => { observation = 'normal'; };
  await advance();
  assert.equal((await monitor.monitorSummary()).checks[printer.id].result, 'Unauffällig');
  observation = 'poor_visibility';
  onWait = () => { observation = 'spaghetti'; };
  await advance();
  assert.equal(captures, 14); assert.equal(sent, 4);

  observation = 'poor_visibility';
  onWait = () => { jobId = '8'; };
  await advance();
  assert.equal(captures, 15);
  onWait = () => { active = false; };
  await advance();
  assert.equal(captures, 16);

  active = true;
  model = 'P2S';
  await advance();
  assert.equal(captures, 16); assert.equal(waits.length, 5);
  assert.equal(sent, 4);
});

test('P2S and H2D forward native warnings even when paused, with a text fallback and no external vision call', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bambu-warnings-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const defect = { attr: 0x0C000300, code: 0x00030008 };
  let report = { hms: [defect], print_error: 0x0C008042, xcam: { spaghetti_detector: true } };
  let status = 'paused';
  let captureCount = 0;
  let visionCalls = 0;
  const messages = [];
  const monitor = compile('src/lib/printer-automation/print-monitor.ts', {
    './native-detection': native, 'node:fs/promises': { default: fs }, 'node:path': { default: path },
    'node:crypto': { randomUUID }, 'node:timers/promises': {},
    '@/lib/bambu-cloud': { fetchPrintersFromCloud: async () => ['P2S', 'H2D'].map(model => ({
      ...printer, model, name: model, id: model, status, jobId: '4', progress: 10,
      statusObservedAt: new Date().toISOString(), nativeDetection: native.readNativeDetection(report),
    })) },
    '@/lib/openai': { createOpenAIClient() { visionCalls++; throw Error(); } },
    './bridge': { capturePrinterImage: async id => { captureCount++; if (id === 'H2D') throw Error(); return { jpeg: Buffer.from('new photo') }; } },
    './decision': decisions, './vision': {},
  }, { process: { env: { PRINTER_AUTOMATION_DATA_DIR: directory,
    PRINTER_TELEGRAM_BOT_TOKEN: 'test', PRINTER_TELEGRAM_CHAT_ID: '-1001234', PRINTER_TELEGRAM_THREAD_ID: '42' } },
    FormData, Blob, fetch: async (url, { body }) => { messages.push([url.split('/').pop(), body.get('caption') || body.get('text')]); return { ok: true, json: async () => ({ ok: true }) }; } });
  const nextMinute = async () => {
    const file = path.join(directory, 'druckueberwachung', 'status.json');
    const state = JSON.parse(await fs.readFile(file, 'utf8'));
    state.nativeCheckedAt -= 61_000;
    await fs.writeFile(file, JSON.stringify(state));
    await monitor.monitorTick();
  };
  await monitor.monitorTick();
  assert.deepEqual(messages.map(x => x[0]).sort(), ['sendMessage', 'sendPhoto']);
  for (const [, caption] of messages) assert.match(caption, /Spaghetti am Druckteil/);
  report = {}; await nextMinute();
  report = { hms: [defect] }; await nextMinute();
  assert.equal(captureCount, 2);
  report = { hms: [], print_error: 0, xcam: { spaghetti_detector: false } }; await nextMinute();
  assert.match((await monitor.monitorSummary()).checks.P2S.result, /am Gerät aus/);
  status = 'printing'; report = { hms: [defect] }; await nextMinute();
  assert.equal(messages.length, 4); assert.equal(visionCalls, 0);
  assert.equal(decisions.isFreshIdle({ ...printer, nativeDetection: native.readNativeDetection(report) }, now), false);
});

test('a completed series run notifies the Telegram topic once while waiting for clearance', async () => {
  const messages = [];
  let outcome = 'ok';
  const telegram = compile('src/lib/printer-automation/print-monitor.ts', {
    './native-detection': native, 'node:fs/promises': {}, 'node:path': {}, 'node:crypto': { randomUUID },
    'node:timers/promises': {}, '@/lib/bambu-cloud': {}, '@/lib/openai': {}, './bridge': {}, './decision': decisions, './vision': {},
  }, { process: { env: { PRINTER_TELEGRAM_BOT_TOKEN: 'test', PRINTER_TELEGRAM_CHAT_ID: '-1001234', PRINTER_TELEGRAM_THREAD_ID: '42' } },
    fetch: async (url, options) => {
      assert.match(url, /sendMessage$/);
      messages.push(JSON.parse(options.body));
      if (outcome === 'timeout') throw Error('timeout');
      return { ok: outcome === 'ok', json: async () => outcome === 'ok' ? { ok: true } : { ok: false, error_code: 429 } };
    } });
  const a = { printer_id: printer.id, mode: 'armed', phase: 'printing', last_run_id: 'run-a', remaining_runs: 3,
    revision: 1, authorized_by: 'admin', series_paused: false };
  const db = {
    auth: { admin: { getUserById: async () => ({ data: { user: { id: 'admin' } } }) } },
    rpc: async (_, { p_token }) => {
      a.lease_token = p_token; a.lease_until = iso(Date.now() + 120_000);
      return { data: { ...a } };
    },
    from: table => {
      let patch; const conditions = [];
      const q = { update(value) { patch = value; return this; }, select() { return this; }, maybeSingle() { return this; },
        eq(key, value) { conditions.push(() => a[key] === value); return this; },
        is(key, value) { return this.eq(key, value); },
        neq(key, value) { conditions.push(() => a[key] !== value); return this; },
        gt(key, value) { conditions.push(() => a[key] > value); return this; },
        then(resolve) {
          if (table !== 'printer_automations' || !conditions.every(test => test())) return resolve({ data: null });
          if (patch) Object.assign(a, patch);
          return resolve({ data: patch && 'clearance_notice_revision' in patch && !patch.phase ? { remaining_runs: a.remaining_runs } : [{ ...a }] });
        } };
      return q;
    },
  };
  let reported = {};
  const runner = compile('src/lib/printer-automation/runner.ts', {
      './local-state': { saveLastPrinterPhoto: async () => {} },
    'node:crypto': { randomUUID, createHash }, '@/lib/bambu-cloud': { fetchPrintersFromCloud: async () => [
      { ...printer, name: 'P2S rechts', finishedJobName: 'konglo-' + a.last_run_id, nativeDetection: { findings: ['Fremdkörper auf der Druckplatte'] }, statusObservedAt: iso(Date.now()), ...reported }] },
    '@/lib/access/access': accessChecks, '@/lib/access/server': { loadAccessOf: async () => accessForRoles(['admin']) },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => db }, './decision': decisions, './types': types,
    './material': materials, './templates': templates, './vision': { inspectPrinterBed: async () => empty, printerBedVisionModel: () => 'test' }, './bridge': { capturePrinterImage: async () => ({ jpeg: Buffer.from('new'), capturedAt: iso(Date.now()), hash: 'new' }), getBridgeHealth: async () => ({}) }, './print-monitor': telegram,
  });
  const tick = () => runner.runAutomationTick();
  await tick(); assert.equal(a.phase, 'watching'); assert.equal(a.clearance_notice_revision, 1);
  a.series_paused = true; await tick(); assert.equal(messages.length, 0);
  a.series_paused = false; await tick(); await tick();
  assert.equal(messages.length, 1);
  assert.deepEqual(messages[0].reply_markup.inline_keyboard, [[{ text: 'Drucker geleert', callback_data: 'clear:run-a:1' }, { text: 'Konglodigital', url: 'https://digital.konglomerat.org/printers/automation' }]]);
  const { reply_markup, ...payload } = messages[0];
  assert.deepEqual(payload, { chat_id: '-1001234', message_thread_id: 42, text: 'P2S rechts ist fertig. Bitte die Druckplatte abräumen. Noch 3 Drucke offen.' });
  a.clearance_check = 'pending:run-a:1';
  assert.equal((await tick())[0].result, 'clearance-checked');
  assert.equal(a.clearance_check, 'checked:run-a:1');
  assert.equal(a.clear_since, null);
  assert.equal(a.phase, 'watching');
  assert.equal(a.remaining_runs, 3);
  assert.equal((await tick())[0].result, 'waiting');
  Object.assign(a, { phase: 'printing', remaining_runs: 1, last_run_id: 'run-b' }); await tick();
  outcome = 'rejected'; await tick(); assert.equal(a.clearance_notice_revision, 1);
  outcome = 'ok'; await tick(); await tick(); assert.equal(messages.length, 3); assert.match(messages[2].text, /Noch 1 Druck offen/);
  Object.assign(a, { phase: 'printing', last_run_id: 'run-c' }); await tick();
  outcome = 'timeout'; await tick(); await tick(); assert.equal(messages.length, 4);
  Object.assign(a, { phase: 'printing', last_run_id: 'run-d' }); await tick(); a.revision++; await tick();
  Object.assign(a, { phase: 'printing', remaining_runs: 0 }); await tick(); assert.equal(a.mode, 'off');
  assert.equal(messages.length, 4);
  Object.assign(a, { phase: 'printing', mode: 'armed', remaining_runs: 2, last_run_id: 'run-e' });
  reported = { status: 'paused', rawStatus: 'PAUSE', jobName: 'konglo-run-e' };
  await tick(); assert.equal(a.phase, 'printing'); assert.equal(a.mode, 'armed'); assert.equal(a.remaining_runs, 2);
  reported = { status: 'idle', rawStatus: 'IDLE', finishedJobName: undefined };
  await tick(); assert.equal(a.phase, 'blocked'); assert.equal(messages.length, 4);
});

test('Telegram accepts clearance only from its authenticated bot button inside the workshop topic', async () => {
  const token = '123:test-token', run = randomUUID(), data = `clear:${run}:4`;
  const secret = createHmac('sha256', token).update('konglodigital/printer-clearance/webhook-v1').digest('hex');
  const callback = { id: 'query', data, from: { is_bot: false }, message: { from: { id: 123 }, chat: { id: -100123 },
    message_id: 500, message_thread_id: 21, text: 'P2S ist fertig.', reply_markup: { inline_keyboard: [[{ callback_data: data }]] } } };
  let queued = 0, edits = 0;
  const route = compile('src/app/api/telegram/printer-clearance/route.ts', {
    '@/lib/printer-automation/telegram-control': {},
    'node:crypto': { createHmac, timingSafeEqual },
    '@/lib/printer-automation/print-monitor': { telegramConfig: async () => ({ token, chatId: '-100123', threadId: 21 }),
      printerTelegramKeyboard: () => ({ inline_keyboard: [[{ text: 'Konglodigital', url: 'https://digital.konglomerat.org/printers/automation' }]] }) },
    '@/lib/printer-automation/templates': { readLimitedBody: async body => Buffer.from(await new Response(body).arrayBuffer()) },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ rpc: async (method, args) => {
      assert.equal(method, 'request_printer_clearance_check'); assert.equal(args.p_run, run); assert.equal(args.p_revision, 4);
      return { data: ++queued === 1 };
    } }) },
  }, { Response, fetch: async (url, opts) => { edits++; assert.match(url, /editMessageText$/);
    const msg = JSON.parse(opts.body); assert.match(msg.text, /Abräumen bestätigt/);
    assert.equal(msg.reply_markup.inline_keyboard[0][0].text, 'Konglodigital'); return new Response(); } });
  const call = (q, header = secret) => route.POST(new Request('https://localhost/test', { method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': header }, body: JSON.stringify({ callback_query: q }) }));
  assert.equal((await call(callback, 'wrong')).status, 403);
  for (const patch of [{ chat: { id: 8 } }, { message_thread_id: 5 }, { from: { id: 1 } }, { reply_markup: {} }]) {
    await call({ ...callback, message: { ...callback.message, ...patch } });
  }
  assert.equal(queued, 0);
  assert.match((await (await call(callback)).json()).text, /Abräumen bestätigt/);
  assert.match((await (await call(callback)).json()).text, /Schon bestätigt/); assert.equal(edits, 1);
});

test('Telegram warning controls bind abort confirmation to the operator, message and original print', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'telegram-control-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'druckueberwachung');
  await fs.mkdir(dir);
  const alert = randomUUID(), commands = [], edits = [];
  const target = { name: 'P2S rechts', printerId: 'p2', jobKey: 'task:born-before-the-warning' };
  await fs.writeFile(path.join(dir, 'control-target-' + alert + '.json'), JSON.stringify(target));
  let reject = false;
  const { warningControl } = compile('src/lib/printer-automation/telegram-control.ts', {
    'node:crypto': { randomUUID, createHash }, 'node:fs/promises': { default: fs }, 'node:path': { default: path },
    './bridge': { controlPrint: async (...args) => { commands.push(args); if (reject) throw Error('job changed'); } },
    './print-monitor': { warningKeyboard: (name, id, stage, nonce) => ({ inline_keyboard: [], name, id, stage, nonce }) },
  }, { process: { env: { PRINTER_AUTOMATION_DATA_DIR: root, PRINTER_AUTOMATION_LIVE_ENABLED: 'true' } }, Response,
    fetch: async (url, opts) => {
      const method = url.split('/').pop();
      const body = JSON.parse(opts.body);
      if (method.startsWith('editMessage')) edits.push({ method, ...body });
      return Response.json({ ok: true, result: method === 'getChatAdministrators'
        ? [7, 8].map(id => ({ user: { id }, status: 'administrator' })) : true });
    } });
  const photo = { message_id: 33, caption: 'Möglicher Fehldruck' };
  const call = (action, id = alert, actor = 7, query = randomUUID(), msg = photo) => warningControl(
    { chatId: '-123', threadId: 10, token: 'test' }, 'pc:' + action + ':' + id, actor, query, msg);
  async function ask() {
    await call('ask');
    return edits.at(-1).reply_markup.nonce;
  }
  assert.match((await (await call('pause', alert, 22)).json()).text, /Gruppenadmins/);
  const first = await ask();
  assert.match((await (await call('yes', first, 8)).json()).text, /Nur die Person/);
  await call('yes', first, 7, 'different-message', { ...photo, message_id: 34 });
  await call('back', first);
  await call('yes', first);
  const expired = await ask();
  const file = path.join(dir, 'control-confirm-' + expired + '.json');
  const pending = JSON.parse(await fs.readFile(file));
  await fs.writeFile(file, JSON.stringify({ ...pending, expires: 0 }));
  assert.match((await (await call('yes', expired)).json()).text, /abgelaufen/);
  assert.equal(commands.length, 0);
  await call('pause', alert, 7, 'pause-once');
  await call('pause', alert, 7, 'pause-once');
  assert.equal(edits.at(-1).method, 'editMessageCaption');
  assert.match(edits.at(-1).caption, /Druck pausiert/);
  const confirm = await ask();
  await call('yes', confirm);
  await call('yes', confirm);
  assert.equal(edits.at(-1).reply_markup.stage, 'done');
  assert.deepEqual(commands, [['p2', target.jobKey, 'pause'], ['p2', target.jobKey, 'stop']]);
  reject = true;
  await call('pause', alert, 7, 'late-click', { message_id: 12, text: 'Warnung' });
  assert.equal(edits.at(-1).method, 'editMessageText');
  assert.match(edits.at(-1).text, /unbestätigt/);
});

test('A1 camera position needs fresh idle and either visible travel or clearance for this finished job', () => {
  const a = { ...automation, mode: 'armed', phase: 'watching', remaining_runs: 2, revision: 3, last_run_id: 'test',
    clearance_requested_at: iso(now - 900_000), clearance_check: 'checked:test:3' };
  const p = { ...printer, model: 'A1 mini', finishedJobName: 'konglo-test' };
  const v = { ...empty, state: 'uncertain', cameraView: 'limitedTravel' };
  const allowed = (series = {}, machine = {}, verdict = {}) => decisions.needsCameraPosition(
    { ...a, ...series }, { ...p, ...machine }, { ...v, ...verdict }, now);
  assert.equal(allowed(), true);
  assert.equal(allowed({ clearance_check: null }, {}, { cameraView: 'clearTravel' }), true);
  for (const change of [{ mode: 'observe' }, { series_paused: true }, { remaining_runs: 0 }, { revision: 4 },
    { clearance_requested_at: iso(now - 1_800_001) }, { clearance_check: null }]) assert.equal(allowed(change), false);
  for (const change of [{ finishedJobName: 'other' }, { model: 'A1' }, { status: 'printing' }, { status: 'paused' },
    { statusStale: true }]) assert.equal(allowed({}, change), false);
  for (const change of [{ state: 'occupied' }, { state: 'empty' }, { platePresent: false }, { personOrHandVisible: true },
    { cameraView: 'unsuitable' }]) assert.equal(allowed({}, {}, change), false);
});

test('fixed Telegram card survives restart and changes text and camera image on the same message', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'telegram-cards-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let photo = null; const requests = [];
  const mocks = { 'node:fs/promises': { default: fs }, 'node:path': { default: path }, 'node:crypto': { randomUUID, createHash },
    './decision': decisions, './local-state': { readLastPrinterPhoto: async () => photo }, '@/lib/supabase/admin': {} };
  const globals = { FormData, Blob, fetch: async (url, opts) => {
    requests.push([url.split('/').pop(), Object.fromEntries(opts.body)]);
    return Response.json({ ok: true, result: { message_id: 17 } });
  } };
  const load = () => compile('src/lib/printer-automation/telegram-status.ts', mocks, globals, '\nexport { updateCard };').updateCard;
  const cfg = { token: '1:secret', chatId: '-10010', threadId: 7, eventChatId: '-20' };
  const p = { ...printer, name: 'A1 mini', statusObservedAt: new Date().toISOString() };
  await Promise.all([load()(cfg,dir,p),load()(cfg,dir,p)]);
  await load()(cfg,dir,p);
  photo = { capturedAt: new Date().toISOString(), jpeg: 'YWJj', sha256: 'hash' };
  await load()(cfg,dir,p);
  await load()(cfg,dir,{...p, status: 'printing', progress: 5});
  assert.deepEqual(requests.map(r=>r[0]), ['sendMessage','editMessageMedia','editMessageCaption']);
  assert.ok(requests.every(r=>r[1].chat_id===cfg.chatId));
  assert.equal(requests[0][1].message_thread_id,'7');
  assert.equal(requests[0][1].disable_notification,'true');
  assert.ok(requests.slice(1).every(r=>r[1].message_id==='17'));
});

test('each clearance event goes to the opt-in group without a forum thread', async () => {
  let payload;
  const mod = compile('src/lib/printer-automation/print-monitor.ts', {
    'node:fs/promises': {}, 'node:path': {}, 'node:timers/promises': {}, 'node:crypto': {}, '@/lib/bambu-cloud': {},
    './native-detection': {}, '@/lib/openai': {}, './bridge': {}, './decision': decisions, './vision': {},
  }, { process: { env: { PRINTER_TELEGRAM_BOT_TOKEN: '1:token', PRINTER_TELEGRAM_CHAT_ID: '-1001',
      PRINTER_TELEGRAM_THREAD_ID: '7', PRINTER_TELEGRAM_EVENT_CHAT_ID: '-29' } },
    fetch: async (_, req) => { payload=JSON.parse(req.body); return Response.json({ok:true}); } });
  assert.equal(await mod.notifySeriesClearance('A1',2,randomUUID(),4),'sent');
  assert.equal(payload.chat_id,'-29'); assert.equal(payload.message_thread_id,undefined);
  assert.equal(payload.reply_markup.inline_keyboard[0][0].text,'Drucker geleert');
});

test('pinned guide follows replacement cards across ticks, partial fleets, retries and restarts', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'telegram-guide-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const cfg = { token: '1:secret', chatId: '-10010', threadId: 7 };
  const key = createHash('sha256').update(JSON.stringify(['1', cfg.chatId, cfg.threadId])).digest('hex');
  const file = path.join(dir, 'telegram-guide-' + key + '.json');
  const footer = [[{ text: 'Einzelmeldungen', url: 'https://t.me/+example' }]];
  await fs.writeFile(file, JSON.stringify({ messageId: 12, cards: {}, footer }));
  const mocks = { 'node:fs/promises': { default: fs }, 'node:path': { default: path }, 'node:crypto': { randomUUID, createHash },
    './decision': decisions, './local-state': { readLastPrinterPhoto: async () => null },
    '@/lib/supabase/admin': { createSupabaseAdminClient: () => ({ from: () => ({ select: () => ({ data: [] }) }) }) } };
  let nextId = 20;
  const guideEdits = [];
  let guideError;
  const run = printers => {
    const fetch = async (url, opts) => {
      switch (url.split('/').pop()) {
        case 'sendMessage': return Response.json({ ok: true, result: { message_id: nextId++ } });
        case 'editMessageText':
          assert.equal(opts.body.get('message_id'), '20');
          return Response.json({ ok: false, error_code: 400, description: 'Bad Request: message to edit not found' });
        case 'editMessageReplyMarkup':
          guideEdits.push(JSON.parse(opts.body));
          return Response.json(guideError || { ok: true });
        default: throw new Error('Unexpected Telegram call');
      }
    };
    return compile('src/lib/printer-automation/telegram-status.ts', mocks, { FormData, fetch }).syncTelegramCards(cfg, dir, printers, {});
  };
  const right = { ...printer, name: 'P2S rechts', statusObservedAt: new Date().toISOString() };
  const left = { ...right, id: 'p2', name: 'P2S links' };
  await run([right, left]);
  const changed = { ...right, status: 'printing', progress: 10 };
  await run([changed]); // Deleted card, no replacement confirmed yet.
  assert.equal(guideEdits.length, 1);
  guideError = { ok: false, error_code: 429, description: 'Too many requests' };
  await assert.rejects(run([changed]), /nicht bestätigt/);
  assert.equal(JSON.parse(await fs.readFile(file)).cards.p1.messageId, 20);
  guideError = { ok: false, error_code: 400, description: 'Bad Request: message is not modified' };
  await run([changed]); // Reconcile an edit Telegram already applied.
  assert.deepEqual(guideEdits[2], {
    chat_id: cfg.chatId, message_id: 12, reply_markup: { inline_keyboard: [
      [{ text: 'P2S links', url: 'https://t.me/c/10/7/21' }, { text: 'P2S rechts', url: 'https://t.me/c/10/7/22' }],
      ...footer,
    ] },
  });
  assert.equal(JSON.parse(await fs.readFile(file)).cards.p1.messageId, 22);
  await run([left, changed]);
  assert.equal(guideEdits.length, 3);
});
