"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isMutatingAction = isMutatingAction;
exports.evaluateCompletion = evaluateCompletion;
exports.classifyClaim = classifyClaim;
exports.verifyDoneClaim = verifyDoneClaim;
exports.questionIsSimpleDiff = questionIsSimpleDiff;
const frameDiff_1 = require("./frameDiff");
const MUTATING_TYPES = new Set([
    "click",
    "double_click",
    "right_click",
    "drag",
    "type",
    "key",
    "launch",
]);
/** Actions that can change application state (scroll/move/annotate do not). */
function isMutatingAction(type) {
    return MUTATING_TYPES.has(type);
}
function controlKey(c) {
    return `${c.window ?? ""}|${c.control ?? ""}|${c.role ?? ""}|${c.name.trim().toLowerCase()}`;
}
function controlDiff(before, after) {
    const afterList = after ?? [];
    const afterNames = afterList.map((c) => c.name).filter(Boolean);
    if (!before)
        return { before: null, after: afterList.length, added: [], removed: [], kept: afterNames.slice(0, 12) };
    const beforeMap = new Map();
    for (const c of before)
        beforeMap.set(controlKey(c), c);
    const afterMap = new Map();
    for (const c of afterList)
        afterMap.set(controlKey(c), c);
    const added = [];
    const removed = [];
    const kept = [];
    for (const [key, c] of afterMap) {
        if (beforeMap.has(key))
            kept.push(c.name);
        else
            added.push(c.name);
    }
    for (const [key, c] of beforeMap) {
        if (!afterMap.has(key))
            removed.push(c.name);
    }
    const cap = (list) => list.filter(Boolean).slice(0, 8);
    return { before: before.length, after: afterList.length, added: cap(added), removed: cap(removed), kept: cap(kept) };
}
function formatSince(ms) {
    if (ms == null)
        return "since action unknown";
    if (ms < 1000)
        return `${Math.max(0, Math.round(ms))} ms since the last action`;
    return `${(ms / 1000).toFixed(1)} s since the last action`;
}
/** Compare frames and controls into facts + a verdict. */
function evaluateCompletion(input) {
    let changed = false;
    let diff = null;
    if (input.before && input.after) {
        if (input.before.width === input.after.width && input.before.height === input.after.height) {
            diff = (0, frameDiff_1.diffGray)(input.before.data, input.after.data, input.before.width, input.before.height);
            changed = diff.changed;
        }
        else {
            changed = true;
        }
    }
    const controls = controlDiff(input.beforeControls, input.afterControls);
    const addedCount = controls.added.length;
    const removedCount = controls.removed.length;
    const controlEvidence = addedCount > 0 || removedCount > 0;
    const last = input.lastAction ?? null;
    let verdict;
    if (!last)
        verdict = "no-action";
    else if (!last.ok && !changed)
        verdict = "action-failed";
    else if (changed)
        verdict = "changed";
    else if (addedCount > 0)
        verdict = "controls-added";
    else if (removedCount > 0)
        verdict = "controls-removed";
    else
        verdict = "unchanged";
    const hasEvidence = changed || controlEvidence;
    const verified = input.checkedSinceAction && (last ? last.ok : true);
    const facts = [];
    if (last) {
        facts.push(`Last mutating action: ${last.type}${last.summary ? ` (${last.summary})` : ""}, ${last.ok ? "reported ok" : "failed"}.`);
    }
    else {
        facts.push("No mutating action has run yet.");
    }
    if (diff) {
        facts.push(`Frame ${changed ? "changed" : "unchanged"} (mean ${diff.mean.toFixed(3)}, fraction ${diff.fraction.toFixed(4)}).`);
    }
    else if (input.before && input.after) {
        facts.push("Frame size changed between captures.");
    }
    else {
        facts.push("Frame comparison unavailable (missing pre-action or post-action thumbnail).");
    }
    if (controls.before != null) {
        const delta = controls.after - controls.before;
        const sign = delta > 0 ? `+${delta}` : String(delta);
        const details = [
            addedCount ? `added: ${controls.added.join(", ")}` : "",
            removedCount ? `removed: ${controls.removed.join(", ")}` : "",
        ].filter(Boolean);
        facts.push(`Accessible controls ${controls.before} before, ${controls.after} after (${sign})${details.length ? `; ${details.join("; ")}` : ""}.`);
    }
    else {
        facts.push(`Accessible controls visible now: ${controls.after}${controls.kept.length ? ` (${controls.kept.slice(0, 6).join(", ")})` : ""}.`);
    }
    facts.push(input.checkedSinceAction ? "check() ran after the last action." : "check() has not run since the last action.");
    facts.push(formatSince(input.sinceActionMs));
    return {
        changed,
        sinceActionMs: input.sinceActionMs,
        controls,
        diff: diff ? { mean: Number(diff.mean.toFixed(3)), fraction: Number(diff.fraction.toFixed(4)), box: diff.box } : null,
        verdict,
        verified,
        hasEvidence,
        facts,
    };
}
const FAILURE_CLAIM_RE = /\b(failed|error|could not|couldn't|did not|didn't|cannot|can't|unable|not found|nothing changed|no visible change|denied|blocked|impossible|not possible|didn't work|did not work|no effect)\b/i;
const SUCCESS_CLAIM_RE = /\b(done|sent|submitted|deleted|removed|posted|published|tweeted|purchased|bought|paid|saved|updated|changed|opened|closed|completed|finished|success|succeeded|added|created|confirmed|unsubscribed|archived|reset|erased|scheduled|booked|transferred|installed)\b/i;
/** Classify a short `say`/done claim for verification gating. */
function classifyClaim(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean)
        return "neutral";
    if (FAILURE_CLAIM_RE.test(clean))
        return "failure";
    if (SUCCESS_CLAIM_RE.test(clean))
        return "success";
    return "neutral";
}
/**
 * Decide whether a success claim may be shown/returned. Honest failure
 * reports are allowed with an explicit warning; unverified success claims
 * after a no-change action are refused until `check` is called.
 */
