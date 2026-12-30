// Serves the static app and one review route from the same origin. Contract text is held in memory for one request and never logged.
"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { assistedReview, LIMITS } = require("./reviewer.js");
const { samples } = require("../docs/samples.js");
const Agent = require("../docs/agent.js");

const DOCS = path.join(__dirname, "..", "docs");
const PUBLIC = path.join(__dirname, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const BODY_LIMIT = 64 * 1024;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

const whole = (v, fallback, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : fallback; };

function loadAssets() {
  const files = new Map();
  for (const [dir, only] of [[DOCS, null], [PUBLIC, ["remote.js"]]])
    for (const name of only || fs.readdirSync(dir)) if (TYPES[path.extname(name)]) files.set(`/${name}`, { body: fs.readFileSync(path.join(dir, name)), type: TYPES[path.extname(name)] });
  // The static build blocks every connection. When this server is present, the page may talk to this origin only.
  const html = files.get("/index.html").body.toString("utf8");
  const served = html.replace("connect-src 'none'", "connect-src 'self'").replace('<script defer src="./ui.js"></script>', '<script defer src="./remote.js"></script>\n  <script defer src="./ui.js"></script>');
  if (!served.includes("connect-src 'self'") || !served.includes("./remote.js")) throw new Error("docs/index.html no longer matches what the server expects.");
  files.set("/index.html", { body: Buffer.from(served), type: TYPES[".html"] });
  files.set("/", files.get("/index.html"));
  return files;
}

function createServer({ env = process.env, provider = null, limits = {} } = {}) {
  const key = (env.GEMINI_API_KEY || "").trim(), model = (env.GEMINI_MODEL || "").trim();
  const host = env.HOST || "127.0.0.1";
  // Free text goes to Gemini only when the server listens on this computer alone. A hosted copy accepts fixed samples.
  const customText = LOOPBACK.has(host);
  const perMinute = whole(env.REVIEWS_PER_MINUTE, 6, 1, 60), perDay = whole(env.REVIEWS_PER_DAY, 100, 1, 10000), concurrent = whole(env.MAX_CONCURRENT_REVIEWS, 2, 1, 10);
  const budget = { ...limits, totalMs: limits.totalMs || whole(env.REVIEW_TIMEOUT_MS, LIMITS.totalMs, 1000, 90000) };
  const state = !key && !provider ? "no_key" : !model ? "no_model" : "configured";
  let client = provider;
  const files = loadAssets(), hits = new Map();
  let active = 0, day = "", today = 0;

  const send = (res, status, body, extra = {}) => {
    if (res.headersSent || res.destroyed) return;
    const data = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": data.length, "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra });
    res.end(data);
  };
  const fail = (res, status, reason, message, extra) => send(res, status, { ok: false, stopReason: reason, message }, extra);

  function sameOrigin(req) {
    const name = String(req.headers.host || "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    if (customText && !LOOPBACK.has(name)) return false; // stops another site from reaching a local server through DNS
    const origin = req.headers.origin;
    if (!origin) return req.headers["sec-fetch-site"] === undefined || req.headers["sec-fetch-site"] === "same-origin";
    try { return new URL(origin).host === req.headers.host; } catch (e) { return false; }
  }
  function client_(req) {
    // Behind a hosting proxy, the last forwarded address is the one that proxy saw.
    const forwarded = env.TRUST_PROXY === "1" && String(req.headers["x-forwarded-for"] || "").split(",").pop().trim();
    return forwarded || req.socket.remoteAddress || "unknown";
  }
  function admit(req) {
    const now = Date.now(), date = new Date(now).toISOString().slice(0, 10);
    if (date !== day) { day = date; today = 0; }
    for (const [k, list] of hits) { const keep = list.filter(t => now - t < 60000); keep.length ? hits.set(k, keep) : hits.delete(k); }
    const who = client_(req), list = hits.get(who) || [];
    if (list.length >= perMinute) return "Too many reviews in one minute. Wait, then retry.";
    if (today >= perDay) return "This server has used its Gemini reviews for today.";
    if (active >= concurrent) return "Other reviews are running. Try again shortly.";
    hits.set(who, [...list, now]); today++;
    return null;
  }
  function readBody(req) {
    return new Promise((resolve, reject) => {
      const parts = []; let size = 0;
      req.on("data", d => { size += d.length; if (size > BODY_LIMIT) { reject(Object.assign(new Error("too large"), { tooLarge: true })); req.pause(); } else parts.push(d); });
      req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
      req.on("error", reject);
    });
  }

  async function review(req, res) {
    if (!sameOrigin(req)) return fail(res, 403, "origin", "Reviews can only be started from this app.");
    if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return fail(res, 415, "type", "Send JSON.");
    let body;
    try { body = JSON.parse(await readBody(req)); }
    catch (e) { return e.tooLarge ? fail(res, 413, "size", "The request is too large.", { connection: "close" }) : fail(res, 400, "request", "The request is not valid JSON."); }
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(k => !["requestId", "sampleId", "text", "consent"].includes(k)) || !/^[\w-]{1,64}$/.test(body.requestId || "")) return fail(res, 400, "request", "The request has unknown or missing fields.");
    if (body.consent !== true) return fail(res, 400, "consent", "Confirm that the text may be sent to Gemini.");
    const sample = body.sampleId === undefined ? null : samples.find(s => s.id === body.sampleId);
    if (body.sampleId !== undefined && !sample) return fail(res, 400, "sample", "There is no such sample.");
    if (!sample && !customText) return fail(res, 403, "custom_text", "On this hosted copy Gemini reads only the built-in examples. Your text was reviewed locally.");
    if (sample && body.text !== undefined) return fail(res, 400, "request", "Send a sample or text, not both.");
    const text = sample ? sample.text : body.text;
    if (typeof text !== "string" || !text.trim()) return fail(res, 400, "request", "There is no agreement text.");
    if (text.length > Agent.LIMITS.characters) return fail(res, 413, "size", "The agreement is longer than the review limit.");
    if (state !== "configured") return fail(res, 503, state, state === "no_key" ? "This server has no Gemini key." : "This server has no Gemini model set.");
    const refused = admit(req);
    if (refused) return fail(res, 429, "busy", refused, { "retry-after": "60" });

    const stop = new AbortController();
    res.on("close", () => { if (!res.writableFinished) stop.abort(); });
    active++;
    try {
      client = client || require("./gemini.js").createProvider(key);
      const result = await assistedReview({ text, provider: client, model, signal: stop.signal, limits: budget });
      send(res, 200, { ...result, requestId: body.requestId });
    } catch (e) {
      e instanceof Error && e.name === "ReviewError" ? fail(res, 400, "request", e.message) : fail(res, 500, "server", "The Gemini review stopped because of a server error.");
    } finally { active--; }
  }

  return http.createServer((req, res) => {
    const url = (req.url || "/").split("?")[0];
    if (url === "/api/status") {
      if (req.method !== "GET") return fail(res, 405, "method", "Use GET.", { allow: "GET" });
      return send(res, 200, { gemini: state, model: state === "configured" ? model : null, customText, samples: samples.map(s => s.id), limits: { characters: Agent.LIMITS.characters, turns: budget.turns || LIMITS.turns, toolCalls: budget.toolCalls || LIMITS.toolCalls, seconds: Math.round(budget.totalMs / 1000) } });
    }
    if (url === "/api/review") {
      if (req.method !== "POST") return fail(res, 405, "method", "Use POST.", { allow: "POST" });
      return void review(req, res);
    }
    const file = files.get(url);
    if (!file) { res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" }); return res.end("Not found"); }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }); return res.end(); }
    res.writeHead(200, {
      "content-type": file.type, "content-length": file.body.length, "cache-control": "no-cache", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      ...(file.type.startsWith("text/html") ? { "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" } : {})
    });
    res.end(req.method === "HEAD" ? undefined : file.body);
  });
}

if (require.main === module) {
  const port = whole(process.env.PORT, 4173, 1, 65535), host = process.env.HOST || "127.0.0.1";
  createServer().listen(port, host, () => {
    const ready = process.env.GEMINI_API_KEY ? process.env.GEMINI_MODEL ? `Gemini set to ${process.env.GEMINI_MODEL}` : "Gemini off: GEMINI_MODEL is not set" : "Gemini off: no key. Local reviews work.";
    console.log(`ClauseProof on http://${LOOPBACK.has(host) ? "localhost" : host}:${port}. ${ready}`);
  });
}
module.exports = { createServer };
