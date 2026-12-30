// Edits to a copy of the text. The original is a separate string that nothing here can reach.
(function (root) {
  const isNode = typeof module !== "undefined" && module.exports;
  const T = isNode ? require("./tools.js") : root.ClauseTools;
  const stop = (code, message) => { throw new T.ReviewError(code, message, "Review the current text again."); };

  // edits already in the text are ranges in the current text, each with the words it removed.
  function apply(text, edits, edit) {
    if (!edit || !Number.isInteger(edit.start) || !Number.isInteger(edit.end) || edit.start < 0 || edit.end <= edit.start || edit.end > text.length) stop("BAD_PATCH", "This edit does not fit the text.");
    if (text.slice(edit.start, edit.end) !== edit.removed) stop("STALE_RUN", "The text has changed since this edit was prepared.");
    if (edits.some(e => edit.start < e.end && e.start < edit.end)) stop("OVERLAP", "This edit overlaps one you already applied. Undo that one first.");
    const delta = edit.insert.length - (edit.end - edit.start);
    return {
      text: text.slice(0, edit.start) + edit.insert + text.slice(edit.end),
      edits: [...edits.map(e => e.start >= edit.end ? { ...e, start: e.start + delta, end: e.end + delta } : e), { start: edit.start, end: edit.start + edit.insert.length, removed: edit.removed, insert: edit.insert }]
    };
  }
  const key = f => [f.rule, f.subcheck, f.status, f.action, f.value, f.issue].join("|");
  function compare(before, after) {
    const open = r => r.findings.filter(f => f.action !== "none");
    const left = open(after).map(key), gone = [];
    let same = 0;
    for (const f of open(before)) { const i = left.indexOf(key(f)); if (i < 0) gone.push(f); else { left.splice(i, 1); same++; } }
    const pool = left.slice(), fresh = open(after).filter(f => { const i = pool.indexOf(key(f)); if (i < 0) return false; pool.splice(i, 1); return true; });
    return { resolved: gone, unchanged: same, opened: fresh };
  }
  const api = { apply, compare };
  if (isNode) module.exports = api;
  else root.ClauseWork = api;
})(globalThis);
