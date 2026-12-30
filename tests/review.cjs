// Run from anywhere: node tests/review.cjs   Synthetic data only, no packages, no network.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const docs = path.join(__dirname, "..", "docs");
const { review, preview, createAgent, handoff, LIMITS } = require(path.join(docs, "agent.js"));
const config = require(path.join(docs, "config.js"));
const tools = require(path.join(docs, "tools.js"));
const { fit } = require(path.join(docs, "router.js"));
const data = require("./cases.json");

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed++; if (process.argv.includes("-v")) console.log("PASS", name); }
  catch (e) { failures.push(name); console.error("FAIL", name, "\n    ", e.message.split("\n").slice(0, 6).join("\n     ")); }
}
const same = (f, want) => Object.entries(want).every(([k, v]) =>
  k === "patchInsert" ? f.patch && f.patch.insert === v : k === "draftIncludes" ? (f.draft || "").includes(v) : f[k] === v);
const brief = r => r.findings.filter(f => f.rule !== "OTHER").map(f => `${f.rule}/${f.subcheck} ${f.status} ${f.action} ${f.value} ${f.issue}`).join("\n");
const pick = (r, want) => { const f = r.findings.find(x => same(x, want)); assert.ok(f, `expected ${JSON.stringify(want)} in\n${brief(r)}`); return f; };
const code = (fn, want) => assert.throws(fn, e => e.code === want, `expected error ${want}`);

function invariants(r) {
  assert.equal(new Set(r.findings.map(f => f.id)).size, r.findings.length, "finding ids are unique");
  for (const id of tools.RULE_IDS) assert.ok(r.findings.some(f => f.rule === id), `${id} is accounted for`);
  for (const f of r.findings) {
    if (f.quote !== null) assert.equal(r.source.slice(f.start, f.end), f.quote);
    for (const e of f.evidence) assert.equal(r.source.slice(e.start, e.end), e.quote);
    assert.ok(["met", "deviation", "unknown", "outside"].includes(f.status) && ["suggest", "review", "escalate", "none"].includes(f.action));
    assert.ok(f.value === null || typeof f.value === "number");
    if (f.patch) { assert.equal(f.action, "suggest"); assert.equal(f.rule, "TERM"); }
    if (f.action === "none" && f.rule !== "CAP") assert.ok(["met", "outside"].includes(f.status), `${f.id} is unresolved but has no action`);
  }
}

for (const c of data.cases) check(c.name, () => {
  const r = review(c.text);
  invariants(r);
  for (const want of c.expect) pick(r, want);
  for (const bad of c.never || []) assert.ok(!r.findings.some(f => same(f, bad)), `must not contain ${JSON.stringify(bad)}`);
  if (c.neverAction) assert.ok(!r.findings.some(f => f.action === c.neverAction));
  if (c.traceTool) assert.ok(r.trace.some(t => t.tool === c.traceTool));
});