function verifyDoneClaim(input) {
    const kind = classifyClaim(input.claim);
    const last = input.lastAction;
    if (!last || !isMutatingAction(last.type)) {
        return { allowed: true, warning: "", result: "Shown" };
    }
    const unverified = !input.checkedSinceAction;
    if (kind === "failure") {
        const warning = input.hasEvidence
            ? ""
            : "Warning: the last action produced no visible change and check has not confirmed it.";
        return {
            allowed: true,
            warning,
            result: warning ? `Shown with warning: ${warning}` : "Shown",
        };
    }
    if (kind === "success") {
        if (!last.ok && !input.hasEvidence) {
            return {
                allowed: false,
                warning: "",
                result: "Not verified: the last action failed and no visible change or accessible-control change was observed. Do not claim success. Call check(question) or report the failure honestly.",
            };
        }
        if (!input.hasEvidence) {
            if (unverified) {
                return {
                    allowed: false,
                    warning: "",
                    result: "Not verified: the last mutating action produced no visible change and check has not been called since it ran. Call check(question) first, then report the true result; do not claim success yet.",
                };
            }
            return {
                allowed: false,
                warning: "",
                result: "Not verified: check reports no visible change (changed=false) and no accessible controls changed. Do not claim success; report what you observed or try another approach.",
            };
        }
        return { allowed: true, warning: "", result: "Shown" };
    }
    // Neutral statement: allow, but append an explicit warning when unverified.
    if (!input.hasEvidence && unverified && last.ok) {
        const warning = "Not verified: the last action produced no visible change and check has not been called. Call check(question) before claiming the task is done.";
        return { allowed: true, warning, result: `Shown with warning: ${warning}` };
    }
    return { allowed: true, warning: "", result: "Shown" };
}
const SIMPLE_DIFF_QUESTION_RE = /^(?:did|has|was)\b.*\b(?:change|changed|work|worked|update|updated)\b|did anything change|anything changed|screen changed|did the (?:click|action) work/i;
/** True for simple did-it-change questions local rules can answer. */
function questionIsSimpleDiff(question) {
    const clean = String(question || "").trim();
    if (!clean)
        return true;
    if (clean.length > 70)
        return false;
    return SIMPLE_DIFF_QUESTION_RE.test(clean);
}
