"use strict";

const { parseLocalCommand } = require("../core/policy");
const router = require("../platform/sequence");

function repeatable(text) {
  // Never turn a correction or a voice acknowledgment into a planner request,
  // a system confirmation, an Enter key or a new step in a command chain.
  if (/^(?:type|dictate|write)\b/i.test(text) &&
      parseLocalCommand(text)?.action?.type === "type") return "type";
  const route = router.plan(text);
  if (route?.steps?.length !== 1 || route.tail) return null;
  const step = route.steps[0];
  return step.query ? (step.openFirst ? "first" : "search") : null;
}

class HandsFree {
  constructor() { this.reset(); }
  reset() {
    this.dictating = false;
    this.separate = false;
    this.pending = null;
  }
  consume(result, now = Date.now()) {
    let text = result.text.trim();
    const words = text.toLowerCase().replace(/[.!?,-]+/g, " ").trim().replace(/\s+/g, " ");
    const pending = this.pending && now < this.pending.expires ? this.pending : null;
    this.pending = null;
    if (/^(?:stop dictation|end dictation|finish dictation|command mode)(?: (?:stop dictation|end dictation|finish dictation|command mode))*$/.test(words)) {
      this.reset();
      return { notice: "Command mode" };
    }
    if (/^(start dictation|dictation mode|begin dictation)(?: \1)*$/.test(words)) {
      this.reset();
      this.dictating = true;
      return { notice: "Dictating. Say “stop dictation” to finish." };
    }
    // Allow the first sentence to follow the mode switch without a pause.
    const inline = /^(?:start|begin) dictation[.,:!?\s]+(.+)$/i.exec(text);
    if (!this.dictating && inline) {
      this.reset();
      this.dictating = true;
      text = inline[1].trim();
    }
    if (this.dictating) {
      // Only the literal action is allowed in this mode, even for text
      // that would otherwise be a desktop command.
      if (!text || /[\x00-\x1f\x7f]/.test(text)) return { notice: "Please repeat that sentence." };
      const value = /^literal /i.test(text) ? text.slice(text.indexOf(" ") + 1) : text;
      const prefix = this.separate && !/^[,.;:!?]/.test(value) ? " " : "";
      this.separate = true;
      return { text: "type " + value, literal: prefix + value, review: false };
    }
    if (/^(?:discard that|discard draft|cancel draft|never mind|nevermind|forget that)$/.test(words))
      return { notice: "Discarded" };
    if (/^(?:use that|accept that|accept draft|use draft|keep it|type that|search that)$/.test(words)) {
      if (!pending || pending.kind === "first" || (words === "type that" && pending.kind !== "type") ||
          (words === "search that" && pending.kind !== "search"))
        return { notice: "No matching draft. Say the full command." };
      return { text: pending.text, review: false };
    }
    const change = /^(?:correction|change that to|replace that with)[:, ]+(.+)$/i.exec(text);
    if (change) {
      if (!pending) return { notice: "Say the full command again." };
      const replacement = change[1].trim();
      if (pending.kind === "type")
        return { text: "type " + replacement, review: false };
      const prefix = pending.text.match(/^.*?\b(?:search(?: for)?|look up|google)\s+/i)?.[0];
      const corrected = prefix && prefix + replacement;
      if (corrected && repeatable(corrected) === "search") {
        const before = router.plan(pending.text).steps[0], after = router.plan(corrected).steps[0];
        if (before.app.id === after.app.id && before.url?.hostname === after.url?.hostname &&
            after.query.toLowerCase() === replacement.replace(/[.!?]+$/, "").toLowerCase())
          return { text: pending.kind === "first"
            ? corrected.replace(/[.!?]+$/, "") + " and click on the first result"
            : corrected, review: false };
      }
      return { notice: "Say the full search again." };
    }
    if (result.review) {
      if (/^next time$/i.test(words))
        return { text, review: true, hint: "For the next tab, say “switch tabs”." };
      const kind = repeatable(text);
      if (kind) this.pending = { text, kind, expires: now + 20000 };
      return { text, review: true, hint: kind === "first"
        ? "Say “correction” and a new query to open its first result, or “never mind”." : kind
        ? "Say “accept draft”, “correction” followed by new words, or “never mind”."
        : "Please repeat the full command or say “never mind”." };
    }
    return { text, review: false };
  }
}
module.exports = { HandsFree };
