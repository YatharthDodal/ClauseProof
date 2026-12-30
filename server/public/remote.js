// Browser side of the optional Gemini review. Present only when the Node server serves the page.
(function () {
  let current = null;
  const status = () => fetch("./api/status", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
  function cancel() { if (current) current.abort(); current = null; }
  // Resolves to the server's reply, or to { ok: false, message }. Never throws.
  async function review(source) {
    cancel();
    const control = current = new AbortController();
    const requestId = crypto.randomUUID ? crypto.randomUUID() : `r${Date.now()}`;
    try {
      const res = await fetch("./api/review", { method: "POST", cache: "no-store", signal: control.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId, consent: true, ...source }) });
      const reply = await res.json();
      if (reply && reply.ok && reply.requestId !== requestId) return { ok: false, stopReason: "stale", message: "The reply belonged to another request." };
      return reply && typeof reply === "object" ? reply : { ok: false, stopReason: "reply", message: "The server reply could not be read." };
    } catch (e) {
      return control.signal.aborted ? { ok: false, stopReason: "cancelled", message: "Cancelled." } : { ok: false, stopReason: "network", message: "The server could not be reached." };
    } finally { if (current === control) current = null; }
  }
  globalThis.ClauseRemote = { status, review, cancel };
})();
