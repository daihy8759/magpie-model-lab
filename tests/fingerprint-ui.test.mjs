import test from "node:test";
import assert from "node:assert/strict";
import { uiHarness, confirmClick } from "./ui-harness.mjs";
import { waitFor, FIXTURE_HTML } from "./helpers.mjs";

const animationId = "7301d12e-faf8-4e8e-84bc-294c76c3dd55", fingerprintId = "b4110b18-37f3-42e0-8244-96c073312361";
const candyId = "d6c5b4a3-2f1e-4d3c-8b7a-909182736455", autoCandyId = "e7d6c5b4-3a2f-4e1d-9c8b-7a6f5e4d3c2b";
const favoriteId = "f8e7d6c5-b4a3-4f2e-8d1c-0b9a8f7e6d5c", candyPlanId = "a9f8e7d6-c5b4-4a3f-9e2d-1c0b9a8f7e6d";
const model = { id: "fixture/chat", name: "A very long model name · Fixture", provider: "fixture", providerName: "Fixture", efforts: ["low", "high"] };
const animation = { id: animationId, batchId: animationId, model: model.id, modelName: model.name, status: "completed", hasHTML: true, createdAt: "2026-11-13T02:00:00Z" };
const candy = { id: candyId, batchId: candyId, kind: "candy", model: model.id, modelName: model.name, providerName: "Fixture", status: "completed", hasHTML: false,
  createdAt: "2026-11-13T01:30:00Z", content: "最终答案：21", candy: { version: "shape-choice-v1", expected: 21, answer: 21, verdict: "match" } };
const fingerprint = { id: fingerprintId, batchId: fingerprintId, kind: "fingerprint", model: model.id, modelName: model.name, providerName: "Fixture", status: "completed", hasHTML: false, createdAt: "2026-11-13T01:00:00Z", revision: 5,
  fingerprint: { completed: 3, valid: 3, samples: [0, 1, 2].map(() => ({ state: "complete", count: 300, expectedCount: 300 })), prediction: "Reference A", family: "Family A", probability: .8, decision: "scored", verified: false } };
const boot = (runs = []) => ({ version: "0.2.0", models: [model], runs, defaultPrompt: "animation prompt", dataDir: "fixture-dir", batchCleanup: true, batchExport: true, batchCancel: true, fingerprintAvailable: true, candyAvailable: true,
  bankStatus: { state: "missing", meta: null }, retentionDays: 7 });
const details = id => id === animationId ? { ...animation, html: FIXTURE_HTML, previewUrl: `preview/${id}?key=fixture`, content: FIXTURE_HTML }
  : id === candyId ? { ...candy, prompt: "糖果题", reasoning: "先数形状，再算总数" } : { ...fingerprint, id,
  analysis: { decision: "scored", prediction: "reference/a", prediction_name: "Reference A", probability: .8, family_prediction_name: "Family A", results: [{ model: "reference/a", display_name: "Reference A", score: 1.3, probability: .8 }] },
  samples: [0, 1, 2].map(() => ({ state: "complete", text: "17, 300, 29", raw_text: "17, 300, 29", count: 300, expected_count: 300, provenance: { verified: false } })), bank: { builtAt: "fixture-bank", sha256: "a".repeat(64), sdkVersion: "0.2.0" } };
const buttons = (ui, container) => ui.descendants(ui.elements.get(container), "button");
const exportControl = (ui, batchId) => buttons(ui, "history-list").find(item => item.dataset.icon === "export" && item.parent.parent.dataset.batchId === batchId);
const exportSource = ui => ui.descendants(ui.elements.get("drawer-content"), "textarea")[0];
const exportCopy = ui => buttons(ui, "drawer-tools").find(item => item.textContent === "复制 JSON");
const openFingerprintDrawer = async ui => {
  await waitFor(() => buttons(ui, "fingerprint-results").length);
  const disclose = buttons(ui, "fingerprint-results").find(item => item.attributes["aria-label"] === "指纹详情");
  assert.ok(disclose);
  await disclose.fire("click");
  return ui.elements.get("drawer-content");
};

test("long fingerprint candidates and families remain available on hover and update with new results", async () => {
  const prediction = "Very long reference model candidate with a full experimental version", family = "Very long model family name";
  const saved = { ...fingerprint, fingerprint: { ...fingerprint.fingerprint, prediction, family } };
  const ui = await uiHarness({ bootstrap: boot([saved]), detail: details });
  const candidate = await waitFor(() => ui.descendants(ui.elements.get("fingerprint-results")).find(item => item.className === "fingerprint-prediction"));
  const familyName = ui.descendants(ui.elements.get("fingerprint-results")).find(item => item.className === "fingerprint-family");
  assert.equal(candidate.title, prediction); assert.equal(familyName.title, family);
  ui.event("run", { run: { ...saved, revision: 6, fingerprint: { ...saved.fingerprint, prediction: "New candidate", family: "New family" } } });
  await waitFor(() => candidate.textContent === "New candidate");
  assert.equal(candidate.title, "New candidate"); assert.equal(familyName.title, "New family");
});