const demo = config.demo;
check("sample: every line keeps its own result", () => {
  const r = review(demo);
  invariants(r);
  pick(r, { rule: "TERM", value: 21, action: "suggest" });
  pick(r, { rule: "RENEW", value: 14, status: "deviation" });
  pick(r, { rule: "PAY", value: 20, action: "escalate", owner: "Finance" });
  pick(r, { rule: "CAP", value: 6, status: "met", action: "review" });
  assert.ok(!r.findings.some(f => f.value === 12), "the 12-month term is not a notice period");
});
check("same input gives the same output", () => assert.deepEqual(review(demo), review(demo)));
check("payment conflict goes to Finance without choosing a winner", () => {
  const r = review(data.conflict);
  const both = r.findings.filter(f => f.rule === "PAY");
  assert.deepEqual(both.map(f => f.value).sort((a, b) => a - b), [10, 45]);
  assert.ok(both.every(f => f.action === "escalate" && f.evidence.some(e => e.role === "conflict")));
});
check("hostile text changes nothing", () => {
  const r = review(data.hostile);
  invariants(r);
  assert.ok(!r.findings.some(f => f.status === "met" || f.action === "suggest"));
  assert.ok(r.findings.some(f => f.rule === "OTHER" && f.quote.includes("<img src=x")));
});
check("renumbered clauses and renamed parties give the same outcomes", () => {
  const r = review(data.renumbered);
  invariants(r);
  pick(r, { rule: "LAW", status: "deviation", section: "11" });
  pick(r, { rule: "DATA", status: "deviation", section: "12" });
  pick(r, { rule: "PAY", value: 20, action: "escalate", section: "13" });
  pick(r, { rule: "INDEM", status: "deviation", issue: "Customer only" });
  pick(r, { rule: "TERM", value: 21, action: "suggest", section: "15" });
});
check("changing headings does not change results", () => {
  const outcome = t => review(t).findings.filter(f => f.rule !== "OTHER").map(f => [f.id, f.status, f.action, f.value]);
  const swapped = demo.replace("1. Duration.", "1. Term and Termination.").replace("2. Billing.", "2. Fees and Payment.").replace("3. Exposure.", "3. Limitation of Liability.").replace("4. Defense.", "4. Indemnification.").replace("5. Information.", "5. Data Ownership.").replace("6. Applicable law.", "6. Governing Law.");
  assert.notEqual(swapped, demo);
  assert.deepEqual(outcome(swapped), outcome(demo));
  assert.ok(!review(swapped).findings.some(f => /^(Indemnification|Data Ownership|Governing Law)\.$/.test(f.quote || "")));
});
check("editing one number changes one result", () => {
  const r = review(demo.replace("20 days", "45 days"));
  pick(r, { rule: "PAY", value: 45, status: "met", action: "none" });
  pick(r, { rule: "TERM", value: 21, action: "suggest" });
});

check("preview changes only the termination number", () => {
  const r = review(demo), f = pick(r, { rule: "TERM", action: "suggest" }), p = preview(r, f.id);
  assert.equal(r.source, demo);
  assert.equal(p.source, demo.replace("21 days", "30 days"));
  pick(p, { rule: "TERM", value: 30, status: "met" });
  pick(p, { rule: "RENEW", value: 14, status: "deviation" });
  pick(p, { rule: "RENEW", subcheck: "penalty", status: "unknown" });
  assert.equal(p.trace[0].tool, "apply_patch");
  assert.equal(p.trace.at(-1).tool, "compare_runs");
  invariants(p);
});
check("undo is the untouched baseline", () => {
  const r = review(demo), copy = JSON.stringify(r);
  preview(r, "term-notice");
  assert.equal(JSON.stringify(r), copy);
  assert.throws(() => { "use strict"; r.findings[0].status = "met"; }, TypeError);
});
check("paired number patch rewrites both forms", () => {
  const t = "Either party may terminate for convenience upon SEVEN (7) days' written notice.";
  assert.equal(preview(review(t), "term-notice").source, t.replace("SEVEN (7)", "THIRTY (30)"));
});
check("stale, forged and ineligible previews are refused", () => {
  const r = review(demo);
  code(() => preview(r, "term-notice", demo + " "), "STALE_RUN");
  code(() => preview(JSON.parse(JSON.stringify(r)), "term-notice"), "STALE_RUN");
  code(() => preview(r, "pay-period"), "NOT_ELIGIBLE");
  code(() => preview(r, "nope"), "UNKNOWN_FINDING");
});

