import assert from 'node:assert/strict';
import test from 'node:test';
import { waitFor } from './helpers.mjs';
import { uiHarness } from './ui-harness.mjs';

const boot = { models: [], runs: [], defaultPrompt: 'test', cursor: 0 };
const notice = ui => ui.elements.get('notice').textContent;
const online = ui => ui.elements.get('connection').className.split(/\s+/).includes('online');
const readTimer = ui => waitFor(() => [...ui.timerDelays.entries()].find(([, delay]) => delay >= 1000));
const hello = (ui, cursor = 0) => ui.event('hello', { cursor, changes: [], activeRuns: [] });

test('planned shutdown remains visible across EOF, backoff grows, and returning to the page reconnects immediately', async () => {
  let attempts = 0, available = true;
  const ui = await uiHarness({ bootstrap: boot, openEvents: (_path, _options, open) => {
    attempts++;
    return available ? open() : Response.json({}, { status: 503 });
  } });
  await waitFor(() => online(ui)); hello(ui);
  ui.event('shutdown', { reason: 'restart' }); ui.closeStream(); available = false;
  const [first, initialDelay] = await readTimer(ui);
  assert.match(notice(ui), /服务正在重启/);
  assert.equal(online(ui), false);
  assert.ok(initialDelay >= 1500 && initialDelay <= 2100);
  ui.runTimer(first);
  const [, secondDelay] = await readTimer(ui);
  assert.ok(secondDelay >= 3000 && secondDelay <= 4200);
  assert.match(notice(ui), /服务正在重启/);

  ui.setHidden(true);
  assert.ok((await readTimer(ui))[1] >= 10000);
  available = true;
  ui.setHidden(false);
  await waitFor(() => attempts === 3);
  hello(ui); await waitFor(() => online(ui));
  assert.equal(notice(ui), '');
  ui.closeStream();
  const [, resetDelay] = await readTimer(ui);
  assert.ok(resetDelay >= 1500 && resetDelay <= 2100);
  assert.match(notice(ui), /实时连接已断开/);
});

test('a shutdown that never reconnects stops claiming a planned restart', async () => {
  let clock = 1_000_000, attempts = 0;
  const ui = await uiHarness({ bootstrap: boot, now: () => clock, openEvents: (_path, _options, open) => {
    attempts++;
    return attempts === 1 ? open() : Response.json({}, { status: 503 });
  } });
  await waitFor(() => online(ui)); hello(ui);
  ui.event('shutdown', { reason: 'shutdown' }); ui.closeStream();
  ui.runTimer((await readTimer(ui))[0]);
  await waitFor(() => /服务正在关闭/.test(notice(ui)));

  clock += 20000; ui.runTimer((await readTimer(ui))[0]);
  await waitFor(() => /服务正在关闭/.test(notice(ui)));

  clock += 30000; ui.runTimer((await readTimer(ui))[0]);
  await waitFor(() => /Model Lab 插件已启用/.test(notice(ui)));
  assert.equal(online(ui), false);
});

test('a blocked 403 navigation releases its guard and retries SSE again', async () => {
  const navigations = [], paths = [];
  const ui = await uiHarness({ bootstrap: boot, search: '?theme=dark&view=history',
    navigate: url => { navigations.push(url); throw new Error('navigation blocked'); },
    openEvents: (path, _options, open) => {
      paths.push(path);
      return paths.length <= 2 ? Response.json({ reload: true }, { status: 403 }) : open();
    } });
  for (let attempt = 1; attempt <= 2; attempt++) {
    await waitFor(() => navigations.length === attempt);
    const reload = [...ui.timerDelays.entries()].find(([, delay]) => delay === 5000);
    assert.ok(reload);
    ui.runTimer(reload[0]);
    const [retry] = await readTimer(ui); ui.runTimer(retry);
  }
  await waitFor(() => online(ui));
  assert.equal(paths.length, 3);
  assert.ok(paths.every(path => path === 'api/events?cursor=0'));
  const location = new URL(navigations[0], 'http://localhost/');
  assert.equal(location.searchParams.get('theme'), 'dark');
  assert.equal(location.searchParams.get('view'), 'history');
  assert.equal(notice(ui), '');
});

test('hidden pages keep reading heartbeats and the visible-page watchdog aborts a half-open stream', async () => {
  let clock = 0;
  const connections = [];
  const ui = await uiHarness({ bootstrap: boot, now: () => clock, openEvents: (path, { signal }, open) => {
    connections.push({ path, signal }); return open();
  } });
  await waitFor(() => online(ui)); hello(ui);
  ui.setHidden(true);
  clock = 40000; ui.event('heartbeat', {});
  await new Promise(resolve => setImmediate(resolve));
  clock = 50000; ui.setHidden(false); ui.tickIntervals();
  assert.equal(connections.length, 1);
  assert.equal(connections[0].signal.aborted, false);
  ui.setHidden(true);
  clock = 85001; ui.setHidden(false);
  await waitFor(() => connections.length === 2);
  assert.equal(connections[0].signal.aborted, true);
  assert.match(connections[0].signal.reason.message, /心跳超时/);
  assert.equal(connections[1].path, 'api/events?cursor=0');
  ui.event('resync', {});
  await waitFor(() => connections.length === 3);
  assert.equal(connections[1].signal.aborted, true);
  assert.match(connections[1].signal.reason.message, /同步实时数据/);
});

