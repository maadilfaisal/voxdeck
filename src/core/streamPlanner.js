"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createStreamLineParser = createStreamLineParser;
exports.isMajorPlanChange = isMajorPlanChange;
exports.dispatchStreamingPlan = dispatchStreamingPlan;
exports.parseStreamedPlannerText = parseStreamedPlannerText;
const frameDiff_1 = require("./frameDiff");
const liveCommands_1 = require("./liveCommands");
function parseOneLine(line, out) {
    const raw = line.trim();
    if (!raw || raw.startsWith("#") || raw.startsWith("//"))
        return;
    if (/^```/.test(raw))
        return; // code fence markers are ignored
    if (raw.startsWith("[") || raw.startsWith("{")) {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                for (const item of parsed) {
                    if (typeof item === "string")
                        parseOneLine(item, out);
                    else
                        out.rejected.push(String(item));
                }
                return;
            }
            if (parsed && typeof parsed === "object") {
                const obj = parsed;
                if (Array.isArray(obj.lines)) {
                    for (const item of obj.lines) {
                        if (typeof item === "string")
                            parseOneLine(item, out);
                        else
                            out.rejected.push(String(item));
                    }
                    return;
                }
                for (const key of ["line", "command", "cmd", "raw"]) {
                    if (typeof obj[key] === "string") {
                        parseOneLine(obj[key], out);
                        return;
                    }
                }
            }
            out.rejected.push(raw);
            return;
        }
        catch {
            out.rejected.push(raw);
            return;
        }
    }
    const cmd = (0, liveCommands_1.parseLiveLine)(raw);
    if (cmd)
        out.lines.push(cmd);
    else
        out.rejected.push(raw);
}
/** Create a streaming line parser: emits each complete line as soon as newline arrives. */
function createStreamLineParser() {
    let buffer = "";
    const emitComplete = (out) => {
        let newline = buffer.indexOf("\n");
        while (newline >= 0) {
            const line = buffer.slice(0, newline).replace(/\r$/, "");
            buffer = buffer.slice(newline + 1);
            // Markdown fences may wrap a whole stream; skip an opening/closing
            // line only when it contains nothing else.
            parseOneLine(line, out);
            newline = buffer.indexOf("\n");
        }
    };
    return {
        push(delta) {
            const out = { lines: [], rejected: [] };
            if (typeof delta === "string" && delta.length > 0) {
                buffer += delta;
                emitComplete(out);
            }
            return out;
        },
        flush() {
            const out = { lines: [], rejected: [] };
            if (buffer.trim())
                parseOneLine(buffer, out);
            buffer = "";
            return out;
        },
        pending() {
            return buffer;
        },
    };
}
/**
 * Major-change threshold for stale-plan detection: larger than the cursor /
 * caret / JPEG noise gate so our own moving cursor never drops a plan, while
 * a new dialog, page or window does.
 */
function isMajorPlanChange(baseline, latest, thresholds = {}) {
    if (!baseline || !latest)
        return { stale: false, diff: null };
    if (baseline.width !== latest.width || baseline.height !== latest.height) {
        return { stale: true, diff: null };
    }
    const diff = (0, frameDiff_1.diffGray)(baseline.data, latest.data, baseline.width, baseline.height);
    const meanLimit = thresholds.mean ?? 1.0;
    const fractionLimit = thresholds.fraction ?? 0.015;
    const stale = diff.mean >= meanLimit || diff.fraction >= fractionLimit;
    return { stale, diff };
}
/**
 * Dispatch a stream of planner text deltas line-by-line. Stops on `done`,
 * abort, max lines, or when the screen changed enough to invalidate the plan.
 * After each own action the baseline moves to the current frame so our own
 * clicks are not mistaken for external screen changes.
 */
async function dispatchStreamingPlan(stream, deps) {
    const parser = createStreamLineParser();
    const maxLines = Math.max(1, deps.maxLines ?? 12);
    const rejected = [];
    const notes = [];
    const executedLines = [];
    let executed = 0;
    let lastChanged;
    let lastOk;
    let baseline = deps.frameThumb();
    const consumeOutput = async (out) => {
        for (const line of out.rejected) {
            rejected.push(line);
            deps.onRejected?.(line);
        }
        for (const line of out.lines) {
            if (deps.signal.aborted) {
                return { status: "aborted", executed, rejected, notes, executedLines, lastChanged, lastOk };
            }
            // Stale-plan check: external screen change since the baseline frame.
            const latestThumb = deps.frameThumb();
            const check = isMajorPlanChange(baseline, latestThumb);
            if (check.stale) {
                deps.onStale?.(line.raw, check.diff);
                return {
                    status: "stale",
                    executed,
                    rejected,
                    notes,
                    staleAtLine: line.raw,
                    staleDiff: check.diff,
                    executedLines,
                    lastChanged,
                    lastOk,
                };
            }
            if (line.kind === "done") {
                return {
                    status: "done",
                    executed,
                    rejected,
                    notes,
                    doneSummary: line.summary,
                    executedLines,
                    lastChanged,
                    lastOk,
                };
            }
            if (executed >= maxLines) {
                return { status: "max_lines", executed, rejected, notes, executedLines, lastChanged, lastOk };
            }
            deps.onLine?.(line, line.raw);
            let result;
            try {
                result = await deps.execute(line, line.raw, deps.signal);
            }
            catch (err) {
                return {
                    status: "error",
                    executed,
                    rejected,
                    notes,
                    error: err instanceof Error ? err.message : String(err),
                    executedLines,
                    lastChanged,
                    lastOk,
                };
            }
            executed += 1;
            executedLines.push(line.raw);
            if (result?.note)
                notes.push(result.note);
            if (result?.changed !== undefined)
                lastChanged = result.changed;
            if (result?.ok !== undefined)
                lastOk = result.ok;
            if (deps.signal.aborted) {
                return { status: "aborted", executed, rejected, notes, executedLines, lastChanged, lastOk };
            }
            // Own action may have changed the screen: move baseline past it.
            baseline = deps.frameThumb() ?? baseline;
        }
        return null;
    };
    try {
        for await (const delta of stream) {
            if (deps.signal.aborted) {
                return { status: "aborted", executed, rejected, notes, executedLines, lastChanged, lastOk };
            }
            const stopped = await consumeOutput(parser.push(String(delta)));
            if (stopped)
                return stopped;
        }
        const tail = await consumeOutput(parser.flush());
        if (tail)
            return tail;
    }
    catch (err) {
        return {
            status: "error",
            executed,
            rejected,
            notes,
            error: err instanceof Error ? err.message : String(err),
            executedLines,
            lastChanged,
            lastOk,
        };
    }
    return { status: "ended", executed, rejected, notes, executedLines, lastChanged, lastOk };
}
/** Convenience for tests and non-streaming callers: parse a full text chunk. */
function parseStreamedPlannerText(text) {
    const parser = createStreamLineParser();
    const out = parser.push(text);
    const tail = parser.flush();
    out.lines.push(...tail.lines);
    out.rejected.push(...tail.rejected);
    return out;
}