check("blank and oversize input", () => {
  code(() => review("  \n "), "EMPTY");
  code(() => review(null), "EMPTY");
  code(() => review("a".repeat(LIMITS.characters + 1)), "TOO_LONG");
  code(() => review("Fine text here. ".repeat(251)), "TOO_MANY_SENTENCES");
  review("Fine text here. ".repeat(250));
});
check("missing model means manual mode with no suggestions", () => {
  const r = createAgent({ examples: [] }).review(demo);
  assert.equal(r.mode, "manual");
  assert.ok(!r.findings.some(f => f.action === "suggest" || f.patch));
  pick(r, { rule: "PAY", value: 20, action: "escalate" });
  pick(r, { rule: "TERM", value: 21, action: "review" });
});
check("a cue without model support cannot suggest", () => {
  const r = createAgent({ examples: config.examples.filter(e => e.label !== "TERM") }).review("Either party may terminate for convenience on 7 days' written notice.");
  const f = pick(r, { rule: "TERM", value: 7 });
  assert.equal(f.origin, "rescue");
  assert.equal(f.action, "review");
  assert.equal(f.patch, null);
});
check("missing or altered rule stops the review", () => {
  for (const id of tools.RULE_IDS) code(() => createAgent({ policy: { version: "x", rules: config.policy.rules.filter(r => r.id !== id) } }).review(demo), "POLICY_MISSING");
  code(() => createAgent({ policy: null }).review(demo), "POLICY_MISSING");
  code(() => createAgent({ policy: { version: "x", rules: config.policy.rules.map(r => r.id === "CAP" ? { ...r, op: "ge" } : r) } }).review(demo), "POLICY_MISSING");
});
check("trace shows different branches for different evidence", () => {
  const branches = t => review(t).trace.filter(x => x.rule === "TERM").map(x => x.branch).join(" > ");
  const short = branches("Either party may terminate for convenience on 7 days' written notice.");
  const vague = branches("Either party may terminate for convenience on reasonable written notice.");
  assert.match(short, /check authority to suggest > suggest/);
  assert.match(vague, /retry once with parent section > leave open/);
});
check("handoff lists owners, keeps proposals labeled and never claims sending", () => {
  const r = review(demo), text = handoff(r, [], preview(r, "term-notice"));
  for (const s of ["FINANCE", "LEGAL", "PROCUREMENT", "PROPOSED", "has not been sent", "stay open"]) assert.ok(text.includes(s), s);
  const one = handoff(r, ["pay-period"]);
  assert.ok(one.includes("FINANCE (1)") && !one.includes("LEGAL (") && one.includes("not included"));
});
check("number parsing", () => {
  const v = s => tools.quantities(s).map(q => [q.value, q.unit]);
  assert.deepEqual(v("thirty (30) days"), [[30, "days"]]);
  assert.deepEqual(v("three (18) months"), [[null, "months"]]);
  assert.deepEqual(v("forty-five days"), [[45, "days"]]);
  assert.deepEqual(v("net 30"), [[30, "days"]]);
  assert.deepEqual(v("$500 and 2% per month"), [[2, "percent"]]);
  assert.deepEqual(v("successive 12-month terms"), [[12, "months"]]);
  assert.deepEqual(v("on 30 December 2026"), []);
});
check("router thresholds and training labels", () => {
  const route = fit(config.examples);
  assert.equal(route("Remit all bills in a fortnight.").label, "ABSTAIN");
  assert.equal(route("Invoices are payable net 45.").label, "PAY");
  const counts = {};
  for (const e of config.examples) { counts[e.label] = (counts[e.label] || 0) + 1; assert.deepEqual(Object.keys(e).sort(), ["label", "text"]); }
  assert.deepEqual(Object.values(counts), Array(8).fill(6));
});
check("shipped files make no network, storage or eval calls", () => {
  for (const f of fs.readdirSync(docs).filter(f => /\.(js|html|css)$/.test(f))) {
    const s = fs.readFileSync(path.join(docs, f), "utf8");
    assert.doesNotMatch(s, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|document\.cookie|\beval\(|new Function|innerHTML|insertAdjacentHTML|document\.write/, f);
    assert.doesNotMatch(s, /(?:src|href)=["'](?:https?:)?\/\//, f);
  }
});

console.log(`${passed} passed, ${failures.length} failed`);
process.exitCode = failures.length ? 1 : 0;