test("fingerprint details lead with the ranked candidates and real sample cards before a collapsed raw sample view", async () => {
  const samples = [319, 318, 317].map((count, index) => ({
    state: "complete", count, expected_count: 319, text: "17, 320, 29", raw_text: `17, 320, 29 · 采样 ${index + 1}`,
    provenance: index === 0 ? { model: "workbuddy/deepseek-v4.1-flash", requestedModel: "workbuddy/requested", verified: true }
      : index === 1 ? { requestedModel: "workbuddy/requested-only", verified: true } : { verified: true },
  }));
  const analysis = { decision: "scored", prediction: "workbuddy/deepseek-v4.1-flash", prediction_name: "DeepSeek V4.1 Flash", probability: .954,
    family_prediction_name: "DeepSeek", results: [
      { model: "workbuddy/deepseek-v4.1-flash", display_name: "DeepSeek V4.1 Flash", score: 1.24, probability: .954 },
      { model: "workbuddy/deepseek-v4-pro", display_name: "DeepSeek V4 Pro", score: 1.12, probability: .046 },
      { model: "workbuddy/deepseek-r1", display_name: "DeepSeek R1", score: .91, probability: 0 },
      { model: "workbuddy/qwen-max", display_name: "Qwen Max", score: .72, probability: .0004 },
      { model: "workbuddy/gpt-5", display_name: "GPT-5", score: .44, probability: 0 },
    ] };
  const saved = { ...fingerprint, model: "fixture/chat", fingerprint: { ...fingerprint.fingerprint, completed: 3, valid: 3, family: "DeepSeek", probability: .954,
    samples: samples.map(sample => ({ state: sample.state, count: sample.count, expectedCount: sample.expected_count })) } };
  const ui = await uiHarness({ bootstrap: boot([saved]), detail: () => ({ ...saved, analysis, samples, challenges: [0, 1, 2].map(() => ({ expected_count: 319 })), bank: { builtAt: "fixture-bank", sha256: "a".repeat(64) } }) });
  const drawer = await openFingerprintDrawer(ui);
  await waitFor(() => ui.descendants(drawer).some(item => item.textContent === "workbuddy/deepseek-v4.1-flash"));

  const overview = drawer.children.find(item => item.className === "fingerprint-overview");
  const detailsNode = ui.descendants(drawer, "details").find(item => item.className === "fingerprint-sample-details");
  assert.ok(overview); assert.ok(detailsNode);
  assert.deepEqual(overview.children.map(item => item.className), ["fingerprint-ranking", "fingerprint-summary", "fingerprint-samples", "fingerprint-sample-details"], "Sample details must immediately follow the sample cards inside the overview");
  assert.equal(Boolean(detailsNode.open), false);
  assert.equal(detailsNode.children[0].textContent, "样本详情");
  const source = ui.descendants(detailsNode, "pre")[0];
  assert.ok(source); assert.equal(source.parent.parent, detailsNode);
  assert.ok(source.textContent.includes("17, 320, 29"));

  assert.ok(ui.descendants(drawer).some(item => item.textContent === "候选排名"));
  assert.equal(ui.descendants(drawer).find(item => item.className === "fingerprint-ranking-scope").textContent, "参考库内概率");
  const rows = ui.descendants(drawer).filter(item => item.className === "ranking-row");
  assert.equal(rows.length, 5);
  const nameOf = row => row.children[1].children[0].children[0].textContent;
  const valueOf = row => row.children[1].children[0].children[1].textContent;
  const fillOf = row => row.children[1].children[1].children[0];
  assert.deepEqual(rows.map(nameOf), ["DeepSeek V4.1 Flash", "DeepSeek V4 Pro", "DeepSeek R1", "Qwen Max", "GPT-5"]);
  assert.deepEqual(rows.slice(0, 3).map(valueOf), ["95.4%", "4.6%", "0.0%"]);
  assert.equal(fillOf(rows[0]).style.width, "95.4%");
  assert.equal(fillOf(rows[2]).style.width, "0%", "A real zero probability must keep an empty track");

  const summary = ui.descendants(drawer).find(item => item.className === "fingerprint-summary");
  assert.ok(summary.textContent.includes("有效样本 3/3"));
  assert.ok(summary.textContent.includes("家族 DeepSeek"));
  assert.ok(summary.textContent.includes("库外模型也可能得到相近候选"));

  const cards = ui.descendants(drawer).filter(item => item.className === "fingerprint-sample-card");
  assert.equal(cards.length, 3);
  for (const [index, card] of cards.entries()) {
    assert.equal(card.children[0].children[0].textContent, `采样 ${index + 1}`);
    assert.equal(card.children[0].children[1].textContent, "完成");
    assert.equal(card.children[0].children[1].dataset.tone, "success");
    assert.equal(card.children[1].children[0].textContent, String(samples[index].count));
    assert.equal(card.children[1].children[1].textContent, "/ 319");
  }
  assert.equal(cards[0].children[2].textContent, "workbuddy/deepseek-v4.1-flash");
  assert.equal(cards[1].children[2].textContent, "workbuddy/requested-only");
  assert.equal(cards[2].children[2].textContent, "fixture/chat");

  const analysisTab = ui.descendants(detailsNode, "button").find(item => item.textContent === "评分");
  assert.ok(analysisTab);
  detailsNode.open = true; await analysisTab.fire("click");
  assert.match(source.textContent, /"decision": "scored"/);
  const copy = buttons(ui, "drawer-tools").find(item => item.textContent === "复制评分");
  assert.ok(copy); await copy.fire("click");
  assert.equal(JSON.parse(ui.copied.at(-1)).decision, "scored");
});

test("fingerprint details distinguish missing probabilities from scored rankings and keep failed samples explicit", async () => {
  const samples = [
    { state: "complete", count: 300, expected_count: 319, raw_text: "17, 300, 29", text: "17, 300, 29", provenance: { verified: true } },
    { state: "failed", count: 0, expected_count: 319, raw_text: "", text: "", error: "采样接口返回 429", provenance: { verified: false } },
    { state: "failed", count: 0, expected_count: 319, raw_text: "", text: "", error: "采样超时", provenance: { verified: false } },
  ];
  const analysis = { decision: "partial", probability: null, family_prediction_name: "DeepSeek", results: [
    { model: "workbuddy/partial-a", display_name: "Partial Candidate A", score: .44 },
    { model: "workbuddy/partial-b", display_name: "Partial Candidate B", score: .21 },
  ] };
  const saved = { ...fingerprint, fingerprint: { ...fingerprint.fingerprint, completed: 3, valid: 1, family: "DeepSeek", probability: null,
    samples: samples.map(sample => ({ state: sample.state, count: sample.count, expectedCount: sample.expected_count })) } };
  const ui = await uiHarness({ bootstrap: boot([saved]), detail: () => ({ ...saved, analysis, samples, challenges: [0, 1, 2].map(() => ({ expected_count: 319 })), bank: { builtAt: "fixture-bank", sha256: "a".repeat(64) } }) });
  const drawer = await openFingerprintDrawer(ui);
  await waitFor(() => ui.descendants(drawer).some(item => item.textContent.includes("采样超时")));

  const rows = ui.descendants(drawer).filter(item => item.className === "ranking-row");
  assert.equal(rows.length, 2);
  assert.equal(ui.descendants(drawer).find(item => item.className === "fingerprint-ranking-scope").textContent, "参考库分数");
  assert.deepEqual(rows.map(row => row.children[1].children[0].children[1].textContent), ["分数 0.44", "分数 0.21"]);
  assert.equal(rows.every(row => row.dataset.probability === "unavailable"), true);
  assert.equal(rows.every(row => row.children[1].children[1].children.length === 0), true, "Missing probabilities must not draw a fill");

  const summary = ui.descendants(drawer).find(item => item.className === "fingerprint-summary");
  assert.ok(summary.textContent.includes("有效样本 1/3"));
  assert.ok(summary.textContent.includes("本次未生成库内概率，候选按分数展示"));

  const cards = ui.descendants(drawer).filter(item => item.className === "fingerprint-sample-card");
  assert.equal(cards[1].children[0].children[1].textContent, "失败");
  assert.equal(cards[1].children[0].children[1].dataset.tone, "error");
  assert.equal(cards[1].children[1].children[0].textContent, "0");
  assert.ok(ui.descendants(drawer).some(item => item.textContent.includes("采样接口返回 429")));
  assert.ok(ui.descendants(drawer).some(item => item.textContent.includes("采样超时")));
});

