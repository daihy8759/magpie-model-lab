import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { RunStore } from "../lib/store.mjs";
import { Runner } from "../lib/runner.mjs";
import { Annotations } from "../lib/annotations.mjs";
import { startTestServer as startServer, temporary, waitFor, FIXTURE_HTML } from "./helpers.mjs";
import { fingerprintGateway, referenceFixture } from "./fingerprint-helpers.mjs";

async function setup(t, options = {}) {
  const dir = await temporary(t), upstream = await fingerprintGateway(t, { bank: referenceFixture("http-snapshot", true), ...options });
  const service = await startServer({ port: 0, dataDir: dir, gatewayUrl: upstream.url, bankSource: upstream.url + "/data/" }); t.after(() => service.close());
  const page = await (await fetch(service.url)).text(); const token = page.match(/name="pelican-token" content="([a-f0-9]+)"/)[1];
  const headers = { "x-pelican-token": token, "content-type": "application/json", origin: "null" };
  const api = (path, options = {}) => fetch(service.url + "api/" + path, { ...options, headers: { ...headers, ...options.headers } });
  return { service, upstream, api, headers };
}
const request = { kind: "fingerprint", models: [{ id: "fixture/chat", effort: "low" }], maxTokens: 32000, concurrency: 2 };

test("fingerprint APIs require the page token and bootstrap does not download the reference bank", async t => {
  const { service, upstream, api } = await setup(t);
  const boot = await (await api("bootstrap")).json(); assert.equal(boot.fingerprintAvailable, true); assert.equal(boot.bankStatus.state, "missing");
  assert.equal(upstream.seen.downloads.length, 0);
  assert.equal((await fetch(service.url + "api/fingerprint/bank/refresh", { method: "POST" })).status, 403);
  assert.equal((await api("fingerprint/bank/refresh", { method: "POST", headers: { origin: "https://foreign.example" } })).status, 403);
  assert.equal((await api("fingerprint/bank/refresh", { method: "POST" })).status, 200);
  assert.equal((await (await api("fingerprint/bank")).json()).state, "ready"); assert.equal(upstream.seen.downloads.length, 2); assert.equal(upstream.seen.requests.length, 0);
  const accounts = await (await api("fingerprint/accounts")).json(); assert.deepEqual(accounts.accounts, [{ provider: "fixture", id: "北冥", name: "主账号", enabled: null, available: null }]);
});

test("fingerprint batch export preserves raw evidence and history cleanup removes samples but keeps the bank", async t => {
  const { service, upstream, api } = await setup(t);
  const created = await api("runs", { method: "POST", body: JSON.stringify(request) }); assert.equal(created.status, 201);
  const { runs } = await created.json();
  const detail = await waitFor(async () => { const run = await (await api("runs/" + runs[0].id)).json(); return run.status === "completed" && run; });
  assert.equal(detail.previewUrl, ""); assert.equal(detail.analysis.prediction, "reference/a");
  assert.equal((await fetch(service.url + `api/batches/${detail.batchId}/export`)).status, 403);
  const response = await api(`batches/${detail.batchId}/export`); assert.equal(response.status, 200);
  const exported = await response.json(); assert.equal(exported.kind, "fingerprint"); assert.equal(exported.runs[0].samples.length, 3);
  assert.equal(exported.runs[0].samples[0].raw_text, detail.samples[0].raw_text); assert.equal(exported.runs[0].previewKey, undefined);
  assert.equal((await api(`runs/${detail.id}/open`, { method: "POST" })).status, 400, "Fingerprint evidence is not an HTML preview");
  assert.equal(upstream.seen.requests.length, 3, "Export must not sample again");
  const cleaned = await api("runs/cleanup", { method: "POST", body: JSON.stringify({ mode: "batch", batchId: detail.batchId }) });
  assert.deepEqual((await cleaned.json()).removed, [detail.id]);
  await assert.rejects(() => readFile(detail.files.samples), { code: "ENOENT" });
  assert.equal((await (await api("fingerprint/bank")).json()).meta.sha256, detail.bank.sha256);
});

test("retrying a failed manual refresh checks the latest manifest before downloading again", async t => {
  const bank = referenceFixture("2026-11-26T00:00:00Z", true), { api } = await setup(t, { bank });
  assert.equal((await api("fingerprint/bank/refresh", { method: "POST" })).status, 200);
  Object.assign(bank, referenceFixture("2026-11-27T00:00:00Z", true));
  assert.equal((await api("fingerprint/bank/check", { method: "POST" })).status, 200);
  Object.assign(bank, referenceFixture("2026-11-28T00:00:00Z", true));
  assert.equal((await api("fingerprint/bank/refresh", { method: "POST" })).status, 502);
  const retry = await api("fingerprint/bank/refresh", { method: "POST" }); assert.equal(retry.status, 200);
  assert.equal((await retry.json()).meta.builtAt, "2026-11-28T00:00:00Z");
});

