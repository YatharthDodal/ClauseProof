// Local topic classifier: supervised one-nearest-neighbour over TF-IDF vectors.
// Adapted from lab/router.js in the preparation kit (same weighting and thresholds).
// Similarity is retrieval evidence. It is not a probability that a conclusion is right.
(function (root) {
  const MIN_SCORE = 0.18;
  const MIN_GAP = 0.04;
  const STOP = new Set("the a an it this that by of either both to for in is as with on from are or and shall may its all must be at any within after before prior days months".split(" "));
  const terms = s => (s.toLowerCase().match(/[a-z]+/g) || []).filter(t => !STOP.has(t));

  function fit(rows) {
    if (!Array.isArray(rows) || !rows.length) throw Error("No training examples");
    const df = new Map();
    for (const r of rows) for (const t of new Set(terms(r.text))) df.set(t, (df.get(t) || 0) + 1);

    function vector(s) {
      const v = new Map();
      for (const t of terms(s)) v.set(t, (v.get(t) || 0) + 1);
      let norm = 0;
      for (const [t, n] of v) {
        const w = n * (1 + Math.log((rows.length + 1) / ((df.get(t) || 0) + 1)));
        v.set(t, w);
        norm += w * w;
      }
      for (const [t, w] of v) v.set(t, w / Math.sqrt(norm));
      return v;
    }

    const refs = rows.map(({ label, text }, index) => ({ label, index, v: vector(text) }));

    return function route(s) {
      const q = vector(s);
      const best = new Map();
      for (const { label, index, v } of refs) {
        let score = 0;
        for (const [t, w] of q) score += w * (v.get(t) || 0);
        if (!best.has(label) || score > best.get(label).score) best.set(label, { label, index, score });
      }
      const ranked = [...best.values()].sort((a, b) => b.score - a.score);
      const gap = ranked[0].score - (ranked[1] ? ranked[1].score : 0);
      const accepted = ranked[0].score >= MIN_SCORE && gap >= MIN_GAP;
      return { label: accepted ? ranked[0].label : "ABSTAIN", gap, ranked: ranked.slice(0, 2) };
    };
  }

  const api = { fit, MIN_SCORE, MIN_GAP };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ClauseRouter = api;
})(globalThis);