test("fingerprint details keep an explicit no-probability empty state when candidates have no scores", async () => {
  const analysis = { decision: "partial", probability: null, family_prediction_name: "DeepSeek", results: [
    { model: "workbuddy/partial-a", display_name: "Partial Candidate A" },
  ] };
  const saved = { ...fingerprint, fingerprint: { ...fingerprint.fingerprint, completed: 3, valid: 1, family: "DeepSeek", probability: null } };
  const ui = await uiHarness({ bootstrap: boot([saved]), detail: () => ({ ...saved, analysis, samples: [], challenges: [0, 1, 2].map(() => ({ expected_count: 319 })), bank: { builtAt: "fixture-bank", sha256: "a".repeat(64) } }) });
  const drawer = await openFingerprintDrawer(ui);
  await waitFor(() => ui.descendants(drawer).some(item => item.textContent === "Partial Candidate A"));

  const rows = ui.descendants(drawer).filter(item => item.className === "ranking-row");
  assert.equal(rows.length, 1);
  assert.equal(ui.descendants(drawer).find(item => item.className === "fingerprint-ranking-scope").textContent, "参考库分数");
  assert.equal(rows[0].children[1].children[0].children[1].textContent, "无概率");
  assert.equal(rows[0].dataset.probability, "unavailable");
  assert.equal(rows[0].children[1].children[1].children.length, 0);
  const summary = ui.descendants(drawer).find(item => item.className === "fingerprint-summary");
  assert.ok(summary.textContent.includes("有效样本 1/3"));
  assert.ok(summary.textContent.includes("本次没有库内概率；"));
});

test("fingerprint detail deletes only the current record and its files after confirmation", async () => {
  const otherId = "c8b1a1c8-6e1f-4f44-9a6a-9f5f5a5b1234";
  const other = { ...fingerprint, id: otherId, createdAt: "2026-11-13T01:01:00Z", model: "fixture/responses" };
  const requests = [];
  const ui = await uiHarness({ bootstrap: boot([fingerprint, other]), detail: details, cleanup: async body => {
    requests.push(body);
    return { removed: [body.runId], skippedActive: 0, skippedProtected: 0, errors: [] };
  } });
  await waitFor(() => ui.descendants(ui.elements.get("fingerprint-results"), "article").length === 2);
  const target = ui.descendants(ui.elements.get("fingerprint-results"), "article").find(item => item.dataset.runId === fingerprintId);
  assert.ok(target);
  const disclose = ui.descendants(target, "button").find(item => item.attributes["aria-label"] === "指纹详情");
  assert.ok(disclose);
  await disclose.fire("click");
  const remove = await waitFor(() => buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录"));
  assert.equal(remove.disabled, false);
  assert.equal(remove.title, "只删除当前这条记录及其文件，不影响同批次其他记录");
  const pending = remove.fire("click");
  assert.equal(ui.elements.get("confirm-dialog").open, true);
  assert.equal(ui.elements.get("confirm-title").textContent, "删除这条记录");
  assert.equal(ui.elements.get("confirm-message").textContent, "只删除当前记录及其文件，不影响同批次其他记录。");
  assert.equal(ui.elements.get("confirm-accept").textContent, "删除此记录");
  await ui.elements.get("confirm-accept").fire("click");
  await pending;
  assert.deepEqual(requests, [{ mode: "run", runId: fingerprintId }]);
  assert.equal(ui.elements.get("favorite-drawer").hidden, true);
  const remaining = ui.descendants(ui.elements.get("fingerprint-results"), "article");
  assert.deepEqual(remaining.map(item => item.dataset.runId), [otherId]);
  assert.equal(ui.elements.get("notice").hidden, false);
  assert.match(ui.elements.get("notice").textContent, /已删除当前记录及文件/);
});

test("cancelling fingerprint deletion leaves the record untouched", async () => {
  const calls = [];
  const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: details, cleanup: async body => {
    calls.push(body);
    return { removed: [], skippedActive: 0, skippedProtected: 0, errors: [] };
  } });
  await openFingerprintDrawer(ui);
  const remove = buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录");
  assert.ok(remove);
  const { completion } = await confirmClick(ui, remove, false);
  await completion;
  assert.deepEqual(calls, []);
  assert.equal(ui.elements.get("favorite-drawer").hidden, false);
  assert.equal(ui.descendants(ui.elements.get("fingerprint-results"), "article").length, 1);
  assert.equal(remove.disabled, false);
});

test("animation, candy, and fingerprint details delete only the selected record", async () => {
  const cases = [
    { id: animationId, otherId: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d", container: "results", tab: "current-tab", label: "源码与详情",
      record: (id, batchId) => ({ ...animation, id, batchId }),
      detail: (id, batchId) => ({ ...animation, id, batchId, html: FIXTURE_HTML, previewUrl: `preview/${id}?key=fixture`, content: FIXTURE_HTML }) },
    { id: candyId, otherId: "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e", container: "candy-results", tab: "candy-tab", label: "糖果详情",
      record: (id, batchId) => ({ ...candy, id, batchId }),
      detail: (id, batchId) => ({ ...candy, id, batchId, prompt: "糖果题", reasoning: "先数形状，再算总数" }) },
    { id: fingerprintId, otherId: "c8b1a1c8-6e1f-4f44-9a6a-9f5f5a5b1234", container: "fingerprint-results", tab: "fingerprint-tab", label: "指纹详情",
      record: (id, batchId) => ({ ...fingerprint, id, batchId }),
      detail: (id, batchId) => ({ ...details(id), batchId }) },
  ];
  for (const item of cases) {
    const requests = [], target = item.record(item.id, item.id), other = item.record(item.otherId, item.id);
    const ui = await uiHarness({ bootstrap: boot([target, other]), detail: id => id === item.id || id === item.otherId ? item.detail(id, item.id) : details(id), cleanup: async body => {
      requests.push(body);
      return { removed: [body.runId], skippedActive: 0, skippedProtected: 0, errors: [] };
    } });
    if (item.tab !== "current-tab") await ui.elements.get(item.tab).fire("click");
    const disclose = await waitFor(() => buttons(ui, item.container).find(control => control.attributes["aria-label"] === item.label));
    await disclose.fire("click");
    const remove = await waitFor(() => buttons(ui, "drawer-footer").find(control => control.textContent === "删除此记录"));
    assert.equal(remove.disabled, false, item.label);
    assert.equal(remove.title, "只删除当前这条记录及其文件，不影响同批次其他记录");
    const pending = remove.fire("click");
    assert.equal(ui.elements.get("confirm-title").textContent, "删除这条记录");
    assert.equal(ui.elements.get("confirm-message").textContent, "只删除当前记录及其文件，不影响同批次其他记录。");
    await ui.elements.get("confirm-accept").fire("click");
    await pending;
    assert.deepEqual(requests, [{ mode: "run", runId: item.id }]);
    assert.equal(ui.elements.get("favorite-drawer").hidden, true);
    assert.deepEqual(ui.descendants(ui.elements.get(item.container), "article").map(card => card.dataset.runId), [item.otherId]);
  }
});

