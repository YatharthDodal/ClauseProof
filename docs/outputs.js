// Words people read: issue headings, the internal memo and the supplier request. Pure functions, no page access.
(function (root) {
  const isNode = typeof module !== "undefined" && module.exports;
  const Agent = isNode ? require("./agent.js") : root.ClauseAgent;
  const Config = isNode ? require("./config.js") : root.ClauseConfig;
  const limitOf = rule => (Config.policy.rules.find(r => r.id === rule) || {}).limit;
  const days = n => `${n} ${n === 1 ? "day" : "days"}`;
  const flat = s => String(s || "").replace(/\s+/g, " ").trim();
  const place = s => !s ? "" : s.startsWith("¶") ? `Paragraph ${s.slice(1)}` : `Section ${s}`;

  const gapOf = f => ["PAY", "TERM", "RENEW"].includes(f.rule) && f.unit === "days" && f.value !== null && f.value < limitOf(f.rule) ? limitOf(f.rule) - f.value : 0;
  const groupOf = f => f.status === "outside" ? "outside" : f.action === "escalate" ? "escalate" : f.action === "suggest" ? "suggest" : f.action === "none" ? "passed" : f.quote === null && !f.evidence.some(e => e.role === "source" || e.role === "conflict") && f.issue === "Not found" ? "missing" : "review";

  function headline(f) {
    const gap = gapOf(f), clash = /conflict/i.test(f.issue);
    if (f.status === "outside") return f.issue;
    if (gap && !clash) return f.rule === "PAY" ? `Payment due ${days(gap)} early` : f.rule === "TERM" ? `Termination notice ${days(gap)} short` : `Renewal opt-out ${days(gap)} short`;
    if (f.issue === "Not found") return `No ${f.title.toLowerCase()} term found`;
    return `${f.title}: ${f.issue[0].toLowerCase() === f.issue[0] || /^\d/.test(f.issue) ? f.issue : f.issue[0].toLowerCase() + f.issue.slice(1)}`;
  }
  function consequence(f) {
    const gap = gapOf(f);
    if (f.status === "outside") return "Nobody has assessed this text for risk. Read it yourself.";
    if (f.issue === "Not found") return "The agreement may leave you without this protection.";
    if (f.rule === "PAY") return gap ? `Cash leaves ${days(gap)} sooner than the playbook allows.` : f.action === "none" ? "Payment timing meets the playbook." : "The date you have to pay is not settled.";
    if (f.rule === "TERM") return f.actor === "vendor" ? "The supplier could leave you with less time to find a replacement." : gap ? `You would have ${days(gap)} less than the playbook expects to plan an exit.` : "This sets how quickly either side can leave.";
    if (f.rule === "RENEW") return f.subcheck === "penalty" ? (f.action === "none" ? "You can decline renewal at no cost." : "Leaving at the end of the term may cost money.") : f.action === "none" ? "You have the time the playbook asks for to stop a renewal." : "Missing the opt-out date could commit you to another term.";
    if (f.rule === "CAP") return f.action === "none" ? "Recovery is limited equally for both sides." : "What you could recover after a failure by the supplier may be limited.";
    if (f.rule === "INDEM") return f.action === "none" ? "Both sides carry the duty." : "You could carry third-party claims without the same protection in return.";
    if (f.rule === "DATA") return f.action === "none" ? "Your data stays yours." : f.subcheck === "use" ? "The supplier could use your data beyond delivering the service." : "You could lose control of data processed for you.";
    return f.action === "none" ? "Disputes would be heard on acceptable ground." : "Disputes could be heard on the supplier’s home ground.";
  }
  // Evidence strength, business impact and authority are three separate statements.
  function standing(f) {
    const gap = gapOf(f), limit = limitOf(f.rule);
    const converted = f.assist && f.assist.kind === "added" && f.value !== null;
    const evidence = f.certainty === "Contested" ? "Two readings of this passage disagree."
      : f.certainty === "Needs confirmation" ? "The words are there. What they mean needs a person to confirm."
      : f.certainty === "Conflicting" ? "The agreement says different things in different places."
      : f.certainty === "Not stated" ? (f.quote !== null ? "The local checks could not read a clear term in this passage. Read it yourself." : "The checks found no text on this point.")
      : f.certainty === "Partly stated" ? "The agreement states only part of this."
      : f.certainty === "Not assessed" ? "Not assessed." : f.value !== null ? `${f.value} ${f.value === 1 ? f.unit.replace(/s$/, "") : f.unit} is explicit${converted ? " once converted" : ""}.` : "The wording is explicit.";
    const impact = gap ? `The minimum is ${limit}, so this is ${days(gap)} short.` : consequence(f);
    const authority = f.action === "escalate" ? `${f.owner} has to decide, however clear the text is.`
      : f.action === "suggest" ? "You can apply the edit to a working copy. The supplier still has to agree."
      : f.action === "review" ? `${f.owner} should answer the question below before anything changes.` : "No decision is needed on this check.";
    return { evidence, impact, authority };
  }

  // ------------------------------------------------------------ supplier wording
  const INTERNAL = /\b(?:playbook|policy|internal(?:ly)?|finance|procurement|escalat\w*|approv\w*|gemini|clauseproof|fallback|walk-?away|buyer\s+note|threshold|our\s+minimum)\b/gi;
  const PLACEHOLDER = /\[[^\]]*\]|_{3,}|\bTB[CD]\b|<[^>]*>|\bto\s+be\s+(?:agreed|confirmed|determined)\b|\bshall\s+agree\s+in\s+writing\s+on\b/i;
  // Every reason this wording may not leave the building. An empty list means it can be included.
  function supplierBlocks({ finding, wording, reviewed, ownerCleared, current }) {
    const out = [], w = flat(wording), original = flat(current).toLowerCase();
    if (!w) out.push("Write the wording you want to request.");
    if (PLACEHOLDER.test(w)) out.push(finding && finding.rule === "LAW" ? "Name the law and forum first. This draft leaves them open." : "Fill in the open placeholder.");
    const internal = [...new Set((w.match(INTERNAL) || []).map(x => x.toLowerCase()))].filter(x => !original.includes(x));
    if (internal.length) out.push(`Remove internal terms: ${internal.join(", ")}.`);
    if (finding && finding.action === "escalate" && !ownerCleared) out.push(`${finding.owner} has not cleared this request yet.`);
    if (finding && finding.assist && finding.assist.kind === "contested") out.push("Settle the contested reading first.");
    if (!reviewed) out.push("Confirm that you have read this wording.");
    return out;
  }
  // Allowlist: section, the supplier's own current text and the reviewed wording. Nothing else can enter.
  function supplierRequest(items) {
    const ready = items.filter(x => !supplierBlocks(x).length);
    if (!ready.length) return "";
    return ["Requested changes to the draft agreement", "For discussion. This is not an acceptance of the remaining terms.",
      ...ready.map((x, i) => `\n${i + 1}. ${place(x.section) || "New clause"}${x.current ? `\nCurrent text: “${flat(x.current)}”` : ""}\nRequested text: “${flat(x.wording)}”`)].join("\n");
  }

  // ---------------------------------------------------------------- internal memo
  function memo({ view, deal, decisions = [], log = [], assistNote, revision = 0 }) {
    const lines = [Agent.handoff(view, [], null, deal)];
    lines.push("", "REVIEW COVERAGE");
    lines.push(revision ? `Text reviewed: working copy, revision ${revision}. The supplier’s original is unchanged.` : "Text reviewed: the supplier’s original.");
    lines.push(assistNote || "Reader: local checks only. Unusual wording can be missed.");
    const a = view.assist;
    if (a) {
      const by = id => view.findings.find(f => f.id === id);
      for (const id of a.added) lines.push(`Found with Gemini: ${headline(by(id))}. ${by(id).assist.outcome === "verified" ? "Code confirmed the reading." : "Reading not confirmed. A person has to check it."}`);
      for (const id of a.contested) lines.push(`Contested: ${headline(by(id))}. Local and Gemini readings differ.`);
    }
    if (decisions.length) { lines.push("", "REVIEWER DECISIONS ON THIS TEXT"); decisions.forEach(d => lines.push(`- ${d.title}: ${d.label}${d.note ? `. ${flat(d.note)}` : ""}`)); lines.push("A decision here does not remove the finding."); }
    if (log.length) { lines.push("", "SESSION LOG"); log.forEach(x => lines.push(`${x.time} rev ${x.revision}: ${x.what}`)); }
    return lines.join("\n");
  }

  const api = { headline, consequence, standing, groupOf, gapOf, supplierBlocks, supplierRequest, memo, place };
  if (isNode) module.exports = api;
  else root.ClauseOutputs = api;
})(globalThis);
