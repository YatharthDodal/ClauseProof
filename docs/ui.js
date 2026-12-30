// Rendering and session state. Contract text and model text are written with textContent and never parsed as markup.
(function () {
  const $ = id => document.getElementById(id);
  const Agent = globalThis.ClauseAgent, Config = globalThis.ClauseConfig, Tools = globalThis.ClauseTools, Facts = globalThis.ClauseFacts, Merge = globalThis.ClauseMerge, Out = globalThis.ClauseOutputs, Work = globalThis.ClauseWork, Samples = globalThis.ClauseSamples;
  const Remote = globalThis.ClauseRemote || null; // only present when the Node server serves the page
  if (![Agent, Config, Tools, Facts, Merge, Out, Work, Samples].every(Boolean)) {
    $("startup-error").textContent = "Part of the app did not load, so reviews are off. Reload the page.";
    $("startup-error").hidden = false; $("run").disabled = true;
    return;
  }
  const { samples } = Samples;
  const RULE = { TERM: "Termination", RENEW: "Renewal", PAY: "Payment", CAP: "Liability", INDEM: "Indemnity", DATA: "Data", LAW: "Governing law", OTHER: "Outside playbook" };
  const GROUPS = [["escalate", "Escalate"], ["review", "Needs review"], ["suggest", "Suggested edits"]];

  let server = null;      // status of the Gemini route
  let draft = { file: "Pasted agreement", editing: false };
  let state = null;       // the current review session
  let ticket = 0;         // rises on every change, so a late Gemini reply can be recognised

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "on") for (const [type, fn] of Object.entries(v)) el.addEventListener(type, fn);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(3)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    return el;
  }
  const button = (label, fn, props) => h("button", { type: "button", class: "btn quiet", ...props, on: { click: fn } }, label);
  const say = msg => { $("live").textContent = ""; setTimeout(() => { $("live").textContent = msg; }, 30); };
  const show = (id, msg) => { $(id).textContent = msg || ""; $(id).hidden = !msg; };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
  const place = s => !s ? "" : s.startsWith("¶") ? s : `§${s}`;
  const errorText = e => e && e.code ? `${e.message} ${e.recovery || ""}`.trim() : "This stopped because of an unexpected error. Nothing was changed.";
  const time = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

  // ----------------------------------------------------------------- intake
  const input = $("agreement");
  const mode = () => document.querySelector("input[name=mode]:checked").value;
  const sampleOf = text => samples.find(s => s.text === text) || null;
  function refreshIntake() {
    const n = input.value.length, max = Agent.LIMITS.characters;
    $("count").textContent = `${n.toLocaleString("en-US")} of ${max.toLocaleString("en-US")} characters${n > max ? `, ${(n - max).toLocaleString("en-US")} over the limit` : ""}. One agreement in English.`;
    $("count").classList.toggle("over", n > max);
    const ready = !!Remote && !!server && server.gemini === "configured", allowed = ready && (server.customText || !!sampleOf(input.value));
    $("mode-gemini").disabled = !allowed;
    if (!allowed && mode() === "gemini") document.querySelector("input[value=local]").checked = true;
    $("gemini-hint").textContent = !Remote ? "Needs the ClauseProof server. This copy works locally only."
      : !server ? "The server did not answer, so only local review is available."
      : server.gemini === "no_key" ? "This server has no Gemini key. The README shows how to add one."
      : server.gemini === "no_model" ? "This server has no Gemini model set. See the README."
      : !allowed ? "On this hosted copy Gemini reads only the unedited examples."
      : `The local review runs first. ${server.model} then looks for unusual wording.`;
    $("disclosure").hidden = mode() !== "gemini";
  }
  function setText(text, file, days = "") {
    draft = { file, editing: false }; input.value = text; $("agreed-days").value = days; $("agreed-from").value = "receipt";
    $("back-to-results").hidden = true; show("input-error"); refreshIntake();
  }
  const mayReplace = () => !input.value.trim() || !!sampleOf(input.value) || confirm("Replace the current text?");
  input.addEventListener("input", () => { show("input-error"); refreshIntake(); });
  for (const r of document.querySelectorAll("input[name=mode]")) r.addEventListener("change", refreshIntake);
  $("sample").append(...samples.map(s => h("option", { value: s.id }, s.name)));
  $("sample").addEventListener("change", e => {
    const s = samples.find(x => x.id === e.target.value); e.target.value = "";
    if (s && mayReplace()) { setText(s.text, s.file, s.days || ""); say(`${s.name} loaded.`); }
  });
  $("file").addEventListener("change", async e => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    if (!/\.txt$/i.test(file.name) || file.size > 200000) return show("input-error", "Choose a plain TXT file under 200 KB. Word and PDF files are not supported.");
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()).replace(/\r\n?/g, "\n");
      if (text.includes("\u0000")) throw new Error("binary");
      if (mayReplace()) setText(text, file.name.slice(0, 80));
    } catch (err) { show("input-error", "This file is not readable as UTF-8 text."); }
  });

  function start() {
    const text = input.value;
    try {
      const run = Agent.review(text);
      Agent.compareDeal(run, $("agreed-days").value, $("agreed-from").value); // validates the note
      const note = { days: $("agreed-days").value, from: $("agreed-from").value };
      if (draft.editing && state) {
        const changed = text !== state.text;
        state.note = note;
        if (changed) commit({ text, edits: [], run, what: "Text edited by hand" });
      } else {
        invalidate();
        state = { original: text, text, edits: [], file: draft.file, run, reply: null, assist: { phase: "off" }, note, selected: null, filter: "all", history: [], change: null, decisions: new Map(), log: [], preview: null, revision: 0 };
        record("Review started");
      }
      draft.editing = false; show("input-error");
      $("intake").hidden = true; $("results").hidden = false; $("top-review").hidden = false;
      state.selected = first(); state.filter = "all"; tab("issues"); render();
      scrollTo(0, 0); $("file-name").focus(); say(`Local review finished. ${countText()}`);
      if (mode() === "gemini" && !state.reply) askGemini();
    } catch (e) {
      show("input-error", errorText(e)); (e.code === "NOTE_INVALID" ? $("agreed-days") : input).focus();
    }
  }
  $("run").addEventListener("click", start);
  function toIntake() { $("results").hidden = true; $("top-review").hidden = true; $("intake").hidden = false; scrollTo(0, 0); refreshIntake(); }
  $("edit").addEventListener("click", () => {
    toIntake(); draft = { file: state.file, editing: true };
    input.value = state.text; $("agreed-days").value = state.note.days; $("agreed-from").value = state.note.from;
    $("back-to-results").hidden = false; refreshIntake(); input.focus();
  });
  $("back-to-results").addEventListener("click", () => { draft.editing = false; $("intake").hidden = true; $("results").hidden = false; $("top-review").hidden = false; render(); });
  $("new").addEventListener("click", () => {
    if ((state.decisions.size || state.history.length) && !confirm("Start a new review? Decisions and the working copy in this session will be cleared.")) return;
    invalidate(); state = null; toIntake(); setText("", "Pasted agreement"); input.focus();
  });
  addEventListener("beforeunload", e => { if (state && (state.decisions.size || state.history.length)) e.preventDefault(); });

  // ------------------------------------------------------------ Gemini layer
  function invalidate() { ticket++; if (Remote) Remote.cancel(); clearInterval(state && state.timer); }
  async function askGemini() {
    if (!Remote || !state) return;
    invalidate();
    const mine = ticket, session = state, text = state.text, sample = sampleOf(text), began = Date.now();
    state.reply = null; state.assist = { phase: "pending" };
    const tick = () => { if (mine === ticket) $("assist-text").textContent = `Local review complete. Gemini is reading the agreement, ${Math.round((Date.now() - began) / 1000)} s.`; };
    renderBars(); tick(); session.timer = setInterval(tick, 1000);
    const reply = await Remote.review(sample ? { sampleId: sample.id } : { text });
    clearInterval(session.timer);
    // A reply counts only for the same session and the same text it was asked about.
    if (mine !== ticket || state !== session || state.text !== text) return;
    if (reply.ok) {
      const old = current(); state.reply = reply; state.assist = { phase: "done" };
      record(`Gemini read revision ${state.revision}`);
      const fs = view().findings;
      if (!fs.some(f => f.id === state.selected) && state.selected !== "deal") state.selected = (old && fs.find(f => f.rule === old.rule && f.subcheck === old.subcheck) || {}).id || first();
      say($("assist-text").textContent);
    } else state.assist = { phase: reply.stopReason === "cancelled" ? "cancelled" : "failed", message: reply.message || "No reason was given.", reply };
    render(); say($("assist-text").textContent);
  }
  $("assist-action").addEventListener("click", () => {
    if (state.assist.phase === "pending") { invalidate(); state.assist = { phase: "cancelled" }; renderBars(); return say("Gemini review cancelled. Local findings are unchanged."); }
    if (state.assist.phase === "stale" && !confirm("Send the revised agreement text to Google’s Gemini API?")) return;
    askGemini();
  });

  // ----------------------------------------------------------------- session
  const mergeCache = new WeakMap();
  function view() {
    if (!state.reply) return state.run;
    if (!mergeCache.has(state.reply)) mergeCache.set(state.reply, Merge.merge(state.run, state.reply));
    return mergeCache.get(state.reply);
  }
  function deal() {
    const d = Agent.compareDeal(state.run, state.note.days, state.note.from);
    if (!d) return null;
    const escalated = view().findings.some(f => f.rule === "PAY" && f.action === "escalate");
    return escalated && !d.finance ? { ...d, finance: true, owner: "Finance", supplier: null, detail: `${d.detail} Finance escalation still applies.` } : d;
  }
  // The buyer's own deal terms appear in the queue as an issue, next to the policy result.
  function dealIssue() {
    const d = deal();
    if (!d || d.state === "match") return null;
    const pay = view().findings.find(f => f.rule === "PAY");
    return { id: "deal", rule: "PAY", subcheck: "deal", action: "review", status: "unknown", owner: d.owner, section: pay.section, quote: pay.quote, start: pay.start, end: pay.end, value: null, issue: d.title, evidence: pay.evidence, spanIds: pay.spanIds, traceSteps: [], gates: [], pay, deal: d };
  }
  const issues = () => { const d = dealIssue(); return d ? [d, ...view().findings] : view().findings; };
  const groupOf = f => f.id === "deal" ? "review" : Out.groupOf(f);
  const nameOf = f => f.id === "deal" ? f.issue : Out.headline(f);
  const RANK = { High: 0, Medium: 1, None: 2 };
  function grouped(name) { return issues().filter(f => groupOf(f) === name).sort((a, b) => (a.id === "deal" ? -1 : b.id === "deal" ? 1 : 0) || (RANK[a.severity] ?? 1) - (RANK[b.severity] ?? 1) || (a.start ?? 1e9) - (b.start ?? 1e9)); }
  function first() { for (const [g] of GROUPS) { const [f] = grouped(g); if (f) return f.id; } return issues()[0].id; }
  const current = () => state && (issues().find(f => f.id === state.selected) || issues()[0]);
  const keyOf = f => [f.rule, f.subcheck, f.quote, f.value, f.id === "deal" ? state.note.days : ""].join("|");
  const decision = f => state.decisions.get(keyOf(f)) || {};
  function decide(f, change, what) { state.decisions.set(keyOf(f), { ...decision(f), ...change }); if (what) record(`${nameOf(f)}: ${what}`); }
  function record(what) { state.log.push({ time: time(), revision: state.revision, what }); }
  const countText = () => GROUPS.map(([g, label]) => `${grouped(g).length} ${label.toLowerCase()}`).join(", ") + ".";

  // Every change to the text goes through here. It keeps the way back and drops Gemini's old reading.
  function commit({ text, edits, run, what }) {
    invalidate();
    const hadGemini = state.reply || ["pending", "stale"].includes(state.assist.phase);
    state.history.push({ text: state.text, edits: state.edits, run: state.run, reply: state.reply, assist: state.reply ? state.assist : { phase: hadGemini ? "stale" : "off" }, change: state.change, selected: state.selected, revision: state.revision });
    state.change = { ...Work.compare(state.run, run), what };
    Object.assign(state, { text, edits, run, reply: null, preview: null, revision: state.revision + 1, assist: { phase: hadGemini ? "stale" : "off" } });
    record(what);
  }
  $("undo").addEventListener("click", () => {
    invalidate();
    const was = state.history.pop(), what = state.change.what;
    record(`Undone: ${what}`);
    Object.assign(state, was, { preview: null });
    render(); $("file-name").focus(); say(state.text === state.original ? "Undone. The original text is back." : "Undone.");
  });

  // The edit a person may apply: the agent's own validated patch, or the buyer's agreed payment days.
  function editFor(f) {
    if (f.id === "deal") {
      const d = f.deal;
      return d.state === "different" && !d.finance && d.delta < 0 ? Facts.redlineFor(state.run, f.pay, d.agreed) : null;
    }
    return f.action === "suggest" && f.patch ? { ...Facts.redlineFor(state.run, f), start: f.patch.start, end: f.patch.end, removed: state.text.slice(f.patch.start, f.patch.end), insert: f.patch.insert } : null;
  }
  function tryEdit(f) {
    const edit = editFor(f), next = Work.apply(state.text, state.edits, edit);
    const run = f.id === "deal" ? Agent.review(next.text) : (Agent.preview(state.run, f.id, state.text), Agent.review(next.text));
    return { ...next, run, change: Work.compare(state.run, run), what: `“${edit.removed}” changed to “${edit.insert}” in ${place(f.section)}` };
  }

  // --------------------------------------------------------------- rendering
  function render() {
    $("file-name").textContent = state.file;
    renderFilters(); renderBars(); renderIssues(); renderDocument(); renderDecision();
    show("mode-note", state.run.mode === "manual" ? "Topic routing is unavailable, so suggested edits are off and keyword checks may miss text." : "");
  }
  function renderFilters() {
    const counts = GROUPS.map(([g, label]) => [g, label, grouped(g).length]), total = counts.reduce((n, c) => n + c[2], 0);
    const make = (id, n, label) => h("button", { type: "button", class: id, "data-filter": id, "aria-pressed": String(state.filter === id), on: { click: () => { state.filter = id; tab("issues"); renderFilters(); renderIssues(); $("filters").querySelector(`[data-filter=${id}]`).focus(); } } }, h("b", {}, String(n)), label);
    $("filters").replaceChildren(make("all", total, "unresolved"), ...counts.map(([g, label, n]) => make(g, n, label)));
    const phase = state.assist.phase;
    $("mode").textContent = `${state.revision ? `Working copy, revision ${state.revision} · ` : ""}${state.reply ? `Local and ${view().assist.model || "Gemini"}` : phase === "pending" ? "Local, Gemini running" : "Local review"} · playbook ${state.run.version}`;
  }
  function renderBars() {
    const a = state.assist, bar = $("assist-bar"), act = $("assist-action");
    bar.hidden = a.phase === "off";
    bar.className = `bar ${a.phase === "failed" ? "bad" : ""}`;
    act.hidden = a.phase === "done";
    act.textContent = { pending: "Cancel", stale: "Review revised text with Gemini" }[a.phase] || "Retry";
    if (a.phase === "done") {
      const v = view().assist, r = state.reply, bits = [v.added.length ? `found ${plural(v.added.length, "point")} the local review missed` : "raised nothing new"];
      if (v.contested.length) bits.push(`disagreed on ${v.contested.length}`);
      if (v.refused.length) bits.push(`${v.refused.length} not accepted by the checks`);
      $("assist-text").textContent = `Gemini read ${plural(r.coverage.read.length, "passage")} of ${r.coverage.passages} in full and ${bits.join(", ")}. ${plural(r.turns, "turn")}, ${(r.elapsedMs / 1000).toFixed(1)} s.`;
    } else if (a.phase === "failed") $("assist-text").textContent = `Local review complete · Gemini unavailable. ${a.message}`;
    else if (a.phase === "cancelled") $("assist-text").textContent = "Local review complete. The Gemini review was cancelled.";
    else if (a.phase === "stale") $("assist-text").textContent = "The text changed, so Gemini’s earlier reading was removed. These are local results.";
    const c = state.change;
    $("revision-bar").hidden = !c;
    if (c) $("revision-text").textContent = `${c.what}. ${plural(c.resolved.length, state.note.days ? "policy issue" : "issue")} resolved, ${c.unchanged} unchanged, ${c.opened.length} new${c.opened.length ? ` (${c.opened.map(Out.headline).join("; ")})` : ""}. The supplier’s original is kept.`;
  }
  function renderIssues() {
    const row = f => { const d = decision(f); return h("button", { type: "button", class: "row", "data-id": f.id, "aria-current": f.id === current().id ? "true" : null, on: { click: () => select(f.id, "decision") } },
      h("b", {}, nameOf(f)),
      h("span", {}, [place(f.section), f.action !== "none" && f.owner, f.assist && f.assist.kind === "added" && "Found with Gemini", f.assist && f.assist.kind === "contested" && "Contested", d.label].filter(Boolean).join(" · ") || RULE[f.rule])); };
    const shown = GROUPS.filter(([g]) => state.filter === "all" || state.filter === g), out = [];
    for (const [g, label] of shown) { const list = grouped(g); if (list.length) out.push(h("h2", { class: `group ${g}` }, h("span", {}, label), h("span", {}, String(list.length))), ...list.map(row)); }
    if (!out.length) out.push(h("p", { class: "empty" }, state.filter === "all" ? "No open issues in the text that was checked. This is not an approval." : "Nothing in this group."));
    const esc = grouped("escalate").length;
    if (esc && !["all", "escalate"].includes(state.filter)) out.unshift(h("p", { class: "empty" }, `${plural(esc, "escalation")} not shown in this filter.`));
    const fold = (g, label) => { const list = grouped(g); return list.length ? h("details", { open: list.some(f => f.id === state.selected) }, h("summary", {}, `${label} (${list.length})`), list.map(row)) : null; };
    if (state.filter === "all") out.push(...[fold("missing", "Not found in the text"), fold("passed", "Checked, no issue"), fold("outside", "Outside the playbook")].filter(Boolean));
    $("issues").replaceChildren(...out);
  }
  function tab(name) {
    $("workspace").dataset.tab = name;
    for (const b of $("tabs").children) b.setAttribute("aria-pressed", String(b.dataset.tab === name));
  }
  for (const b of $("tabs").children) b.addEventListener("click", () => { tab(b.dataset.tab); if (b.dataset.tab === "contract") showHit(); });
  const stacked = () => matchMedia("(max-width: 1040px)").matches;
  function select(id, go) {
    state.selected = id; state.preview = null; renderIssues(); renderDocument(); renderDecision();
    if (stacked()) { tab(go); scrollTo(0, 0); if (go === "decision") $("decision-title").focus({ preventScroll: true }); }
    else { const b = $("issues").querySelector(`[data-id="${id}"]`); if (b) { const d = b.closest("details"); if (d) d.open = true; b.scrollIntoView({ block: "nearest" }); if (go === "decision") b.focus({ preventScroll: true }); else $("decision-title").focus({ preventScroll: true }); } }
  }

  function renderDocument() {
    const text = state.text, sel = current(), ranges = [];
    for (const f of view().findings) for (const e of f.evidence) if (e.start !== null && (f.id === sel.id || sel.id === "deal" && f === sel.pay || !["outside", "passed", "missing"].includes(groupOf(f)))) ranges.push({ ...e, f, on: f.id === sel.id || sel.id === "deal" && f === sel.pay });
    const cuts = new Set([0, text.length]);
    for (const x of [...ranges, ...state.edits]) { cuts.add(x.start); cuts.add(x.end); }
    const at = [...cuts].sort((a, b) => a - b), out = [], begun = new Set();
    let open = null;
    for (let i = 0; i < at.length - 1; i++) {
      const s = at[i], e = at[i + 1], over = ranges.filter(x => x.start <= s && x.end >= e).sort((a, b) => (a.end - a.start) - (b.end - b.start));
      const chosen = over.find(x => x.on), edit = state.edits.find(x => x.start <= s && x.end >= e);
      let nodes = [document.createTextNode(text.slice(s, e))];
      if (edit) nodes = [s === edit.start && h("del", {}, h("span", { class: "sr" }, "Removed: "), edit.removed), h("ins", {}, h("span", { class: "sr" }, "Added: "), ...nodes)].filter(Boolean);
      if (open && chosen === open.range) { open.mark.append(...nodes); continue; }
      open = null;
      if (over.length) {
        const top = chosen || over[0], lead = !begun.has(top.f.id); begun.add(top.f.id);
        const others = over.filter(x => x.f.id !== sel.id), go = () => select((chosen && others[0] || top).f.id, "decision");
        const mark = h("mark", { class: `${chosen ? "on " : ""}${sel.id === "deal" && chosen ? "review" : top.f.action}${top.role === "context" || top.role === "searched" ? " near" : ""}`, title: nameOf(top.f), role: lead ? "button" : null, tabindex: lead ? "0" : null, on: { click: go, keydown: ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); go(); } } } }, ...nodes);
        out.push(mark); if (chosen) open = { range: chosen, mark };
      } else out.push(...nodes);
    }
    $("document").replaceChildren(...out); showHit();
  }
  function showHit() {
    const hit = $("document").querySelector(".on"), pane = document.querySelector(".contract-pane");
    if (!hit || !pane.clientHeight) return;
    if (stacked()) { if ($("workspace").dataset.tab === "contract") hit.scrollIntoView({ block: "center" }); return; }
    const top = hit.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    if (top < 24 || top > pane.clientHeight * 0.7) pane.scrollTop += top - pane.clientHeight * 0.3;
  }

  const diff = e => h("p", { class: "redline" }, e.before, h("del", {}, h("span", { class: "sr" }, "Remove: "), e.removed), h("ins", {}, h("span", { class: "sr" }, "Insert: "), e.insert), e.after);
  const block = (title, ...kids) => h("section", {}, h("h3", {}, title), ...kids);
  const passage = f => { const s = view().spans.find(x => f.start !== null && x.start <= f.start && x.end >= f.end); return s ? s.text : f.quote || ""; };

  function renderDecision() {
    const f = current(), box = h("div", { class: "decision" }), isDeal = f.id === "deal", d = f.deal, saved = decision(f);
    const label = { escalate: `Escalate to ${f.owner}`, review: isDeal ? `Confirm with ${f.owner}` : `Needs review by ${f.owner}`, suggest: "Suggested edit", passed: "No issue on this check", missing: `Not found · ${f.owner}`, outside: "Outside the playbook" }[groupOf(f)];
    box.append(h("div", {}, h("span", { class: `chip ${f.action}` }, label), h("h2", { id: "decision-title", tabindex: "-1" }, nameOf(f)), f.assist && f.assist.kind === "added" && h("p", { class: "hint" }, `Local review said: ${f.assist.localIssue.toLowerCase()}. Gemini found this passage${f.assist.outcome === "verified" ? " and code confirmed the reading." : ". The reading is not confirmed."}`)));
    const quotes = f.evidence.filter(e => e.role === "source" && f.quote !== null), other = f.evidence.filter(e => e.role === "conflict" || e.role === "context");
    box.append(block(`Agreement says${f.section ? `, ${place(f.section)}` : ""}`, quotes.length ? quotes.map(q => h("p", { class: "quote" }, `“${q.quote}”`)) : h("p", {}, "No text found for this point.")));
    for (const e of other) box.append(block(`${e.role === "conflict" ? "Conflicts with" : "Read with"} ${place(e.section)}`, h("p", { class: "quote" }, `“${e.quote}”`)));
    if (isDeal) {
      box.append(block("Your agreed terms", h("p", {}, d.detail)));
      if (f.pay.value !== null) box.append(block("Playbook", h("p", {}, `${f.pay.policy} ${f.pay.action === "none" ? "This check passes." : f.pay.reason}`)));
    } else if (f.policy) box.append(block("Playbook requires", h("p", {}, f.policy)));
    if (f.status !== "met" || f.action !== "none") box.append(block("What it means for you", h("p", {}, isDeal ? d.state === "different" ? `Cash moves ${plural(Math.abs(d.delta), "day")} ${d.delta < 0 ? "earlier" : "later"} than you agreed, although the policy check ${f.pay.action === "none" ? "passes" : "fails"}.` : "The two dates cannot be compared until the basis is clear." : Out.consequence(f))));

    // Redline: the smallest change first, playbook wording when there is no safe small change.
    const line = isDeal ? editFor(f) : f.edit || (f.status === "deviation" ? Facts.redlineFor(state.run, f) : null);
    if (line) box.append(block("Proposed change", diff(line), f.rule === "RENEW" && h("p", { class: "hint" }, "Only the notice period. Penalty-free wording is a separate point.")));
    else if (!isDeal && f.action !== "none") box.append(block("Proposed wording", f.draft ? h("p", { class: "redline" }, f.draft) : h("p", {}, f.rule === "CAP" ? "Withheld. Legal has to settle who the limit protects before anyone drafts a change." : "None yet. The question below comes first.")));
    if (!isDeal && f.status !== "outside") {
      const s = Out.standing(f);
      box.append(block(f.action === "suggest" ? "Why this can be edited" : f.action === "none" ? "Why it passes" : "Why it needs a person", h("dl", { class: "standing" }, h("dt", {}, "Evidence"), h("dd", {}, s.evidence), h("dt", {}, "Impact"), h("dd", {}, s.impact), h("dt", {}, "Authority"), h("dd", {}, s.authority)), !["met"].includes(f.status) && h("p", { class: "hint" }, f.reason)));
    } else if (!isDeal) box.append(h("p", {}, f.reason));
    const question = f.assist && f.assist.kind === "added" && f.assist.question || f.question;
    if (question) box.append(block(`Question for ${f.owner}`, h("p", {}, question)));
    if (f.action !== "none") box.append(nextStep(f, line, saved));
    box.append(how(f));
    $("decision").replaceChildren(box); document.querySelector(".decision-pane").scrollTop = 0;
  }

  function nextStep(f, line, saved) {
    const box = h("section", { class: "next" }, h("h3", {}, "Next step")), problem = h("p", { class: "notice bad", role: "alert", hidden: true });
    const act = (fn, message) => () => { try { fn(); } catch (e) { problem.textContent = errorText(e); problem.hidden = false; return; } render(); say(message()); };
    const edit = editFor(f);
    if (edit && !state.preview) box.append(h("div", { class: "actions" }, button(`Preview ${edit.removed} → ${edit.insert}`, act(() => { state.preview = { id: f.id, ...tryEdit(f) }; }, () => $("preview-result").textContent), { class: "btn primary", id: "do-preview" })));
    if (state.preview) {
      const p = state.preview, after = f.id === "deal" ? Agent.compareDeal(p.run, state.note.days, state.note.from) : null;
      box.append(h("p", { class: "result", id: "preview-result" }, `Checked on a copy. ${plural(p.change.resolved.length, "policy issue")} resolved, ${p.change.unchanged} unchanged, ${p.change.opened.length} new.${after ? ` ${after.title}.` : ""} Nothing is applied yet.`),
        h("div", { class: "actions" }, button("Apply to working copy", act(() => { const x = state.preview; commit(x); state.selected = issues().some(y => y.id === f.id) ? f.id : first(); }, () => $("revision-text").textContent), { class: "btn primary", id: "do-apply" }), button("Close preview", () => { state.preview = null; renderDecision(); $("do-preview").focus(); })));
    }
    // Supplier-facing wording. It stays out of the request until a person has read it.
    const current = f.start === null ? "" : passage(f), start = f.id === "deal" ? line ? line.sentence : f.deal.supplier || "" : line ? line.sentence : f.draft || "";
    const area = h("textarea", { id: "wording", "aria-label": "Wording to request from the supplier" }); area.value = saved.wording ?? start;
    const read = h("input", { type: "checkbox", id: "reviewed" }), clear = h("input", { type: "checkbox", id: "cleared" }); read.checked = !!saved.reviewed; clear.checked = !!saved.ownerCleared;
    const blocks = h("ul", { class: "blocks", "aria-live": "polite" });
    const item = () => ({ finding: f, section: f.section, current, wording: area.value, reviewed: read.checked, ownerCleared: clear.checked });
    const refresh = () => { const list = Out.supplierBlocks(item()); blocks.replaceChildren(...(read.checked || saved.reviewed ? list : list.filter(x => !/^Confirm/.test(x))).map(x => h("li", {}, x))); };
    const save = () => { decide(f, { wording: area.value, reviewed: read.checked, ownerCleared: clear.checked, current, section: f.section, label: read.checked ? (Out.supplierBlocks(item()).length ? "Request held" : "In supplier request") : decision(f).flagged ? `Marked for ${f.owner}` : decision(f).reason ? "Left as is, still open" : undefined }); refresh(); renderIssues(); };
    area.addEventListener("input", () => { read.checked = false; save(); });
    read.addEventListener("change", () => { save(); record(`${nameOf(f)}: ${read.checked ? "reviewer read the requested wording" : "wording removed from the supplier request"}`); say(read.checked && blocks.textContent || (read.checked ? "Included in the supplier request." : "Not included.")); });
    clear.addEventListener("change", () => { save(); record(`${nameOf(f)}: ${clear.checked ? `reviewer recorded that ${f.owner} cleared a counter-request` : "clearance removed"}`); });
    const wants = h("details", { open: !!(saved.wording || saved.reviewed) || f.id === "deal" }, h("summary", {}, "Request wording from the supplier"), h("div", { class: "next" }, area,
      f.action === "escalate" && h("label", { class: "check" }, clear, h("span", {}, `${f.owner} has cleared this counter-request. ClauseProof has not contacted ${f.owner}.`)),
      h("label", { class: "check" }, read, h("span", {}, "I have read this wording. Include it in the supplier request.")), blocks,
      f.assist && f.assist.kind === "added" && f.assist.proposedWording && f.assist.proposedWording !== start && h("details", {}, h("summary", {}, "Gemini’s draft, not checked"), h("p", { class: "quote" }, f.assist.proposedWording))));
    refresh(); box.append(problem, wants);

    const reason = h("input", { type: "text", id: "reason", maxlength: "200", placeholder: "Reason", "aria-label": "Reason for leaving the clause as it is" });
    reason.value = saved.reason || "";
    box.append(h("div", { class: "actions" },
      button(saved.flagged ? `Marked for ${f.owner}` : `Mark for ${f.owner}`, () => { const on = !saved.flagged; decide(f, { flagged: on, label: on ? `Marked for ${f.owner}` : undefined }, on ? `marked for ${f.owner}` : "mark removed"); render(); $("do-mark").focus(); say(on ? `Marked for ${f.owner} in the memo. Nobody has been contacted.` : "Mark removed."); }, { id: "do-mark", "aria-pressed": String(!!saved.flagged) })),
      h("details", { open: !!saved.reason }, h("summary", {}, "Leave the clause as it is"), h("div", { class: "next" }, reason,
        button("Record reason", () => { if (!reason.value.trim()) { reason.focus(); return say("Write a reason first."); } decide(f, { reason: reason.value.trim(), label: "Left as is, still open" }, `left as is: ${reason.value.trim()}`); render(); say("Reason recorded. The issue stays open."); }), h("p", { class: "hint" }, "The issue stays open and goes to the memo with your reason."))));
    return box;
  }

  function how(f) {
    const kids = [], a = f.assist, v = view().assist;
    if (v && a) {
      const r = state.reply;
      kids.push(h("p", {}, { added: `Gemini proposed this. ${a.outcome === "verified" ? "The same code that runs the local review confirmed it and set the result." : "Code found supporting words but could not confirm the meaning, so it stays open."}`, agrees: "Gemini read this passage the same way.", contested: `Gemini reads this differently. The local result was “${a.localIssue}”. The stricter action was kept.`, note: "Gemini raised a question here. The result did not change." }[a.kind]),
        h("dl", { class: "facts" }, h("dt", {}, "Reading"), h("dd", {}, a.interpretation || "None"), a.reason && [h("dt", {}, "Concern"), h("dd", {}, a.reason)], h("dt", {}, "Check"), h("dd", {}, a.observation), a.missing && [h("dt", {}, "Missing"), h("dd", {}, a.missing)], h("dt", {}, "Decided by"), h("dd", {}, "Playbook code. Gemini cannot decide or edit."), h("dt", {}, "Model"), h("dd", {}, v.model), h("dt", {}, "Time"), h("dd", {}, `${(r.elapsedMs / 1000).toFixed(1)} s, ${plural(r.turns, "turn")}, ${plural(r.toolCalls, "tool call")}`), h("dt", {}, "Stopped"), h("dd", {}, "Valid submission")),
        h("h4", {}, "Tools Gemini chose in this review"), steps(v.log));
    } else if (state.assist.phase === "failed") {
      kids.push(h("p", {}, `Local checks only. Gemini did not finish: ${state.assist.message}`));
      if ((state.assist.reply.log || []).length) kids.push(steps(state.assist.reply.log));
    } else kids.push(h("p", {}, state.reply ? "Local checks only. Gemini did not raise this item." : "Local checks only. Unusual wording can be missed."));
    const r = f.route, trace = state.run.trace.filter(t => f.traceSteps.includes(t.step)), tech = [];
    if (f.gates.length) tech.push(h("h4", {}, "Conditions for a suggested edit"), h("ul", { class: "steps" }, f.gates.map(g => h("li", { class: g.ok ? "yes" : "no" }, h("code", {}, g.ok ? "Yes " : "No "), g.name))));
    if (r) tech.push(h("p", { class: "hint" }, `Nearest training sentence: “${r.example}” (${RULE[r.best] || r.best}, similarity ${r.score.toFixed(2)}). Similarity only chooses which check to run. It is not the chance that the result is right.`));
    if (trace.length) tech.push(h("ol", { class: "steps" }, trace.map(t => h("li", {}, h("code", {}, t.tool), h("span", {}, t.outputSummary), h("span", {}, `Next: ${t.branch}`)))));
    if (tech.length) kids.push(h("details", {}, h("summary", {}, "Technical details of the local review"), ...tech));
    return h("details", { class: "how", id: "how" }, h("summary", {}, "How this was checked"), ...kids);
  }
  const steps = log => h("ol", { class: "steps" }, log.map(x => h("li", { class: x.ok ? "yes" : "no" }, h("code", {}, x.tool || "no tool"), ` turn ${x.turn}${x.ok ? "" : ", sent back"}`, h("span", {}, x.args), h("span", {}, x.observation))));

  // ----------------------------------------------------------------- outputs
  let out = "memo";
  function assistNote() {
    const r = state.reply;
    if (r) { const c = r.coverage; return `Reader: local checks and ${r.model}. Gemini saw an index of all ${c.passages} passages and opened ${c.read.length} in full.`; }
    return state.assist.phase === "off" ? undefined : `Reader: local checks only. Gemini ${{ failed: `was unavailable (${state.assist.message})`, cancelled: "was cancelled", stale: "has not read this revision", pending: "had not finished" }[state.assist.phase]}.`;
  }
  function renderOut() {
    for (const b of document.querySelectorAll("[data-out]")) b.setAttribute("aria-pressed", String(b.dataset.out === out));
    const held = []; let text = "", scope = "";
    if (out === "memo") {
      const here = issues().map(f => [f, decision(f)]).filter(([, d]) => d.label || d.reason);
      text = Out.memo({ view: view(), deal: deal(), decisions: here.map(([f, d]) => ({ title: nameOf(f), label: d.label || "Noted", note: d.reason })), log: state.log, assistNote: assistNote(), revision: state.revision });
      scope = "For your team. It lists every open item with its evidence. Nothing is sent from here.";
    } else if (out === "supplier") {
      const items = issues().map(f => ({ f, d: decision(f) })).filter(x => x.d.wording !== undefined).map(({ f, d }) => ({ finding: f, section: d.section, current: d.current, wording: d.wording, reviewed: d.reviewed, ownerCleared: d.ownerCleared }));
      text = Out.supplierRequest(items);
      for (const x of items) { const why = Out.supplierBlocks(x); if (why.length) held.push(`${nameOf(x.finding)}: ${why.join(" ")}`); }
      scope = "Only wording you have read and included. Reasons, policy and notes stay out. Nothing is sent from here.";
      if (!text) text = "No wording is included yet. Open an issue, check the requested wording and tick the box to include it.";
    } else {
      text = `DRAFT WORKING COPY. Not agreed by either party. Revision ${state.revision}.\n\n${state.text}`;
      scope = state.revision ? "The agreement with your applied edits, as plain text without tracked changes." : "No edits are applied, so this matches the original.";
    }
    $("out-scope").textContent = scope; $("out-text").value = text; $("copy-status").textContent = ""; $("out-text").scrollTop = 0;
    $("out-held").replaceChildren(...(held.length ? [h("h3", {}, "Held back"), h("ul", {}, held.map(x => h("li", {}, x)))] : []));
    const nothing = out === "supplier" && /^No wording/.test(text); $("copy").disabled = nothing; $("download").disabled = nothing;
  }
  for (const b of document.querySelectorAll("[data-out]")) b.addEventListener("click", () => { out = b.dataset.out; renderOut(); });
  $("open-handoff").addEventListener("click", () => { out = "memo"; renderOut(); $("handoff").showModal(); });
  $("copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("out-text").value); $("copy-status").textContent = "Copied."; }
    catch (e) { $("out-text").focus(); $("out-text").select(); $("copy-status").textContent = "Copying was blocked. The text is selected, so press Ctrl+C or Cmd+C."; }
  });
  $("download").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([$("out-text").value], { type: "text/plain;charset=utf-8" }));
    const a = h("a", { href: url, download: { memo: "internal-memo.txt", supplier: "supplier-request.txt", copy: "working-copy-draft.txt" }[out] });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); $("copy-status").textContent = "Downloaded.";
  });
  for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());
  $("open-playbook").addEventListener("click", () => $("playbook").showModal());

  const rules = Tools.RULE_IDS.map(id => Config.policy.rules.find(r => r.id === id)).filter(Boolean);
  $("intake-policy").textContent = `Playbook ${Config.policy.version}: seven rules. A first pass for a reviewer, not legal advice or an approval.`;
  $("playbook-version").textContent = `Version ${Config.policy.version}. An evaluation playbook, not a legal standard. Owners are assumptions you would change for your company.`;
  $("playbook-body").replaceChildren(...rules.map(r => h("div", { class: "rule" }, h("div", { class: "rule-top" }, h("span", {}, RULE[r.id]), h("span", {}, r.owner)), h("p", {}, r.summary))));
  setText(samples[0].text, samples[0].file);
  if (Remote) Remote.status().then(s => { server = s; refreshIntake(); });
})();