test("history detail deletes only the selected result from its batch", async () => {
  const otherId = "c8b1a1c8-6e1f-4f44-9a6a-9f5f5a5b1234";
  const other = { ...fingerprint, id: otherId, batchId: fingerprintId, createdAt: "2026-11-13T01:01:00Z", model: "fixture/responses" };
  const requests = [];
  const ui = await uiHarness({ bootstrap: boot([fingerprint, other]), detail: details, search: "?view=history", cleanup: async body => {
    requests.push(body);
    return { removed: [body.runId], skippedActive: 0, skippedProtected: 0, errors: [] };
  } });
  const rows = () => ui.descendants(ui.elements.get("history-list"), "button").filter(item => item.className === "history-row");
  await waitFor(() => rows().length === 1);
  await rows()[0].fire("click");
  const disclose = await waitFor(() => buttons(ui, "history-results").find(item => item.attributes["aria-label"] === "指纹详情"));
  await disclose.fire("click");
  const remove = await waitFor(() => buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录"));
  const pending = remove.fire("click");
  await ui.elements.get("confirm-accept").fire("click");
  await pending;
  assert.deepEqual(requests, [{ mode: "run", runId: fingerprintId }]);
  assert.equal(ui.elements.get("favorite-drawer").hidden, true);
  assert.equal(ui.elements.get("history-count").textContent, "1 批");
  assert.deepEqual(ui.descendants(ui.elements.get("history-results"), "article").map(card => card.dataset.runId), [otherId]);
});

test("an automatic candy result opened from favorites deletes only that recorded result", async () => {
  const favorite = { id: favoriteId, modelId: model.id, modelName: model.name, provider: "fixture", providerName: "Fixture", available: true,
    effort: "", maxTokens: 32000, prompt: "糖果题", concurrency: { candy: 3, fingerprint: 3, pelican: 2 }, fingerprint: { api: "auto", strict: false, serviceTier: "default", account: "" } };
  const plan = { id: candyPlanId, revision: 1, favoriteIds: [favorite.id], kinds: ["candy"], enabled: true, name: "糖果", mode: "times", times: ["08:00"], days: [0, 1, 2, 3, 4, 5, 6],
    timeZone: "Asia/Shanghai", today: { date: "2026-11-13", slots: [{ key: "slot-0", label: "08:00", at: "2026-11-13T00:00:00Z", state: "started" }] } };
  const automatic = { ...candy, id: autoCandyId, batchId: autoCandyId, source: "automatic", favoriteId, scheduledAt: "2026-11-13T00:00:00Z",
    plans: [{ id: plan.id, triggerKey: "slot-0" }] };
  const requests = [];
  const ui = await uiHarness({ bootstrap: { ...boot([automatic]), favoritesAvailable: true, favorites: { favorites: [favorite], plans: [plan], enabled: true, concurrency: 3 } },
    detail: id => ({ ...automatic, id, content: "最终答案：21", prompt: "糖果题" }), cleanup: async body => {
      requests.push(body);
      return { removed: [body.runId], skippedActive: 0, skippedProtected: 0, errors: [] };
    } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length);
  await ui.elements.get("favorites-tab").fire("click");
  const bar = await waitFor(() => ui.descendants(ui.elements.get("favorite-candy-grid"), "button").find(item => item.className.includes("candy-bar")));
  await bar.fire("click");
  const remove = await waitFor(() => buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录"));
  const pending = remove.fire("click");
  await ui.elements.get("confirm-accept").fire("click");
  await pending;
  assert.deepEqual(requests, [{ mode: "run", runId: autoCandyId }]);
  assert.equal(ui.elements.get("favorite-drawer").hidden, true);
  assert.match(ui.elements.get("notice").textContent, /已删除当前记录及文件/);
});

test("fingerprint delete is disabled when cleanup is paused or the capability is unavailable", async () => {
  for (const [patch, title] of [[{ cleanupPaused: true }, "清理已暂停"], [{ batchCleanup: false }, "重新开启插件后可删除单条记录"]]) {
    const ui = await uiHarness({ bootstrap: { ...boot([fingerprint]), ...patch }, detail: details });
    await openFingerprintDrawer(ui);
    const remove = buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录");
    assert.ok(remove);
    assert.equal(remove.disabled, true, title);
    assert.equal(remove.title, title);
  }
});

test("fingerprint delete is disabled for active records", async () => {
  const running = { ...fingerprint, status: "running" };
  const ui = await uiHarness({ bootstrap: boot([running]), detail: id => ({ ...details(id), status: "running" }) });
  const drawer = await openFingerprintDrawer(ui);
  await waitFor(() => ui.descendants(drawer).some(item => item.textContent.includes("17, 300, 29")));
  const remove = buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录");
  assert.ok(remove);
  assert.equal(remove.disabled, true);
  assert.equal(remove.title, "测试结束后可删除这条记录");
});

test("fingerprint delete is disabled during bulk cleanup and restored afterward", async t => {
  let release;
  const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: details, cleanup: () => new Promise(resolve => {
    release = () => resolve({ removed: [], skippedActive: 0, skippedProtected: 0, errors: [] });
  }) });
  t.after(() => release?.());
  await openFingerprintDrawer(ui);
  const remove = buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录");
  assert.ok(remove);
  const { completion } = await confirmClick(ui, ui.elements.get("clear-all"));
  await waitFor(() => remove.disabled);
  assert.equal(remove.title, "正在清理记录…");
  release();
  await completion;
  await waitFor(() => !remove.disabled);
  assert.equal(remove.title, "只删除当前这条记录及其文件，不影响同批次其他记录");
});

test("fingerprint delete is disabled while another batch deletion is running", async t => {
  const otherId = "c8b1a1c8-6e1f-4f44-9a6a-9f5f5a5b1234";
  const other = { ...fingerprint, id: otherId, batchId: otherId, createdAt: "2026-11-13T01:01:00Z", model: "fixture/responses" };
  let release;
  const calls = [];
  const ui = await uiHarness({ bootstrap: boot([fingerprint, other]), detail: id => id === fingerprintId ? details(id) : { ...details(id), id: otherId, batchId: otherId }, search: "?view=history", cleanup: body => {
    calls.push(body);
    return new Promise(resolve => { release = () => resolve({ removed: [body.batchId], skippedActive: 0, skippedProtected: 0, errors: [] }); });
  } });
  t.after(() => release?.());
  const rows = () => ui.descendants(ui.elements.get("history-list"), "button").filter(item => item.className === "history-row");
  await waitFor(() => rows().length === 2);
  await rows().find(row => row.parent.dataset.batchId === fingerprintId).fire("click");
  const disclose = await waitFor(() => ui.descendants(ui.elements.get("history-results"), "button").find(item => item.attributes["aria-label"] === "指纹详情"));
  await disclose.fire("click");
  const remove = await waitFor(() => buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录"));
  const batchDelete = ui.descendants(ui.elements.get("history-list"), "button").find(item => item.className === "history-delete" && item.parent.parent.dataset.batchId === otherId);
  assert.ok(batchDelete);
  const { completion } = await confirmClick(ui, batchDelete);
  await waitFor(() => remove.disabled);
  assert.equal(remove.title, "正在删除记录…");
  release();
  await completion;
  await waitFor(() => !remove.disabled);
  assert.deepEqual(calls, [{ mode: "batch", batchId: otherId }]);
  assert.equal(ui.elements.get("favorite-drawer").hidden, false);
});

test("fingerprint delete disables itself while running and closes the drawer only after success", async t => {
  let release;
  const reply = new Promise(resolve => { release = () => resolve({ removed: [fingerprintId], skippedActive: 0, skippedProtected: 0, errors: [] }); });
  t.after(release);
  const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: details, cleanup: () => reply });
  await openFingerprintDrawer(ui);
  const remove = buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录");
  assert.ok(remove);
  const pending = remove.fire("click");
  await ui.elements.get("confirm-accept").fire("click");
  await waitFor(() => remove.disabled);
  assert.equal(remove.textContent, "删除中…");
  assert.equal(remove.attributes["aria-busy"], "true");
  assert.equal(remove.title, "正在删除这条记录…");
  assert.equal(ui.elements.get("drawer-status").hidden, false);
  assert.match(ui.elements.get("drawer-status").textContent, /正在删除当前记录和文件/);
  assert.equal(ui.elements.get("favorite-drawer").hidden, false);
  release();
  await pending;
  assert.equal(ui.elements.get("favorite-drawer").hidden, true);
  assert.equal(ui.descendants(ui.elements.get("fingerprint-results"), "article").length, 0);
});