test("authenticated batch cancellation stops all scheduled fingerprint calls as one operation", async t => {
  const { service, upstream, api } = await setup(t, { handler: ({ res, chunk }) => {
    res.writeHead(200, { "content-type": "text/event-stream" }); chunk({ choices: [{ delta: { content: "1, 300, " } }] });
  } });
  const { runs } = await (await api("runs", { method: "POST", body: JSON.stringify({ ...request, models: ["chat", "responses", "messages"].map(name => ({ id: "fixture/" + name })) }) })).json();
  await waitFor(() => upstream.seen.requests.length === 2);
  const route = `api/batches/${runs[0].batchId}/cancel`; assert.equal((await fetch(service.url + route, { method: "POST" })).status, 403);
  const cancelled = await api(`batches/${runs[0].batchId}/cancel`, { method: "POST" }); assert.equal(cancelled.status, 200);
  const body = await cancelled.json(); assert.ok(body.runs.every(run => run.status === "cancelled")); assert.equal(upstream.seen.requests.length, 2);
});

test("single-record cleanup deletes only the selected fingerprint run and its files", async t => {
  const { api } = await setup(t);
  const created = await api("runs", { method: "POST", body: JSON.stringify({ ...request, models: [
    { id: "fixture/chat", effort: "low" }, { id: "fixture/responses", effort: "low" },
  ] }) });
  assert.equal(created.status, 201);
  const { runs } = await created.json();
  assert.equal(runs.length, 2);
  assert.equal(runs[0].batchId, runs[1].batchId);
  const details = await waitFor(async () => {
    const values = await Promise.all(runs.map(async run => (await api("runs/" + run.id)).json()));
    return values.every(run => run.status === "completed") && values;
  });
  const [target, kept] = details;
  assert.ok(await readFile(target.files.samples));
  assert.ok(await readFile(kept.files.samples));
  const response = await api("runs/cleanup", { method: "POST", body: JSON.stringify({ mode: "run", runId: target.id }) });
  assert.equal(response.status, 200);
  const outcome = await response.json();
  assert.deepEqual(outcome, { removed: [target.id], skippedActive: 0, skippedProtected: 0, errors: [] });
  await assert.rejects(() => readFile(target.files.samples), { code: "ENOENT" });
  assert.equal((await api("runs/" + target.id)).status, 404);
  const keptResponse = await api("runs/" + kept.id);
  assert.equal(keptResponse.status, 200);
  assert.equal((await keptResponse.json()).status, "completed");
  assert.ok(await readFile(kept.files.samples));
});

test("single-record cleanup validates the run ID and rejects unknown records", async t => {
  const { api } = await setup(t);
  for (const body of [{}, { mode: "run" }, { mode: "run", runId: "" }, { mode: "run", runId: "../escape" }, { mode: "run", runId: 7 }]) {
    const response = await api("runs/cleanup", { method: "POST", body: JSON.stringify(body) });
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  const missing = await api("runs/cleanup", { method: "POST", body: JSON.stringify({ mode: "run", runId: randomUUID() }) });
  assert.equal(missing.status, 404);
  assert.match((await missing.json()).error, /没有找到/);
});

test("single-record cleanup refuses active fingerprint runs", async t => {
  const { api, upstream } = await setup(t, { handler: ({ res, chunk }) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    chunk({ choices: [{ delta: { content: "1, 300, " } }] });
  } });
  const { runs } = await (await api("runs", { method: "POST", body: JSON.stringify(request) })).json();
  await waitFor(async () => {
    const run = await (await api("runs/" + runs[0].id)).json();
    return run.status === "running" && upstream.seen.requests.length >= 1;
  });
  const response = await api("runs/cleanup", { method: "POST", body: JSON.stringify({ mode: "run", runId: runs[0].id }) });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /进行中/);
  assert.equal((await api("runs/" + runs[0].id)).status, 200);
  const cancelled = await api(`batches/${runs[0].batchId}/cancel`, { method: "POST" });
  assert.equal(cancelled.status, 200);
});

test("single-record cleanup honors record protection until it is removed", async t => {
  const { api } = await setup(t);
  const { runs } = await (await api("runs", { method: "POST", body: JSON.stringify(request) })).json();
  const detail = await waitFor(async () => {
    const run = await (await api("runs/" + runs[0].id)).json();
    return run.status === "completed" && run;
  });
  const protectedResponse = await api("runs/annotations", { method: "POST", body: JSON.stringify({ runId: detail.id, expectedRevision: 0, protected: true }) });
  assert.equal(protectedResponse.status, 200);
  const annotation = await protectedResponse.json();
  assert.equal(annotation.annotation.protected, true);
  const skipped = await api("runs/cleanup", { method: "POST", body: JSON.stringify({ mode: "run", runId: detail.id }) });
  assert.equal(skipped.status, 200);
  assert.deepEqual(await skipped.json(), { removed: [], skippedActive: 0, skippedProtected: 1, errors: [] });
  assert.ok(await readFile(detail.files.samples));
  assert.equal((await api("runs/" + detail.id)).status, 200);
  const unprotected = await api("runs/annotations", { method: "POST", body: JSON.stringify({ runId: detail.id, expectedRevision: annotation.revision, protected: false }) });
  assert.equal(unprotected.status, 200);
  const removed = await api("runs/cleanup", { method: "POST", body: JSON.stringify({ mode: "run", runId: detail.id }) });
  assert.equal(removed.status, 200);
  assert.deepEqual((await removed.json()).removed, [detail.id]);
  await assert.rejects(() => readFile(detail.files.samples), { code: "ENOENT" });
});