test('malformed events are isolated and hello coalesces history updates without rerendering an unchanged snapshot', async () => {
  const run = { id: 'one', batchId: 'one', kind: 'candy', status: 'completed', model: 'fixture/one', createdAt: '2026-12-05T00:00:00Z' };
  const errors = [];
  const ui = await uiHarness({ bootstrap: { ...boot, runs: [run], notesAvailable: true }, detail: () => run, logError: (...args) => errors.push(args) });
  await waitFor(() => online(ui));
  const row = ui.descendants(ui.elements.get('history-list'), 'button').find(button => button.className === 'history-row');
  const initialWrites = row.attributeWrites['aria-expanded'];
  ui.rawEvent('event: run\nda');
  ui.rawEvent('ta: {invalid json\n\n');
  ui.event('run', null);
  ui.event('gif-progress', null);
  ui.event('hello', { cursor: 0, runs: [run], annotations: { revision: 0, scopeRunIds: [run.id], byRunId: {} } });
  ui.event('schedule-error', { error: 'following event reached the UI' });
  await waitFor(() => notice(ui) === 'following event reached the UI');
  assert.equal(errors.length, 1);
  assert.equal(row.attributeWrites['aria-expanded'], initialWrites);
  assert.equal(online(ui), true);

  ui.event('hello', { cursor: 3, changes: [
    { type: 'run', run: { ...run, id: 'two', batchId: 'two' } },
    { type: 'annotation', revision: 1, runId: 'two', runRevision: 1, annotation: { note: 'searchable remote note' } },
    { type: 'run', run: { ...run, id: 'three', batchId: 'three' } },
  ] });
  await waitFor(() => ui.elements.get('history-count').textContent === '3 批');
  assert.equal(row.attributeWrites['aria-expanded'], initialWrites + 1);
  const search = ui.elements.get('history-search'); search.value = 'searchable remote'; await search.fire('input');
  assert.deepEqual(ui.descendants(ui.elements.get('history-list')).filter(element => element.className === 'history-item').map(element => element.dataset.batchId), ['two']);
});

test('an open detail fetches missing text after SSE has coalesced intermediate chunks', async () => {
  const run = { id: 'one', batchId: 'one', kind: 'candy', status: 'running', model: 'fixture/one', createdAt: '2026-12-05T00:00:00Z' };
  let body = 'AA', reads = 0;
  const ui = await uiHarness({ bootstrap: { ...boot, runs: [run], candyAvailable: true }, detail: () => { reads++; return { ...run, content: body }; } });
  const detail = await waitFor(() => ui.descendants(ui.elements.get('candy-results'), 'button').find(button => button.textContent === '查看详情'));
  await detail.fire('click');
  const showsText = expected => ui.descendants(ui.elements.get('drawer-content')).some(element => element.textContent === expected);
  await waitFor(() => showsText('AA'));
  const initialReads = reads;
  body = 'AABBCZ';
  ui.event('delta', { id: run.id, content: 'Z', contentChars: 6 });
  await waitFor(() => showsText(body));
  assert.equal(reads, initialReads + 1);
  ui.event('delta', { id: run.id, content: 'Z', contentChars: 6 });
  ui.event('delta', { id: run.id, content: '!', contentChars: 7 });
  await new Promise(resolve => setImmediate(resolve));
  ui.flushFrames();
  assert.equal(showsText('AABBCZ!'), true);
  assert.equal(online(ui), true);
});

test('large SSE replay yields before applying a single history render', async () => {
  const ui = await uiHarness({ bootstrap: boot });
  await waitFor(() => online(ui));
  const changes = Array.from({ length: 130 }, (_, index) => ({ type: 'run', run: {
    id: String(index), batchId: String(index), kind: 'candy', status: 'completed', model: 'fixture/one', createdAt: '2026-12-05T00:00:00Z',
  } }));
  ui.event('hello', { cursor: changes.length, changes });
  const [resume] = await waitFor(() => [...ui.timerDelays.entries()].find(([, delay]) => delay === 0));
  assert.equal(ui.elements.get('history-count').textContent, '0 批');
  ui.runTimer(resume);
  await waitFor(() => ui.elements.get('history-count').textContent === '130 批');
});