test("fingerprint delete keeps the drawer and record visible when protection skips cleanup", async () => {
  const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: details,
    cleanup: async () => ({ removed: [], skippedActive: 0, skippedProtected: 1, errors: [] }) });
  await openFingerprintDrawer(ui);
  const remove = buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录");
  assert.ok(remove);
  const pending = remove.fire("click");
  await ui.elements.get("confirm-accept").fire("click");
  await pending;
  assert.equal(ui.elements.get("favorite-drawer").hidden, false);
  assert.equal(ui.descendants(ui.elements.get("fingerprint-results"), "article").length, 1);
  const status = ui.elements.get("drawer-status");
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /受保护/);
  assert.equal(status.dataset.tone, "note");
  assert.equal(ui.elements.get("notice").textContent.includes("已删除"), false);
  assert.equal(remove.disabled, false);
  assert.equal(remove.textContent, "删除此记录");
});

test("fingerprint delete reports failures without closing the drawer or removing the card", async () => {
  for (const [cleanup, expected] of [
    [async () => ({ removed: [], skippedActive: 0, skippedProtected: 0, errors: [{ id: fingerprintId, error: "磁盘只读" }] }), "磁盘只读"],
    [async () => { throw new Error("服务不可用"); }, "服务不可用"],
  ]) {
    const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: details, cleanup });
    await openFingerprintDrawer(ui);
    const remove = buttons(ui, "drawer-footer").find(item => item.textContent === "删除此记录");
    assert.ok(remove);
    const pending = remove.fire("click");
    await ui.elements.get("confirm-accept").fire("click");
    await pending;
    assert.equal(ui.elements.get("favorite-drawer").hidden, false);
    assert.equal(ui.descendants(ui.elements.get("fingerprint-results"), "article").length, 1);
    const status = ui.elements.get("drawer-status");
    assert.equal(status.hidden, false);
    assert.equal(status.dataset.tone, "error");
    assert.match(status.textContent, /删除失败/);
    assert.ok(status.textContent.includes(expected));
    assert.equal(remove.disabled, false);
  }
});

