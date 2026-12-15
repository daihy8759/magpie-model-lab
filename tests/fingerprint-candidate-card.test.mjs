import test from "node:test";
import assert from "node:assert/strict";
import { uiHarness } from "./ui-harness.mjs";
import { waitFor } from "./helpers.mjs";

const candidateId = "b4110b18-37f3-42e0-8244-96c073312361";
const model = { id: "fixture/chat", name: "A very long model name · Fixture", provider: "fixture", providerName: "Fixture", efforts: ["low"] };

function record(overrides = {}) {
  return {
    id: candidateId, batchId: candidateId, kind: "fingerprint", model: model.id, modelName: model.name, provider: model.provider, providerName: model.providerName,
    status: "completed", createdAt: "2026-12-15T01:00:00Z", revision: 5,
    fingerprint: { completed: 3, valid: 3, samples: [0, 1, 2].map(() => ({ state: "complete", count: 300, expectedCount: 300 })),
      prediction: "Reference A", family: "Family A", probability: .8, decision: "scored", verified: false },
    ...overrides,
  };
}

const boot = runs => ({ version: "0.2.0", models: [model], runs, defaultPrompt: "fingerprint prompt", dataDir: "fixture-dir",
  batchCleanup: true, batchExport: true, batchCancel: true, fingerprintAvailable: true,
  bankStatus: { state: "missing", meta: null }, retentionDays: 7 });
const cardFor = (ui, container, id = candidateId) => ui.descendants(ui.elements.get(container), "article").find(card => card.dataset.runId === id);
const part = (ui, card, className) => ui.descendants(card).find(item => item.className === className);
const noteTitle = "最接近的参考库候选与本次受测模型名称不同；这只是名称差异，候选仅供参考库比较，不代表身份鉴定。";

test("fingerprint cards mark a different reference candidate and clear the mark for equivalent names", async () => {
  let revision = 5;
  const ui = await uiHarness({ bootstrap: boot([record()]), detail: () => record({ samples: [], analysis: null }), search: "?mode=fingerprint" });
  const card = await waitFor(() => cardFor(ui, "fingerprint-results"));
  const note = part(ui, card, "fingerprint-candidate-note"), prediction = part(ui, card, "fingerprint-prediction");
  assert.equal(card.dataset.candidateMatch, "different");
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, "参考库候选 · 名称不同");
  assert.equal(note.title, noteTitle);
  assert.match(note.getAttribute("aria-label"), /不代表身份鉴定/);
  assert.equal(prediction.dataset.tone, "warning");
  assert.equal(prediction.textContent, "Reference A");
  assert.equal(prediction.title, "Reference A", "Long candidate names must remain available in the title");

  const update = async (fingerprint, expected, rest = {}) => {
    ui.event("run", { run: record({ revision: ++revision, fingerprint: { ...record().fingerprint, ...fingerprint }, ...rest }) });
    await waitFor(() => cardFor(ui, "fingerprint-results")?.dataset.candidateMatch === expected);
  };

  await update({ prediction: "a-very long_model.name" }, "same");
  assert.equal(note.hidden, true);
  assert.equal(prediction.dataset.tone, "muted");

  await update({ prediction: "fixture/chat" }, "same");
  assert.equal(note.hidden, true, "An ID prefix difference alone must not be reported");

  await update({ prediction: "A Very Long Model Name · FIXTURE" }, "same");
  assert.equal(note.hidden, true, "A vendor suffix difference alone must not be reported");

  await update({ prediction: "A very long model name 2" }, "different");
  assert.equal(note.hidden, false, "A real version suffix difference must stay visible");

  await update({ prediction: "" }, "unknown");
  assert.equal(note.hidden, true, "No candidate must not be marked as different");

  await update({ prediction: "Reference A" }, "unknown", { model: "", modelName: "" });
  assert.equal(note.hidden, true, "Missing comparable model names must not be marked as different");

  await update({ prediction: "Reference A" }, "different", { model: model.id, modelName: model.name });
  assert.equal(note.hidden, false, "The mark must return when a comparable model name returns");
});

test("running and queued fingerprint cards never mark a candidate difference", async () => {
  for (const status of ["running", "queued"]) {
    const ui = await uiHarness({ bootstrap: boot([record({ status, revision: 0 })]), detail: () => record({ status }), search: "?mode=fingerprint" });
    const card = await waitFor(() => cardFor(ui, "fingerprint-results"));
    const note = part(ui, card, "fingerprint-candidate-note");
    assert.equal(card.dataset.candidateMatch, "unknown", status);
    assert.equal(note.hidden, true, status);
  }
});

test("history fingerprint cards update the candidate difference mark on live events", async () => {
  let revision = 5;
  const ui = await uiHarness({ bootstrap: boot([record()]), detail: () => record({ samples: [], analysis: null }),
    search: `?view=history&history=${candidateId}` });
  const card = await waitFor(() => cardFor(ui, "history-results"));
  assert.equal(card.dataset.candidateMatch, "different");
  assert.equal(part(ui, card, "fingerprint-candidate-note").hidden, false);

  ui.event("run", { run: record({ revision: ++revision, fingerprint: { ...record().fingerprint, prediction: "fixture/chat" } }) });
  await waitFor(() => cardFor(ui, "history-results")?.dataset.candidateMatch === "same");
  assert.equal(part(ui, card, "fingerprint-candidate-note").hidden, true);

  ui.event("run", { run: record({ revision: ++revision, fingerprint: { ...record().fingerprint, prediction: "Reference B" } }) });
  await waitFor(() => cardFor(ui, "history-results")?.dataset.candidateMatch === "different");
  assert.equal(part(ui, card, "fingerprint-candidate-note").hidden, false);
});

test("a diagnostic keeps priority over the candidate difference note", async () => {
  const routed = record({ routing: { verification: "mismatch" } });
  const ui = await uiHarness({ bootstrap: boot([routed]), detail: () => routed, search: "?mode=fingerprint" });
  const card = await waitFor(() => cardFor(ui, "fingerprint-results"));
  assert.equal(card.dataset.candidateMatch, "unknown");
  assert.equal(part(ui, card, "fingerprint-candidate-note").hidden, true);
  assert.equal(part(ui, card, "fingerprint-prediction").textContent, "模型路由不符");
  assert.match(part(ui, card, "fingerprint-family").textContent, /实际供应商或模型与选择不符/);
});
