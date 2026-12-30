// Checks a proposed reading against the text. Used on the server for Gemini's proposals and in the browser for redlines.
// A matching quote proves only that the words exist. Code decides what a period governs and what the playbook says.
(function (root) {
  const isNode = typeof module !== "undefined" && module.exports;
  const T = isNode ? require("./tools.js") : root.ClauseTools;
  const Config = isNode ? require("./config.js") : root.ClauseConfig;

  const OBLIGATIONS = {
    payment_due: ["PAY", "period"], convenience_notice: ["TERM", "notice"], renewal_notice: ["RENEW", "notice"], renewal_charge: ["RENEW", "penalty"],
    liability_cap: ["CAP", "ceiling"], indemnity: ["INDEM", "direction"], data_ownership: ["DATA", "title"], data_reuse: ["DATA", "use"], governing_law: ["LAW", "forum"]
  };
  const PERIOD = new Set(["PAY/period", "TERM/notice", "RENEW/notice"]);
  const COUNT = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, "1": 1, "2": 2, "3": 3, "4": 4 };

  // Everyday duration words with one fixed length. Anything not listed here stays unverified.
  // Returns the text with those words written as days, and a map back to the original positions.
  function canonical(text) {
    const parts = [], shifts = [];
    let from = 0, length = 0;
    for (const m of text.matchAll(/\b(?:(a|an|one|two|three|four|[1-4])\s+)?(fortnight|week)(s)?(['’]s|['’])?(?![\w-])/gi)) {
      const n = m[1] ? COUNT[m[1].toLowerCase()] : null;
      if (n === null || (/week/i.test(m[2]) && !/^an?$/i.test(m[1]))) continue; // "two weeks" is already read by the quantity parser
      const value = n * (/fortnight/i.test(m[2]) ? 14 : 7);
      const before = text.slice(from, m.index), insert = `${value} days${m[4] ? "’" : ""}`;
      parts.push(before, insert);
      const at = length + before.length;
      shifts.push({ start: at, end: at + insert.length, from: m.index, to: m.index + m[0].length, value, phrase: m[0], possessive: !!m[4] });
      length = at + insert.length; from = m.index + m[0].length;
    }
    parts.push(text.slice(from));
    const back = (pos, edge) => {
      let delta = 0;
      for (const s of shifts) {
        if (pos < s.start || (edge === "end" && pos <= s.start)) break;
        if (edge === "start" ? pos < s.end : pos <= s.end) return edge === "start" ? s.from : s.to;
        delta = s.to - s.end;
      }
      return pos + delta;
    };
    return { text: parts.join(""), shifts, back };
  }

  const NEGATED = /\b(?:need\s+not|needn['’]t|(?:shall|must|will|does|do|is|are|may)\s+not|cannot|no\s+(?:obligation|duty|requirement)|never)\b(?!\s+(?:be\s+)?(?:later|more|less|exceed))/i;
  const OTHER_USE = [
    [/(?<!un)\b(?:disput\w*|contest\w*|challeng\w*|object\w*|quer(?:y|ies))\b/i, "disputing or questioning an invoice, not paying it"],
    [/\b(?:cure[sd]?|curing|remed(?:y|ied|ies)|breach\w*|default)\b/i, "curing a breach, not paying an invoice"],
    [/\b(?:interest|overdue|late)\b/i, "late payment, not the due date"]
  ];

  const CONTINUES = /\b(?:continu\w*|extend\w*|extension|roll\w*|carr(?:y|ies)\s+on|runs?\s+on|prolong\w*|stays?\s+in\s+force|remains?\s+in\s+(?:force|effect)|begins?|starts?)\b[^.;]{0,60}\b(?:another|further|additional|successive|next|new|fresh|subsequent)\b[^.;]{0,20}\b(?:year|term|period|month|quarter)s?\b/i;
  const CONDITION = /\b(?:unless|until|except\s+where|save\s+where|if\s+[^.;]{0,30}\b(?:not|no|fails?)\b)/i;
  const STOP = /\b(?:opt(?:ing|s)?[\s-]?out|cancel\w*|declin\w*|notice|notif\w*|letter|written|tells?|informs?|objects?|non-?renewal|not\s+to\s+(?:renew|extend|continue))\b/i;
  const LEAVING = /\b(?:declin\w*|opt(?:ing|s)?[\s-]?out|not\s+(?:to\s+)?(?:renew|extend|continu)\w*|refus\w*|cancel\w*|exit\w*|leaving|non-?renewal|(?:stop|end)(?:s|p?ing)?\s+(?:the\s+)?(?:renewal|extension|subscription))\b/i;
  const CHARGE = /\b(?:costs?|fees?|charges?|payable|pays?|forfeit\w*|owes?|penalt\w*)\b/i;
  const FREE = /\b(?:no|without|free\s+of|not\s+(?:cost|incur|attract))\b[^.;]{0,25}\b(?:costs?|fees?|charges?|penalt\w*)\b|\bwill\s+not\s+cost\b|\bfree\s+of\s+charge\b/i;

  const plainDays = n => `${n} ${n === 1 ? "day" : "days"}`;

  // candidate: { ruleId, obligation, spanId, quote, claimedDays? }. context: { text, spans, parties, policy, findings }
  function check(context, candidate) {
    const reject = (code, observation, missing) => ({ outcome: "rejected", code, observation, missing: missing || null });
    const [rule, subcheck] = OBLIGATIONS[candidate.obligation] || [];
    if (!rule || rule !== candidate.ruleId) return reject("wrong_rule", `Obligation ${candidate.obligation} belongs to rule ${rule || "none"}, not ${candidate.ruleId}.`);
    const span = context.spans.find(s => s.id === candidate.spanId);
    if (!span) return reject("unknown_span", "That passage is not part of this review.");
    const at = span.text.indexOf(candidate.quote);
    if (!candidate.quote.trim() || at < 0) return reject("quote_not_found", `The quoted words are not in ${span.id}. Copy them exactly from the passage.`);
    if (span.text.indexOf(candidate.quote, at + 1) >= 0) return reject("quote_not_unique", "The quoted words appear more than once in the passage. Quote a longer part.");
    if (span.kind === "heading") return reject("heading", "This is a heading. It states no obligation.");

    const policy = T.lookup(context.policy, rule);
    const evidence = { start: span.start + at, end: span.start + at + candidate.quote.length, quote: candidate.quote, spanId: span.id, section: span.section, role: "source" };
    const c = canonical(span.text);
    const flat = { ...span, start: 0, end: c.text.length, text: c.text };
    const id = `${rule}/${subcheck}`;
    const base = { rule, subcheck, evidence: [evidence], owner: policy.owner, policy: policy.summary, value: null, unit: null, phrase: null, draft: null, question: null };
    const conflicts = value => (context.findings || []).filter(f => f.rule === rule && f.subcheck === subcheck && f.value !== null && f.value !== value && (f.end <= span.start || f.start >= span.end));

    // 1. Same extractor and same decision code as the local review, on the text with plain-day wording.
    const facts = T.extract(flat, rule, context.parties).facts.filter(f => f.subcheck === subcheck && f.kind !== "absent");
    if (facts.length > 1 && new Set(facts.map(f => f.value)).size > 1) return reject("several_readings", "This passage states more than one period for this obligation. A person has to decide which one controls.");
    const f = facts[0];
    if (f) {
      const negation = PERIOD.has(id) && (f.negated || (rule === "PAY" && NEGATED.test(c.text)));
      if (negation) return reject("negated", "The passage removes or limits this duty, so its period is not a deadline.");
      let where = null;
      if (f.number) {
        where = { start: c.back(f.number.start, "start"), end: c.back(f.number.end, "end") };
        if (where.start < at || where.end > at + candidate.quote.length) return reject("quote_misses_period", "The quote does not include the period that belongs to this obligation. Quote that part as well.");
      }
      if (Number.isInteger(candidate.claimedDays) && f.unit === "days" && candidate.claimedDays !== f.value) return reject("number_differs", `The claimed ${plainDays(candidate.claimedDays)} does not match the text, which reads as ${f.value === null ? "no single period" : plainDays(f.value)}.`);
      const others = conflicts(f.value);
      const d = T.decide(policy, { fact: { ...f, section: span.section }, all: [f], conflictsWith: others.map(o => ({ section: o.section, value: o.value, unit: o.unit })), direction: rule === "INDEM" ? { both: "mutual", buyer: "buyer-only", vendor: "vendor-only" }[f.actor] || "unstated" : undefined, denial: f.kind === "denied" });
      const shift = c.shifts.find(s => where && s.from === where.start || where && s.from <= where.start && s.to >= where.end);
      const line = redline(context, span, f, where, shift, policy);
      const converted = shift ? `“${shift.phrase.trim()}” is ${plainDays(f.value)}. ` : "";
      return {
        ...base, outcome: "verified", code: "agrees", value: f.value, unit: f.value === null ? null : f.unit, phrase: shift ? shift.phrase.trim() : f.number ? f.number.text : null, trigger: f.trigger || null,
        status: d.status, action: d.action === "suggest" ? "review" : d.action, issue: d.issue, reason: converted + d.reason, question: d.question, draft: line ? line.sentence : d.draft, edit: line,
        evidence: [evidence, ...others.map(o => ({ start: o.start, end: o.end, quote: o.quote, spanId: o.spanIds[0], section: o.section, role: "conflict" }))],
        observation: `${converted}${f.value === null ? `Code reads this for ${T.NAMES[id].toLowerCase()}` : `Code reads the ${T.NAMES[id].toLowerCase()} as ${f.value} ${f.unit}`}. Playbook result: ${d.issue}.`, missing: null
      };
    }

    // 2. A payment claim that the extractor does not accept is tested for the obligation the period really governs.
    if (rule === "PAY") {
      const use = OTHER_USE.find(([re]) => re.test(c.text));
      if (NEGATED.test(c.text)) return reject("negated", "The passage removes or limits this duty, so its period is not a deadline.");
      if (use) return reject("other_obligation", `The period in this passage is for ${use[1]}.`);
      if (LEAVING.test(c.text) && CHARGE.test(c.text)) return reject("other_obligation", "This is a charge for leaving, not an invoice deadline. Check it as renewal_charge.");
    }
    // 3. Renewal in unusual words. Context markers support the concern, and a person still confirms the reading.
    if (id === "RENEW/notice" && CONTINUES.test(c.text) && !/\b(?:not|never)\s+(?:be\s+)?(?:continu|extend|roll|renew)/i.test(c.text)) {
      const q = T.quantities(c.text).find(x => /^\s*['’]?\s*(?:before|prior\s+to|ahead\s+of|in\s+advance\s+of)\b[^.;]{0,30}\b(?:anniversary|renewal|end|expir\w*|term|extension|date)\b/i.test(c.text.slice(x.end)));
      if (!CONDITION.test(c.text)) return reject("no_condition", "The passage continues the term but states no condition for stopping it.");
      const known = q && STOP.test(c.text) && q.unit !== "months" && q.value !== null && !q.business ? q.value * (q.unit === "weeks" ? 7 : 1) : null;
      if (known !== null) {
        const from = c.back(q.start, "start"), to = c.back(q.end, "end");
        if (from < at || to > at + candidate.quote.length) return reject("quote_misses_period", "The quote does not include the opt-out period. Quote that part as well.");
        if (Number.isInteger(candidate.claimedDays) && candidate.claimedDays !== known) return reject("number_differs", `The claimed ${plainDays(candidate.claimedDays)} does not match the text, which reads as ${plainDays(known)}.`);
      }
      const short = known !== null && known < policy.limit;
      return {
        ...base, outcome: "needs_confirmation", code: "context_supports", value: known, unit: known === null ? null : "days", phrase: known === null ? null : span.text.slice(c.back(q.start, "start"), c.back(q.end, "end")),
        status: short ? "deviation" : "unknown", action: "review", issue: known === null ? "Possible automatic renewal, notice not stated" : `Possible automatic renewal, ${plainDays(known)} to opt out`,
        reason: known === null ? "The wording appears to extend the term unless someone acts. No opt-out period could be read." : `The wording appears to extend the term unless an opt-out arrives ${plainDays(known)} before it. ${short ? `That is ${plainDays(policy.limit - known)} short of the ${policy.limit}-day minimum.` : `That meets the ${policy.limit}-day minimum.`} The clause never says “renewal”, so a person should confirm the reading.`,
        question: "Does this clause renew the agreement automatically, and is this the last date to stop it?", draft: policy.draft,
        observation: `Automatic continuation wording and ${known === null ? "no readable opt-out period" : `an opt-out period of ${plainDays(known)}`}. The reading needs a person.`, missing: known === null ? "The last date to opt out" : null
      };
    }
    if (id === "RENEW/penalty") {
      if (FREE.test(c.text)) return reject("contradicts", "The passage says leaving is free of charge.");
      if (LEAVING.test(c.text) && CHARGE.test(c.text)) return {
        ...base, outcome: "needs_confirmation", code: "context_supports", status: "deviation", action: "review", issue: "Possible charge for not renewing",
        reason: "The wording appears to charge for declining an extension. The playbook asks for a penalty-free exit. A person should confirm what the charge covers.",
        question: "Will the supplier remove the charge for declining renewal?", draft: policy.draft,
        observation: "A charge is linked to declining or leaving. This is not a payment deadline.", missing: null
      };
    }
    return {
      ...base, outcome: "needs_confirmation", code: "quote_only", status: "unknown", action: "review", issue: "Possible issue, not verified",
      reason: "The words are in the agreement, but the checks could not confirm what they mean for this rule.", question: `Does this passage affect ${T.NAMES[id].toLowerCase()}?`,
      observation: "The quote exists. Nothing in code confirms this interpretation, so it can only be raised as a question.", missing: PERIOD.has(id) ? "A period that code can tie to this obligation" : "Wording that code can tie to this rule"
    };
  }

  // The smallest change: only the period moves, every other word stays.
  function redline(context, span, fact, where, shift, policy) {
    if (!where || fact.unit !== "days" || fact.value === null || policy.op !== "ge" || fact.value >= policy.limit || fact.range || fact.mismatch) return null;
    const from = shift ? shift.from : where.start, to = shift ? shift.to : where.end;
    const old = span.text.slice(from, to);
    const insert = shift ? `${policy.limit} days${shift.possessive ? "’" : ""}` : T.numberLike(old, policy.limit);
    const sentence = span.text.slice(0, from) + insert + span.text.slice(to);
    const again = T.extract({ ...span, start: 0, text: canonical(sentence).text }, policy.id, context.parties).facts.find(x => x.subcheck === fact.subcheck && x.value !== null);
    if (!again || again.value !== policy.limit || again.trigger !== fact.trigger) return null;
    return { start: span.start + from, end: span.start + to, removed: old, insert, before: span.text.slice(0, from), after: span.text.slice(to), sentence };
  }

  // The same smallest change for a finding from the local review. Display only: it grants no authority to edit.
  function redlineFor(run, finding, limit) {
    const policy = Config.policy.rules.find(r => r.id === finding.rule);
    if (!policy || !PERIOD.has(`${finding.rule}/${finding.subcheck}`) || finding.value === null || finding.quote === null || finding.origin === "gemini") return null;
    const span = run.spans.find(s => s.start <= finding.start && s.end >= finding.end);
    if (!span) return null;
    const parties = T.readParties(run.source);
    const f = T.extract({ ...span }, finding.rule, parties).facts.find(x => x.subcheck === finding.subcheck && x.value === finding.value && x.number && x.number.start >= finding.start - 1 && x.number.end <= finding.end + 1);
    if (!f || f.converted) return null;
    const target = { ...policy, limit: limit || policy.limit };
    return redline({ parties }, span, f, { start: f.number.start - span.start, end: f.number.end - span.start }, null, target);
  }

  const api = { check, canonical, redlineFor, OBLIGATIONS };
  if (isNode) module.exports = api;
  else root.ClauseFacts = api;
})(globalThis);