test("each mode preserves its concurrency while history disables generation", async () => {
  const requests = [];
  const ui = await uiHarness({ bootstrap: boot(), detail: details, create: async body => {
    requests.push(body); return { runs: [body.kind === "fingerprint" ? fingerprint : animation] };
  } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length);
  const pick = ui.descendants(ui.elements.get("model-list"), "input")[0]; pick.checked = true; await pick.fire("change");
  await ui.elements.get("generate").fire("click");
  await ui.elements.get("fingerprint-tab").fire("click"); await ui.elements.get("generate").fire("click");
  assert.deepEqual(requests.map(request => request.concurrency), [2, 3]);
  ui.elements.get("concurrency").value = "9"; await ui.elements.get("concurrency").fire("input");
  await ui.elements.get("current-tab").fire("click");
  ui.elements.get("concurrency").value = "7"; await ui.elements.get("concurrency").fire("input");
  await ui.elements.get("history-tab").fire("click"); await ui.elements.get("generate").fire("click");
  assert.equal(ui.elements.get("generate").disabled, true); assert.equal(requests.length, 2);
  await ui.elements.get("current-tab").fire("click"); assert.equal(ui.elements.get("generate").disabled, false);
  await ui.elements.get("generate").fire("click");
  await ui.elements.get("fingerprint-tab").fire("click"); await ui.elements.get("history-tab").fire("click");
  await ui.elements.get("generate").fire("click");
  assert.equal(ui.elements.get("generate").disabled, true); assert.equal(requests.length, 3);
  await ui.elements.get("fingerprint-tab").fire("click"); assert.equal(ui.elements.get("generate").disabled, false);
  await ui.elements.get("generate").fire("click");
  assert.deepEqual(requests.map(request => request.concurrency), [2, 3, 7, 9]);
});

test("history restored on startup cannot generate or become enabled after an async settings update", async t => {
  let release, calls = 0;
  const pendingBank = new Promise(resolve => { release = () => resolve({ state: "ready", meta: { modelCount: 70 } }); });
  t.after(release);
  const ui = await uiHarness({ bootstrap: boot(), detail: details, search: "?mode=fingerprint&view=history", bank: () => pendingBank,
    create: async () => { calls++; return { runs: [fingerprint] }; } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length);
  assert.equal(ui.elements.get("history-tab").attributes["aria-selected"], "true");
  assert.equal(ui.elements.get("generate").disabled, true);
  const pick = ui.descendants(ui.elements.get("model-list"), "input")[0]; pick.checked = true; await pick.fire("change");
  const refresh = ui.elements.get("bank-refresh").fire("click"); release(); await refresh;
  assert.equal(ui.elements.get("generate").disabled, true); await ui.elements.get("generate").fire("click"); assert.equal(calls, 0);
});

test("a late creation response keeps the chosen history view and the test button disabled", async t => {
  let release, calls = 0;
  const reply = new Promise(resolve => { release = () => resolve({ runs: [fingerprint] }); });
  t.after(release);
  const ui = await uiHarness({ bootstrap: boot(), detail: details, create: () => { calls++; return reply; } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length);
  const pick = ui.descendants(ui.elements.get("model-list"), "input")[0]; pick.checked = true; await pick.fire("change");
  await ui.elements.get("fingerprint-tab").fire("click");
  const pending = ui.elements.get("generate").fire("click");
  await ui.elements.get("history-tab").fire("click"); release(); await pending;
  assert.equal(ui.elements.get("history-tab").attributes["aria-selected"], "true");
  assert.equal(ui.elements.get("generate").disabled, true); await ui.elements.get("generate").fire("click"); assert.equal(calls, 1);
  assert.equal(ui.elements.get("history-count").textContent, "1 批");
  await ui.elements.get("fingerprint-tab").fire("click"); assert.equal(ui.elements.get("generate").disabled, false);
  assert.equal(ui.descendants(ui.elements.get("fingerprint-results"), "article")[0].dataset.runId, fingerprintId);
});

test("fingerprint titles omit only the provider suffix in current and historical cards", async () => {
  const saved = { ...fingerprint, model: "xingchi-api/gpt-6.1-sol", modelName: "GPT-6.1 Sol · v2 · XingChi API", provider: "xingchi-api", providerName: "XingChi API" };
  const ui = await uiHarness({ bootstrap: { ...boot([saved]), models: [] }, detail: () => ({ ...details(fingerprintId), ...saved }) });
  await waitFor(() => buttons(ui, "history-list").some(item => item.className === "history-row"));
  await buttons(ui, "history-list").find(item => item.className === "history-row").fire("click");
  for (const area of ["fingerprint-results", "history-results"]) {
    const title = ui.descendants(ui.elements.get(area), "h3")[0];
    assert.equal(title.textContent, "GPT-6.1 Sol · v2");
    assert.equal(title.title, `${saved.modelName}\n${saved.model}`);
    assert.equal(ui.descendants(ui.elements.get(area)).find(item => item.className === "card-provider").textContent, "XingChi API");
  }
});

test("clear selection removes picks, efforts and fixed accounts across providers while preserving results", async () => {
  const second = { ...model, id: "other/sol", name: "Sol · Other", provider: "other", providerName: "Other" }, sent = [];
  const ui = await uiHarness({ bootstrap: { ...boot([fingerprint]), models: [model, second] }, detail: details, accounts: () => [],
    create: body => { sent.push(body); return { runs: [fingerprint] }; } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length === 2);
  const clear = ui.elements.get("clear-selection"); assert.ok(clear, "Selection needs a clear-all button"); assert.equal(clear.disabled, true);
  await ui.elements.get("fingerprint-tab").fire("click");
  const pin = ui.elements.get("fp-pin"); pin.checked = true; await pin.fire("change");
  for (const pick of ui.descendants(ui.elements.get("model-list"), "input")) { pick.checked = true; await pick.fire("change"); }
  const effort = ui.descendants(ui.elements.get("selected-models"), "select")[0]; effort.value = "high"; await effort.fire("change");
  const account = ui.descendants(ui.elements.get("selected-models"), "input")[0]; account.value = "account-a"; await account.fire("input");
  const provider = ui.elements.get("provider"), search = ui.elements.get("model-search"); provider.value = "other"; await provider.fire("change");
  search.value = "Sol"; await search.fire("input");
  assert.equal(clear.disabled, false); await clear.fire("click");
  assert.equal(clear.disabled, true); assert.equal(ui.elements.get("selection-count").textContent, "已选 0");
  assert.equal(ui.elements.get("selected-models").children.length, 0);
  assert.equal(ui.descendants(ui.elements.get("model-list"), "input").every(pick => !pick.checked), true);
  assert.equal(provider.value, "other"); assert.equal(search.value, "Sol");
  assert.equal(ui.elements.get("history-count").textContent, "1 批"); assert.equal(ui.descendants(ui.elements.get("fingerprint-results"), "article").length, 1);
  await ui.elements.get("generate").fire("click"); assert.equal(sent.length, 0);
  provider.value = ""; await provider.fire("change");
  assert.equal(ui.descendants(ui.elements.get("model-list"), "input").every(pick => !pick.checked), true);
  const pick = ui.descendants(ui.elements.get("model-list"), "input").find(item => item.value === model.id); pick.checked = true; await pick.fire("change");
  assert.equal(ui.descendants(ui.elements.get("selected-models"), "select")[0].value, "");
  assert.equal(ui.descendants(ui.elements.get("selected-models"), "input")[0].value, "");
  await ui.elements.get("generate").fire("click"); assert.equal(sent[0].models[0].effort, ""); assert.equal(sent[0].models[0].account, undefined);
});

test("history export opens the shared reader and clipboard denial selects its JSON", async () => {
  const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: details, search: "?view=history",
    exportBatch: () => ({ batchId: fingerprintId, kind: "fingerprint", runs: [details(fingerprintId)] }),
    writeClipboard: async () => { throw new Error("Clipboard unavailable"); } });
  const control = await waitFor(() => exportControl(ui, fingerprintId));
  ui.elements.get("history-scroll").scrollTop = 46;
  await control.fire("click");
  assert.equal(ui.elements.get("favorite-drawer").hidden, false);
  assert.equal(ui.elements.get("favorite-drawer").dataset.mode, "reading");
  assert.ok(exportSource(ui).readOnly);
  await exportCopy(ui).fire("click");
  const output = exportSource(ui);
  assert.equal(ui.document.activeElement, output);
  assert.equal(output.selectionStart, 0); assert.equal(output.selectionEnd, output.value.length);
  assert.equal(JSON.parse(output.value).batchId, fingerprintId);
  assert.equal(ui.elements.get("drawer-status").dataset.tone, "note");
  await ui.elements.get("favorite-drawer").fire("keydown", { key: "Escape" });
  assert.equal(exportSource(ui), undefined); assert.equal(ui.document.activeElement, control);
  assert.equal(ui.elements.get("history-scroll").scrollTop, 46);
});

test("a late export is discarded while the more recently requested batch waits its turn", async t => {
  const replies = new Map();
  const ui = await uiHarness({ bootstrap: boot([animation, fingerprint]), detail: details, search: "?view=history",
    exportBatch: batchId => new Promise(resolve => replies.set(batchId, () => resolve({ batchId, runs: [details(batchId)] }))) });
  t.after(() => { for (const reply of replies.values()) reply(); });
  await waitFor(() => exportControl(ui, animationId));
  const first = exportControl(ui, animationId).fire("click"); await waitFor(() => replies.has(animationId));
  await ui.elements.get("drawer-close").fire("click");
  const second = exportControl(ui, fingerprintId).fire("click");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(replies.has(fingerprintId), false);
  replies.get(animationId)(); await first;
  await waitFor(() => replies.has(fingerprintId));
  assert.equal(exportSource(ui).hidden, true);
  replies.get(fingerprintId)(); await second;
  assert.equal(JSON.parse(exportSource(ui).value).batchId, fingerprintId);
});

test("closing a pending export restores its opener and late data stays closed", async t => {
  let release;
  const reply = new Promise(resolve => { release = () => resolve({ batchId: fingerprintId, runs: [details(fingerprintId)] }); });
  t.after(release);
  const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: details, exportBatch: () => reply, search: "?view=history" });
  await waitFor(() => exportControl(ui, fingerprintId));
  const control = exportControl(ui, fingerprintId), pending = control.fire("click");
  await ui.elements.get("history-filter").fire("change"); assert.equal(exportCopy(ui).disabled, true);
  await ui.elements.get("drawer-close").fire("click"); assert.equal(ui.document.activeElement, control); release(); await pending;
  assert.equal(ui.elements.get("favorite-drawer").hidden, true); assert.equal(exportSource(ui), undefined);
});

