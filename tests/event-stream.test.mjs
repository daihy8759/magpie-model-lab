import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { Annotations } from '../lib/annotations.mjs';
import { EventClient, eventFrame } from '../lib/event-stream.mjs';
import { fakeGateway, startTestServer, temporary, waitFor } from './helpers.mjs';

class SlowResponse extends EventEmitter {
  frames = [];
  accepting = false;
  writableLength = 2 * 1024 * 1024;
  write(wire) { this.frames.push(wire); return this.accepting; }
  end(wire) { this.writableEnded = true; if (wire) this.frames.push(wire); this.emit('close'); }
  destroy() { this.destroyed = true; this.emit('close'); }
  unblock() { this.accepting = true; this.emit('drain'); }
}

const kinds = response => response.frames.map(wire => wire.match(/^event: (.+)/)[1]);

test('a slow SSE consumer prioritizes heartbeat and terminal frames and coalesces live data', () => {
  const slow = new SlowResponse(), fast = new SlowResponse(); fast.accepting = true;
  const slowClient = new EventClient(slow, () => {}), fastClient = new EventClient(fast, () => {});
  const hello = eventFrame('hello', {});
  slowClient.send(hello); fastClient.send(hello);
  for (let count = 0; count < 2000; count++) {
    const frame = eventFrame('delta', { count });
    slowClient.send(frame, { key: 'delta:one' }); fastClient.send(frame, { key: 'delta:one' });
  }
  slowClient.send(eventFrame('heartbeat', {}), { heartbeat: true });
  slowClient.send(eventFrame('run', { run: { status: 'completed' } }));
  assert.deepEqual(kinds(slow), ['hello']);
  assert.equal(fast.frames.length, 2001);
  assert.equal(slow.destroyed, undefined);
  slow.unblock();
  assert.deepEqual(kinds(slow), ['hello', 'heartbeat', 'run', 'delta']);
  assert.match(slow.frames.at(-1), /"count":1999/);
});

test('SSE overflow requests a resync after drain and stalled clients close with diagnostics', async t => {
  let now = 0, cleaned = 0;
  const response = new SlowResponse(), client = new EventClient(response, () => cleaned++, () => now);
  client.send(eventFrame('hello', {}));
  for (let count = 0; count < 400; count++) client.send(eventFrame('annotation', { count, note: '片'.repeat(1000) }));
  assert.ok(client.bytes <= 512 * 1024);
  const heartbeat = eventFrame('heartbeat', {});
  client.send(heartbeat, { heartbeat: true });
  response.unblock();
  assert.deepEqual(kinds(response), ['hello', 'heartbeat', 'resync']);
  assert.equal(cleaned, 0);

  response.accepting = false;
  client.send(eventFrame('run', {}));
  now = 59000; client.send(heartbeat, { heartbeat: true });
  assert.equal(response.writableEnded, undefined);
  const warn = t.mock.method(console, 'warn', () => {});
  now = 60000; client.send(heartbeat, { heartbeat: true });
  await client.closed;
  assert.equal(response.writableEnded, true);
  assert.equal(cleaned, 1);
  assert.match(warn.mock.calls[0].arguments[0], /stalled; queued=\d+ queuedBytes=\d+ writableBytes=2097152 connectedMs=60000/);
});

test('shutdown bypasses a backed-up queue and response errors remove clients', async () => {
  let cleaned = 0;
  const responses = [new SlowResponse(), new SlowResponse()];
  const clients = responses.map(response => new EventClient(response, () => cleaned++));
  clients[0].send(eventFrame('hello', {}));
  clients[0].send(eventFrame('delta', {}), { key: 'delta:one' });
  await clients[0].end(eventFrame('shutdown', { reason: 'restart' }));
  responses[1].emit('error', new Error('connection closed'));
  await clients[1].closed;
  assert.deepEqual(kinds(responses[0]), ['hello', 'shutdown']);
  assert.equal(cleaned, 2);
});

async function auth(service) {
  const html = await (await fetch(service.url)).text();
  return { 'x-pelican-token': html.match(/name="pelican-token" content="([^"]+)"/)[1], 'content-type': 'application/json', origin: 'null' };
}

