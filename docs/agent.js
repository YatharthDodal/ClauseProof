// The review agent. One bounded controller that picks its next tool from what the last one returned.
// It never executes, follows or transmits contract text, and never approves a contract.
(function (root) {
  const isNode = typeof module !== "undefined" && module.exports;
  const Config = isNode ? require("./config.js") : root.ClauseConfig;
  const Router = isNode ? require("./router.js") : root.ClauseRouter;
  const T = isNode ? require("./tools.js") : root.ClauseTools;

  const LIMITS = { characters: 20000, sentences: 250, stepsPerSpan: 24 };
  // Only a termination number may be suggested by the agent. Every other change belongs to a person.
  const AGENT_MAY_EDIT = new Set(["TERM/notice"]);
  const REQUIRED = [["TERM", "notice"], ["RENEW", "notice"], ["RENEW", "penalty"], ["PAY", "period"], ["CAP", "ceiling"], ["INDEM", "direction"], ["DATA", "title"], ["LAW", "forum"]];

  const clip = (s, n = 90) => { const t = String(s).replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };
  const freeze = o => { if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
  const describe = f => f.mismatch ? `${f.subcheck}: ${f.forms.join(" vs ")}` : f.value !== null ? `${f.subcheck}: ${f.value} ${f.unit}` : `${f.subcheck}: ${f.kind}`;

  function createAgent({ policy = Config.policy, examples = Config.examples } = {}) {
    const issued = new WeakSet();

    function review(text) {
      if (typeof text !== "string" || !text.trim()) throw new T.ReviewError("EMPTY", "There is no agreement text to review.", "Paste an agreement or load the example.");
      if (text.length > LIMITS.characters) throw new T.ReviewError("TOO_LONG", `This text has ${text.length.toLocaleString("en-US")} characters. The limit is ${LIMITS.characters.toLocaleString("en-US")}.`, "Shorten the text. Nothing was reviewed, so no part was skipped silently.");
      T.checkPolicy(policy);

      const trace = [];
      const call = (tool, meta, run, report) => {
        const result = run();
        const { output, branch } = report(result);
        trace.push({ step: trace.length + 1, tool, spanId: meta.span ? meta.span.id : null, rule: meta.rule || null, inputSummary: clip(meta.input), outputSummary: clip(output, 160), branch });
        return result;
      };

      const parties = T.readParties(text);
      const { spans, sentences } = call("split", { input: `${text.length} characters` }, () => T.split(text, parties),
        r => ({ output: `${r.spans.length} spans from ${r.sentences} sentences`, branch: "route each span" }));
      if (sentences > LIMITS.sentences) throw new T.ReviewError("TOO_MANY_SENTENCES", `This text has ${sentences} sentences. The limit is ${LIMITS.sentences}.`, "Review it in smaller parts. Nothing was reviewed, so no part was skipped silently.");

      const route = call("fit_model", { input: `${Array.isArray(examples) ? examples.length : 0} labeled examples` },
        () => { try { return Router.fit(examples); } catch (e) { return null; } },
        r => r ? { output: "Nearest-neighbour topic model ready", branch: "model routing" } : { output: "Routing unavailable", branch: "manual review only, suggestions off" });
      const mode = route ? "model" : "manual";

      // The controller. Each result decides what is queued next.
      const facts = [], notes = new Map(), routes = new Map();
      const agenda = spans.filter(s => s.kind === "text").map(span => ({ act: "route", span }));
      let budget = agenda.length * LIMITS.stepsPerSpan + 10;
      const checks = (span, model, found) => {
        const ids = [...new Set([...(model ? [model] : []), ...found])];
        return ids.map(rule => ({ act: "check", span, rule, origin: rule === model ? (found.includes(rule) ? "model and cue" : "model") : "rescue" }));
      };

      while (agenda.length && budget-- > 0) {
        const job = agenda.shift(), { span, rule } = job;
        if (job.act === "route") {
          let model = null;
          if (route) {
            const r = call("route", { span, input: span.text }, () => route(span.text), x => ({
              output: `${x.label} · nearest ${x.ranked[0].label} ${x.ranked[0].score.toFixed(3)}, next ${x.ranked[1].label} ${x.ranked[1].score.toFixed(3)}, gap ${x.gap.toFixed(3)}`,
              branch: x.label === "ABSTAIN" ? "abstain, try cues" : x.label === "OTHER" ? "outside playbook, try cues" : `check ${x.label}`
            }));
            routes.set(span.id, r);
            if (T.RULE_IDS.includes(r.label)) model = r.label;
          }
          const found = call("cues", { span, input: span.text }, () => T.cues(span.text, parties), x => {
            const extra = x.filter(id => id !== model);
            return { output: x.length ? x.join(", ") : "none", branch: extra.length ? `rescue ${extra.join(", ")}` : model ? "no extra topic" : "leave as outside playbook" };
          });
          agenda.unshift(...checks(span, model, found));
          continue;
        }
        const meta = input => ({ span, rule, input });
        if (job.act === "check") {
          call("lookup", meta(`rule ${rule}`), () => T.lookup(policy, rule), r => ({ output: r.summary, branch: "extract facts" }));
          const r = call("extract", meta(span.text), () => T.extract(span, rule, parties), x => ({
            output: x.facts.length ? x.facts.map(describe).join("; ") + (x.missing.length ? ` · missing ${x.missing.join(", ")}` : "") : x.note,
            branch: !x.facts.length ? "no checkable fact" : x.missing.length ? "retry once with parent section" : "facts complete"
          }));
          if (r.missing.length) { agenda.unshift({ ...job, act: "retry" }); continue; }
          job.result = r;
        } else {
          const parent = spans.filter(s => s.group === span.group && s.id !== span.id && s.kind === "text");
          job.result = call("extract_with_context", meta(parent.length ? `parent §${span.section}: ${T.siblingText(parent)}` : "no other text in this section"), () => T.extract(span, rule, parties, parent), x => ({
            output: x.facts.map(describe).join("; ") + (x.missing.length ? ` · still missing ${x.missing.join(", ")}` : ""),
            branch: x.missing.length ? "leave open for a person" : "resolved from parent"
          }));
        }
        if (job.result.facts.length) facts.push(...job.result.facts.map(f => ({ ...f, origin: job.origin, routedFrom: span.id })));
        else if (job.origin !== "rescue") notes.set(span.id, { rule, note: job.result.note });
      }

      // Compare facts across the whole document before deciding anything.
      let groups = call("reconcile", { input: `${facts.length} facts` }, () => T.reconcile(facts), g => {
        const c = g.filter(x => x.conflictsWith.length).map(x => describe(x.fact));
        return { output: `${g.length} distinct obligations` + (c.length ? `, conflicts: ${c.join("; ")}` : ", no conflicts"), branch: c.length ? "hold conflicting items" : "decide each item" };
      });
      const indemnity = groups.filter(g => g.fact.rule === "INDEM");
      if (indemnity.length) groups = [...groups.filter(g => g.fact.rule !== "INDEM"), T.indemnityGroup(indemnity)];

      const seen = {};
      const build = (rule, subcheck, d, extra) => {
        const base = `${rule}-${subcheck}`.toLowerCase();
        seen[base] = (seen[base] || 0) + 1;
        const r = T.RULE_IDS.includes(rule) ? T.lookup(policy, rule) : null;
        return {
          id: seen[base] > 1 ? `${base}-${seen[base]}` : base, rule, subcheck, section: null, quote: null, start: null, end: null, value: null, unit: null,
          status: d.status, action: d.action, owner: r ? r.owner : "None", reason: d.reason, draft: d.draft, patch: null, question: d.question,
          title: T.NAMES[`${rule}/${subcheck}`] || "Outside playbook", issue: d.issue, policy: r ? r.summary : null,
          severity: r && !(d.status === "met" && d.action === "none") ? T.SEVERITY[rule] : "None",
          evidence: [], gates: [], origin: null, route: null, spanIds: [], ...extra
        };
      };

      const findings = [];
      for (const g of groups) {
        const f = g.fact, key = `${f.rule}/${f.subcheck}`;
        const rule = T.lookup(policy, f.rule);
        let d = call("decide", { span: { id: f.spanId }, rule: f.rule, input: describe(f) }, () => T.decide(rule, g), x => ({ output: `${x.status} · ${x.issue}`, branch: x.action === "suggest" ? "check authority to suggest" : x.action === "none" ? "no action" : `${x.action} · ${rule.owner}` }));

        const silent = f.subcheck === "penalty" && f.kind === "absent";
        const cite = (x, role) => ({ start: x.start, end: x.end, quote: text.slice(x.start, x.end), spanId: x.spanId, section: x.section || f.section, role });
        const evidence = [...g.all.map(x => cite(x, silent ? "searched" : "source")), ...(f.context && f.context.start !== f.start ? [cite({ ...f.context, section: f.section }, "context")] : []), ...g.conflictsWith.map(x => cite(x, "conflict"))];
        const complete = !f.missing.length && !["absent", "unclear", "reference"].includes(f.kind) && !f.mismatch && !f.range && !f.foreignUnit && !f.ceilingWord && !f.business && !f.exception && !f.otherPeriod && !f.multiplier && f.basis !== "unstated";
        const origin = g.all.some(x => x.origin !== "rescue") ? f.origin === "rescue" ? "model" : f.origin : "rescue";
        const spanIds = [...new Set(g.all.flatMap(x => [x.routedFrom, x.spanId]))];

        let patch = null;
        const gates = d.action === "none" ? [] : [
          { name: "Quoted text matches the source exactly", ok: !silent && evidence.every(e => text.slice(e.start, e.end) === e.quote) },
          { name: "The fact is complete and has one reading", ok: complete && !f.context },
          { name: "No conflicting or repeated term", ok: !g.conflictsWith.length && g.all.length === 1 },
          { name: "The topic model supports this check", ok: origin !== "rescue" },
          { name: "The agent is allowed to edit this term", ok: AGENT_MAY_EDIT.has(key) }
        ];
        if (d.action === "suggest") {
          if (gates.every(x => x.ok) && f.number && !f.converted) {
            const p = { start: f.number.start, end: f.number.end, insert: T.numberLike(f.number.text, rule.limit) };
            const v = call("validate_patch", { span: { id: f.spanId }, rule: f.rule, input: `“${f.number.text}” to “${p.insert}”` }, () => T.validatePatch(text, p, f.number.text, rule.limit), x => ({ output: x.why, branch: x.ok ? "suggest" : "withhold edit" }));
            gates.push({ name: "The edited text was re-read and passes", ok: v.ok });
            if (v.ok) patch = p;
          }
          if (!patch) {
            const failed = gates.filter(x => !x.ok).map(x => x.name.toLowerCase());
            const why = failed.length ? `This check failed: ${failed.join("; ")}.` : "The period is not stated in plain days.";
            trace.push({ step: trace.length + 1, tool: "authority_gate", spanId: f.spanId, rule: f.rule, inputSummary: describe(f), outputSummary: clip(why, 160), branch: "suggest withheld, review" });
            d = { ...d, action: "review", reason: `${d.reason} No edit is suggested. ${why}`, question: "Can a reviewer confirm this reading before it is edited?" };
          }
        }
        findings.push(build(f.rule, f.subcheck, d, {
          section: f.section, start: silent ? null : f.start, end: silent ? null : f.end, quote: silent ? null : text.slice(f.start, f.end),
          actor: f.actor || null, trigger: f.trigger || null,
          simplePeriod: f.rule === "PAY" && complete && !f.negated && !f.converted && ["receipt", "invoice date"].includes(f.trigger)
            && !g.conflictsWith.length && g.all.length === 1 && f.kind === "period"
            && f.number && Number.isSafeInteger(f.value) && f.value > 0,
          value: f.value, unit: f.value === null ? null : f.unit, patch, evidence, gates, origin, spanIds,
          certainty: g.conflictsWith.length ? "Conflicting" : silent || f.kind === "absent" ? "Not stated" : complete ? "Stated" : "Partly stated"
        }));
      }

      // Every rule must be accounted for, including the ones the text never mentions.
      const present = new Set(groups.map(g => `${g.fact.rule}/${g.fact.subcheck}`));
      for (const [rule, subcheck] of REQUIRED) {
        if (present.has(`${rule}/${subcheck}`) || (rule === "RENEW" && (present.has("RENEW/applicability") || (subcheck === "penalty" && !present.has("RENEW/notice"))))) continue;
        const r = T.lookup(policy, rule);
        const near = [...notes].filter(([, n]) => n.rule === rule).map(([id]) => spans.find(s => s.id === id));
        const d = {
          status: "unknown", action: "review", issue: "Not found",
          reason: near.length ? `Some text was routed to this check, but it states nothing that can be compared with the playbook.` : "No text for this check was found. Missing text is not treated as compliance.",
          question: "Does this rule apply here, and should the clause be added?", draft: r.draft
        };
        trace.push({ step: trace.length + 1, tool: "coverage", spanId: near[0] ? near[0].id : null, rule, inputSummary: `${rule} ${subcheck}`, outputSummary: "No checkable evidence", branch: `review · ${r.owner}` });
        findings.push(build(rule, subcheck, d, {
          certainty: "Not stated", spanIds: near.map(s => s.id), origin: near.length ? "model" : null,
          evidence: near.map(s => ({ start: s.start, end: s.end, quote: s.text, spanId: s.id, section: s.section, role: "searched" }))
        }));
      }

      const used = new Set(facts.flatMap(f => [f.spanId, f.routedFrom]));
      const outside = [];
      for (const s of spans) {
        if (s.kind === "heading" || used.has(s.id)) continue;
        const last = outside[outside.length - 1];
        if (last && last.group === s.group && last.section === s.section && last.next === s.id) { last.end = s.end; last.ids.push(s.id); }
        else outside.push({ group: s.group, section: s.section, start: s.start, end: s.end, ids: [s.id] });
        outside[outside.length - 1].next = `c${Number(s.id.slice(1)) + 1}`;
      }
      for (const o of outside) {
        const why = o.ids.map(id => notes.get(id)).filter(Boolean).map(n => n.note);
        const quote = text.slice(o.start, o.end);
        findings.push(build("OTHER", "outside", { status: "outside", action: "none", issue: clip(quote, 48), question: null, draft: null, reason: `The seven rules do not assess this text.${why.length ? ` ${[...new Set(why)].join(". ")}.` : ""} It was not checked for other risks.` }, {
          section: o.section, start: o.start, end: o.end, quote, spanIds: o.ids, certainty: "Not assessed",
          evidence: [{ start: o.start, end: o.end, quote, spanId: o.ids[0], section: o.section, role: "source" }]
        }));
      }

      for (const f of findings) {
        const r = routes.get(f.spanIds[0]);
        if (r) f.route = { label: r.label, best: r.ranked[0].label, score: r.ranked[0].score, example: examples[r.ranked[0].index].text, next: r.ranked[1].label, nextScore: r.ranked[1].score, gap: r.gap };
        f.traceSteps = trace.filter(t => f.spanIds.includes(t.spanId) && (!t.rule || t.rule === f.rule || f.rule === "OTHER")).map(t => t.step);
        if (f.quote !== null && text.slice(f.start, f.end) !== f.quote) throw new T.ReviewError("EVIDENCE_MISMATCH", "A quote did not match its source position.", "No result is shown. Report this as a defect.");
      }
      const order = id => { const i = T.RULE_IDS.indexOf(id); return i < 0 ? 99 : i; };
      const rank = f => { const i = REQUIRED.findIndex(r => r[0] === f.rule && r[1] === f.subcheck); return i < 0 ? 99 : i; };
      findings.sort((a, b) => order(a.rule) - order(b.rule) || rank(a) - rank(b) || (a.start ?? 0) - (b.start ?? 0));

      const run = freeze({ source: text, version: policy.version, mode, findings, trace, spans });
      issued.add(run);
      return run;
    }

    const signature = f => [f.rule, f.subcheck, f.status, f.action, f.value, f.issue, f.quote].join("|");

    // Apply one allowed edit to a copy, review the copy from scratch, and refuse if anything else moved.
    function preview(run, findingId, currentText) {
      const no = (code, msg) => { throw new T.ReviewError(code, msg, "Review the current text again."); };
      if (!issued.has(run) || (currentText !== undefined && currentText !== run.source)) no("STALE_RUN", "This edit belongs to an earlier version of the text.");
      const target = run.findings.find(f => f.id === findingId);
      if (!target) no("UNKNOWN_FINDING", "That finding is not part of this review.");
      if (target.action !== "suggest" || !target.patch) no("NOT_ELIGIBLE", "The agent is not allowed to edit this item. Its owner has to decide.");
      const limit = T.lookup(policy, target.rule).limit;
      const check = T.validatePatch(run.source, target.patch, run.source.slice(target.patch.start, target.patch.end), limit);
      if (!check.ok) no("BAD_PATCH", check.why);

      const next = review(T.applyPatch(run.source, target.patch));
      const after = next.findings.find(f => f.rule === target.rule && f.subcheck === target.subcheck && f.start === target.start);
      const rest = (r, skip) => r.findings.filter(f => f !== skip).map(signature).sort();
      const before = rest(run, target), now = rest(next, after);
      if (!after || after.status !== "met" || after.value !== limit) no("PREVIEW_FAILED", "The edited text did not pass the same check, so the preview was stopped.");
      if (before.length !== now.length || before.some((s, i) => s !== now[i])) no("PREVIEW_SIDE_EFFECT", "The edit changed an unrelated result, so the preview was stopped.");

      const row = (tool, input, output, branch) => ({ tool, spanId: after.spanIds[0], rule: target.rule, inputSummary: clip(input), outputSummary: output, branch });
      const trace = [row("apply_patch", `“${run.source.slice(target.patch.start, target.patch.end)}” to “${target.patch.insert}”`, check.why, "review the copy from scratch"), ...next.trace,
        row("compare_runs", `${run.findings.length} results before, ${next.findings.length} after`, `1 changed, ${now.length} unchanged`, "show preview")].map((t, i) => ({ ...t, step: i + 1 }));
      const result = freeze({
        ...next, trace, findings: next.findings.map(f => ({ ...f, traceSteps: f.traceSteps.map(n => n + 1) })),
        preview: { findingId: target.id, changedId: after.id, patch: target.patch, removed: run.source.slice(target.patch.start, target.patch.end), openIds: next.findings.filter(f => f.action !== "none").map(f => f.id) }
      });
      issued.add(result);
      return result;
    }

    return { review, preview };
  }

  // A buyer note is supplementary evidence, never a policy override.
  // basis is the event the buyer agreed to count from: "receipt" or "invoice date".
  function compareDeal(run, raw, basis = "receipt") {
    if (raw == null || !String(raw).trim()) return null;
    const agreed = Number(raw);
    if (!/^[1-9]\d*$/.test(String(raw).trim()) || !Number.isSafeInteger(agreed))
      throw new T.ReviewError("NOTE_INVALID", "Enter a positive whole number of days or leave the payment note blank.");
    const terms = run.findings.filter(f => f.rule === "PAY");
    const term = terms[0];
    const finance = terms.some(f => f.action === "escalate");
    const scope = term && run.spans.find(s => s.id === term.spanIds[0]);
    const common = { agreed, basis, finance, owner:finance ? "Finance" : "Procurement", supplier:null };
    const from = basis === "receipt" ? "invoice receipt" : "the invoice date";
    if (terms.length !== 1 || !term.simplePeriod || term.trigger !== basis || !scope || run.mode !== "model"
      || /\b(discount|deduct|disputed|rebate|installments?|instalments?|business days?|working days?|early payment|otherwise|upon acceptance|whichever|conditional|if|unless)\b/i.test(scope.text)
      || !(basis === "receipt" ? /\breceipt\b/i : /\binvoice\b/i).test(term.quote || "")) {
      const other = terms.length === 1 && term.simplePeriod && term.trigger !== basis;
      if (other) return { ...common, state:"unclear", title:"Which date starts the clock?",
        detail:"Buyer note: " + agreed + " days from " + from + ". Supplier draft: " + term.value + " days from " + (term.trigger === "receipt" ? "invoice receipt" : "the invoice date") + ". These dates can differ, so the periods are not compared. Confirm which trigger governs." + (finance ? " Finance escalation still applies." : "") };
      return { ...common, state:"unclear", title:"Confirm the payment basis",
        detail:"Buyer note: " + agreed + " calendar days from " + from + ". A single comparable due date could not be verified. Check the trigger, conditions and any linked schedule." + (finance ? " Finance escalation still applies." : "") };
    }
    const delta = term.value - agreed;
    const detail = "Buyer note: " + agreed + " days from " + from + ". Supplier draft: " + term.value + " days. "
      + (finance ? "The draft is below the policy minimum. Finance must review it even if the deal note matches."
        : delta ? "The draft meets the policy minimum. Confirm the difference with Procurement before accepting a change."
        : "The draft meets the payment minimum and matches the buyer note.");
    // Supplier wording has a separate allowlist. No internal policy text or pasted material.
    const supplier = !finance && delta < 0
      ? "Our understanding was that invoices would be due " + agreed + " calendar days after " + (basis === "receipt" ? "receipt" : "the invoice date") + ". Could you confirm and update the payment clause accordingly?"
      : null;
    return { ...common, state:delta ? "different" : "match", delta, supplier, detail,
      title:delta ? "Payment due " + Math.abs(delta) + (Math.abs(delta) === 1 ? " day " : " days ") + (delta < 0 ? "earlier" : "later") + " than agreed" : "Payment timing matches the buyer note" };
  }

  // Plain-text memo for a person to send. Nothing is transmitted here.
  function handoff(run, marks, previewRun, deal) {
    const open = run.findings.filter(f => f.action !== "none");
    const chosen = marks && marks.length ? open.filter(f => marks.includes(f.id)) : open;
    const lines = ["CLAUSEPROOF HANDOFF · DRAFT FOR HUMAN REVIEW", `Playbook version: ${run.version}. This memo has not been sent. It is not legal advice or an approval.`];
    if (deal) lines.push("", "INTERNAL BUYER NOTE · " + deal.title, deal.detail);
    if (run.mode === "manual") lines.push("Topic routing was unavailable, so this list needs a full manual check.");
    for (const owner of ["Finance", "Legal", "Procurement"]) {
      const list = chosen.filter(f => f.owner === owner);
      if (!list.length) continue;
      lines.push("", `${owner.toUpperCase()} (${list.length})`);
      list.forEach((f, i) => {
        lines.push("", `${i + 1}. ${f.title}${f.section ? `, ${/^¶/.test(f.section) ? f.section : "§" + f.section}` : ""}: ${f.issue}`, `   Decision: ${{ suggest: "Suggested edit, reviewer to accept or reject", review: "Needs review", escalate: "Escalated" }[f.action]}`);
        lines.push(f.quote ? `   Original text: “${f.quote.replace(/\s+/g, " ")}”` : "   Original text: none found for this point");
        for (const e of f.evidence.filter(x => x.role === "conflict")) lines.push(`   Conflicts with: “${e.quote.replace(/\s+/g, " ")}”`);
        lines.push(`   Why: ${f.reason}`);
        if (f.patch) lines.push(`   PROPOSED edit, not accepted: change “${run.source.slice(f.patch.start, f.patch.end)}” to “${f.patch.insert}”`);
        else if (f.draft) lines.push(`   PROPOSED wording, not accepted: ${f.draft}`);
        if (f.question) lines.push(`   Question: ${f.question}`);
      });
    }
    if (!chosen.length) lines.push("", "No open items were selected.");
    const left = open.length - chosen.length;
    if (left > 0) lines.push("", `${left} other open ${left === 1 ? "item is" : "items are"} not included: ${open.filter(f => !chosen.includes(f)).map(f => f.title).join(", ")}.`);
    if (previewRun && previewRun.preview) lines.push("", `A preview changed “${previewRun.preview.removed}” to “${previewRun.preview.patch.insert}”. ${previewRun.preview.openIds.length} items stay open in that preview. The original text is unchanged.`);
    lines.push("", `${run.findings.filter(f => f.status === "outside").length} passages fall outside the seven rules and were not assessed.`);
    return lines.join("\n");
  }

  const api = { ...createAgent(), createAgent, handoff, compareDeal, LIMITS };
  if (isNode) module.exports = api;
  else root.ClauseAgent = api;
})(globalThis);