test("export failure offers a retry and delayed clipboard failure cannot change a newer export", async t => {
  let attempts = 0, failCopy;
  const pendingCopy = new Promise((_resolve, reject) => { failCopy = () => reject(new Error("Clipboard unavailable")); });
  t.after(failCopy);
  const ui = await uiHarness({ bootstrap: boot([animation, fingerprint]), detail: details, search: "?view=history", writeClipboard: () => pendingCopy,
    exportBatch: batchId => { if (++attempts === 1) throw new Error("Temporary read failure"); return { batchId, runs: [details(batchId)] }; } });
  await waitFor(() => exportControl(ui, fingerprintId));
  await exportControl(ui, fingerprintId).fire("click");
  assert.equal(exportCopy(ui).disabled, true);
  assert.match(ui.elements.get("drawer-status").textContent, /Temporary read failure/);
  assert.equal(ui.elements.get("drawer-status").dataset.tone, "error");
  await buttons(ui, "drawer-content").find(item => item.textContent === "重试读取").fire("click");
  assert.equal(ui.elements.get("drawer-status").hidden, true);
  const copying = exportCopy(ui).fire("click");
  await ui.elements.get("drawer-close").fire("click");
  await exportControl(ui, animationId).fire("click"); failCopy(); await copying;
  assert.equal(JSON.parse(exportSource(ui).value).batchId, animationId);
  assert.equal(ui.elements.get("drawer-status").hidden, true);
  assert.equal(exportCopy(ui).disabled, false);
});

test("deleting an exported batch clears its displayed evidence and disables copying", async () => {
  const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: details, search: "?view=history",
    exportBatch: () => ({ batchId: fingerprintId, runs: [details(fingerprintId)] }) });
  await waitFor(() => exportControl(ui, fingerprintId)); await exportControl(ui, fingerprintId).fire("click");
  ui.event("removed", { ids: [fingerprintId] }); await waitFor(() => ui.elements.get("history-count").textContent === "0 批");
  assert.equal(ui.elements.get("favorite-drawer").hidden, true); assert.equal(exportSource(ui), undefined);
  assert.equal(exportCopy(ui), undefined);
  assert.equal(ui.copied.length, 0);
});

test("unchecking account pinning hides a pending account message and preserves cached picks for later", async t => {
  let release, count = 0;
  const reply = new Promise(resolve => { release = () => resolve([{ provider: "fixture", id: "main", name: "Main" }]); });
  t.after(release);
  const ui = await uiHarness({ bootstrap: boot(), detail: details, accounts: () => { count++; return reply; } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length);
  await ui.elements.get("fingerprint-tab").fire("click");
  const pin = ui.elements.get("fp-pin"); pin.checked = true; const loading = pin.fire("change");
  pin.checked = false; await pin.fire("change"); assert.equal(ui.elements.get("account-status").hidden, true);
  release(); await loading; assert.equal(ui.elements.get("account-status").hidden, true);
  pin.checked = true; await pin.fire("change"); assert.equal(count, 1); assert.equal(ui.elements.get("account-status").hidden, true);
});

test("reference refresh reports failure without a ready state and can be retried", async () => {
  let calls = 0;
  const ready = { state: "ready", meta: { builtAt: "fixture", modelCount: 70, sha256: "a".repeat(64) } };
  const ui = await uiHarness({ bootstrap: { ...boot(), bankStatus: ready }, detail: details,
    bank: () => { if (++calls === 1) throw new Error("Download unavailable"); return ready; } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length);
  await ui.elements.get("fingerprint-tab").fire("click"); await ui.elements.get("bank-refresh").fire("click");
  assert.equal(ui.elements.get("bank-status").dataset.state, "error"); assert.equal(ui.elements.get("bank-refresh").disabled, false);
  await ui.elements.get("bank-refresh").fire("click"); assert.equal(calls, 2);
  assert.equal(ui.elements.get("bank-status").dataset.state, "ready"); assert.equal(ui.elements.get("notice").hidden, true);
});

test("reopening fingerprint details retries a failed read without resampling", async () => {
  let reads = 0;
  const ui = await uiHarness({ bootstrap: boot([fingerprint]), detail: id => {
    if (++reads === 1) throw new Error("Temporary read failure"); return details(id);
  } });
  await waitFor(() => buttons(ui, "fingerprint-results").length);
  const disclose = buttons(ui, "fingerprint-results").find(item => item.attributes["aria-label"] === "指纹详情");
  await disclose.fire("click");
  await waitFor(() => ui.descendants(ui.elements.get("drawer-content")).some(item => item.textContent === "Temporary read failure"));
  assert.equal(reads, 1, "A failed read must wait for the user to retry");
  await ui.elements.get("drawer-close").fire("click"); await disclose.fire("click");
  await waitFor(() => ui.descendants(ui.elements.get("drawer-content")).some(item => item.textContent.includes("17, 300, 29")));
  assert.equal(reads, 2);
});

test("model names and providers occupy separate rows without a full-name disclosure", async () => {
  const ui = await uiHarness({ bootstrap: boot(), detail: details });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "strong").length);
  assert.equal(ui.descendants(ui.elements.get("model-list"), "strong")[0].textContent, "A very long model name");
  assert.equal(ui.descendants(ui.elements.get("model-list"), "small")[0].textContent, "Fixture");
  assert.equal(ui.elements.get("model-names-toggle"), undefined);
  ui.elements.get("provider").value = "fixture"; await ui.elements.get("provider").fire("change");
  assert.equal(ui.descendants(ui.elements.get("model-list"), "small").length, 0);
});

test("test views preserve batches while hidden animations unload and history cannot start tests", async () => {
  let sent;
  const ui = await uiHarness({ bootstrap: boot([animation, fingerprint]), detail: details, create: async body => { sent = body; return { runs: [{ ...fingerprint, status: "queued", revision: 0 }] }; } });
  await waitFor(() => ui.descendants(ui.elements.get("results"), "iframe").length === 1);
  const frame = ui.descendants(ui.elements.get("results"), "iframe")[0];
  const tab = ui.elements.get("fingerprint-tab"); assert.ok(tab, "Fingerprint needs a separate current view"); await tab.fire("click");
  assert.equal(ui.descendants(ui.elements.get("results"), "iframe").length, 0);
  assert.equal(ui.elements.get("generate-label").textContent, "开始检测"); assert.equal(ui.elements.get("animation-settings").hidden, true);
  assert.equal(ui.elements.get("fingerprint-settings").hidden, false); assert.equal(ui.descendants(ui.elements.get("fingerprint-results"), "article").length, 1);
  assert.equal(ui.descendants(ui.elements.get("fingerprint-results"), "iframe").length, 0);
  await ui.elements.get("history-tab").fire("click"); assert.equal(ui.elements.get("generate-label").textContent, "开始检测");
  const pick = ui.descendants(ui.elements.get("model-list"), "input")[0]; pick.checked = true; await pick.fire("change");
  ui.elements.get("prompt").value = ""; ui.elements.get("max-tokens").value = "131072"; ui.elements.get("concurrency").value = "12";
  await ui.elements.get("generate").fire("click");
  assert.equal(sent, undefined); assert.equal(ui.elements.get("generate").disabled, true);
  await tab.fire("click"); await ui.elements.get("generate").fire("click");
  assert.equal(sent.kind, "fingerprint"); assert.equal(sent.prompt, undefined); assert.equal(sent.concurrency, 12); assert.equal(sent.maxTokens, 131072);
  assert.equal(tab.attributes["aria-selected"], "true");
  await ui.elements.get("current-tab").fire("click"); assert.equal(ui.descendants(ui.elements.get("results"), "iframe")[0].src, frame.src);
});

