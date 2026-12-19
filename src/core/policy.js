"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DANGEROUS_CHORDS = exports.SEMANTIC_RESET_RE = exports.SEMANTIC_RISK_WORD_RE = exports.DANGEROUS_TYPED_RE = exports.RISKY_WORD_RE = void 0;
exports.isRiskyContext = isRiskyContext;
exports.describeAction = describeAction;
exports.semanticLabelFor = semanticLabelFor;
exports.isSemanticRiskyLabel = isSemanticRiskyLabel;
exports.assessSemanticRisk = assessSemanticRisk;
exports.assessRisk = assessRisk;
exports.requiresConfirmation = requiresConfirmation;
exports.confirmationQuestion = confirmationQuestion;
exports.parseLocalCommand = parseLocalCommand;
exports.RISKY_WORD_RE = /\b(send|submit|delete|remove|erase|purchase|buy|pay|payment|checkout|order|publish|post|tweet|transfer|book|subscribe|unsubscribe|drop|truncate|confirm|sign|archive|reset|message|msg|messaging|reply|respond|email|e-mail|mail|text|sms|dm|chat|whatsapp|telegram|signal|slack|discord|comment|share|upload|invite|contact|tell|inform|notify|ping|wipe|clear|discard|overwrite|replace|uninstall|refund|withdraw|allow|grant|approve|accept|reject|decline|report|block|ban|merge|deploy|release)\b/i;
exports.DANGEROUS_TYPED_RE = /^\s*(?:rm\s+-[a-z]*[rf]|sudo\b|su\b|dd\s+if=|mkfs|fdisk|parted|shred\b|chmod\s+-R|chown\s+-R|shutdown|reboot|poweroff|halt\b|init\s+[06]|systemctl\s+(?:stop|disable|mask|poweroff|reboot)|kill\s+-9|pkill\b|killall\b|curl\b[^|]*\|\s*(?:ba|z)?sh|wget\b[^|]*\|\s*(?:ba|z)?sh|git\s+(?:reset\s+--hard|push\s+-f|push\s+--force|clean\s+-[a-z]*f)|npm\s+publish|terraform\s+destroy|kubectl\s+delete|docker\s+system\s+prune|>\s*\/dev\/sd[a-z]|:\(\)\s*\{|crontab\s+-r|passwd\b)/i;
/** Actions that close current work and can lose unsaved state. */
const CLOSE_WORD_RE = /\b(close|quit|exit|discard|unsaved|log ?out|shut ?down)\b/i;
/**
 * Control labels that are consequential even when the task and typed text
 * carry no risky keywords. Used with resolved AT-SPI labels and OCR labels.
 */
exports.SEMANTIC_RISK_WORD_RE = /\b(send|submit|delete|remove|trash|buy|pay|checkout|post|tweet|publish|confirm|sign[\s-]?out|log[\s-]?out|unsubscribe|archive|reset|erase|purchase|order|transfer|withdraw|deactivate|disable account|revoke|discard|clear all)\b/i;
/** Reset/erase labels that are only risky when they read as whole controls. */
exports.SEMANTIC_RESET_RE = /^(?:reset|erase|clear|wipe)(?:\s+(?:all|form|settings|password|history|everything))?$/i;
/** Key chords that are always consequential regardless of task wording. */
exports.DANGEROUS_CHORDS = new Set([
    "shift+delete",
    "shift+del",
    "ctrl+shift+delete",
    "cmd+shift+delete",
    "command+shift+delete",
    "alt+f4",
    "ctrl+alt+delete",
    "ctrl+alt+del",
    "super+delete",
]);
const CLOSE_CHORDS = new Set([
    "ctrl+w",
    "ctrl+shift+w",
    "ctrl+q",
    "cmd+w",
    "cmd+q",
    "command+w",
    "command+q",
    "alt+f4",
    "super+q",
]);
function truncate(value, max = 60) {
    const clean = String(value || "").replace(/\s+/g, " ").trim();
    return clean.length > max ? `${clean.slice(0, Math.max(0, max - 3))}...` : clean;
}
function textSinceLastClick(history) {
    const recent = history.slice(-5);
    return recent
        .filter((r) => r.action.type === "type" && r.action.text)
        .map((r) => r.action.text)
        .join("\n");
}
function recentTypedText(history) {
    const recent = history.slice(-4);
    for (let i = recent.length - 1; i >= 0; i -= 1) {
        const record = recent[i];
        if (record.action.type === "type" && record.action.text)
            return record.action.text;
    }
    return "";
}
/** True when the task or recently typed content is about a consequential action. */
function isRiskyContext(task, history) {
    if (exports.RISKY_WORD_RE.test(task))
        return true;
    return exports.RISKY_WORD_RE.test(textSinceLastClick(history));
}
function keyChordParts(keys) {
    return (keys || [])
        .flatMap((k) => String(k).split("+"))
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
}
/** Concise human-readable summary of an action for approval prompts. */
function describeAction(action) {
    const at = action.x != null && action.y != null
        ? ` at (${Math.round(action.x)}, ${Math.round(action.y)})`
        : "";
    switch (action.type) {
        case "click":
        case "double_click":
        case "right_click": {
            const verb = action.type === "double_click" ? "double click" : action.type === "right_click" ? "right click" : "click";
            if (action.target)
                return `${verb} "${truncate(action.target, 40)}"${at}`;
            return `${verb}${at}`;
        }
        case "move":
            return `move pointer${at}`;
        case "drag":
            return `drag from (${Math.round(action.from_x ?? 0)}, ${Math.round(action.from_y ?? 0)}) to (${Math.round(action.to_x ?? 0)}, ${Math.round(action.to_y ?? 0)})`;
        case "scroll": {
            const dy = action.dy ?? 0;
            const dx = action.dx ?? 0;
            if (Math.abs(dy) >= Math.abs(dx))
                return `scroll ${dy >= 0 ? "down" : "up"} ${Math.abs(dy)} ticks`;
            return `scroll ${dx >= 0 ? "right" : "left"} ${Math.abs(dx)} ticks`;
        }
        case "type":
            return `type "${truncate(action.text ?? "", 60)}"`;
        case "key":
            return `press ${keyChordParts(action.keys).join("+") || "(no keys)"}`;
        case "launch":
            return `launch "${truncate(action.target ?? "", 60)}"`;
        case "annotate":
            return `label "${truncate(action.text ?? "", 40)}"`;
        case "wait":
            return `wait ${action.ms ?? 500} ms`;
        case "done":
            return `done: ${truncate(action.summary ?? "", 60)}`;
        default:
            return String(action.type);
    }
}
/**
 * Deterministic risk heuristic. It flags consequential actions from context
 * even when the wording misses one exact keyword: Enter after typing a
 * message, a click right after typing in a risky context, closing chords for
 * risky/close tasks, and destructive typed shell commands.
 */
function isClickLike(action) {
    return action.type === "click" || action.type === "double_click" || action.type === "right_click";
}
/** Best available human label for a control target (AX label, OCR, or action target). */
function semanticLabelFor(action, meta) {
    const parts = [meta?.label, action.target, meta?.ocrLabel, action.summary].filter((part) => typeof part === "string" && part.trim().length > 0);
    return parts.join(" ").replace(/\s+/g, " ").trim();
}
/** True when an accessible/OCR control label is semantically consequential. */
function isSemanticRiskyLabel(label) {
    const clean = String(label || "").replace(/\s+/g, " ").trim();
    if (!clean)
        return false;
    if (exports.SEMANTIC_RISK_WORD_RE.test(clean))
        return true;
    return exports.SEMANTIC_RESET_RE.test(clean.toLowerCase());
}
/** Semantic risk check independent of a risky task or typed-text keyword. */
function assessSemanticRisk(action, meta) {
    const summary = describeAction(action);
    if (isClickLike(action)) {
        const label = semanticLabelFor(action, meta);
        if (label && isSemanticRiskyLabel(label)) {
            return {
                risky: true,
                kind: "semantic-click",
                reason: `control "${truncate(label, 48)}" looks consequential`,
                summary,
                question: `Approve clicking "${truncate(label, 40)}"? ${summary}`,
            };
        }
    }
    if (action.type === "key") {
        const chord = keyChordParts(action.keys).join("+");
        if (exports.DANGEROUS_CHORDS.has(chord)) {
            return {
                risky: true,
                kind: "dangerous-chord",
                reason: `shortcut ${chord} is destructive or closes work`,
                summary,
                question: `Run dangerous shortcut ${chord}? ${summary}`,
            };
        }
    }
    return null;
}
function assessRisk(action, task, history, meta) {
    const summary = describeAction(action);
    const none = () => ({ risky: false, kind: "none", reason: "", summary, question: "" });
    const risky = (kind, reason, question) => ({
        risky: true,
        kind,
        reason,
        summary,
        question,
    });
    if (action.type === "type" && action.text) {
        if (/[\n\r\t]/.test(action.text)) return risky("control-key", "text includes Enter or Tab", "This text includes Enter or Tab and can submit a form. Continue?");
        if (exports.DANGEROUS_TYPED_RE.test(action.text)) {
            return risky("dangerous-command", "typed shell command is destructive", `Run this dangerous command? ${summary}`);
        }
        return none();
    }
    if (action.type === "key") {
        const semantic = assessSemanticRisk(action, meta);
        if (semantic)
            return semantic;
        const parts = keyChordParts(action.keys);
        const chord = parts.join("+");
        if (CLOSE_CHORDS.has(chord) && (isRiskyContext(task, history) || CLOSE_WORD_RE.test(task))) {
            return risky("risky-key", `shortcut ${chord} closes a tab, window, or app`, `Close with ${chord}? ${summary}`);
        }
        if (parts.includes("enter") || parts.includes("return")) {
            const typed = recentTypedText(history) || textSinceLastClick(history);
            if (isRiskyContext(task, history)) {
                const suffix = typed ? ` after typing "${truncate(typed, 40)}"` : "";
                return risky("risky-enter", "Enter after typing in a consequential context can send or submit", `Send or submit? Press ${chord || "enter"}${suffix}`);
            }
        }
        return none();
    }
    if (action.type === "click" || action.type === "double_click" || action.type === "right_click") {
        const recent = history.slice(-4);
        const typedRecently = recent.some((r) => r.action.type === "type" && (r.action.text ?? "").trim().length > 0);
        const targetText = `${action.target ?? ""} ${action.summary ?? ""}`.trim();
        const targetRisky = exports.RISKY_WORD_RE.test(targetText);
        if (typedRecently && (isRiskyContext(task, history) || targetRisky)) {
            const typed = recentTypedText(history);
            const suffix = typed ? ` after typing "${truncate(typed, 40)}"` : "";
            return risky("risky-click", "click after typing may send, submit, delete, or pay", `Approve this consequential click${suffix}? ${summary}`);
        }
        const semantic = assessSemanticRisk(action, meta);
        if (semantic)
            return semantic;
    }
    return none();
}
/**
 * Decide if an action needs explicit human confirmation before execution.
 * Kept intentionally simple and deterministic for the MVP:
 *  - Enter/Return in a risky context (send, submit, pay, delete, ...)
 *  - a click after typing in a risky context (e.g. clicking Send)
 *  - typing an obviously destructive shell command
 */
function requiresConfirmation(action, task, history, meta) {
    return assessRisk(action, task, history, meta).risky;
}
function confirmationQuestion(action, task, history = [], meta) {
    const assessment = assessRisk(action, task, history, meta);
    if (assessment.question)
        return assessment.question;
    return `Approve this action? ${describeAction(action)}`;
}
/** Normalize spoken phrasing for local matching. */
function spokenTarget(input) {
    return input
        .trim()
        .replace(/^["'`]+|["'`]+$/g, "")
        .replace(/[.!?,;:]+$/g, "")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase()
        .replace(/^(?:hey\s+|ok(?:ay)?\s+)?opendive[,!.\s]+/, "")
        .replace(/^(?:can you |could you |would you |will you )/, "")
        .replace(/^please[, ]+/, "")
        .replace(/[, ]+please$/, "")
        .replace(/^(?:the|my)\s+/, "")
        .replace(/\s+(?:app|application)$/, "")
        .trim();
}
/** Strip wake word and polite filler before matching a short command. */
function stripCommandWrapper(input) {
    return input
        .trim()
        .replace(/^(?:hey\s+|ok(?:ay)?\s+)?opendive[,!.\s]+/i, "")
        .replace(/^(?:can you |could you |would you |will you )/i, "")
        .replace(/^please[, ]+/i, "")
        .replace(/[, ]+please$/i, "")
        .trim();
}
/**
 * Instant local commands that skip the model entirely. Only exact,
 * unambiguous commands are matched; everything else goes to the actor.
 */
function parseLocalCommand(input) {
    let raw = input.trim();
    if (!raw)
        return null;
    // ASR can repeat a short command ("Open WhatsApp. Open WhatsApp."). Collapse
    // identical consecutive "open ..." sentences to the first one.
    const parts = raw.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
    if (parts.length > 1 && parts.every((p) => /^open\s+/i.test(p))) {
        const targets = parts.map((p) => p.replace(/^open\s+/i, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
        if (targets.every((t) => t === targets[0]))
            raw = parts[0];
    }
    const wrapped = stripCommandWrapper(raw).replace(/^(?:hey[, ]+)?(?:can|could|would|will) you (?:please )?/i,"");
    const literal = raw.replace(/^(?:(?:hey|okay|ok) )?open ?dive[,!. ]+/i,"")
        .replace(/^(?:(?:can|could|would|will) you )?(?:please[, ]+)?/i,"");
    const command = wrapped
        .replace(/[.!?,;:]+$/g, "")
        .replace(/[, ]+please$/i, "")
        .replace(/[.!?,;:]+$/g, "")
        .trim();
    let m = /^(?:type|dictate|write)(?:[,:]\s*|\s+)([\s\S]+)$/i.exec(literal);
    // Keep content-generation requests with the planner. Plain dictation
    // preserves the actual words, including "please" at the end.
    if (m && /^write\b/i.test(literal) && /^(?:(?:me|us)\s+)?(?:a|an|the|some|my)\s+(?:\w+\s+){0,3}(?:email|message|essay|letter|article|story|reply|plan|poem|script|program|code|report|proposal|note|summary|document)\b/i.test(m[1])) return null;
    if (m) {
        m[1]=m[1].replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[–—]/g,"-").replace(/…/g,"...");
        if (!m[1].trim()) return null;
    }
    if (m) {
        return {
            action: { type: "type", text: m[1] },
            summary: `Typed ${m[1].length} characters.`,
        };
    }
    m = /^label\s+([\s\S]+)$/i.exec(wrapped);
    if (m) {
        return {
            action: { type: "annotate", text: m[1].slice(0, 200), x: 500, y: 400, color: "#c8ff4d" },
            summary: "Label shown.",
        };
    }
    m = /^press\s+([a-z0-9+_\-\s]+)$/i.exec(command);
    if (m) {
        const keys = m[1].toLowerCase().trim()
            .replace(/\bpage (up|down)\b/g,"page$1").replace(/\b(up|down|left|right) arrow\b/g,"$1")
            .replace(/\b(?:control|ctrl)\b/g,"ctrl")
            .replace(/\b(ctrl|alt|shift|super)\s+(?:plus\s+)?(?=\w)/g,"$1+")
            .split(/\s*\+\s*/).map(k=>k.trim()).filter(Boolean);
        if (keys.length > 0)
            return { action: { type: "key", keys }, summary: `Pressed ${keys.join("+")}.` };
    }
    const numbered = /^(?:(?:switch|go) to |open )?(?:the )?tab (one|two|three|four|five|six|seven|eight|nine|[1-9])$/i.exec(command);
    if (numbered) {
        const digit = Number(numbered[1]) || "zero one two three four five six seven eight nine".split(" ").indexOf(numbered[1].toLowerCase());
        return {action:{type:"key",keys:["ctrl",String(digit)]},summary:digit===9?"Selected the last tab.":"Selected tab "+digit+"."};
    }
    // Built-in editor/browser shortcuts that do not need a model round trip.
    const shortcut = new Map([
        ["switch tabs", [["ctrl","tab"], "Switched tabs."]],
        ["switch tab", [["ctrl","tab"], "Switched tabs."]],
        ["switch windows", [["alt","tab"], "Switched windows."]],
        ["switch apps", [["alt","tab"], "Switched apps."]],
        ["close tab", [["ctrl","w"], "Closed the tab."]],
        ["close this tab", [["ctrl","w"], "Closed the tab."]],
        ["close the tab", [["ctrl","w"], "Closed the tab."]],
        ["reopen closed tab", [["ctrl","shift","t"], "Reopened the last closed tab."]],
        ["reopen the last tab", [["ctrl","shift","t"], "Reopened the last closed tab."]],
        ["scroll to the top", [["ctrl","home"], "Moved to the top."]],
        ["scroll to the bottom", [["ctrl","end"], "Moved to the bottom."]],
        ["scroll to top", [["ctrl","home"], "Moved to the top."]],
        ["scroll to bottom", [["ctrl","end"], "Moved to the bottom."]],
        ["go back", [["alt","left"], "Went back."]],
        ["go forward", [["alt","right"], "Went forward."]],
        ["page down", [["pagedown"], "Moved down one page."]],
        ["page up", [["pageup"], "Moved up one page."]],
        ["select all", [["ctrl","a"], "Selected all."]],
        ["focus the address bar", [["ctrl","l"], "Focused the address bar."]],
        ["focus address bar", [["ctrl","l"], "Focused the address bar."]]
    ]).get(command.toLowerCase());
    if (shortcut) return {action:{type:"key",keys:shortcut[0]},summary:shortcut[1]};
    if (/^(?:go to |switch to )?(?:the )?next tab$/i.test(command)) {
        return { action: { type: "key", keys: ["ctrl", "tab"] }, summary: "Switched to the next tab." };
    }
    if (/^(?:go to |switch to )?(?:the )?(?:previous|prev) tab$/i.test(command)) {
        return { action: { type: "key", keys: ["ctrl", "shift", "tab"] }, summary: "Switched to the previous tab." };
    }
    if (/^zoom(?: the page)? in$/i.test(command)) {
        return { action: { type: "key", keys: ["ctrl", "plus"] }, summary: "Zoomed in." };
    }
    if (/^zoom(?: the page)? out$/i.test(command)) {
        return { action: { type: "key", keys: ["ctrl", "minus"] }, summary: "Zoomed out." };
    }
    if (/^(?:reset|actual) zoom$/i.test(command)) {
        return { action: { type: "key", keys: ["ctrl", "0"] }, summary: "Reset zoom." };
    }
    // Launch only a verified, installed application after an exact user
    // request. Unrecognized commands and compound tasks retain screen planning.
    const apps = require("../platform/desktop-apps");
    const simple = command.replace(/^(?:switch to|bring up|focus|go back to) /i,"open ").replace(/,\s+/g," ").replace(/\s+/g," ").replace(/ (?:for me|right now)$/i,"").trim();
    const tab = /^(?:(?:open(?: up)?|create|add|make|launch) (?:me )?(?:(?:a|one|another|the) )?(?:new )?|new )(?:(google chrome|chrome|firefox|browser) )?tab(?: (?:in|on) (?:the )?(google chrome|chrome|firefox|browser))?$/i.exec(simple);
    if (tab && !(tab[1] && tab[2])) {
        const browser = apps.resolveApp(tab[1] || tab[2] || "browser");
        if (browser) return {action:{type:"launch",target:browser.name},app:browser,newTab:true,summary:"Requested a new tab in "+browser.name+"."};
        if (!tab[1] && !tab[2]) return {action:{type:"key",keys:["ctrl","t"]},summary:"Opened a new tab."};
    }
    if (/^(?:open(?: up)?|launch|start|show) /i.test(simple)) {
        const app = apps.resolveApp(simple.replace(/^open up /i,"open "));
        if (app) return {action:{type:"launch",target:app.name},app,summary:"Opening "+app.name+"."};
    }
    m = /^scroll(?:\s+(up|down|left|right))?(?:\s+the\s+page)?(?:\s+(a\s+bit|a\s+little|slightly|more))?(?:\s+(\d+))?$/i.exec(command);
    if (m) {
        const dir = (m[1] || "down").toLowerCase();
        const ticks = Math.min(20, Math.max(1, Number(m[3] || (/more/i.test(m[2] || "") ? 8 : 3))));
        const dx = dir === "left" ? -ticks : dir === "right" ? ticks : 0;
        const dy = dir === "down" ? ticks : dir === "up" ? -ticks : 0;
        const action = { type: "scroll" };
        if (dx)
            action.dx = dx;
        if (dy)
            action.dy = dy;
        return { action, summary: `Scrolled ${dir} ${ticks} ticks.` };
    }
    return null;
}
function strippedOpenInput(raw) {
    return raw
        .replace(/^(?:hey\s+|ok(?:ay)?\s+)?opendive[,!.\s]+/i, "")
        .replace(/^(?:can you |could you |would you |will you )/i, "")
        .replace(/^please[, ]+/i, "")
        .trim();
}
