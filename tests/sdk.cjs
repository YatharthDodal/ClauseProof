// Runs the installed Gemini SDK against a local stand-in endpoint. Proves the request format and error handling, not the model.
"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const { createProvider } = require("../server/gemini.js");
const { assistedReview } = require("../server/reviewer.js");
let passed = 0; const failures = [];
async function check(name, fn) { try { await fn(); passed++; } catch (e) { failures.push(name); console.error(`FAIL ${name}\n  ${e.message}`); } }
const PAY = "Buyer must settle each undisputed invoice a fortnight after receipt.";
const call = (id, name, args) => ({ type: "function_call", id, name, arguments: args });
(async () => {
  const seen = []; let reply;
  const api = http.createServer((req, res) => { let d = ""; req.on("data", x => d += x); req.on("end", () => { seen.push({ url: req.url, method: req.method, key: req.headers["x-goog-api-key"], body: JSON.parse(d || "{}") }); reply(res, seen.length); }); });
  await new Promise(r => api.listen(0, "127.0.0.1", r));
  const provider = createProvider("TEST-KEY", { httpOptions: { baseUrl: `http://127.0.0.1:${api.address().port}` } });
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const go = limits => assistedReview({ text: PAY, provider, model: "stand-in", limits });

  await check("three real SDK turns keep signatures, IDs and tool results", async () => {
    const turns = [[{ type: "thought", signature: "c2ln", summary: [] }, call("a", "read_evidence", { spanIds: ["c1"], includeNeighbors: false }), call("b", "lookup_playbook", { ruleIds: ["PAY"] })], [call("c", "check_facts", { candidates: [{ ruleId: "PAY", obligation: "payment_due", spanId: "c1", quote: PAY }] })], [call("d", "submit_review", { items: [{ factId: "f1", interpretation: "Due in 14 days.", reason: "Early." }] })]];
    reply = (res, n) => json(res, 200, { id: `i${n}`, object: "interaction", status: "requires_action", model: "stand-in", created: "2026-12-30T00:00:00Z", updated: "2026-12-30T00:00:00Z", steps: turns[n - 1] });
    const r = await go(); assert.equal(r.ok, true, r.message); assert.equal(r.items[0].outcome, "verified"); assert.equal(seen.length, 3);
    assert.match(seen[0].url, /\/interactions$/); assert.equal(seen[0].method, "POST"); assert.equal(seen[0].key, "TEST-KEY"); assert.ok(seen.every(s => !s.url.includes("TEST-KEY")));
    const b = seen[1].body; assert.equal(b.store, false); assert.equal(b.model, "stand-in"); assert.equal(b.tools.length, 4); assert.equal(b.tools[0].parameters.type, "object"); assert.equal(b.generation_config.tool_choice, "any"); assert.match(b.system_instruction, /untrusted evidence/);
    assert.deepEqual(b.input[1], turns[0][0]); assert.deepEqual(b.input[2], turns[0][1]); assert.equal(b.input[4].call_id, "a"); assert.equal(b.input[4].type, "function_result"); assert.match(b.input[4].result[0].text, /a fortnight after receipt/);
  });
  for (const [status, body, reason] of [[429, { error: { code: 429, message: "quota" } }, "quota"], [400, { error: { code: 400, message: "API key not valid. Please pass a valid API key." } }, "key"], [404, { error: { code: 404, message: "model" } }, "model"], [503, { error: { code: 503, message: "busy" } }, "service"]])
    await check(`HTTP ${status} becomes "${reason}"`, async () => { reply = res => json(res, status, body); const r = await go(); assert.equal(r.ok, false); assert.equal(r.stopReason, reason); });
  await check("a slow answer times out", async () => { reply = () => {}; const at = Date.now(), r = await go({ turnMs: 150 }); assert.equal(r.stopReason, "timeout"); assert.ok(Date.now() - at < 2000); });
  await check("a reply that is not JSON gives no result", async () => { reply = res => { res.writeHead(200, { "content-type": "application/json" }); res.end("<html>"); }; assert.equal((await go()).ok, false); });
  api.closeAllConnections(); api.close();
  console.log(`${passed} SDK format checks passed, ${failures.length} failed (local stand-in, no live model)`);
  process.exitCode = failures.length ? 1 : 0;
})();