async function stream(service, headers, cursor) {
  const abort = new AbortController();
  const path = cursor === undefined ? 'api/events' : `api/events?cursor=${cursor}`;
  const response = await fetch(service.url + path, { headers, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]) });
  assert.equal(response.status, 200);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '';
  return { abort: () => abort.abort(), async next() {
    while (!buffer.includes('\n\n')) {
      const { done, value } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
    const end = buffer.indexOf('\n\n');
    const [, type, data] = /^event: (.*)\ndata: (.*)$/.exec(buffer.slice(0, end));
    buffer = buffer.slice(end + 2);
    return { type, value: JSON.parse(data) };
  } };
}

test('SSE cursor replays missed changes across tabs without full history or notes, with authenticated snapshot fallback', async t => {
  const dataDir = await temporary(t), gateway = await fakeGateway(t);
  const service = await startTestServer({ port: 0, dataDir, gatewayUrl: gateway.url }); t.after(() => service.close());
  const headers = await auth(service);
  const api = async (path, body) => {
    const response = await fetch(service.url + path, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
    assert.ok(response.ok, `${path}: ${response.status}`);
    return response.json();
  };
  const prompt = '历史提示词'.repeat(2000);
  const { runs: [added] } = await api('api/runs', { models: [{ id: 'fixture/one' }], prompt });
  await waitFor(async () => (await api(`api/runs/${added.id}`)).status === 'completed');
  await api('api/runs/annotations', { runId: added.id, expectedRevision: 0, note: 'first note' });
  const boot = await api('api/bootstrap');
  assert.equal(boot.runs[0].prompt, undefined);
  assert.equal(boot.runs[0].content, undefined);
  assert.equal(boot.annotations.byRunId[added.id].note, 'first note');
  assert.equal((await api(`api/runs/${added.id}`)).prompt, prompt);
  const tab = await stream(service, headers, boot.cursor); t.after(tab.abort);
  assert.deepEqual(await tab.next(), { type: 'hello', value: { cursor: boot.cursor, changes: [], activeRuns: [] } });

  await api('api/runs/annotations', { runId: added.id, expectedRevision: 1, note: 'second note' });
  const live = await tab.next();
  assert.equal(live.type, 'annotation');
  const reconnect = await stream(service, headers, boot.cursor); t.after(reconnect.abort);
  assert.deepEqual(await reconnect.next(), { type: 'hello', value: { cursor: boot.cursor + 1, changes: [live.value], activeRuns: [] } });

  const old = await stream(service, headers, boot.cursor + 10); t.after(old.abort);
  assert.deepEqual(await old.next(), { type: 'hello', value: { snapshot: true } });
  const { type, value } = await old.next();
  assert.equal(type, 'snapshot');
  assert.equal(value.runs[0].id, added.id);
  assert.equal(value.annotations.byRunId[added.id].note, 'second note');
  assert.equal(value.cursor, live.value.cursor);
});

test('SSE sends shutdown before EOF and a new service only accepts its own token', async t => {
  const dataDir = await temporary(t), gateway = await fakeGateway(t);
  const options = { port: 0, dataDir, gatewayUrl: gateway.url };
  const service = await startTestServer(options); t.after(() => service.close());
  const headers = await auth(service);
  const tabs = await Promise.all([stream(service, headers, 0), stream(service, headers, 0)]);
  await Promise.all(tabs.map(async tab => assert.equal((await tab.next()).type, 'hello')));
  const stopping = service.close('restart');
  await Promise.all(tabs.map(async tab => {
    assert.deepEqual(await tab.next(), { type: 'shutdown', value: { reason: 'restart' } });
    assert.equal(await tab.next(), null);
  }));
  await stopping;
  const nextService = await startTestServer({ ...options, port: service.port }); t.after(() => nextService.close());
  const denied = await fetch(nextService.url + 'api/events', { headers });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).reload, true);
  const renewed = await stream(nextService, await auth(nextService), 0); t.after(renewed.abort);
  assert.equal((await renewed.next()).type, 'hello');
});

test('SSE snapshot construction failures are returned as HTTP errors before SSE headers', async t => {
  const dataDir = await temporary(t), gateway = await fakeGateway(t);
  const service = await startTestServer({ port: 0, dataDir, gatewayUrl: gateway.url }); t.after(() => service.close());
  const headers = await auth(service);
  t.mock.method(Annotations.prototype, 'projection', () => { throw new Error('fixture annotation failure'); });
  const response = await fetch(service.url + 'api/events', { headers });
  assert.equal(response.status, 500);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.match((await response.json()).error, /fixture annotation failure/);
});
