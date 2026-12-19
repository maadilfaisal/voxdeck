"use strict";

// PortalSession.keySym() synchronously queues one D-Bus method call on a
// shared connection. Submit at most four printable characters per round trip.
// Wait for both edges before yielding and never replay an uncertain keystroke.
async function typeViaPortal(portal, text, signal, textToKeysyms) {
  if (signal?.aborted) return { ok: false, error: "aborted" };
  try {
    const symbols = textToKeysyms(text); // fail before typing any unsupported character
    let i = 0;
    while (i < symbols.length) {
      if (signal?.aborted) return { ok: false, error: "aborted" };
      const queued = [];
      // Non-printing keys can change focus. Do not queue past them.
      for (let count = 0; count < 4 && i < symbols.length; count++) {
        const sym = symbols[i];
        const boundary = sym < 32 || sym > 126;
        if ((boundary && count) || signal?.aborted) break;
        queued.push(portal.keySym(sym, 1), portal.keySym(sym, 0));
        i++;
        if (boundary) break;
      }
      const replies = await Promise.allSettled(queued);
      const error = replies.find((x) => x.status === "rejected");
      if (error) throw error.reason;
      if (signal?.aborted) return { ok: false, error: "aborted" };
      if (i && i % 32 === 0)
        await new Promise((resolve) => setImmediate(resolve));
    }
    return { ok: true, detail: `typed ${symbols.length} chars` };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
module.exports = { typeViaPortal };
