"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.WORKFLOW_MAX_NAME = exports.WORKFLOW_MAX_LINES = void 0;
exports.defaultWorkflowsFile = defaultWorkflowsFile;
exports.normalizeWorkflowName = normalizeWorkflowName;
exports.splitWorkflowLines = splitWorkflowLines;
exports.validateWorkflowLines = validateWorkflowLines;
exports.parseWorkflowCommand = parseWorkflowCommand;
exports.loadWorkflows = loadWorkflows;
exports.saveWorkflows = saveWorkflows;
exports.upsertWorkflow = upsertWorkflow;
exports.deleteWorkflow = deleteWorkflow;
exports.findWorkflow = findWorkflow;
exports.workflowLiveLines = workflowLiveLines;
/**
 * Local live workflows: named sequences of live command lines stored under
 * ~/.config/opendive/workflows.json (mode 0600). Commands stay cursor-only:
 * launch lines ("open ...", "launch ...") are rejected when saving or running.
 *
 * Pure parser plus small disk store so tests can use a temp directory.
 */
const fs = __importStar(require("node:fs"));
const os = __importStar(require("node:os"));
const path = __importStar(require("node:path"));
const liveCommands_1 = require("./liveCommands");
exports.WORKFLOW_MAX_LINES = 40;
exports.WORKFLOW_MAX_NAME = 48;
function defaultWorkflowsFile(configDir = path.join(os.homedir(), ".config", "opendive")) {
    return path.join(configDir, "workflows.json");
}
function normalizeWorkflowName(raw) {
    return String(raw || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9 _-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, exports.WORKFLOW_MAX_NAME);
}
function splitWorkflowLines(raw) {
    if (Array.isArray(raw))
        return raw.map((line) => String(line || "").trim()).filter(Boolean);
    return String(raw || "")
        .split(/\s*;\s*|\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
}
/**
 * Validate workflow lines using the live command grammar. Reject launches
 * (cursor-only policy) and terminal control lines that would end a batch.
 */
function validateWorkflowLines(raw) {
    const lines = splitWorkflowLines(raw);
    if (!lines.length)
        return { ok: false, lines: [], error: "A workflow needs at least one command line." };
    if (lines.length > exports.WORKFLOW_MAX_LINES) {
        return { ok: false, lines: [], error: `A workflow can hold at most ${exports.WORKFLOW_MAX_LINES} lines.` };
    }
    const accepted = [];
    for (const line of lines) {
        const parsed = (0, liveCommands_1.parseLiveLine)(line);
        if (!parsed)
            return { ok: false, lines: [], error: `Unsupported workflow line: ${line.slice(0, 60)}` };
        if (parsed.kind === "action" && parsed.action.type === "launch") {
            return {
                ok: false,
                lines: [],
                error: "Launch lines are not allowed in workflows. Use visible cursor actions instead (cursor-only policy).",
            };
        }
        if (parsed.kind === "done" || parsed.kind === "say") {
            return { ok: false, lines: [], error: "Workflows hold desktop action lines only; done and say are not allowed." };
        }
        accepted.push(parsed.raw);
    }
    return { ok: true, lines: accepted };
}
/**
 * Parse local workflow phrases:
 *   "workflow save scroll test: scroll down 2; zoom in"
 *   "save workflow scroll test: ..."
 *   "run workflow scroll test"
 *   "list workflows"
 *   "delete workflow scroll test"
 */
function parseWorkflowCommand(input) {
    const text = String(input || "")
        .trim()
        .replace(/^(?:hey\s+|ok(?:ay)?\s+)?opendive[,!.\s]+/i, "")
        .replace(/^(?:please\s+)/i, "")
        .replace(/[, ]+please$/i, "")
        .trim();
    if (!text)
        return null;
    let m = /^(?:workflow\s+save|save\s+workflow)\s+([^:]+?)\s*[:]\s*([\s\S]+)$/i.exec(text);
    if (m) {
        const name = normalizeWorkflowName(m[1]);
        if (!name)
            return null;
        const check = validateWorkflowLines(m[2].replace(/[.!?]+$/g, ""));
        if (!check.ok)
            return { kind: "save", name, lines: [], error: check.error };
        return { kind: "save", name, lines: check.lines };
    }
    m = /^(?:run|play|start)\s+(?:the\s+)?workflow\s+(.+)$/i.exec(text);
    if (m) {
        const name = normalizeWorkflowName(m[1].replace(/[.!?]+$/g, ""));
        return name ? { kind: "run", name } : null;
    }
    if (/^(?:list|show)\s+(?:the\s+)?workflows$/i.test(text.replace(/[.!?]+$/g, ""))) {
        return { kind: "list" };
    }
    m = /^delete\s+(?:the\s+)?workflow\s+(.+)$/i.exec(text);
    if (m) {
        const name = normalizeWorkflowName(m[1].replace(/[.!?]+$/g, ""));
        return name ? { kind: "delete", name } : null;
    }
    return null;
}
const defaultFs = fs;
function loadWorkflows(file, fops = defaultFs) {
    try {
        if (!fops.existsSync(file))
            return [];
        const parsed = JSON.parse(fops.readFileSync(file, "utf8"));
        const list = Array.isArray(parsed?.workflows) ? parsed.workflows : [];
        const out = [];
        for (const item of list) {
            if (!item || typeof item !== "object")
                continue;
            const name = normalizeWorkflowName(String(item.name || ""));
            const lines = Array.isArray(item.lines) ? item.lines.map(String) : [];
            if (!name || !lines.length)
                continue;
            const check = validateWorkflowLines(lines);
            if (!check.ok)
                continue;
            out.push({
                name,
                lines: check.lines,
                updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : undefined,
            });
        }
        return out;
    }
    catch {
        return [];
    }
}
function saveWorkflows(file, workflows, fops = defaultFs) {
    const dir = path.dirname(file);
    fops.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const payload = {
        version: 1,
        workflows: workflows.map((w) => ({ name: w.name, lines: w.lines, updatedAt: w.updatedAt })),
    };
    const tmp = `${file}.tmp-${process.pid}`;
    fops.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
    try {
        fops.chmodSync(tmp, 0o600);
    }
    catch {
        /* non-fatal on filesystems without POSIX modes */
    }
    fops.renameSync(tmp, file);
    try {
        fops.chmodSync(file, 0o600);
    }
    catch {
        /* non-fatal */
    }
    try {
        fops.chmodSync(dir, 0o700);
    }
    catch {
        /* non-fatal */
    }
}
function upsertWorkflow(file, name, lines, fops = defaultFs, now = new Date()) {
    const normalized = normalizeWorkflowName(name);
    if (!normalized)
        return { ok: false, error: "Workflow name is required.", workflows: loadWorkflows(file, fops) };
    const check = validateWorkflowLines(lines);
    if (!check.ok)
        return { ok: false, error: check.error, workflows: loadWorkflows(file, fops) };
    const workflows = loadWorkflows(file, fops);
    const workflow = { name: normalized, lines: check.lines, updatedAt: now.toISOString() };
    const index = workflows.findIndex((w) => w.name === normalized);
    if (index >= 0)
        workflows[index] = workflow;
    else
        workflows.push(workflow);
    saveWorkflows(file, workflows, fops);
    return { ok: true, workflow, workflows };
}
function deleteWorkflow(file, name, fops = defaultFs) {
    const normalized = normalizeWorkflowName(name);
    const workflows = loadWorkflows(file, fops);
    const next = workflows.filter((w) => w.name !== normalized);
    const removed = next.length !== workflows.length;
    if (removed)
        saveWorkflows(file, next, fops);
    return { ok: removed, removed, workflows: next };
}
function findWorkflow(workflows, name) {
    const normalized = normalizeWorkflowName(name);
    return workflows.find((w) => w.name === normalized) || null;
}
/** Parse a stored workflow into executable live lines (validated cursor-only). */
function workflowLiveLines(workflow) {
    return (0, liveCommands_1.parseLiveLines)(workflow.lines);
}
