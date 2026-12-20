"use strict";

const router = require("../platform/sequence");
const { DANGEROUS_TYPED_RE } = require("../core/policy");
const changed = "Speech changed. Check what was already entered. Nothing was replayed.";

function words(text, dictating) {
  if (!dictating) {
    const inline = /^(?:start|begin) dictation[.,:!? ]+(.+)$/i.exec(text);
    if (!inline) return [];
    text = inline[1];
  }
  if (/^(?:(?:please )?stop|cancel|pause listening|go to sleep|start dictation|begin dictation|finish dictation|end dictation|command mode|dictation mode|thanks for watching|subtitles)\b/i.test(text)) return [];
  text = text.replace(/^literal +/i, "");
  if (DANGEROUS_TYPED_RE.test(text) || /[\x00-\x1f\x7f]/.test(text)) return [];
  return text.trim().split(/ +/);
}

function completedApps(text) {
  // A conjunction alone might still belong to the app name or a search.
  const clauses = text.split(/,? +(?:and then|then|and) +(?=(?:open|launch|switch to|focus|search|look up)\b)/i);
  const apps = [];
  for (const clause of clauses.slice(0, -1)) {
    if (!/^(?:please )?(?:open|launch|switch to|focus) /i.test(clause)) break;
    const plan = router.plan(clause);
    const step = plan?.steps?.[0];
    if (plan?.tail || plan?.steps?.length !== 1 || step.kind !== "app") break;
    if (apps.at(-1)?.app.id !== step.app.id) apps.push(step);
  }
  return apps;
}

function matches(steps, ids) {
  return ids.every((id, i) => steps?.[i]?.kind === "app" && steps[i].app.id === id);
}

class Incremental {
  constructor(dictating, separate) {
    this.dictating = dictating;
    this.separate = separate;
    this.previous = [];
    this.sent = [];
    this.ids = [];
    this.previousApps = [];
  }

  offer(text, execute) {
    if (this.pending || this.failed || this.closed || !text || text.length > 1400) return;
    const current = words(text, this.dictating);
    const before = this.previous;
    this.previous = current;
    if (current.length || this.dictating || this.sent.length) {
      this.previousApps = [];
      if (this.ids.length || !this.sent.every((w,i) => w === current[i])) return;
      let n = this.sent.length;
      while (n < current.length - 1 && current[n] === before[n]) n++;
      if (n === this.sent.length) return;
      const part = current.slice(this.sent.length, n).join(" ");
      const space = (this.sent.length || this.separate) && !/^[,.;:!?]/.test(part);
      return this.dispatch(execute, {text:"type " + part, literal:(space ? " " : "") + part, route:null},
        () => { this.sent = current.slice(0,n); });
    }
    const steps = completedApps(text);
    const previous = this.previousApps;
    this.previousApps = steps;
    const index = this.ids.length, step = steps[index];
    if (!step || index >= 4 || !matches(steps,this.ids) || !matches(previous,[...this.ids,step.app.id])) return;
    return this.dispatch(execute, {text:router.label(step), route:{steps:[step],tail:""}},
      () => this.ids.push(step.app.id));
  }

  dispatch(execute, job, commit) {
    this.pending = Promise.resolve().then(() => execute(job)).then(ok => {
      if (ok) commit();
      else this.failed = true;
    }).catch(() => { this.failed = true; }).finally(() => { this.pending = null; });
    return this.pending;
  }

  async finish() {
    this.closed = true;
    await this.pending;
    return !this.failed;
  }

  remainder(result, route) {
    if (this.failed) return {notice:"Insertion or launch interrupted. Check the last action."};
    if (this.sent.length) {
      if (!result.literal || DANGEROUS_TYPED_RE.test(result.literal)) return {notice:changed};
      const tokens = result.literal.trim().split(/ +/);
      const key = w => w?.replace(/[.,!?;:]+$/, "").toLowerCase();
      if (!this.sent.every((w,i) => key(w) === key(tokens[i]))) return {notice:changed};
      const last = tokens[this.sent.length-1];
      const punctuation = last.startsWith(this.sent.at(-1)) ? last.slice(this.sent.at(-1).length) : "";
      const rest = tokens.slice(this.sent.length).join(" ");
      const literal = punctuation + (rest ? " " + rest : "");
      return literal ? {literal, route:null} : {done:true};
    }
    if (this.ids.length) {
      // The router folds "open Chrome" into the following web step.
      // Keep that web step intact, including the original query and browser.
      let consumed = this.ids.length;
      const merged = route?.steps?.[consumed - 1];
      if (["search","site","tab"].includes(merged?.kind) && merged.app?.id === this.ids.at(-1)) consumed--;
      if (result.review || result.literal !== undefined || !matches(route?.steps,this.ids.slice(0,consumed)))
        return {notice:"The command changed. Check the apps already opened and repeat only what remains."};
      const steps = route.steps.slice(consumed);
      if (!steps.length) return route.tail ? {notice:"Say the remaining action separately."} : {done:true};
      return {route:{...route, steps}};
    }
    return {route, literal:result.literal};
  }
}
module.exports = { Incremental };
