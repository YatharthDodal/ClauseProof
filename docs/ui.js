// Rendering only. All contract text is written with textContent and never parsed as markup.
(function () {
  const $ = id => document.getElementById(id);
  const Agent = globalThis.ClauseAgent, Config = globalThis.ClauseConfig, Tools = globalThis.ClauseTools;
  if (!Agent || !Config || !Tools) {
    $("startup-error").textContent = "Part of the app did not load, so reviews are off. Reload the page.";
    $("startup-error").hidden = false;
    $("run").disabled = true;
    return;
  }

  const RULE_NAME = { TERM: "Termination", RENEW: "Renewal", PAY: "Payment", CAP: "Liability", INDEM: "Indemnity", DATA: "Data", LAW: "Governing law", OTHER: "Outside playbook" };
  const STATUS = { met: "Meets the rule", deviation: "Differs from the rule", unknown: "Not settled by the text", outside: "Not assessed" };
  const fresh = () => ({ baseline: null, previewRun: null, selectedId: null, marks: new Set(), filter: "all" });
  let state = fresh();

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "on") for (const [type, fn] of Object.entries(v)) el.addEventListener(type, fn);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    return el;
  }
  const say = msg => { $("live").textContent = ""; setTimeout(() => { $("live").textContent = msg; }, 30); };
  const show = (id, msg) => { $(id).textContent = msg || ""; $(id).hidden = !msg; };
  const run = () => state.previewRun || state.baseline;
  const place = s => !s ? "" : s.startsWith("¶") ? s : `§${s}`;
  const actionLabel = f => ({ suggest: "Suggested edit", review: "Needs review", escalate: `Escalate to ${f.owner}`, none: f.status === "outside" ? "Outside playbook" : f.status === "met" ? "No issue on this check" : "For information" })[f.action];
  const chip = f => h("span", { class: `chip ${f.action}` }, actionLabel(f));
  const narrow = () => matchMedia("(max-width: 720px)").matches;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;

  // ----------------------------------------------------------------- intake
  const input = $("agreement");
  function refreshCount() {
    const n = input.value.length, max = Agent.LIMITS.characters;
    $("count").textContent = `${n.toLocaleString("en-US")} of ${max.toLocaleString("en-US")} characters${n > max ? `, ${(n - max).toLocaleString("en-US")} over the limit` : ""}`;
    $("count").classList.toggle("over", n > max);
    $("source-badge").textContent = input.value === Config.demo ? "Synthetic example" : input.value ? "Pasted text" : "Empty";
  }
  function setText(t, keepNote = false) { if (!keepNote) $("agreed-days").value = ""; input.value = t; state = fresh(); show("input-error"); refreshCount(); }
  input.addEventListener("beforeinput", e => {
    if (e.inputType === "insertFromPaste" && input.selectionStart === 0 && input.selectionEnd === input.value.length) $("agreed-days").value = "";
  });
  input.addEventListener("input", () => { if (!input.value.trim()) $("agreed-days").value = ""; state = fresh(); show("input-error"); refreshCount(); });
  $("clear").addEventListener("click", () => { setText(""); input.focus(); say("Text cleared."); });
  $("load-example").addEventListener("click", () => {
    if (input.value.trim() && input.value !== Config.demo && !confirm("Replace the current text with the example?")) return;
    setText(Config.demo); input.focus(); say("Example loaded.");
  });
  $("run").addEventListener("click", () => {
    try {
      const baseline = Agent.review(input.value);
      state = { ...fresh(), baseline, deal: Agent.compareDeal(baseline, $("agreed-days").value) };
      state.selectedId = (baseline.findings.find(f => f.action === "suggest") || baseline.findings.find(f => f.action !== "none") || baseline.findings[0]).id;
      show("input-error"); show("run-error");
      $("intake").hidden = true; $("results").hidden = false;
      $("workspace").classList.remove("detail");
      render();
      scrollTo(0, 0);
      $("results-title").focus();
      say(`Review finished. ${$("summary").textContent}`);
    } catch (e) {
      show("input-error", e.code ? `${e.message} ${e.recovery}` : "The review stopped because of an unexpected error. No result is shown.");
      (e.code === "NOTE_INVALID" ? $("agreed-days") : input).focus();
    }
  });
  $("edit").addEventListener("click", () => {
    if ((state.marks.size || state.previewRun) && !confirm("Editing clears your flags and any preview. Continue?")) return;
    const text = state.baseline.source;
    $("results").hidden = true; $("intake").hidden = false;
    setText(text, true);
    input.focus();
  });

  // ---------------------------------------------------------------- results
  function renderDeal() {
    const box = $("deal"), deal = state.deal;
    box.hidden = !deal;
    box.replaceChildren();
    if (!deal) return;
    box.className = "notice comparison " + (deal.finance || deal.state !== "match" ? "warn" : "matched");
    const payment = run().findings.find(f => f.rule === "PAY");
    box.append(h("div",{},h("h2",{},deal.title),h("p",{},deal.detail)),
      h("button",{type:"button",class:"btn quiet",on:{click:()=>{
        state.filter="all"; renderFilters(run().findings); select(payment.id,true);
        $("decision-title").scrollIntoView({block:"nearest"});
      }}},"Inspect payment"));
    if (deal.supplier) box.append(h("details",{},
      h("summary",{},"Supplier wording for review"),
      h("p", {class:"draft"},deal.supplier),
      h("p",{class:"hint"},"Confirm the agreement before sharing. Nothing has been sent.")));
  }

  function render() {
    const r = run(), fs = r.findings, count = a => fs.filter(f => f.action === a).length;
    const met = fs.filter(f => f.status === "met" && f.action === "none").length;
    const parts = [];
    if (count("suggest")) parts.push(plural(count("suggest"), "suggested edit"));
    if (count("escalate")) parts.push(`${count("escalate")} escalated`);
    if (count("review")) parts.push(`${count("review")} ${count("review") === 1 ? "needs" : "need"} review`);
    parts.push(`${plural(met, "check")} with no issue found`);
    $("summary").textContent = `${parts.join(", ")}. All seven rules are accounted for. This is not an approval.`;
    show("mode-note", r.mode === "manual" ? "Topic routing is unavailable, so this is a manual review. Suggested edits are off and keyword cues may miss text." : "");
    const p = state.previewRun && state.previewRun.preview;
    $("preview-note").hidden = !p;
    if (p) $("preview-text").textContent = `Preview on a copy: “${p.removed}” became “${p.patch.insert}” and every check ran again. 1 result changed. ${plural(p.openIds.length, "item")} still open. The original is unchanged.`;
    $("doc-title").textContent = p ? "Agreement, preview copy" : "Agreement";
    renderDeal(); renderFilters(fs); renderList(fs); renderDocument(); renderDecision(); renderCoverage(fs); renderTrace(r.trace);
    $("open-handoff").textContent = state.marks.size ? `Prepare handoff (${state.marks.size})` : "Prepare handoff";
  }

  const FILTERS = [["all", "All", () => true], ["review", "Needs review", f => f.action === "review" || f.action === "escalate"], ["suggest", "Suggested", f => f.action === "suggest"]];
  function renderFilters(fs) {
    $("filters").replaceChildren(...FILTERS.map(([id, label, test]) => h("button", { type: "button", class: "btn quiet", "data-filter": id, "aria-pressed": String(state.filter === id), on: { click: () => { state.filter = id; renderFilters(fs); renderList(fs); $("filters").querySelector(`[data-filter=${id}]`).focus(); } } }, `${label} ${fs.filter(test).length}`)));
  }
  function row(f) {
    const changed = state.previewRun && state.previewRun.preview.changedId === f.id;
    return h("button", { type: "button", class: "row", "data-id": f.id, "aria-current": f.id === state.selectedId ? "true" : null, on: { click: () => select(f.id, true) } },
      h("span", { class: "row-top" }, h("span", {}, f.title), h("span", {}, place(f.section))),
      h("span", { class: "row-issue" }, f.issue),
      chip(f), changed && " ", changed && h("span", { class: "chip plain" }, "Changed in preview"), state.marks.has(f.id) && " ", state.marks.has(f.id) && h("span", { class: "chip plain" }, "Flagged"));
  }
  function renderList(fs) {
    const shown = fs.filter(FILTERS.find(x => x[0] === state.filter)[2]);
    const main = shown.filter(f => f.status !== "outside"), outside = shown.filter(f => f.status === "outside");
    $("finding-list").replaceChildren(
      ...(shown.length ? [] : [h("p", { class: "empty" }, state.filter === "suggest" ? "The agent has no edit it is allowed to suggest here." : "Nothing in this view.")]),
      ...main.map(row), ...(outside.length ? [h("h3", { class: "group-title" }, "Text outside the playbook"), ...outside.map(row)] : []));
  }
  function select(id, open) {
    state.selectedId = id;
    renderList(run().findings); renderDocument(); renderDecision();
    if (open && narrow()) { $("workspace").classList.add("detail"); $("workspace").scrollIntoView(); $("decision-title").focus({ preventScroll: true }); showHit(); }
    else { const b = $("finding-list").querySelector(`[data-id="${id}"]`); if (b) b.focus({ preventScroll: !open }); }
  }
  $("back").addEventListener("click", () => {
    $("workspace").classList.remove("detail");
    const b = $("finding-list").querySelector(`[data-id="${state.selectedId}"]`);
    if (b) b.focus();
  });
  const current = () => run().findings.find(f => f.id === state.selectedId);

  function renderDocument() {
    const r = run(), sel = current(), p = r.preview;
    const ranges = [];
    for (const f of r.findings) if (f.rule !== "OTHER" || f === sel) for (const e of f.evidence) ranges.push({ ...e, f, on: f === sel });
    const cuts = new Set([0, r.source.length]);
    for (const x of ranges) { cuts.add(x.start); cuts.add(x.end); }
    if (p) { cuts.add(p.patch.start); cuts.add(p.patch.start + p.patch.insert.length); }
    const at = [...cuts].sort((a, b) => a - b), out = [];
    let open = null;
    for (let i = 0; i < at.length - 1; i++) {
      const [s, e] = [at[i], at[i + 1]], text = r.source.slice(s, e);
      const over = ranges.filter(x => x.start <= s && x.end >= e), chosen = over.find(x => x.on);
      let node = document.createTextNode(text);
      if (open && chosen === open.range) { open.mark.append(node); continue; }
      if (p && s === p.patch.start) {
        out.push(h("del", {}, h("span", { class: "sr" }, "Removed: "), p.removed));
        node = h("ins", {}, h("span", { class: "sr" }, "Added: "), text);
      }
      open = null;
      if (chosen) { node = h("mark", { class: chosen.role === "source" || chosen.role === "conflict" ? `hit ${sel.action}` : "near" }, node); open = { range: chosen, mark: node }; }
      else if (over.length) node = h("mark", { class: "soft", title: over[0].f.title, on: { click: () => select(over[0].f.id) } }, node);
      out.push(node);
    }
    $("document").replaceChildren(...out);
    showHit();
  }
  function showHit() {
    const hit = $("document").querySelector(".hit, .near"), pane = document.querySelector(".doc-pane");
    if (!hit || !pane.clientHeight) return;
    const top = hit.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    if (top < 24 || top > pane.clientHeight * 0.75) pane.scrollTop += top - pane.clientHeight * 0.35;
  }

  function renderDecision() {
    const f = current(), box = h("div", { class: "decision" });
    const quotes = f.evidence.filter(e => e.role === "source");
    const other = f.evidence.filter(e => e.role !== "source");
    const roleName = { conflict: "Conflicts with", context: "Read with", searched: "Text that was checked" };
    box.append(h("div", { class: "decision-head" }, h("h2", { id: "decision-title", tabindex: "-1" }, `${f.title}${f.section ? `, ${place(f.section)}` : ""}`), chip(f)));
    if (f.rule === "TERM" && ["buyer","vendor"].includes(f.actor)) box.append(h("strong",{}, f.actor === "vendor" ? "Vendor’s termination right" : "Buyer’s termination right"));
    box.append(h("p", {}, f.reason));
    box.append(h("dl", { class: "compare" },
      f.policy && h("div", {}, h("dt", {}, "Playbook rule"), h("dd", {}, f.policy)),
      h("div", {}, h("dt", {}, "Agreement says"), quotes.length ? quotes.map(q => h("dd", { class: "quote" }, `“${q.quote}”`)) : h("dd", {}, "No text found for this point.")),
      other.map(e => h("div", {}, h("dt", {}, `${roleName[e.role]}${e.section ? `, ${place(e.section)}` : ""}`), h("dd", { class: "quote" }, `“${e.quote}”`)))));
    if (f.question) box.append(h("div", {}, h("h3", {}, `Question for ${f.owner}`), h("p", {}, f.question)));
    if (f.patch) box.append(h("div", {}, h("h3", {}, "Suggested edit"), h("p", { class: "draft" }, h("del", {}, h("span", { class: "sr" }, "Remove: "), run().source.slice(f.patch.start, f.patch.end)), h("ins", {}, h("span", { class: "sr" }, "Insert: "), f.patch.insert), run().source.slice(f.patch.end, f.end))));
    if (f.draft && f.action !== "none") box.append(h("div", {}, h("h3", {}, f.patch ? "Full replacement clause, if preferred" : "Proposed wording, for review"), h("p", { class: "draft" }, f.draft)));
    else if (f.rule === "CAP" && f.action === "review") box.append(h("div", {}, h("h3", {}, "Proposed wording"), h("p", {}, "Withheld until Legal answers the question above.")));
    if (f.action !== "none") {
      const marked = state.marks.has(f.id);
      box.append(h("div", { class: "actions" },
        f.action === "suggest" && h("button", { type: "button", class: "btn primary", id: "do-preview", on: { click: startPreview } }, `Preview ${run().source.slice(f.patch.start, f.patch.end)} to ${f.patch.insert}`),
        h("button", { type: "button", class: "btn quiet", id: "do-flag", "aria-pressed": String(marked), on: { click: () => toggleMark(f.id) } }, marked ? "Flagged for handoff" : "Flag for handoff")));
    }
    if (f.rule !== "OTHER") box.append(h("p", { class: "meta" }, h("span", {}, h("b", {}, "Owner "), f.owner), h("span", {}, h("b", {}, "Result "), STATUS[f.status]), h("span", {}, h("b", {}, "Evidence "), f.certainty), f.severity !== "None" && h("span", {}, h("b", {}, "Severity "), f.severity)));
    box.append(howChecked(f));
    $("decision").replaceChildren(box);
    const pane = document.querySelector(".decision-pane"); pane.scrollTop = 0;
  }
  function howChecked(f) {
    const r = f.route, steps = run().trace.filter(t => f.traceSteps.includes(t.step));
    const originText = { model: "The topic model chose this check.", "model and cue": "The topic model chose this check and a keyword cue agreed.", rescue: "A keyword cue added this check. The topic model did not choose it, so the agent may not suggest an edit." }[f.origin];
    return h("details", { id: "how" }, h("summary", {}, "How this was checked"), h("div", { class: "detail-block" },
      f.gates.length > 0 && h("div", {}, h("h3", {}, "Conditions for a suggested edit"), h("ul", { class: "gates" }, f.gates.map(g => h("li", { class: g.ok ? "yes" : "no" }, h("b", {}, g.ok ? "Yes" : "No"), g.name)))),
      originText && h("p", {}, originText),
      r && h("p", {}, `Nearest training example: “${r.example}” (${RULE_NAME[r.best] || r.best}, similarity ${r.score.toFixed(2)}). Next topic: ${RULE_NAME[r.next] || r.next}, ${r.nextScore.toFixed(2)}. ${r.label === "ABSTAIN" ? "The gap or score was too small, so the model abstained. " : ""}Similarity only selects the check. It does not measure whether the result is right.`),
      steps.length > 0 && h("div", {}, h("h3", {}, "Tool calls for this item"), h("ol", { class: "steps" }, steps.map(t => h("li", {}, h("code", {}, `${t.step} ${t.tool}`), h("span", {}, t.outputSummary), h("span", {}, `Next: ${t.branch}`)))))));
  }
  function toggleMark(id) {
    const on = !state.marks.has(id);
    on ? state.marks.add(id) : state.marks.delete(id);
    render(); $("do-flag").focus();
    say(on ? "Flagged for handoff." : "Flag removed.");
  }
  function startPreview() {
    try {
      state.previewRun = Agent.preview(state.baseline, state.selectedId, state.baseline.source);
      state.selectedId = state.previewRun.preview.changedId;
      show("run-error"); render(); $("undo").focus();
      say($("preview-text").textContent);
    } catch (e) { show("run-error", e.code ? `${e.message} ${e.recovery}` : "The preview stopped because of an unexpected error. The original is unchanged."); }
  }
  $("undo").addEventListener("click", () => {
    const id = state.previewRun.preview.findingId;
    state.previewRun = null; state.selectedId = id;
    render();
    const b = $("do-preview"); if (b) b.focus();
    say("Preview removed. The original results are back.");
  });

  function table(head, rows) { return h("table", {}, h("thead", {}, h("tr", {}, head.map(x => h("th", { scope: "col" }, x)))), h("tbody", {}, rows)); }
  function renderCoverage(fs) {
    $("coverage").replaceChildren(table(["Rule", "Check", "Result", "Next action", "Owner"], fs.filter(f => f.rule !== "OTHER").map(f => h("tr", {}, h("td", {}, RULE_NAME[f.rule]), h("td", {}, `${f.title}: ${f.issue}`), h("td", {}, STATUS[f.status]), h("td", {}, actionLabel(f)), h("td", {}, f.owner)))));
  }
  function renderTrace(trace) {
    $("trace-summary").textContent = `Agent trace, ${trace.length} tool steps`;
    $("trace").replaceChildren(table(["Step", "Tool", "Rule", "Input", "Result", "Next step chosen"], trace.map(t => h("tr", {}, h("td", { class: "num" }, String(t.step)), h("td", {}, h("code", {}, t.tool)), h("td", {}, t.rule ? RULE_NAME[t.rule] : ""), h("td", {}, t.inputSummary), h("td", {}, t.outputSummary), h("td", {}, t.branch)))));
  }

  // ---------------------------------------------------------------- dialogs
  for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());
  $("open-playbook").addEventListener("click", () => $("playbook").showModal());
  $("open-handoff").addEventListener("click", () => {
    const n = state.marks.size;
    $("handoff-scope").textContent = n ? `Includes ${plural(n, "flagged item")}. Nothing is sent from here.` : "Nothing is flagged, so every open item is included. Nothing is sent from here.";
    $("memo").value = Agent.handoff(state.baseline, [...state.marks], state.previewRun, state.deal);
    $("copy-status").textContent = "";
    $("handoff").showModal();
    $("memo").scrollTop = 0;
  });
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("memo").value);
      $("copy-status").textContent = "Copied to the clipboard.";
    } catch (e) {
      $("memo").focus(); $("memo").select();
      $("copy-status").textContent = "The browser blocked copying. The memo is selected, so press Ctrl+C or Cmd+C.";
    }
  });
  const rules = Tools.RULE_IDS.map(id => Config.policy.rules.find(r => r.id === id)).filter(Boolean);
  $("scope-list").replaceChildren(...rules.map(r => h("li", {}, h("span", {}, RULE_NAME[r.id]), h("span", {}, r.owner))));
  $("playbook-version").textContent = `Version ${Config.policy.version}. Read-only evaluation playbook, not a legal standard.`;
  $("playbook-body").replaceChildren(...rules.map(r => h("div", { class: "rule" }, h("div", { class: "rule-top" }, h("span", {}, RULE_NAME[r.id]), h("span", {}, `Owner: ${r.owner}`)), h("p", {}, r.summary))));

  setText(Config.demo);
})();