test("runner single-record cleanup supports every result kind and honors lifecycle and protection", async t => {
  const dir = await temporary(t), store = new RunStore(dir), annotations = new Annotations(dir);
  await store.init(); await annotations.init();
  const batchId = randomUUID(), time = "2026-11-13T00:00:00Z";
  const sample = { state: "complete", text: "1, 2", raw_text: "1, 2" };
  const record = (id, kind) => ({ id, batchId, kind, model: "fixture/one", modelName: "Fixture", status: "completed",
    createdAt: time, finishedAt: time, content: kind === "fingerprint" ? FIXTURE_HTML : "最终答案：21", html: kind === "pelican" ? FIXTURE_HTML : "", reasoning: kind === "candy" ? "reasoning" : "",
    ...(kind === "fingerprint" ? { samples: [sample, sample, sample], challenges: [{}, {}, {}] } : {}),
    ...(kind === "candy" ? { candy: { version: "shape-choice-v1", expected: 21, answer: 21, verdict: "match" } } : {}) });
  const pairs = [["pelican", randomUUID(), randomUUID()], ["candy", randomUUID(), randomUUID()], ["fingerprint", randomUUID(), randomUUID()]];
  for (const [kind, target, kept] of pairs) { await store.save(record(target, kind)); await store.save(record(kept, kind)); }
  const runner = new Runner({ store, gateway: {}, annotations });
  t.after(async () => { await runner.close(); await annotations.close(); });
  const events = [], removed = [];
  runner.subscribe(event => events.push(event));
  for (const [kind, target, kept] of pairs) {
    assert.ok(await readFile(join(dir, target, "response.txt")));
    const outcome = await runner.cleanup({ mode: "run", runId: target });
    assert.deepEqual(outcome, { removed: [target], skippedActive: 0, skippedProtected: 0, errors: [] }, kind);
    assert.equal(runner.get(target), null);
    assert.equal(runner.get(kept).kind, kind);
    await assert.rejects(() => readFile(join(dir, target, "response.txt")), { code: "ENOENT" });
    assert.ok(await readFile(join(dir, kept, "response.txt")));
    removed.push(target);
  }
  assert.deepEqual(events.filter(event => event.type === "removed"), removed.map(id => ({ type: "removed", ids: [id] })));
  for (const body of [{}, { mode: "run" }, { mode: "run", runId: "" }, { mode: "run", runId: "../escape" }, { mode: "run", runId: 7 }]) {
    await assert.rejects(() => runner.cleanup(body), error => error.status === 400, JSON.stringify(body));
  }
  await assert.rejects(() => runner.cleanup({ mode: "run", runId: randomUUID() }), error => error.status === 404);
  const [pelican, candy, fingerprint] = pairs.map(([, , kept]) => kept);
  runner.runs.get(pelican).status = "queued";
  await assert.rejects(() => runner.cleanup({ mode: "run", runId: pelican }), error => error.status === 409);
  runner.runs.get(pelican).status = "completed";
  runner.active.set(candy, { abort: new AbortController(), promise: Promise.resolve() });
  await assert.rejects(() => runner.cleanup({ mode: "run", runId: candy }), error => error.status === 409);
  runner.active.delete(candy);
  const protectedResult = await runner.annotate({ runId: fingerprint, expectedRevision: 0, protected: true });
  assert.equal(protectedResult.annotation.protected, true);
  assert.deepEqual(await runner.cleanup({ mode: "run", runId: fingerprint }), { removed: [], skippedActive: 0, skippedProtected: 1, errors: [] });
  assert.ok(runner.get(fingerprint));
  assert.ok(await readFile(join(dir, fingerprint, "response.txt")));
  const unprotected = await runner.annotate({ runId: fingerprint, expectedRevision: protectedResult.revision, protected: false });
  assert.equal(unprotected.annotation, null);
  assert.deepEqual((await runner.cleanup({ mode: "run", runId: fingerprint })).removed, [fingerprint]);
  await assert.rejects(() => readFile(join(dir, fingerprint, "response.txt")), { code: "ENOENT" });
  assert.deepEqual(events.filter(event => event.type === "removed"), [...removed, fingerprint].map(id => ({ type: "removed", ids: [id] })));
});
