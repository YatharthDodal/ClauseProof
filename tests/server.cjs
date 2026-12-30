// Server checks over real HTTP on a random local port, with a scripted provider. No outside network.
"use strict";
const assert = require("node:assert/strict");
const http = require("node:http");
const { createServer } = require("../server/index.js");
const { samples } = require("../docs/samples.js");
let passed = 0; const failures = [];
async function check(name, fn) { try { await fn(); passed++; } catch (e) { failures.push(name); console.error(`FAIL ${name}\n  ${e.message}`); } }
const start = (env, provider, limits) => new Promise(r => { const s = createServer({ env, provider, limits }); s.listen(0, "127.0.0.1", () => r({ s, port: s.address().port })); });
function send(port, { method = "GET", path = "/", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port, host: "127.0.0.1", method, path, headers: { host: `localhost:${port}`, ...headers } }, res => { let d = ""; res.on("data", x => d += x); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: d, json: () => JSON.parse(d) })); });
    req.on("error", reject); req.end(body);
  });
}
const post = (port, body, headers = {}) => send(port, { method: "POST", path: "/api/review", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const ask = extra => ({ requestId: "r1", consent: true, ...extra });
const quick = { create: async p => p.input.some(s => s.type === "function_result") ? { steps: [{ type: "function_call", id: "b", name: "submit_review", arguments: { items: [] } }] } : { steps: [{ type: "function_call", id: "a", name: "read_evidence", arguments: { spanIds: ["c1"], includeNeighbors: false } }] } };
const KEY = "TEST-KEY-DO-NOT-SHOW", local = { GEMINI_API_KEY: KEY, GEMINI_MODEL: "mock-model" };

(async () => {
  const a = await start(local, quick), none = await start({}), hosted = await start({ ...local, HOST: "0.0.0.0", REVIEWS_PER_MINUTE: "2" }, quick);
  await check("serves the app with same-origin connections only", async () => {
    const page = await send(a.port);
    assert.equal(page.status, 200); assert.match(page.text, /connect-src 'self'/); assert.doesNotMatch(page.text, /connect-src 'none'/); assert.match(page.text, /remote\.js/);
    for (const f of ["config", "router", "tools", "facts", "agent", "merge", "outputs", "samples", "remote", "ui"]) assert.equal((await send(a.port, { path: `/${f}.js` })).status, 200, f);
  });
  await check("private files are not served", async () => {
    for (const path of ["/.env.local", "/../.env.local", "/..%2f.env.local", "/server/index.js", "/package.json", "/tests/review.cjs", "/node_modules/ws/index.js", "/%2e%2e/package.json"]) assert.equal((await send(a.port, { path })).status, 404, path);
  });
  await check("status names the state and never the key", async () => {
    const s = await send(a.port, { path: "/api/status" }); assert.equal(s.json().gemini, "configured"); assert.equal(s.json().customText, true); assert.doesNotMatch(s.text, /TEST-KEY/); assert.equal(s.headers["cache-control"], "no-store");
    assert.equal((await send(none.port, { path: "/api/status" })).json().gemini, "no_key");
  });
  await check("a local review runs and is not stored", async () => {
    const r = await post(a.port, ask({ text: "Buyer shall pay within 30 days of receipt." })); assert.equal(r.status, 200); assert.equal(r.json().ok, true); assert.equal(r.json().requestId, "r1"); assert.equal(r.headers["cache-control"], "no-store"); assert.doesNotMatch(r.text, /TEST-KEY/);
  });
  await check("without a key the reason is clear", async () => { const r = await post(none.port, ask({ sampleId: "unusual" })); assert.equal(r.status, 503); assert.equal(r.json().stopReason, "no_key"); assert.equal(r.json().ok, false); });
  await check("malformed requests are refused", async () => {
    for (const [body, status] of [["{", 400], [[], 400], [{ requestId: "r1", text: "x" }, 400], [ask({ text: "x", extra: 1 }), 400], [ask({}), 400], [ask({ sampleId: "nope" }), 400], [ask({ sampleId: "deal", text: "x" }), 400], [ask({ text: "x".repeat(20001) }), 413], [ask({ text: "x".repeat(70000) }), 413], [{ ...ask({ text: "x" }), requestId: "<b>" }, 400]]) assert.equal((await post(a.port, body)).status, status, JSON.stringify(body).slice(0, 60));
    assert.equal((await post(a.port, ask({ text: "x" }), { "content-type": "text/plain" })).status, 415);
    assert.equal((await send(a.port, { path: "/api/review" })).status, 405);
  });
  await check("other sites cannot start a review", async () => {
    assert.equal((await post(a.port, ask({ sampleId: "deal" }), { origin: "https://evil.example" })).status, 403);
    assert.equal((await post(a.port, ask({ sampleId: "deal" }), { "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await post(a.port, ask({ sampleId: "deal" }), { host: "evil.example" })).status, 403);
    assert.equal((await post(a.port, ask({ sampleId: "deal" }), { origin: `http://localhost:${a.port}` })).status, 200);
  });
  await check("a hosted copy sends only samples, and limits each client", async () => {
    assert.equal((await send(hosted.port, { path: "/api/status" })).json().customText, false);
    const r = await post(hosted.port, ask({ text: samples[1].text })); assert.equal(r.status, 403); assert.equal(r.json().stopReason, "custom_text");
    assert.equal((await post(hosted.port, ask({ sampleId: "deal" }))).status, 200); assert.equal((await post(hosted.port, ask({ sampleId: "deal" }))).status, 200);
    assert.equal((await post(hosted.port, ask({ sampleId: "deal" }))).status, 429);
  });
  await check("closing the request cancels the Gemini work", async () => {
    let aborted; const seen = new Promise(r => { aborted = r; });
    const h = await start(local, { create: (p, o) => new Promise((_, no) => o.signal.addEventListener("abort", () => { aborted(true); no(new Error("aborted")); })) });
    const req = http.request({ port: h.port, host: "127.0.0.1", method: "POST", path: "/api/review", headers: { host: "localhost", "content-type": "application/json" } }); req.on("error", () => {});
    req.end(JSON.stringify(ask({ sampleId: "deal" }))); setTimeout(() => req.destroy(), 80);
    assert.equal(await Promise.race([seen, new Promise(r => setTimeout(() => r(false), 3000))]), true); h.s.close();
  });
  for (const x of [a, none, hosted]) { x.s.closeAllConnections(); x.s.close(); }
  console.log(`${passed} server checks passed, ${failures.length} failed`);
  process.exitCode = failures.length ? 1 : 0;
})();
