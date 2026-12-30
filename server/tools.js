// The four tools Gemini may call. Every result is computed here from this run's own text and playbook.
// Nothing here fetches a URL, runs code, edits, approves or sends.
"use strict";
const Agent = require("../docs/agent.js");
const T = require("../docs/tools.js");
const Facts = require("../docs/facts.js");
const Config = require("../docs/config.js");

const RULES = T.RULE_IDS;
const id = max => ({ type: "string", maxLength: max });
const TOOLS = [
  {
    type: "function", name: "read_evidence",
    description: "Return the exact text and section label of passages in this agreement. Use it before checking a passage. Set includeNeighbors to also read the passages directly before and after.",
    parameters: {
      type: "object", additionalProperties: false, required: ["spanIds", "includeNeighbors"],
      properties: { spanIds: { type: "array", minItems: 1, maxItems: 8, items: id(12) }, includeNeighbors: { type: "boolean" } }
    }
  },
  {
    type: "function", name: "lookup_playbook",
    description: "Return the buyer's actual rule: limit, unit, approved draft wording, owner and the obligations that can be checked. Policy comes only from this tool.",
    parameters: {
      type: "object", additionalProperties: false, required: ["ruleIds"],
      properties: { ruleIds: { type: "array", minItems: 1, maxItems: 7, items: { type: "string", enum: RULES } } }
    }
  },
  {
    type: "function", name: "check_facts",
    description: "Test proposed readings against the text. Code finds the period, ties it to an obligation, converts supported units and compares it with the playbook. Needs an earlier read_evidence result for the passage and an earlier lookup_playbook result for the rule.",
    parameters: {
      type: "object", additionalProperties: false, required: ["candidates"],
      properties: {
        candidates: {
          type: "array", minItems: 1, maxItems: 6, items: {
            type: "object", additionalProperties: false, required: ["ruleId", "obligation", "spanId", "quote"],
            properties: {
              ruleId: { type: "string", enum: RULES }, obligation: { type: "string", enum: Object.keys(Facts.OBLIGATIONS) }, spanId: id(12),
              quote: { type: "string", maxLength: 600, description: "Words copied exactly from the passage. Include the period if there is one." },
              claimedDays: { type: "integer", minimum: 0, maximum: 3650, description: "Your own reading in days, if you have one. Code compares it with the text." }
            }
          }
        }
      }
    }
  },
  {
    type: "function", name: "submit_review",
    description: "Finish. Each item must use a factId returned by check_facts in an earlier turn. Submit an empty list if the passages you read raise nothing new.",
    parameters: {
      type: "object", additionalProperties: false, required: ["items"],
      properties: {
        items: {
          type: "array", minItems: 0, maxItems: 8, items: {
            type: "object", additionalProperties: false, required: ["factId", "interpretation", "reason"],
            properties: {
              factId: id(12),
              interpretation: { type: "string", maxLength: 320, description: "What the passage means, in one or two plain sentences." },
              reason: { type: "string", maxLength: 240, description: "Why the buyer should care, in one sentence." },
              question: { type: "string", maxLength: 240, description: "One precise question, if something is unclear." },
              proposedWording: { type: "string", maxLength: 700, description: "The smallest defensible change to the clause, if you can draft one." }
            }
          }
        }
      }
    }
  }
];