test("fingerprint cards reveal evidence on demand and history supports mode filtering and JSON export", async () => {
  const reads = [], exports = [];
  const ui = await uiHarness({ bootstrap: boot([animation, fingerprint]), detail: id => { reads.push(id); return details(id); },
    exportBatch: id => { exports.push(id); return { batchId: id, kind: "fingerprint", runs: [details(fingerprintId)] }; } });
  await waitFor(() => ui.elements.get("history-count").textContent === "2 批");
  await ui.elements.get("fingerprint-tab").fire("click");
  assert.equal(reads.includes(fingerprintId), false, "Overview already has the ranking and must not load raw samples");
  const disclose = buttons(ui, "fingerprint-results").find(item => item.attributes["aria-label"] === "指纹详情"); assert.ok(disclose); await disclose.fire("click");
  await waitFor(() => ui.descendants(ui.elements.get("drawer-content")).some(item => item.textContent.includes("17, 300, 29")));
  assert.ok(reads.includes(fingerprintId));
  await ui.elements.get("drawer-close").fire("click");
  const filter = ui.elements.get("history-filter"); assert.ok(filter); filter.value = "fingerprint"; await filter.fire("change");
  const rows = buttons(ui, "history-list").filter(item => item.className === "history-row"); assert.equal(rows.length, 1); await rows[0].fire("click");
  const exportButton = buttons(ui, "history-list").find(item => item.attributes["aria-label"]?.startsWith("导出")); assert.ok(exportButton); await exportButton.fire("click");
  assert.deepEqual(exports, [fingerprintId]); assert.equal(ui.elements.get("favorite-drawer").hidden, false);
  assert.equal(JSON.parse(exportSource(ui).value).batchId, fingerprintId);
  await exportCopy(ui).fire("click"); assert.equal(JSON.parse(ui.copied[0]).kind, "fingerprint");
  assert.equal(ui.elements.get("drawer-status").dataset.tone, "success");
  assert.equal(ui.descendants(ui.elements.get("history-results"), "iframe").length, 0);
});

test("reference updates and cached account loading are explicit and per-model account picks survive provider changes", async () => {
  const calls = [], accountCalls = [], creates = [];
  const ui = await uiHarness({ bootstrap: boot(), detail: details, bank: async path => { calls.push(path); return { state: "ready", meta: { builtAt: "test-bank", modelCount: 70, sha256: "a".repeat(64) } }; },
    accounts: async () => { accountCalls.push(1); return [{ provider: "fixture", id: "北冥", name: "Main" }]; }, create: async body => { creates.push(body); return { runs: [{ ...fingerprint, status: "queued", revision: 0 }] }; } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length === 1);
  assert.deepEqual(calls, []); assert.deepEqual(accountCalls, []);
  await ui.elements.get("fingerprint-tab").fire("click"); assert.deepEqual(calls, []);
  await ui.elements.get("bank-refresh").fire("click"); assert.deepEqual(calls, ["api/fingerprint/bank/refresh"]);
  assert.ok(ui.elements.get("bank-status").textContent.includes("就绪"));
  const pick = ui.descendants(ui.elements.get("model-list"), "input")[0]; pick.checked = true; await pick.fire("change");
  const pin = ui.elements.get("fp-pin"); pin.checked = true; await pin.fire("change"); assert.deepEqual(accountCalls, [1]);
  const account = ui.descendants(ui.elements.get("selected-models"), "input").find(item => item.attributes["aria-label"]?.includes("固定账号")); assert.ok(account);
  account.value = "北冥"; await account.fire("input"); ui.elements.get("provider").value = "fixture"; await ui.elements.get("provider").fire("change");
  ui.elements.get("fp-strict").checked = true; ui.elements.get("fp-api").value = "messages";
  await ui.elements.get("generate").fire("click");
  assert.equal(creates[0].models[0].account, "北冥"); assert.equal(creates[0].strict, true); assert.equal(creates[0].api, "messages");
});

test("the upstream update marker stays inline and clears only after the user refreshes the bank", async () => {
  const ui = await uiHarness({ bootstrap: { ...boot(), bankStatus: { state: "ready", updateAvailable: true, meta: { modelCount: 70 } } }, detail: details,
    bank: async path => path.endsWith("/refresh") ? { state: "ready", updateAvailable: false, meta: { modelCount: 70 } } : { state: "ready", updateAvailable: true, meta: { modelCount: 70 } } });
  const badge = ui.elements.get("bank-update-badge");
  await waitFor(() => !badge.hidden);
  assert.equal(badge.hidden, false); assert.equal(badge.textContent, "有更新");
  assert.equal(ui.elements.get("bank-refresh").getAttribute("aria-label"), "有更新，更新参考库");
  await ui.elements.get("bank-refresh").fire("click");
  assert.equal(badge.hidden, true, "The marker clears when the selected upstream snapshot is installed");
});

test("reference check failures remain visible alongside the usable cached bank and last successful check", async () => {
  const lastSuccessfulCheckAt = Date.parse("2026-11-27T08:00:00Z");
  const ui = await uiHarness({ bootstrap: { ...boot(), bankStatus: { state: "ready", checkError: "参考库检查 HTTP 503", lastCheckedAt: lastSuccessfulCheckAt + 300000, lastSuccessfulCheckAt, meta: { modelCount: 70 } } }, detail: details });
  await waitFor(() => ui.elements.get("bank-status").textContent.includes("就绪"));
  assert.ok(ui.elements.get("bank-status").textContent.includes("检查失败"), "The failure must be visible even while bank details are collapsed");
  assert.ok(ui.elements.get("bank-meta").textContent.includes("检查失败"));
  assert.ok(ui.elements.get("bank-meta").textContent.includes("503"));
  assert.ok(ui.elements.get("bank-meta").textContent.includes("最近成功"));
  assert.equal(ui.elements.get("bank-refresh").disabled, false);
});

test("an older backend explains unavailable fingerprint detection without sending new endpoints", async () => {
  const calls = [];
  const ui = await uiHarness({ bootstrap: { ...boot(), fingerprintAvailable: false, batchExport: false, batchCancel: false }, detail: details, create: async body => { calls.push(body); return {}; } });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length);
  await ui.elements.get("fingerprint-tab").fire("click"); assert.equal(ui.elements.get("generate").disabled, true);
  assert.ok(ui.elements.get("fingerprint-unavailable").textContent.includes("重新开启"));
  assert.equal(ui.elements.get("bank-refresh").disabled, true); assert.deepEqual(calls, []);
  await ui.elements.get("current-tab").fire("click"); assert.equal(ui.elements.get("generate").disabled, false);
});

test("a provider-menu fingerprint action selects that provider only when sent by the Magpie parent", async () => {
  const ui = await uiHarness({ bootstrap: boot(), detail: details });
  await waitFor(() => ui.descendants(ui.elements.get("model-list"), "input").length);
  const action = { magpie: 1, event: "action", data: { id: "fingerprint", provider: { id: "fixture", name: "Fixture" } } };
  ui.message({ source: {}, data: action }); assert.equal(ui.elements.get("provider").value, "");
  ui.message({ source: ui.parent, data: action });
  assert.equal(ui.elements.get("provider").value, "fixture"); assert.equal(ui.elements.get("fingerprint-tab").attributes["aria-selected"], "true");
});
