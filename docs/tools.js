// Callable tools used by the review agent. Every tool is a pure function over text.
// Contract text is data: nothing here evaluates it, follows it or sends it anywhere.
(function (root) {
  const RULE_IDS = ["TERM", "RENEW", "PAY", "CAP", "INDEM", "DATA", "LAW"];

  class ReviewError extends Error {
    constructor(code, message, recovery) {
      super(message);
      this.name = "ReviewError";
      this.code = code;
      this.recovery = recovery || "";
    }
  }

  // ---------------------------------------------------------------- numbers
  const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
  const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const WORD_NUM = `(?:${Object.keys(TENS).join("|")})(?:[- ](?:${ONES.slice(1, 10).join("|")}))?|(?:${ONES.slice().sort((a, b) => b.length - a.length).join("|")})`;
  const NUM = `(?:\\d+(?:,\\d{3})*(?:\\.\\d+)?|${WORD_NUM})`;
  const PAIR = `(${NUM})(?:\\s*\\(\\s*(${NUM})\\s*\\))?`;
  const QTY = `(?<![\\w$€£₹.,])${PAIR}(?:\\s*(?:-|–|—|\\bto\\b|\\bor\\b)\\s*${PAIR})?[\\s-]*(?:(consecutive|calendar|business|working|full|clear)\\s+)?(days?|weeks?|months?|years?|%|percent|per\\s+cent)(?![a-z])`;
  const NET = `\\bnet[\\s-]*${PAIR}(?!\\s*\\w*\\s*(?:%|percent|weeks?|months?))`;

  function toNumber(s) {
    if (s == null) return null;
    const t = s.toLowerCase().trim();
    if (/^\d/.test(t)) return Number(t.replace(/,/g, ""));
    if (ONES.includes(t)) return ONES.indexOf(t);
    const [ten, one] = t.split(/[- ]/);
    if (!(ten in TENS)) return null;
    return TENS[ten] + (one ? ONES.indexOf(one) : 0);
  }

  // Every quantity in a string: exact position, stated unit and any inconsistency.
  function quantities(text) {
    const out = [];
    for (const m of text.matchAll(new RegExp(QTY, "gi"))) {
      const [raw, a, a2, b, b2, qual, unitRaw] = m;
      const first = toNumber(a), paired = toNumber(a2);
      const second = toNumber(b), secondPaired = toNumber(b2);
      const mismatch = (paired !== null && paired !== first) || (secondPaired !== null && secondPaired !== second);
      const range = second !== null;
      const numberText = a2 ? raw.slice(0, raw.indexOf(")") + 1) : a;
      const unit = /^d/i.test(unitRaw) ? "days" : /^w/i.test(unitRaw) ? "weeks" : /^m/i.test(unitRaw) ? "months" : /^y/i.test(unitRaw) ? "years" : "percent";
      out.push({
        start: m.index, end: m.index + raw.length, raw, numberText,
        numberEnd: m.index + numberText.length,
        value: mismatch || range ? null : first, unit, mismatch, range,
        forms: [first, paired, second, secondPaired].filter(v => v !== null),
        business: /business|working/i.test(qual || "")
      });
    }
    for (const m of text.matchAll(new RegExp(NET, "gi"))) {
      const [raw, a, a2] = m;
      const at = m.index + raw.toLowerCase().indexOf(a.toLowerCase());
      const hit = out.find(q => q.start === at);
      if (hit) { hit.net = true; continue; }
      const first = toNumber(a), paired = toNumber(a2);
      const mismatch = paired !== null && paired !== first;
      out.push({
        start: at, end: m.index + raw.length, raw: raw.slice(at - m.index), numberText: raw.slice(at - m.index),
        numberEnd: m.index + raw.length, value: mismatch ? null : first, unit: "days",
        mismatch, range: false, forms: [first, paired].filter(v => v !== null), business: false, net: true
      });
    }
    return out.sort((x, y) => x.start - y.start);
  }

  // Express a period in the unit a rule uses. Anything approximate says so.
  function normalize(q, unit) {
    if (q.value === null) return { value: null };
    if (q.unit === unit) return { value: q.value, converted: false };
    if (unit === "days" && q.unit === "weeks") return { value: q.value * 7, converted: true };
    if (unit === "months" && q.unit === "years") return { value: q.value * 12, converted: true };
    return { value: null, foreign: true };
  }

  // ---------------------------------------------------------------- parties
  const BUYER = ["customer", "client", "buyer", "purchaser", "subscriber", "licensee"];
  const VENDOR = ["vendor", "supplier", "seller", "provider", "contractor", "licensor"];
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Map defined names to a role, e.g.  Birch Systems ("Vendor").
  function readParties(source) {
    const buyer = [...BUYER], vendor = [...VENDOR];
    const def = /((?:[A-Z][\w&'’-]*\.?,?[ \t]+){0,6}[A-Z][\w&'’-]*\.?),?\s*\(\s*(?:the\s+|hereinafter\s+)?["“]([^"”]{2,40})["”]\s*\)/g;
    for (const m of source.matchAll(def)) {
      const role = m[2].toLowerCase();
      const list = BUYER.some(w => role.includes(w)) ? buyer : VENDOR.some(w => role.includes(w)) ? vendor : null;
      if (!list) continue;
      const lead = m[1].split(/\s+/)[0].replace(/[^\w&-]/g, "");
      if (lead.length >= 4 && !/^(this|that|between|agreement|services?)$/i.test(lead)) list.push(lead.toLowerCase());
    }
    const b = buyer.map(esc).join("|"), v = vendor.map(esc).join("|");
    return { buyer, vendor, B: `(?:${b})`, V: `(?:${v})`, ANY: `(?:${b}|${v})` };
  }

  function mentions(text, P) {
    const re = new RegExp(`\\b(?:(neither\\s+(?:party|side))|((?:each|either|both|all|any)\\s+(?:of\\s+the\\s+)?(?:party|parties|side|sides)|the\\s+parties)|(${P.B})|(${P.V}))\\b`, "gi");
    return [...text.matchAll(re)].map(m => ({
      side: m[1] ? "neither" : m[2] ? "both" : m[3] ? "buyer" : "vendor",
      start: m.index, end: m.index + m[0].length
    }));
  }

  // ------------------------------------------------------------------ split
  const ABBREV = /(?:^|[\s("“])(?:pvt|ltd|inc|co|corp|no|nos|sec|art|cl|e\.g|i\.e|etc|vs|mr|ms|dr|st|approx|u\.s|u\.k|[A-Z])$/i;
  const VERB = /\b(?:shall|may|must|will|is|are|was|be|has|have|can|agrees?|consents?|owns?|pays?|governs?|appl(?:y|ies)|renews?|terminates?|limited|capped|excludes?|indemnif(?:y|ies|ied)|remit|ignore|expires?|survives?)\b/i;

  function marker(text) {
    const m = /^(?:(?:section|article|clause)\s+(\d+(?:\.\d+)*)[.):]?|(\d+(?:\.\d+)+)[.):]?|(\d+)[.)])\s*(?:[-–—:]\s*)?/i.exec(text);
    if (!m || !/^["“'(A-Z]/.test(text.slice(m[0].length))) return null;
    return { length: m[0].length, label: m[1] || m[2] || m[3] };
  }
  const submarker = text => {
    const m = /^\((\d{1,2}|[a-z]{1,4})\)\s*/i.exec(text);
    return m && { length: m[0].length, label: m[1] };
  };
  const bareText = text => text.slice((marker(text) || submarker(text) || { length: 0 }).length);
  function headingLike(text) {
    const t = bareText(text).replace(/[.:]\s*$/, "").trim();
    const words = t.split(/\s+/);
    if (!t || words.length > 8 || /[\d$%]/.test(t) || VERB.test(t)) return false;
    return words.length <= 3 || words.every(w => /^["“(]?[A-Z]/.test(w) || /^(?:and|or|of|the|for|to|in|on|by|with|a|an|&|-|–)$/.test(w));
  }

  function paragraphs(source) {
    const out = [];
    let cur = null, prev = "";
    for (const m of source.matchAll(/[^\n]+|\n/g)) {
      if (m[0] === "\n") { if (prev === "\n") cur = null; prev = "\n"; continue; }
      const line = m[0].trim();
      if (!line) { cur = null; prev = "\n"; continue; }
      const joined = cur ? source.slice(cur.start, cur.end).trim() : "";
      const breaks = !cur || marker(line) || submarker(line) || /[.;:!?]["”)]?$/.test(joined) ||
        (headingLike(joined) && /^["“(A-Z]/.test(line));
      if (breaks) { cur = { start: m.index, end: m.index + m[0].length }; out.push(cur); }
      else cur.end = m.index + m[0].length;
      prev = m[0];
    }
    return out;
  }

  function sentences(source, from, to) {
    const out = [];
    let start = from;
    for (let i = from; i < to; i++) {
      const c = source[i];
      if (!".!?;".includes(c)) continue;
      let next = i + 1;
      while (next < to && /["”’')]/.test(source[next])) next++;
      if (next < to && !/\s/.test(source[next])) continue;
      const head = source.slice(start, i);
      const rest = source.slice(next, to).trimStart();
      if (c === "." && rest && (/^\s*\d+(?:\.\d+)*$/.test(head) || /^\s*(?:section|article|clause)\s+\d+(?:\.\d+)*$/i.test(head) || ABBREV.test(head))) continue;
      if (c === ";" && /^(?:provided|except|unless|however|subject to|but only)\b/i.test(rest)) continue;
      out.push([start, next]);
      start = next;
    }
    if (source.slice(start, to).trim()) out.push([start, to]);
    return out;
  }

  // A new subject plus a verb after "and" or "but" starts a separate obligation.
  function clauses(source, from, to, P) {
    const text = source.slice(from, to);
    const re = new RegExp(`,?\\s+(?:and|but|while|whereas)\\s+(?=(?:the\\s+)?(?:(?:either|each|neither|both|any)\\s+part(?:y|ies)|parties|${P.ANY})\\s+(?:hereby\\s+)?(?:shall|may|must|will|can|cannot|agrees?|consents?|is|are|has|have|owns?|retains?|pays?|disclaims?|excludes?)\\b)`, "gi");
    const out = [];
    let start = 0;
    for (const m of text.matchAll(re)) {
      out.push([from + start, from + m.index]);
      start = m.index + m[0].length;
    }
    out.push([from + start, to]);
    return out;
  }

  function split(source, P) {
    const spans = [];
    let group = -1, top = null, label = null, synthetic = 0, count = 0;
    for (const p of paragraphs(source)) {
      const paraText = source.slice(p.start, p.end).trim();
      if (!marker(paraText) && !submarker(paraText) && (top === null || headingLike(paraText))) {
        group++; top = null; label = `¶${++synthetic}`;
      }
      const list = sentences(source, p.start, p.end);
      count += list.length;
      for (let [s, e] of list) {
        while (s < e && /\s/.test(source[s])) s++;
        while (e > s && /\s/.test(source[e - 1])) e--;
        if (s >= e) continue;
        const mk = marker(source.slice(s, e));
        const sub = !mk && submarker(source.slice(s, e));
        const heading = headingLike(source.slice(s, e));
        if (mk) {
          const t = mk.label.split(".")[0];
          if (t !== top) group++;
          top = t; label = mk.label; s += mk.length;
        } else if (sub && top !== null) {
          label = `${label.replace(/\(.*$/, "")}(${sub.label})`; s += sub.length;
        }
        for (let [a, b] of heading ? [[s, e]] : clauses(source, s, e, P)) {
          while (a < b && /\s/.test(source[a])) a++;
          spans.push({
            id: `c${spans.length + 1}`, section: label, group, start: a, end: b,
            text: source.slice(a, b), kind: heading ? "heading" : "text"
          });
        }
      }
    }
    return { spans, sentences: count };
  }

  // ----------------------------------------------------------------- lookup
  const SHAPE = { TERM: ["ge", 30, "days"], RENEW: ["ge", 30, "days"], PAY: ["ge", 30, "days"], CAP: ["le", 12, "months"], INDEM: ["mutual", null, null], DATA: ["owner", null, null], LAW: ["venue", null, null] };
  function checkPolicy(policy) {
    const rules = policy && Array.isArray(policy.rules) ? policy.rules : [];
    const bad = RULE_IDS.filter(id => {
      const r = rules.find(x => x.id === id);
      return !r || r.op !== SHAPE[id][0] || (SHAPE[id][1] !== null && !(Number.isFinite(r.limit) && r.limit > 0)) || r.unit !== SHAPE[id][2] || !r.owner || !r.summary;
    });
    if (bad.length) throw new ReviewError("POLICY_MISSING", `The playbook is missing or has an unreadable rule: ${bad.join(", ")}.`, "Restore the complete seven-rule playbook, then review again. No checks were run.");
  }
  function lookup(policy, id) {
    const rule = policy.rules.find(r => r.id === id);
    if (!rule) throw new ReviewError("POLICY_MISSING", `No playbook rule for ${id}.`, "Restore the playbook.");
    return Object.freeze({ ...rule });
  }

  // ------------------------------------------------------------- vocabulary
  const RX = {
    convenience: /\b(?:for (?:its |their |any )?convenience|without cause|for any (?:reason|or no reason)|for no reason|at will|at (?:its|their) (?:sole |own |absolute )*(?:discretion|option|election))\b/i,
    terminate: /\b(?:terminat\w*|walk\s+away|cancel\w*|end|ends|exit|withdraw\w*|discontinue)\b/i,
    cause: /\b(?:for cause|breach\w*|insolven\w*|bankrupt\w*|cured?|default|remed(?:y|ied))\b/i,
    renewal: /\b(?:auto\w*[\s-]+(?:renew\w*|exten\w*)|(?:renew\w*|extend\w*)\s+auto\w*|non-?\s?renewal|not\s+to\s+renew|rolls?\s+over|(?:subscription|term)\s+(?:starts|continues)\s+by\s+default|evergreen|renews?|renewing)\b/i,
    noAuto: /\b(?:(?:shall|will|does|do)\s+not\s+(?:automatically\s+)?(?:renew|extend)|no\s+automatic\s+(?:renewal|extension)|not\s+(?:automatically\s+renew|renew\s+automatically|auto-?renew)|renew(?:s|ed|al)?\s+only\s+(?:by|upon|with|on|if))/i,
    penaltyFree: /(?<!\bnot\s)\b(?:(?:without|no|free of|not (?:be )?(?:subject to|incur|liable for))\s+(?:(?:any|a|further|additional|cancellation|termination|early|or)\s+)*(?:penalt\w*|fees?|charges?|costs?)|penalty[- ]free)\b/i,
    penalty: /\b(?:penalt\w*|(?:non[- ]?renewal|cancellation|termination|exit|break)\s+(?:fee|charge)s?|forfeit\w*)\b/i,
    late: /\b(?:interest|late\s+(?:payments?|fees?|charges?)|overdue|past\s+due|disput\w*)\b/i,
    payDuty: /\b(?:(?:shall|must|will|agrees?\s+to|(?:is|are)\s+(?:required|obligated)\s+to)\s+(?:\w+\s+){0,2}(?:pay|remit|settle)|(?:be|is|are|become|becomes)\s+(?:(?:due|payable|paid|settled|remitted)\b)|(?:due|payable)\b|net[\s-]*\d|payment\s+terms?|pays|remit|settle\s+(?:\w+\s+){0,3}(?:invoices?|balances?|bills?|amounts?))/i,
    liability: /\b(?:liab\w*|exposure|damages|financial\s+responsibilit\w*)\b/i,
    exclusion: /\b(?:indirect|incidental|consequential|punitive|exemplary|(?:lost|loss\s+of)\s+(?:profits?|revenue))\b/i,
    capVerb: /\b(?:exceed|limited\s+to|capped|cap|maximum|ceiling|not\s+be\s+(?:more|greater)\s+than|no\s+more\s+than)\b/i,
    unlimited: /\b(?:unlimited|uncapped|without\s+(?:any\s+)?(?:limit\w*|cap)|no\s+(?:limit|cap)\b)/i,
    indemnity: /\b(?:indemnif\w*|indemnit\w*|hold(?:s|ing)?\s+(?:[\w'’]+,?\s+){0,8}harmless|defends?)\b/i,
    dataNoun: /\b(?:data|records|insights|information|derivative\s+works|outputs?)\b/i,
    lawTopic: /\b(?:lawsuits?\s+(?:must|shall)\s+be\s+filed|governing\s+law|laws?\s+of|applicable\s+law|govern(?:ed|s)?|jurisdiction|venue|courts?|seat\s+of\s+arbitration|arbitrat\w+\s+in)\b/i,
    home: /\b(?:head\s+office|headquart\w*|domicil\w*|registered\s+office|principal\s+(?:place|office)\w*|place\s+of\s+business|home|incorporat\w*|(?:is|are)\s+(?:located|based)|located|based)\b/i,
    exception: /\b(?:except|unless|provided\s+that|provided,|subject\s+to|notwithstanding|however|other\s+than|only\s+if|only\s+after)\b/i
  };

  // Independent keyword cues. They recover missed or secondary topics, and never authorise an edit.
  function cues(text, P) {
    const hit = [];
    if (RX.terminate.test(text) && RX.convenience.test(text)) hit.push("TERM");
    if (RX.renewal.test(text)) hit.push("RENEW");
    if (/\b(?:invoices?|invoiced|pay|pays|payable|payment|remit|bills?)\b/i.test(text) && (/\b(?:receipt|net[\s-]*\d|in\s+advance)/i.test(text) || quantities(text).some(q => /days|weeks|months/.test(q.unit)))) hit.push("PAY");
    if (RX.liability.test(text) && (RX.capVerb.test(text) || RX.exclusion.test(text) || RX.unlimited.test(text))) hit.push("CAP");
    if (/\b(?:indemnif\w*|indemnit\w*|harmless)\b/i.test(text)) hit.push("INDEM");
    if (RX.dataNoun.test(text) && (/\b(?:own(?:s|ed|ership)?|property\s+of|title|belongs?|vests?)\b/i.test(text) || new RegExp(`\\b${P.V}\\s+(?:may|can)\\s+(?:\\w+\\s+){0,2}(?:use|reuse|sell|share)`, "i").test(text))) hit.push("DATA");
    if (/\b(?:lawsuits?\s+(?:must|shall)\s+be\s+filed|governing\s+law|governed\s+by|jurisdiction|venue|exclusive\s+courts?|courts?\s+(?:of|in|at|there|located)|arbitration\s+in)\b/i.test(text)) hit.push("LAW");
    return hit;
  }

  // ---------------------------------------------------------------- extract
  const has = (re, t) => re.test(t);
  const exceptionIn = t => (RX.exception.exec(t) || [null])[0];

  // Periods that belong to a notice, not to a contract term, cure window or percentage.
  function noticePeriods(text) {
    const strong = [], weak = [];
    for (const q of quantities(text)) {
      if (q.unit === "percent") continue;
      const before = text.slice(Math.max(0, q.start - 90), q.start), after = text.slice(q.end, q.end + 45);
      const noticeAfter = /^\s*['’]?s?\s*(?:,\s*)?(?:(?:prior|advance|advanced|written|or\s+more|electronic)\s+)*(?:notice|notification)\b/i.test(after);
      if (!noticeAfter && (/^[\s-]*(?:renewal\s+|extension\s+)?(?:terms?|periods?)\b/i.test(after) || /\b(?:term|period|renewal|extension)s?\s+of\s+$/i.test(before) || /\bcure\w*\b[^.;]{0,30}$/i.test(before))) continue;
      if (noticeAfter || /^\s*['’]?\s*(?:prior|before|in\s+advance|ahead)\b/i.test(after)) strong.push(q);
      else if (/\b(?:notice|notif\w+|notification|cancel\w*|non-?renewal)\b[^.;]*$/i.test(before) && !/\b(?:refund|return|deliver|pay)\w*\b[^.;]*$/i.test(before)) weak.push(q);
    }
    return strong.length ? strong : weak;
  }
  function noticeQuote(text, q) {
    const tail = /^\s*['’]?\s*(?:,\s*)?(?:(?:prior|advance|advanced|written|or\s+more|electronic)\s+)*(?:notice|notification)\b/i.exec(text.slice(q.end));
    if (tail) return [q.start, q.end + tail[0].length];
    const heads = [...text.slice(0, q.start).matchAll(/\b(?:(?:prior\s+)?written\s+)?(?:notice|notification)\b/gi)].pop();
    return [heads && q.start - heads.index < 80 ? heads.index : q.start, q.end];
  }
  function quantityFlags(text, q) {
    const before = text.slice(Math.max(0, q.start - 30), q.start);
    return {
      mismatch: q.mismatch, range: q.range, forms: q.forms, business: q.business,
      ceilingWord: /\b(?:up\s+to|no\s+more\s+than|not\s+more\s+than|less\s+than|maximum\s+of|fewer\s+than)\s+$/i.test(before) && !/\b(?:not|no)\s+less\s+than\s+$/i.test(before)
    };
  }
  const subject = (text, P) => { const m = mentions(text, P)[0]; return m ? (m.side === "neither" ? "both" : m.side) : "unstated"; };

  function periodFact(rule, subcheck, span, q, unit, extra) {
    const n = normalize(q, unit);
    return {
      rule, subcheck, spanId: span.id, section: span.section, kind: "period",
      value: n.value, unit, converted: !!n.converted, foreignUnit: n.foreign ? q.unit : null, sourceForm: q.raw,
      number: { start: span.start + q.start, end: span.start + q.numberEnd, text: q.numberText },
      missing: [], ...quantityFlags(span.text, q), ...extra
    };
  }
  const absent = (rule, subcheck, span, missing, extra) => ({
    rule, subcheck, spanId: span.id, section: span.section, kind: "absent", value: null, unit: null,
    missing, start: span.start, end: span.end, ...extra
  });

  // A cross-reference is a request for evidence, never a duration.
  function referenceIn(t) {
    const m = /\b(?:order form|schedule|annex|exhibit|appendix)\s+(?:no\.\s*)?(?:[A-Z]|\d+(?:\.\d+)*|[A-Z]-\d+)\b/i.exec(t);
    return m ? m[0] : null;
  }

  const extractors = {
    TERM(span, P) {
      const t = span.text;
      if (!has(RX.terminate, t)) return { facts: [], note: "No termination right in this sentence" };
      const conv = has(RX.convenience, t);
      const periods = noticePeriods(t);
      const base = { actor: subject(t, P), written: /\bwritten\b|\bin\s+writing\b/i.test(t), otherPeriod: quantities(t).filter(q => q.unit !== "percent").length > 1, exception: exceptionIn(t), basis: conv ? "convenience" : "unstated" };
      if (conv && /\b(?:may\s+not|shall\s+not|cannot|can\s+not|no\s+right\s+to|neither\s+party\s+(?:may|shall|can|has)|not\s+(?:be\s+)?(?:entitled|permitted|allowed))\b/i.test(t))
        return { facts: [absent("TERM", "notice", span, [], { ...base, kind: "barred" })] };
      if (!conv) {
        if (has(RX.cause, t)) return { facts: [], note: "Termination for cause, not convenience" };
        if (has(RX.renewal, t)) return { facts: [], note: "Renewal wording, not convenience termination" };
        if (!periods.length) return { facts: [], note: "No convenience right or notice period stated" };
      }
      if (periods.length) return { facts: periods.map(q => { const [a, b] = noticeQuote(t, q); return periodFact("TERM", "notice", span, q, "days", { ...base, start: span.start + a, end: span.start + b, missing: base.written ? [] : ["written"] }); }) };
      if (/\b(?:immediately|with\s+immediate\s+effect|without\s+(?:prior\s+)?notice)\b/i.test(t))
        return { facts: [absent("TERM", "notice", span, [], { ...base, kind: "immediate", value: 0, unit: "days" })] };
      const vague = /\b(?:reasonable|prompt|adequate|sufficient|timely)\b/i.exec(t);
      return { facts: [absent("TERM", "notice", span, base.written ? ["days"] : ["days", "written"], { ...base, vague: vague && vague[0] })] };
    },

    RENEW(span, P) {
      const t = span.text, conv = has(RX.convenience, t);
      const main = has(RX.renewal, t);
      const free = has(RX.penaltyFree, t), charge = !free && has(RX.penalty, t);
      const mixed = free && RX.penalty.test(t.replace(new RegExp(RX.penaltyFree.source, "gi"), ""));
      const at = { rule: "RENEW", subcheck: "penalty", spanId: span.id, section: span.section, value: null, unit: null, missing: [], start: span.start, end: span.end };
      if (has(RX.noAuto, t)) return { facts: [absent("RENEW", "applicability", span, [], { kind: "no-auto" })] };
      if (!main) {
        if ((free || charge) && !conv && /\b(?:cancel\w*|opt(?:ing)?[\s-]out)\b/i.test(t)) return { facts: [{ ...at, kind: free ? "free" : "charge" }] };
        return { facts: [], note: "No automatic renewal obligation in this sentence" };
      }
      const periods = noticePeriods(t);
      const facts = periods.map(q => { const [a, b] = noticeQuote(t, q); return periodFact("RENEW", "notice", span, q, "days", { actor: "both", start: span.start + a, end: span.start + b }); });
      if (!facts.length) facts.push(absent("RENEW", "notice", span, ["days"], { reference: referenceIn(t) }));
      facts.push(mixed ? { ...at, kind:"mixed" } : free || charge ? { ...at, kind: free ? "free" : "charge" } : absent("RENEW", "penalty", span, ["penalty"]));
      return { facts };
    },

    PAY(span, P) {
      // Preserve the source offsets when screening out optional discounts and dispute windows.
      const raw = span.text;
      if (RX.liability.test(raw) && RX.capVerb.test(raw) && !/\b(?:shall pay|payment terms?|net\s*\d|invoice[s]?)\b/i.test(raw))
        return { facts: [], note: "Fee basis of a cap, no payment obligation" };
      const optional = /\b(?:discount|deduct|rebate|early[- ]payment|less(?=\s+\d+(?:\.\d+)?%))\w*\b/i.exec(raw);
      const pivot = /\b(?:otherwise|thereafter|undisputed\s+(?:amounts?|invoices?)\s+(?:are|shall|must|will)|(?:balance|remaining amount)\s+(?:is|shall))\b/i.exec(raw);
      const earlier = pivot && raw.slice(0, pivot.index);
      let cleaned = raw;
      if (optional && /\bnet[ -]*\d+/i.test(raw.slice(0,optional.index)) && /\b(?:payment|paid|paying)\b/i.test(raw.slice(optional.index))) {
        cleaned = raw.slice(0,optional.index);
      } else if (pivot && (RX.late.test(earlier) || (optional && optional.index < pivot.index))) {
        cleaned = " ".repeat(pivot.index) + raw.slice(pivot.index);
      } else if (optional && /\b(?:within|days?|net\s*\d)\b/i.test(raw)) {
        return { facts: [absent("PAY","period",span,["mandatory deadline"],{kind:"discount"})] };
      }
      const late = RX.late.exec(cleaned);
      const t = late ? cleaned.slice(0, late.index) : cleaned;
      if (!has(RX.payDuty, t)) return { facts: [], note: late ? "Late-payment or dispute wording, not a due date" : "No invoice payment duty in this sentence" };
      if (new RegExp(`\\b${P.V}\\s+(?:shall|will|must|agrees?\\s+to)\\s+(?:\\w+\\s+){0,2}(?:pay|refund|credit|remit)`, "i").test(t)) return { facts: [], note: "Vendor is the payer, so the buyer payment rule does not apply" };
      const base = { actor: "buyer", reference: referenceIn(t), exception: exceptionIn(t), negated: /\bnot\s+(?:be\s+)?(?:required|obligated|obliged|due|payable)\b/i.test(t) };
      const periods = quantities(t).filter(q => q.unit !== "percent" && !/^[\s'’]*(?:prior\s+|written\s+|advance\s+)*(?:notice|terms?\s+of\s+service)/i.test(t.slice(q.end)) && !/\b(?:term|period)\s+of\s+$/i.test(t.slice(0, q.start)) &&
        (q.net || /\b(?:within|in|after|due|payable|than|least|terms?\s+(?:are|of|is))\W+$/i.test(t.slice(0, q.start)) || /^\s*['’]?\s*(?:of|after|from|following)\b/i.test(t.slice(q.end))));
      const facts = periods.map(q => {
        const tail = /^\s*['’]?\s*(?:of|after|from|following)\s+(?:(?:the|an?|each|its)\s+)?(?:date\s+of\s+)?(?:the\s+)?(?:receipt|invoice(?:\s+date)?|delivery)(?:\s+of\s+(?:(?:the|an?|each|such)\s+)?(?:\w+\s+)?invoices?)?/i.exec(t.slice(q.end));
        const lead = /\b(?:within|net|due\s+in|due)\W*$/i.exec(t.slice(0, q.start));
        const trig = tail ? (/receipt/i.test(tail[0]) ? "receipt" : /invoice/i.test(tail[0]) ? "invoice date" : "other") : q.net ? "net" : "unstated";
        return periodFact("PAY", "period", span, q, "days", { ...base, trigger: trig, start: span.start + q.start - (lead ? lead[0].length : 0), end: span.start + q.end + (tail ? tail[0].length : 0) });
      });
      if (facts.length) return { facts };
      const now = /\b(?:up)?on\s+(?:receipt|presentation|invoice|demand)\b(?:\s+of\s+(?:the\s+)?invoice)?|\bimmediately\b/i.exec(t);
      if (now) return { facts: [absent("PAY", "period", span, [], { ...base, kind: "immediate", value: 0, unit: "days", trigger: "receipt", start: span.start + now.index, end: span.start + now.index + now[0].length })] };
      if (/\bin\s+advance\b|\bprepaid\b/i.test(t)) return { facts: [absent("PAY", "period", span, [], { ...base, kind: "advance" })] };
      return { facts: [absent("PAY", "period", span, ["days"], base)] };
    },

    CAP(span, P) {
      const t = span.text;
      if (!has(RX.liability, t)) return { facts: [], note: "No liability limit in this sentence" };
      const ms = mentions(t, P).filter(m => !/\b(?:paid|payable|due|owed)\s+(?:by|to)\s+(?:the\s+)?$/i.test(t.slice(0, m.start)));
      const actor = ms.length ? (ms[0].side === "neither" ? "both" : ms[0].side) : "unstated";
      const facts = [];
      const base = { actor, exception: exceptionIn(t) };
      // A carve-out does not nullify the general cap on every other obligation.
      if (has(RX.unlimited, t) && has(RX.capVerb,t) && base.exception) {
        const q = quantities(t.split(RX.exception)[0]).find(x => x.unit === "months" || x.unit === "years");
        facts.push(q ? periodFact("CAP","ceiling",span,q,"months",{...base,kind:"carveout",start:span.start,end:span.end})
          : absent("CAP","ceiling",span,[],{...base,kind:"carveout"}));
      } else if (has(RX.unlimited, t)) facts.push(absent("CAP", "ceiling", span, [], { ...base, kind: "unlimited" }));
      else if (has(RX.capVerb, t)) {
        const extra = {
          ...base,
          basis: /\b(?:fees?|amounts?|charges|sums)\b[^.;]{0,60}\bpaid\b/i.test(t) ? "fees paid" : /\b(?:fees?|amounts?|charges|sums)\b/i.test(t) ? "fees, not stated as paid" : null,
          multiplier: (/\b(?:(?:greater|higher|larger)\s+of|twice|double|triple|(?:\d+|two|three|four|five|ten)\s+times|\d+(?:\.\d+)?\s*(?:x\b|%|percent))/i.exec(t) || [null])[0],
          reversed: /\bnot\s+(?:be\s+)?(?:less|lower)\s+than\b|\bno\s+less\s+than\b|\bat\s+least\b/i.test(t)
        };
        const periods = quantities(t).filter(q => q.unit === "months" || q.unit === "years" || q.unit === "days");
        // Quotes start at the clause start, because whose liability it is matters as much as the number.
        for (const q of periods) facts.push(periodFact("CAP", "ceiling", span, q, "months", { ...extra, start: span.start, end: span.start + q.end }));
        if (!periods.length) {
          const yr = /\b(?:previous|prior|preceding|last)\s+year\b/i.exec(t);
          if (yr) facts.push(absent("CAP", "ceiling", span, [], { ...extra, kind: "period", value: 12, unit: "months", converted: true, sourceForm: yr[0], start: span.start, end: span.start + yr.index + yr[0].length }));
          else facts.push(absent("CAP", "ceiling", span, ["months"], extra));
        }
      }
      if (has(RX.exclusion, t)) facts.push(absent("CAP", "exclusion", span, [], { ...base, kind: "exclusion" }));
      return { facts, note: facts.length ? "" : "Mentions liability but states no limit" };
    },

    INDEM(span, P) {
      const t = span.text;
      // Prefer the operative verb and its subject over a label such as "mutual indemnity".
      const verb = /\bindemnif(?:y|ies|ied)\b/i.exec(t);
      const m = verb || RX.indemnity.exec(t);
      if (!verb && RX.liability.test(t) && /\b(?:unlimited|uncapped|except|excluded)\b/i.test(t))
        return { facts: [], note: "Indemnity mentioned as a liability exception, no direction stated" };
      if (!m) return { facts: [], note: "No indemnity duty in this sentence" };
      const all = mentions(t, P), before = all.filter(x => x.end <= m.index), after = all.filter(x => x.start > m.index);
      const passive = /\bindemnified(?:\s+(?:and|or)\s+\w+(?:\s+harmless)?)?\s+by\s+(?:the\s+)?$/i;
      const by = after.find(x => passive.test(t.slice(0, x.start)));
      const only = /\b(?:only|solely)\s+to\b/i.test(t) && after[0];
      let who = by || only || before[before.length - 1] || null;
      if (!who && /\b(?:mutually|reciprocally)\s+indemnif(?:y|ies)\b/i.test(t)) who = { side: "both" };
      const denied = (who && who.side === "neither") || /\b(?:no|not|never|without|disclaims?|excludes?)\b[^.;]{0,40}$/i.test(t.slice(0, m.index)) || /^[^.;]{0,20}\bno\s+(?:duty|obligation)/i.test(t.slice(m.index));
      const giver = who ? (who.side === "neither" ? "both" : who.side) : "unstated";
      return { facts: [absent("INDEM", "direction", span, giver === "unstated" ? ["party"] : [], { kind: denied ? "denied" : "duty", actor: giver })] };
    },

    DATA(span, P) {
      const t = span.text;
      if (!has(RX.dataNoun, t)) return { facts: [], note: "No data right in this sentence" };
      if (/\bconfidential/i.test(t) && !/\bown(?:s|ed|ership)?\b|\bproperty\s+of\b|\btitle\b/i.test(t)) return { facts: [], note: "Confidentiality wording, not ownership" };
      const facts = [];
      const add = (subcheck, kind, extra) => facts.push(absent("DATA", subcheck, span, [], { kind, ...extra }));
      const owned = new RegExp(`\\b(?:owned\\s+(?:\\w+\\s+)?by|property\\s+of|belongs?\\s+(?:\\w+\\s+)?to|vests?\\s+(?:\\w+\\s+)?in|(?:remains?|stays?)\\s+with|title\\s+(?:\\w+\\s+){0,4}(?:in|with))\\s+(?:the\\s+)?(${P.ANY}|(?:both|the)\\s+parties|either\\s+party)\\b`, "i").exec(t);
      const owns = new RegExp(`\\b(${P.ANY})\\s+(?:hereby\\s+)?(?:shall\\s+|will\\s+|exclusively\\s+)*(?:not\\s+|never\\s+)?(?:owns?\\b|retains?\\s+(?:\\w+,?\\s+){0,4}(?:title|ownership|rights)|has\\s+(?:\\w+\\s+){0,2}title)`, "i").exec(t);
      const hit = owned || owns;
      if (hit) {
        const name = hit[1].toLowerCase();
        const side = /part(?:y|ies)/.test(name) || /\bjointly\b/i.test(t) ? "joint" : new RegExp(`^${P.B}$`, "i").test(name) ? "buyer" : "vendor";
        add("title", side, { negated: /\b(?:not|never)\b[^.;]{0,25}$/i.test(t.slice(0, hit.index + (owns && !owned ? hit[0].length - 4 : 0))) });
      } else if (/\bown(?:s|ed|ership)?\b|\btitle\b|\bproperty\b/i.test(t)) add("title", "unclear", { missing: ["owner"] });
      const use = new RegExp(`\\b${P.V}\\s+(?:may|can|is\\s+permitted\\s+to|is\\s+entitled\\s+to|reserves\\s+the\\s+right\\s+to)\\s+(?!not\\b)(?:\\w+\\s+){0,3}?(?:use|reuse|sell|share|license|exploit|disclose|commercialize|commercialise|analy[sz]e)\\b`, "i").exec(t);
      if (use && !(/\b(?:solely|only|exclusively)\b/i.test(t) && /\b(?:perform|provid|deliver)\w*\b[^.;]{0,25}\bservices?\b/i.test(t))) add("use", "reuse", { start: span.start + use.index });
      return { facts, note: facts.length ? "" : "Mentions data but no ownership or reuse right" };
    },

    LAW(span, P) {
      const t = span.text;
      if (!has(RX.lawTopic, t) || /\bcompl(?:y|ies|iance)\b/i.test(t)) return { facts: [], note: "No governing law or forum choice in this sentence" };
      const put = (kind, extra) => ({ facts: [absent("LAW", "forum", span, [], { kind, ...extra })] });
      const homeOf = side => new RegExp(`\\b${side}['’]?s?['’]?\\b[^.;]{0,45}${RX.home.source}|${RX.home.source}[^.;]{0,25}\\bof\\s+(?:the\\s+)?${side}\\b`, "i").test(t);
      const not = /\bnot\b[^.;]{0,40}\b(?:be|govern|subject|jurisdiction|default|appl)/i.test(t);
      if (homeOf(P.V)) return put(not ? "unclear" : "vendor-home");
      if (homeOf(P.B)) return put(not ? "unclear" : "buyer-home");
      if (/\b(?:mutual\w*|neutral|agreed\s+(?:by|between|upon))\b/i.test(t)) return put("open");
      const place = /\b(?:laws?|courts?|jurisdiction|venue|arbitration)\b[^.;]{0,30}?\b(?:of|in|at)\s+(?:the\s+)?(?:(?:State|Commonwealth|Republic|Province|City|courts)\s+(?:of|in)\s+)?((?:[A-Z][\w-]+)(?:(?:\s+and|,)?\s+[A-Z][\w-]+){0,3})/.exec(t);
      if (place && !/^(?:Vendor|Customer|Agreement|Section|Applicable)$/i.test(place[1])) return put("named", { place: place[1] });
      if (/\b(?:there|therein|such|said|same|that)\b/i.test(t)) return put("reference", { missing: ["place"] });
      return put("unclear", { missing: ["place"] });
    }
  };

  function siblingText(parent) { return parent.map(s => s.text).join(" "); }

  // One retry with the parent section. A neighbour may only supply what the sentence itself lacks.
  function fillFromParent(fact, parent, P) {
    const use = s => { fact.context = { start: s.start, end: s.end, spanId: s.id }; };
    if (fact.rule === "TERM") {
      if (fact.missing.includes("days")) for (const s of parent) {
        if (has(RX.renewal, s.text) || has(RX.cause, s.text) || !/\b(?:such|this|the|any)\s+(?:\w+\s+)?(?:termination|right|notice)\b/i.test(s.text)) continue;
        const [q] = noticePeriods(s.text);
        if (!q) continue;
        const n = normalize(q, "days");
        if (n.value === null) continue;
        Object.assign(fact, { value: n.value, unit: "days", kind: "period", missing: fact.missing.filter(x => x !== "days"), ...quantityFlags(s.text, q) });
        if (/\bwritten\b|\bin\s+writing\b/i.test(s.text)) fact.missing = fact.missing.filter(x => x !== "written");
        use(s); break;
      }
      if (fact.missing.includes("written")) for (const s of parent)
        if (/\b(?:all|any|every|each)\s+notices?\b[^.;]*\b(?:written|in\s+writing)\b/i.test(s.text)) { fact.written = true; fact.missing = fact.missing.filter(x => x !== "written"); use(s); break; }
    }
    if (fact.rule === "RENEW" && fact.missing.includes("penalty")) for (const s of parent) {
      if (has(RX.convenience, s.text) || !/\b(?:cancel\w*|renew\w*|opt(?:ing)?[\s-]out|non-?renewal)\b/i.test(s.text)) continue;
      const free = has(RX.penaltyFree, s.text);
      if (free && RX.penalty.test(s.text.replace(new RegExp(RX.penaltyFree.source, "gi"), ""))) {
        Object.assign(fact, {kind:"mixed", missing:[], start:s.start, end:s.end, spanId:s.id}); use(s); break;
      }
      if (free || has(RX.penalty, s.text)) { Object.assign(fact, { kind: free ? "free" : "charge", missing: [], start: s.start, end: s.end, spanId: s.id }); use(s); break; }
    }
    if (fact.rule === "RENEW" && fact.missing.includes("days")) for (const s of parent) {
      if (has(RX.convenience, s.text) || !/\b(?:such|non-?renewal|cancel\w*)\b/i.test(s.text)) continue;
      const [q] = noticePeriods(s.text);
      if (q && normalize(q, "days").value !== null) { Object.assign(fact, { value: normalize(q, "days").value, unit: "days", kind: "period", missing: [], ...quantityFlags(s.text, q) }); use(s); break; }
    }
    if (fact.rule === "LAW" && fact.missing.includes("place")) for (const s of parent) {
      const [f] = extractors.LAW(s, P).facts;
      if (f && ["vendor-home", "buyer-home", "named"].includes(f.kind)) { Object.assign(fact, { kind: f.kind, place: f.place, missing: [] }); use(s); break; }
    }
    return fact;
  }

  function extract(span, ruleId, P, parent) {
    const out = extractors[ruleId](span, P);
    if (parent) out.facts = out.facts.map(f => f.missing.length ? fillFromParent({ ...f }, parent, P) : f);
    return { facts: out.facts, missing: [...new Set(out.facts.flatMap(f => f.missing))], note: out.note || "" };
  }

  // -------------------------------------------------------------- reconcile
  const keyOf = f => [f.rule, f.subcheck, f.kind, f.value, f.actor || "", f.trigger || "", f.business || false, f.reference || "", f.mismatch ? f.forms.join("/") : "", f.place || "", f.written === false ? "unwritten" : ""].join("|");
  const overlap = (a, b) => !a.actor || !b.actor || a.actor === b.actor || [a.actor, b.actor].some(x => x === "both" || x === "unstated");

  // Merge repeated statements of one obligation, then compare what is left across the document.
  function reconcile(facts) {
    const groups = [];
    for (const f of facts) {
      const g = groups.find(x => keyOf(x.fact) === keyOf(f));
      if (g) { if (!g.all.some(x => x.start === f.start && x.end === f.end)) g.all.push(f); }
      else groups.push({ fact: f, all: [f], conflictsWith: [] });
    }
    const stated = g => g.fact.kind !== "absent";
    const kept = groups.filter(g => g.fact.reference || stated(g) || !groups.some(o => o !== g && stated(o) && o.fact.rule === g.fact.rule && o.fact.subcheck === g.fact.subcheck && (g.fact.rule !== "TERM" || o.fact.actor === g.fact.actor)));
    for (const a of kept) for (const b of kept) {
      if (a === b || a.fact.rule !== b.fact.rule || a.fact.subcheck !== b.fact.subcheck) continue;
      if (!["TERM", "RENEW", "PAY", "CAP", "DATA", "LAW"].includes(a.fact.rule) || a.fact.subcheck === "exclusion" || a.fact.subcheck === "use") continue;
      if (overlap(a.fact, b.fact)) a.conflictsWith.push(b.fact);
    }
    return kept;
  }

  // ----------------------------------------------------------------- decide
  const NAMES = {
    "TERM/notice": "Termination notice", "RENEW/notice": "Renewal notice", "RENEW/penalty": "Renewal exit cost", "RENEW/applicability": "Automatic renewal",
    "PAY/period": "Payment period", "CAP/ceiling": "Liability ceiling", "CAP/exclusion": "Damages exclusion", "INDEM/direction": "Indemnity direction",
    "DATA/title": "Data ownership", "DATA/use": "Data reuse", "LAW/forum": "Governing law and forum"
  };
  const SEVERITY = { TERM: "Medium", RENEW: "Medium", PAY: "Medium", CAP: "High", INDEM: "High", DATA: "High", LAW: "Medium" };
  const where = f => `§${f.section}`.replace("§¶", "¶");
  const days = n => `${n} ${n === 1 ? "day" : "days"}`;

  function periodProblem(f) {
    if (f.mismatch) return `The number is written two different ways (${f.forms.join(" and ")}). The tool will not choose one.`;
    if (f.range) return `The text gives a range (${f.sourceForm.trim()}) instead of one period.`;
    if (f.foreignUnit) return `The period is stated in ${f.foreignUnit}, which does not convert to an exact number of ${f.rule === "CAP" ? "months" : "days"}.`;
    if (f.ceilingWord) return "The wording sets an upper limit on the notice, not a minimum.";
    return null;
  }

  // Apply one rule to one reconciled fact group. Code compares numbers. Similarity plays no part.
  function decide(rule, g) {
    const d = decideRule(rule, g), f = g.fact;
    if (d.status !== "met" || d.action !== "none" || !f.exception || !["TERM", "PAY"].includes(f.rule)) return d;
    return { ...d, action: "review", issue: `${d.issue}, with an exception`, reason: `${d.reason} The sentence also contains an exception (“${f.exception}”) that this check does not resolve.`, question: "Does the exception shorten the period in any case?" };
  }
  function decideRule(rule, g) {
    const f = g.fact, id = `${f.rule}/${f.subcheck}`;
    const others = g.conflictsWith;
    const out = (status, action, issue, reason, question, draft) => ({ status, action, issue, reason, question: question || null, draft: draft === undefined ? null : draft });
    const clash = others.length ? ` It also conflicts with ${others.map(o => `${where(o)}${o.value !== null ? ` (${o.value} ${o.unit})` : ""}`).join(", ")}.` : "";
    const which = "Which statement controls? The tool does not decide precedence.";

    if (f.reference && f.kind === "absent") return out("unknown","review", "Request " + f.reference,
      "The timing depends on " + f.reference + ". The relevant period could not be verified in this passage.",
      "Can you provide " + f.reference + " and confirm which timing provision applies?");
    if (id === "TERM/notice") {
      if (f.kind === "barred") return out("unknown", "review", "No convenience exit", "The text rules out termination for convenience, so there is no notice period to compare.", "Is the business comfortable without a convenience exit?", rule.draft);
      if (f.kind === "immediate") return out("deviation", "review", "Immediate exit", `The text allows termination for convenience with no notice. The playbook asks for at least ${days(rule.limit)} in writing.`, "Can both sides accept a written notice period?", rule.draft);
      if (f.kind === "absent") return out("unknown", "review", f.vague ? `“${f.vague}” notice` : "Notice period missing", f.vague ? `“${f.vague}” is not a number, so it cannot be compared with ${days(rule.limit)}.` : "A convenience exit is stated without a notice period.", `Will the vendor state a notice period of at least ${days(rule.limit)}?`, rule.draft);
      const problem = periodProblem(f);
      if (problem) return out("unknown", "review", "Unclear notice period", problem + clash, "What notice period do the parties intend?", rule.draft);
      if (f.business && f.value < rule.limit) return out("unknown", "review", `${f.value} business days`, `${f.value} business days may or may not reach ${rule.limit} calendar days.`, "Can the period be restated in calendar days?", rule.draft);
      const short = f.value < rule.limit;
      if (others.length) return out(short ? "deviation" : "unknown", "review", `${days(f.value)}, conflicting terms`, `${days(f.value)} is ${short ? "below" : "at or above"} ${rule.limit}.${clash}`, which, rule.draft);
      if (f.basis === "unstated") return out("unknown", "review", `${days(f.value)}, basis unclear`, "A termination notice is stated, but the text does not say whether it covers termination for convenience.", "Does this notice period apply to termination for convenience?", rule.draft);
      if (!f.written) return out(short ? "deviation" : "unknown", "review", `${days(f.value)}, not stated as written`, `${days(f.value)} is ${short ? "below" : "at or above"} ${rule.limit}, and the text does not say the notice must be in writing.`, "Will the vendor confirm that notice must be written?", rule.draft);
      if (short) return out("deviation", "suggest", `${days(f.value)}, needs ${rule.limit}`, `${days(f.value)} is below the ${rule.limit}-day written minimum.`, null, rule.draft);
      return out("met", "none", days(f.value), `${days(f.value)} of written notice meets the ${rule.limit}-day minimum.`);
    }

    if (id === "RENEW/applicability") return out("met", "none", "No automatic renewal", "The text says the agreement does not renew automatically, so the notice rule is not triggered.");
    if (id === "RENEW/notice") {
      if (f.kind === "absent") return out("unknown", "review", "Notice period missing", "The agreement renews automatically and gives no notice period for stopping it.", `By when can Customer stop the renewal? The playbook needs at least ${days(rule.limit)}.`, rule.draft);
      const problem = periodProblem(f);
      if (problem) return out("unknown", "review", "Unclear notice period", problem + clash, "What notice period do the parties intend?", rule.draft);
      if (f.business && f.value < rule.limit) return out("unknown", "review", `${f.value} business days`, `${f.value} business days may or may not reach ${rule.limit} calendar days.`, "Can the period be restated in calendar days?", rule.draft);
      const short = f.value < rule.limit;
      if (others.length) return out(short ? "deviation" : "unknown", "review", `${days(f.value)}, conflicting terms`, `${days(f.value)} is ${short ? "below" : "at or above"} ${rule.limit}.${clash}`, which, rule.draft);
      if (short) return out("deviation", "review", `${days(f.value)}, needs ${rule.limit}`, `${days(f.value)} is below the ${rule.limit}-day minimum for stopping automatic renewal. The replacement also adds penalty-free wording, so a person should confirm both changes.`, "Will the vendor accept 30 days and penalty-free cancellation together?", rule.draft);
      return out("met", "none", days(f.value), `${days(f.value)} meets the ${rule.limit}-day minimum. This check covers timing only.`);
    }
    if (id === "RENEW/penalty") {
      if (f.kind === "mixed") return out("unknown","review","Conflicting exit language","The same passage mentions a penalty-free exit and another potential fee.", "Can the buyer decline renewal without paying any charge?", rule.draft);
      if (others.length) return out(f.kind === "charge" ? "deviation" : "unknown", "review", "Conflicting exit terms", `The agreement contains both penalty-free and penalty wording.${clash}`, which, rule.draft);
      if (f.kind === "charge") return out("deviation", "review", "Penalty to cancel", "The text attaches a penalty or fee to cancellation. The playbook requires a penalty-free exit, whatever the notice period.", "Will the vendor remove the charge?", rule.draft);
      if (f.kind === "free") return out("met", "none", "Penalty-free", "The text states that renewal can be stopped without penalty.");
      return out("unknown", "review", "Penalty not addressed", "The text does not say whether stopping the renewal is free of penalty. Silence is not treated as agreement.", "Can the vendor confirm that non-renewal carries no penalty?", rule.draft);
    }

    if (id === "PAY/period") {
      if (f.kind === "discount") return out("unknown","review","Check early payment terms","A discount period may differ from the mandatory invoice deadline.", "Which date applies if the discount is declined?");
      const phrase = { "invoice date": "within 30 days of the invoice date", net: "on Net 30 terms" }[f.trigger];
      const draft = phrase ? `Customer shall pay all invoiced amounts ${phrase}.` : rule.draft;
      const anyShort = [f, ...others].some(x => x.value !== null && x.value < rule.limit);
      if (f.kind === "absent") return out("unknown", "review", "No due date found", "A payment duty is stated without a due period that can be compared with Net 30.", "When are invoices due?", rule.draft);
      if (f.kind === "advance") return out("unknown", "review", "Payable in advance", `Payment in advance has no invoice period to compare with Net ${rule.limit}.${clash}`, "Does Finance accept payment in advance for these fees?", rule.draft);
      const problem = periodProblem(f);
      if (problem) return out("unknown", anyShort ? "escalate" : "review", "Unclear payment period", problem + clash, "What payment period do the parties intend?", rule.draft);
      if (f.negated) return out("unknown", "review", "Negated payment duty", "The sentence limits or removes a payment duty, so its period cannot be compared directly.", "What due date applies?", rule.draft);
      if (others.length) return out(f.value < rule.limit ? "deviation" : "unknown", anyShort ? "escalate" : "review", `${days(f.value)}, conflicting terms`, `${days(f.value)} is ${f.value < rule.limit ? "below" : "at or above"} Net ${rule.limit}.${clash} ${anyShort ? "At least one period is short, so Finance must decide." : ""}`.trim(), which, draft);
      if (f.value < rule.limit) {
        if (f.business && f.value > 18) return out("unknown", "review", `${f.value} business days`, `${f.value} business days may or may not reach ${rule.limit} calendar days.`, "Can the period be restated in calendar days?", draft);
        return out("deviation", "escalate", f.kind === "immediate" ? "Due immediately, needs Net 30" : `${days(f.value)}, needs Net ${rule.limit}`, `${f.kind === "immediate" ? "Payment on receipt" : days(f.value)} is shorter than Net ${rule.limit}. The playbook sends every shorter term to Finance, however clear the text is.`, "Will Finance grant an exception, or should we counter with 30 days?", draft);
      }
      return out("met", "none", days(f.value), `${days(f.value)} meets the Net ${rule.limit} minimum.`);
    }

    if (id === "CAP/ceiling") {
      const scopeQ = "Does the limit apply to the buyer, the supplier or both, and should any exclusion be reciprocal?";
      const mutual = f.actor === "both";
      const counsel = mutual ? "Each party’s aggregate liability under this Agreement shall not exceed the fees paid under this Agreement during the twelve months preceding the claim." : null;
      const protects = { vendor: "It protects only the vendor.", buyer: "It protects only the buyer.", unstated: "The text does not say whom it protects.", both: "" }[f.actor] || "";
      if (f.kind === "carveout") return out("unknown","review","Exception to liability cap",
        (f.value === null ? "The clause includes a general limit" : "The general limit refers to " + f.value + " months") + " and an uncapped exception. The limit cannot be applied to every obligation.",
        "Which obligations fall outside the cap, and can Legal accept that exposure?");
      if (f.kind === "unlimited") return out("deviation", "review", "No ceiling", `The text sets no limit, and the playbook needs a ceiling of ${rule.limit} months of fees. ${protects}`.trim(), scopeQ);
      if (f.kind === "absent") return out("unknown", "review", "Basis not comparable", `The limit is not expressed as months of fees paid, so it cannot be compared with ${rule.limit} months. ${protects}`.trim(), `How does this limit compare with ${rule.limit} months of fees paid? ${scopeQ}`);
      const problem = periodProblem(f);
      if (problem) return out("unknown", "review", "Unclear ceiling", problem + clash, "How many months of fees do the parties intend?");
      if (f.reversed) return out("unknown", "review", "Reads as a minimum", "The wording sets a floor on liability, not a ceiling.", scopeQ);
      if (f.multiplier) return out("unknown", "review", "Compound formula", `The limit uses “${f.multiplier.trim()}”, so ${f.value} months alone does not give its size.`, "What is the largest amount this formula can produce?");
      if (f.value > rule.limit) return out("deviation", "review", `${f.value} months, maximum ${rule.limit}`, `${f.value} months exceeds the ${rule.limit}-month maximum.${clash} ${protects} ${mutual ? "Counsel can use the wording below as a starting point." : "Replacement wording is withheld until Legal settles the scope."}`.replace(/\s+/g, " "), scopeQ, counsel);
      if (others.length) return out("unknown", "review", `${f.value} months, conflicting terms`, `${f.value} months is within the maximum.${clash}`, which);
      if (f.basis !== "fees paid") return out("unknown", "review", `${f.value} months, basis unclear`, `${f.value} months is within ${rule.limit}, but the text does not tie it to fees paid.`, "Is the limit based on fees paid?");
      if (f.exception) return out("met", "review", `${f.value} months, with exceptions`, `${f.value} months is within the ${rule.limit}-month maximum, but the sentence contains an exception (“${f.exception}”).`, "What falls outside the limit?");
      if (!mutual) return out("met", "review", `${f.value} months, ${f.actor === "unstated" ? "scope unclear" : f.actor + " only"}`, `${f.value} months is within the ${rule.limit}-month maximum, so the number passes. ${protects} The playbook gives no rule on that, and raising the limit would be a commercial decision. Replacement wording is withheld.`, scopeQ);
      return out("met", "none", `${f.value} months`, `${f.value} months of fees paid is within the ${rule.limit}-month maximum and applies to both parties.`);
    }
    if (id === "CAP/exclusion") {
      if (f.actor === "both") return out("unknown", "none", "Mutual exclusion", "Both parties exclude certain damages. The playbook has no rule for this, so it is recorded for information.");
      return out("unknown", "review", `One-sided exclusion`, `The text excludes certain damages ${f.actor === "vendor" ? "for the vendor" : f.actor === "buyer" ? "for the buyer" : "without saying for whom"}. The playbook has no rule for this, so it is a question for Legal and not a violation.`, "Should this exclusion apply to both parties?");
    }

    if (id === "INDEM/direction") {
      const note = "The replacement also changes which claims are covered, so counsel must review all of it.";
      if (g.direction === "mutual") return out("met", "none", "Mutual", "The text places the duty on both parties.");
      if (g.direction === "both-separate") return out("met", "review", "Both directions, separate wording", "Each party has an indemnity duty, but in separate sentences whose scope may differ.", "Are the two duties equal in scope?", rule.draft);
      if (g.direction === "conflict") return out("unknown", "review", "Conflicting duties", "One passage gives both parties a duty and another removes it. The tool does not decide which controls.", "Which passage controls?", rule.draft);
      if (g.direction === "unstated") return out("unknown", "review", "Party unclear", "An indemnity is mentioned, but the party giving it could not be identified.", "Who indemnifies whom?", rule.draft);
      if (g.direction === "none") return out("deviation", "review", "No indemnity given", "The text removes indemnity duties. The playbook requires a mutual indemnity.", "Will both parties accept a mutual indemnity?", rule.draft);
      return out("deviation", "review", g.direction === "buyer-only" ? "Customer only" : "Vendor only", `${g.direction === "buyer-only" ? "Only the customer" : "Only the vendor"} gives an indemnity${g.denial ? ", and the other side’s duty is expressly denied" : ""}. The playbook requires it to be mutual. ${note}`, "Will counsel accept the mutual wording and remove any disclaimer?", rule.draft);
    }

    if (id === "DATA/title") {
      if (f.negated) return out("unknown", "review", "Negated ownership", "The text says who does not own the data, but not clearly who does.", "Will the agreement state that Customer owns the data?", rule.draft);
      if (f.kind === "vendor") return out("deviation", "review", "Vendor owns data", `The text gives title to the vendor. The playbook keeps processed data with the buyer or its customer.${clash}`, "Will the vendor accept customer ownership? Rights in derived insights need a separate answer.", rule.draft);
      if (f.kind === "joint") return out("deviation", "review", "Joint ownership", "The text shares title. The playbook keeps processed data with the buyer or its customer.", "Will the vendor accept customer ownership?", rule.draft);
      if (f.kind === "unclear") return out("unknown", "review", "Owner unclear", "Ownership is mentioned, but the owner could not be identified.", "Who owns the processed data?", rule.draft);
      if (others.length) return out("unknown", "review", "Conflicting ownership", `This passage favours the buyer.${clash}`, which, rule.draft);
      return out("met", "none", "Buyer owns data", "The text keeps processed data with the buyer or its customer.");
    }
    if (id === "DATA/use") return out("unknown", "review", "Vendor may reuse data", "The vendor may use the data beyond delivering the services. This is a separate question from title. The use restriction in the draft is a proposal, not a playbook rule.", "Should the vendor’s use be limited to performing the services?", rule.draft);

    if (id === "LAW/forum") {
      if (f.kind === "vendor-home") return out("deviation", "review", "Vendor’s home by default", `The text sends disputes to the vendor’s home jurisdiction. The playbook needs a neutral or buyer-favorable forum.${clash} The draft is interim wording and names no place.`, "Which neutral law and forum should both parties name?", rule.draft);
      if (others.length) return out("unknown", "review", "Conflicting forums", `More than one forum or law appears.${clash}`, which, rule.draft);
      if (f.kind === "buyer-home") return out("met", "none", "Buyer’s home", "The text uses the buyer’s home jurisdiction, which the playbook accepts.");
      if (f.kind === "open") return out("unknown", "review", "Forum not yet named", "The parties intend to agree a law or forum, but none is named.", "Which law and forum will be named before signature?", rule.draft);
      if (f.kind === "named") return out("unknown", "review", `${f.place}, needs a check`, `The text names ${f.place}. The tool cannot tell whether that place is neutral or is the vendor’s home.`, `Is ${f.place} acceptable to Legal?`, rule.draft);
      return out("unknown", "review", "Forum unclear", "Law or courts are mentioned, but the place could not be identified.", "Which law and forum apply?", rule.draft);
    }
    throw new ReviewError("NO_DECISION", `No decision rule for ${id}.`, "Report this as a defect.");
  }

  // Combine every indemnity passage into one statement of who owes a duty to whom.
  function indemnityGroup(groups) {
    const every = groups.flatMap(g => g.all);
    const known = every.filter(f => f.actor !== "unstated");
    const facts = known.length ? known : every; // a passage naming no party is weaker evidence
    const is = (kind, actor) => facts.some(f => f.kind === kind && f.actor === actor);
    const buyer = is("duty", "buyer"), vendor = is("duty", "vendor"), mutual = is("duty", "both");
    const denial = facts.some(f => f.kind === "denied");
    const direction = mutual ? (denial ? "conflict" : "mutual")
      : buyer && vendor ? (denial ? "conflict" : "both-separate")
      : buyer ? (is("denied", "buyer") ? "conflict" : "buyer-only")
      : vendor ? (is("denied", "vendor") ? "conflict" : "vendor-only")
      : denial ? "none" : "unstated";
    const lead = facts.find(f => f.kind === "duty") || facts[0];
    return { fact: lead, all: [lead, ...facts.filter(f => f !== lead)], conflictsWith: [], direction, denial };
  }

  // ------------------------------------------------------------------ patch
  // Replace only the number, keeping its written style: 7, seven, SEVEN (7).
  function numberLike(original, value) {
    const word = value === 30 ? "thirty" : String(value);
    const styled = s => (/^\d/.test(s) ? String(value) : s === s.toUpperCase() ? word.toUpperCase() : /^[A-Z]/.test(s) ? word[0].toUpperCase() + word.slice(1) : word);
    const m = /^(.*?)(\s*\(\s*)([^)]+?)(\s*\))$/.exec(original);
    return m ? styled(m[1]) + m[2] + styled(m[3]) + m[4] : styled(original);
  }
  function applyPatch(source, patch) { return source.slice(0, patch.start) + patch.insert + source.slice(patch.end); }
  function validatePatch(source, patch, expected, limit) {
    if (!patch || !Number.isInteger(patch.start) || !Number.isInteger(patch.end) || patch.start < 0 || patch.end <= patch.start || patch.end > source.length) return { ok: false, why: "Range is outside the source" };
    if (source.slice(patch.start, patch.end) !== expected) return { ok: false, why: "Source text at the range has changed" };
    const near = applyPatch(source, patch).slice(patch.start, patch.start + patch.insert.length + 40);
    const q = quantities(near)[0];
    if (!q || q.start !== 0 || q.value !== limit || q.unit !== "days") return { ok: false, why: "Edited text does not read as the required period" };
    return { ok: true, why: `“${expected}” becomes “${patch.insert}”, ${patch.end - patch.start} characters replaced` };
  }

  const api = { RULE_IDS, NAMES, SEVERITY, ReviewError, quantities, readParties, split, checkPolicy, lookup, cues, extract, reconcile, indemnityGroup, decide, numberLike, applyPatch, validatePatch, siblingText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ClauseTools = api;
})(globalThis);