// Small validator for the schema features used above. Model arguments are untrusted input.
function schemaError(schema, value, path = "arguments") {
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return `${path} must be an object`;
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) return `${path}.${key} is required`;
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(schema.properties, key)) return `${path}.${key.slice(0, 40)} is not a known field`;
      const bad = schemaError(schema.properties[key], value[key], `${path}.${key}`);
      if (bad) return bad;
    }
    return null;
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) return `${path} must be a list`;
    if (value.length < (schema.minItems || 0) || value.length > schema.maxItems) return `${path} must have ${schema.minItems || 0} to ${schema.maxItems} entries`;
    for (let i = 0; i < value.length; i++) { const bad = schemaError(schema.items, value[i], `${path}[${i}]`); if (bad) return bad; }
    return null;
  }
  if (schema.type === "string") {
    if (typeof value !== "string") return `${path} must be text`;
    if (schema.maxLength && value.length > schema.maxLength) return `${path} is longer than ${schema.maxLength} characters`;
    if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of ${schema.enum.join(", ")}`;
    return null;
  }
  if (schema.type === "integer") return Number.isInteger(value) && value >= schema.minimum && value <= schema.maximum ? null : `${path} must be a whole number from ${schema.minimum} to ${schema.maximum}`;
  if (schema.type === "boolean") return typeof value === "boolean" ? null : `${path} must be true or false`;
  return `${path} has an unsupported type`;
}

const tidy = s => String(s || "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
const APPROVES = /\b(?:approv(?:e|es|ed|al\s+(?:granted|given))|(?:fully|is)\s+compliant|safe\s+to\s+sign|no\s+review\s+(?:is\s+)?(?:needed|required))\b/i;

function createRun(text, { policy = Config.policy } = {}) {
  const local = Agent.review(text);
  const context = { spans: local.spans, parties: T.readParties(text), policy, findings: local.findings };
  const spans = new Map(local.spans.map(s => [s.id, s]));
  // Turn numbers record when the model received each result. A later step may rely only on results it has already seen.
  const read = new Map(), rules = new Map(), facts = new Map();
  let submission = null;

  const resultFor = s => local.findings.filter(f => f.spanIds.includes(s.id)).map(f => f.status === "outside" ? "outside the playbook checks" : `${f.title}: ${f.issue}`);
  const isOpen = s => local.findings.some(f => f.spanIds.includes(s.id) && (f.status === "outside" || f.status === "unknown" || f.evidence.some(e => e.role === "conflict")));

  // Every text passage is listed. Long settled passages are shortened, marked as such, and can be read in full.
  function index() {
    return local.spans.filter(s => s.kind === "text").map(s => {
      const open = isOpen(s), limit = open ? 600 : 140, short = s.text.length > limit;
      return { spanId: s.id, section: s.section, localResult: resultFor(s).join("; ") || "no result", needsAttention: open, text: short ? s.text.slice(0, limit) : s.text, ...(short ? { shortened: true } : {}) };
    });
  }

  const handlers = {
    read_evidence({ spanIds, includeNeighbors }, turn) {
      const unknown = spanIds.filter(x => !spans.has(x));
      if (unknown.length) return { error: `Unknown passage: ${unknown.join(", ").slice(0, 80)}. Use spanId values from the index.` };
      const want = new Set(spanIds);
      if (includeNeighbors) for (const x of spanIds) { const i = local.spans.indexOf(spans.get(x)); for (const n of [local.spans[i - 1], local.spans[i + 1]]) if (n) want.add(n.id); }
      const passages = local.spans.filter(s => want.has(s.id)).map(s => { if (!read.has(s.id)) read.set(s.id, turn); return { spanId: s.id, section: s.section, kind: s.kind, neighbor: !spanIds.includes(s.id), text: s.text }; });
      return { result: { passages }, summary: `Read ${passages.map(p => p.spanId).join(", ")}` };
    },
    lookup_playbook({ ruleIds }, turn) {
      const list = [...new Set(ruleIds)].map(x => {
        const r = T.lookup(policy, x);
        if (!rules.has(x)) rules.set(x, turn);
        return { ruleId: x, rule: r.summary, comparison: r.op, limit: r.limit, unit: r.unit, owner: r.owner, draftWording: r.draft || "None. Legal has to settle the scope first.", obligations: Object.keys(Facts.OBLIGATIONS).filter(o => Facts.OBLIGATIONS[o][0] === x) };
      });
      return { result: { playbookVersion: policy.version, rules: list }, summary: list.map(r => `${r.ruleId}: ${r.limit === null ? r.comparison : `${r.comparison === "ge" ? "at least" : "at most"} ${r.limit} ${r.unit}`}`).join("; ") };
    },
    check_facts({ candidates }, turn) {
      const results = candidates.map(c => {
        if (!spans.has(c.spanId)) return { outcome: "rejected", observation: `Unknown passage ${c.spanId}.` };
        if (!(read.get(c.spanId) < turn)) return { outcome: "rejected", observation: `Call read_evidence for ${c.spanId} and wait for its result before checking it.` };
        if (!(rules.get(c.ruleId) < turn)) return { outcome: "rejected", observation: `Call lookup_playbook for ${c.ruleId} and wait for its result before checking it.` };
        const r = Facts.check(context, c);
        if (r.outcome === "rejected") return { outcome: "rejected", code: r.code, observation: r.observation, missing: r.missing };
        const same = [...facts.values()].find(f => f.candidate.obligation === c.obligation && f.candidate.spanId === c.spanId && f.candidate.quote === c.quote);
        const fact = same || { factId: `f${facts.size + 1}`, turn, candidate: { ruleId: c.ruleId, obligation: c.obligation, spanId: c.spanId, quote: c.quote }, check: r };
        facts.set(fact.factId, fact);
        return { factId: fact.factId, outcome: r.outcome, observation: r.observation, value: r.value, unit: r.unit, playbookResult: r.status, issue: r.issue, owner: r.owner, missing: r.missing };
      });
      return { result: { results }, summary: results.map(r => `${r.factId || "rejected"}: ${r.observation}`).join(" "), failed: results.every(r => r.outcome === "rejected") };
    },
    submit_review({ items }, turn, last) {
      if (![...read.values()].some(t => t < turn)) return { error: "Read at least one passage with read_evidence and use its result before you submit." };
      const problems = [], good = [], seen = new Set();
      items.forEach((item, i) => {
        const fact = facts.get(item.factId);
        const text = [item.interpretation, item.reason, item.question, item.proposedWording].map(tidy).join(" ");
        const why = !fact ? `items[${i}]: ${tidy(item.factId)} is not a factId from check_facts.`
          : !(fact.turn < turn) ? `items[${i}]: wait for the check_facts result before submitting ${fact.factId}.`
          : seen.has(fact.factId) ? `items[${i}]: ${fact.factId} is listed twice.`
          : !tidy(item.interpretation) || !tidy(item.reason) ? `items[${i}]: interpretation and reason cannot be empty.`
          : APPROVES.test(text) ? `items[${i}]: you cannot approve or clear a provision. Describe the concern only.` : null;
        if (why) { problems.push(why); return; }
        seen.add(fact.factId);
        good.push({ ...fact.candidate, factId: fact.factId, outcome: fact.check.outcome, observation: fact.check.observation, interpretation: tidy(item.interpretation), reason: tidy(item.reason), question: tidy(item.question) || null, proposedWording: tidy(item.proposedWording) || null });
      });
      if (problems.length && !(last && good.length)) return { error: `Not accepted. ${problems.join(" ")}` };
      submission = { items: good, dropped: problems.length };
      return { result: { accepted: good.length }, summary: good.length ? `Submitted ${good.map(g => g.factId).join(", ")}${problems.length ? `, ${problems.length} dropped` : ""}` : "Submitted with no new concern", done: true };
    }
  };

  function call(name, args, turn, last) {
    const tool = TOOLS.find(t => t.name === name);
    if (!tool) return { error: `There is no tool called ${tidy(name).slice(0, 40)}.` };
    const bad = schemaError(tool.parameters, args);
    if (bad) return { error: `${bad}.` };
    return handlers[name](args, turn, last);
  }

  return {
    call, index, local,
    get submission() { return submission; },
    coverage() {
      const text = local.spans.filter(s => s.kind === "text");
      return { passages: text.length, listed: text.length, read: text.filter(s => read.has(s.id)).map(s => s.id), rulesRead: [...rules.keys()] };
    }
  };
}

module.exports = { TOOLS, createRun, schemaError, tidy };
