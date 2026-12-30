// Opt-in live check. Sends only the built-in synthetic example. Needs GEMINI_API_KEY and GEMINI_MODEL in .env.local.
"use strict";
const { assistedReview } = require("../server/reviewer.js");
const { samples } = require("../docs/samples.js");
const Agent = require("../docs/agent.js");
const { merge } = require("../docs/merge.js"), { headline } = require("../docs/outputs.js");
const key = (process.env.GEMINI_API_KEY || "").trim(), model = (process.env.GEMINI_MODEL || "").trim();
if (!key || !model) { console.log("SKIPPED: set GEMINI_API_KEY and GEMINI_MODEL in .env.local. Nothing was sent and nothing is verified."); process.exit(2); }
(async () => {
  const provider = require("../server/gemini.js").createProvider(key);
  let failed = false;
  for (const [id, expect] of [["unusual", true], ["deal", false]]) {
    const text = samples.find(s => s.id === id).text, run = Agent.review(text), r = await assistedReview({ text, provider, model });
    const view = merge(run, r), pay = view.findings.find(f => f.rule === "PAY"), added = view.assist.added.map(x => headline(view.findings.find(f => f.id === x)));
    // The finding counts only if a checked fact came back and a later turn used it.
    const checkedAt = (r.log.find(x => x.tool === "check_facts" && x.ok) || {}).turn, sentAt = (r.log.find(x => x.tool === "submit_review" && x.ok) || {}).turn;
    const good = r.ok && (expect ? pay.value === 14 && pay.action === "escalate" && pay.origin === "gemini" && checkedAt < sentAt : !view.assist.added.some(x => view.findings.find(f => f.id === x).action === "escalate"));
    console.log(`\n${good ? "PASS" : "FAIL"} ${id} · ${r.model} · ${r.turns} turns, ${r.toolCalls} calls, ${r.elapsedMs} ms · stop: ${r.stopReason}${r.message ? ` · ${r.message}` : ""}`);
    r.log.forEach(x => console.log(`  turn ${x.turn} ${x.tool || "no tool"} [${x.args}] ${x.ok ? "->" : "sent back:"} ${x.observation}`));
    console.log(`  added: ${added.join("; ") || "nothing"}`);
    failed = failed || !good;
  }
  process.exitCode = failed ? 1 : 0;
})();
