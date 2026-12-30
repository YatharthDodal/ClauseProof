// Adds Gemini's proposals to a finished local review as a separate layer.
// The local run is never changed. Each proposal is checked again here against this exact text, so a server reply is never taken on trust.
(function (root) {
  const isNode = typeof module !== "undefined" && module.exports;
  const T = isNode ? require("./tools.js") : root.ClauseTools;
  const Facts = isNode ? require("./facts.js") : root.ClauseFacts;
  const Config = isNode ? require("./config.js") : root.ClauseConfig;

  const text = (v, n) => typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "";
  const covers = (a, b) => a.start !== null && b.start !== null && a.start < b.end && b.start < a.end;
  const RANK = { none: 0, suggest: 1, review: 2, escalate: 3 };

  function merge(run, reply) {
    const context = { spans: run.spans, parties: T.readParties(run.source), policy: Config.policy, findings: run.findings };
    const span = id => run.spans.find(s => s.id === id);
    let findings = run.findings.slice();
    const added = [], confirmed = [], contested = [], refused = [];
    const covered = new Set();

    for (const [i, item] of (reply && reply.ok && Array.isArray(reply.items) ? reply.items : []).slice(0, 8).entries()) {
      const candidate = item && { ruleId: text(item.ruleId, 8), obligation: text(item.obligation, 30), spanId: text(item.spanId, 12), quote: typeof item.quote === "string" ? item.quote.slice(0, 600) : "" };
      const r = candidate ? Facts.check(context, candidate) : { outcome: "rejected", observation: "Unreadable item." };
      if (r.outcome === "rejected") { refused.push(r.observation); continue; }
      const s = span(candidate.spanId), id = `${r.rule}/${r.subcheck}`;
      const assist = {
        outcome: r.outcome, factId: text(item.factId, 12), observation: r.observation, missing: r.missing,
        interpretation: text(item.interpretation, 320), reason: text(item.reason, 240), question: text(item.question, 240), proposedWording: text(item.proposedWording, 700), localIssue: null
      };
      const same = findings.filter(f => f.rule === r.rule && f.subcheck === r.subcheck);
      const twin = same.find(f => f.quote !== null && covers(f, s));
      const agree = twin && (r.value !== null ? twin.value === r.value : r.outcome === "verified" && twin.issue === r.issue);
      const replace = (old, next) => { findings = findings.map(f => f === old ? next : f); };
      const settledLocally = twin && (twin.value !== null || twin.status === "met" || twin.action === "escalate");

      if (agree) { replace(twin, { ...twin, assist: { ...assist, kind: "agrees" } }); confirmed.push(twin.id); continue; }
      if (settledLocally) {
        // Disagreement. The stricter action stays, edits are blocked and both readings are shown.
        const action = RANK[r.action] > RANK[twin.action] ? r.action : twin.action === "escalate" ? "escalate" : "review";
        replace(twin, { ...twin, action, patch: null, certainty: "Contested", question: assist.question || "Which reading of this passage is right?",
          reason: `${twin.reason} Gemini reads the passage differently, so a person has to settle it. No edit is offered.`, assist: { ...assist, kind: "contested", localIssue: twin.issue }, evidence: [...twin.evidence, ...r.evidence.filter(e => !twin.evidence.some(x => x.start === e.start && x.end === e.end))] });
        contested.push(twin.id); continue;
      }
      if (twin && r.outcome === "needs_confirmation" && r.code === "quote_only") { replace(twin, { ...twin, assist: { ...assist, kind: "note" } }); confirmed.push(twin.id); continue; }

      const gap = twin || same.find(f => f.value === null && f.quote === null && f.status === "unknown");
      const lead = r.evidence[0];
      const finding = {
        id: `gemini-${i + 1}`, rule: r.rule, subcheck: r.subcheck, section: s.section, quote: lead.quote, start: lead.start, end: lead.end, value: r.value, unit: r.unit,
        status: r.status, action: r.action, owner: r.owner, reason: r.reason, draft: r.draft, patch: null, edit: r.edit || null, question: r.question,
        title: T.NAMES[id], issue: r.issue, policy: r.policy, severity: r.action === "none" ? "None" : T.SEVERITY[r.rule], evidence: r.evidence, gates: [], origin: "gemini", route: null,
        spanIds: [s.id], traceSteps: [], trigger: r.trigger || null, certainty: r.outcome === "verified" ? "Stated" : "Needs confirmation",
        assist: { ...assist, kind: "added", localIssue: gap ? gap.issue : "Outside the playbook checks" }
      };
      if (gap) replace(gap, finding); else findings.push(finding);
      covered.add(s.id); added.push(finding.id);
    }

    // A passage stops being "outside the playbook" only when every part of it is now cited.
    findings = findings.filter(f => !(f.status === "outside" && f.spanIds.every(id => covered.has(id))));
    return Object.freeze({ ...run, findings, assist: { model: text(reply.model, 80), added, confirmed, contested, refused, log: Array.isArray(reply.log) ? reply.log : [], reply } });
  }

  const api = { merge };
  if (isNode) module.exports = api;
  else root.ClauseMerge = api;
})(globalThis);
