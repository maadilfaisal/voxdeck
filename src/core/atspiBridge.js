"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AtspiBridge = exports.JsonLineDecoder = exports.AtspiBridgeError = void 0;
exports.bridgeRestartDelay = bridgeRestartDelay;
/**
 * Persistent Linux AT-SPI helper client.
 *
 * Keeps one `python3 native/linux/atspi_find.py --serve` process alive and
 * talks newline-delimited JSON over stdin/stdout. The helper recomputes the
 * active window for every request so a focus change invalidates targets
 * naturally. Protocol framing, timeouts, aborting and automatic restarts are
 * kept pure enough to test with a fake child process.
 */
const node_child_process_1 = require("node:child_process");
const scrub_1 = require("./scrub");
class AtspiBridgeError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "AtspiBridgeError";
        this.code = code;
    }
}
exports.AtspiBridgeError = AtspiBridgeError;
/** Incremental newline-delimited JSON decoder; ignores partial or bad lines. */
class JsonLineDecoder {
    buffer = "";
    push(chunk) {
        this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        const out = [];
        let newline = this.buffer.indexOf("\n");
        while (newline >= 0) {
            const line = this.buffer.slice(0, newline).trim();
            this.buffer = this.buffer.slice(newline + 1);
            if (line) {
                try {
                    const parsed = JSON.parse(line);
                    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                        out.push(parsed);
                    }
                }
                catch {
                    /* skip malformed line without breaking the stream */
                }
            }
            newline = this.buffer.indexOf("\n");
        }
        // Guard against an unbounded line without a newline.
        if (this.buffer.length > 1_000_000)
            this.buffer = "";
        return out;
    }
    reset() {
        this.buffer = "";
    }
}
exports.JsonLineDecoder = JsonLineDecoder;
/** Exponential restart delay for the bridge child process. */
function bridgeRestartDelay(attempt, baseMs = 150, maxMs = 5000) {
    const n = Math.max(0, Math.floor(attempt));
    return Math.min(maxMs, Math.round(baseMs * Math.pow(2, Math.min(n, 10))));
}
const defaultSpawn = (command, args, options) => (0, node_child_process_1.spawn)(command, args, options);
class AtspiBridge {
    opts;
    spawnFn;
    timeoutMs;
    restartBaseMs;
    restartMaxMs;
    stableMs;
    killGraceMs;
    child = null;
    decoder = new JsonLineDecoder();
    pending = new Map();
    nextId = 1;
    restartTimer = null;
    stableTimer = null;
    killTimer = null;
    restartAttempt = 0;
    shutdownRequested = false;
    constructor(options) {
        this.opts = {
            ...options,
            pythonBin: options.pythonBin ?? "python3",
            timeoutMs: options.timeoutMs ?? 1500,
        };
        this.spawnFn = options.spawnFn ?? defaultSpawn;
        this.timeoutMs = options.timeoutMs ?? 1500;
        this.restartBaseMs = options.restartBaseMs ?? 150;
        this.restartMaxMs = options.restartMaxMs ?? 5000;
        this.stableMs = options.stableMs ?? 10_000;
        this.killGraceMs = options.killGraceMs ?? 800;
    }
    get running() {
        return Boolean(this.child);
    }
    get pendingCount() {
        return this.pending.size;
    }
    log(line) {
        this.opts.onLog?.(line);
    }
    ensureChild() {
        if (this.shutdownRequested || this.child)
            return;
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
        }
        let child;
        try {
            child = this.spawnFn(this.opts.pythonBin, [this.opts.scriptPath, "--serve"], {
                stdio: ["pipe", "pipe", "pipe"],
                env: (0, scrub_1.minimalChildEnv)(process.env, {
                    ...(this.opts.env ?? {}),
                    OPENDIVE_PID: String(process.pid),
                }),
            });
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            this.log(`[atspi] bridge spawn failed: ${message}`);
            this.scheduleRestart();
            return;
        }
        this.child = child;
        this.decoder = new JsonLineDecoder();
        const isCurrent = () => this.child === child;
        child.stdout?.on("data", (chunk) => {
            if (!isCurrent())
                return;
            for (const msg of this.decoder.push(chunk))
                this.handleMessage(child, msg);
        });
        child.stderr?.on("data", (chunk) => {
            if (!isCurrent())
                return;
            const text = (typeof chunk === "string" ? chunk : chunk.toString("utf8")).trim();
            if (text)
                this.log(`[atspi] ${text.slice(-300)}`);
        });
        child.on("error", (err) => {
            if (!isCurrent())
                return;
            const message = err instanceof Error ? err.message : String(err);
            this.log(`[atspi] bridge error: ${message}`);
            this.handleChildExit(child, new AtspiBridgeError("spawn", `AT-SPI bridge failed: ${message}`));
        });
        child.on("exit", (code, signal) => {
            if (!isCurrent())
                return;
            const detail = code != null ? `exit ${code}` : signal ? `signal ${signal}` : "exit";
            this.handleChildExit(child, new AtspiBridgeError("exited", `AT-SPI bridge stopped (${detail})`));
        });
        if (this.stableTimer)
            clearTimeout(this.stableTimer);
        this.stableTimer = setTimeout(() => {
            this.stableTimer = null;
            if (isCurrent())
                this.restartAttempt = 0;
        }, this.stableMs);
        this.stableTimer.unref?.();
    }
    handleMessage(child, msg) {
        if (this.child !== child)
            return;
        const id = typeof msg.id === "number" ? msg.id : typeof msg.id === "string" && /^\d+$/.test(msg.id) ? Number(msg.id) : null;
        if (id == null)
            return;
        const entry = this.pending.get(id);
        if (!entry)
            return;
        const response = {
            id,
            ok: msg.ok === true,
        };
        if (Array.isArray(msg.hits))
            response.hits = msg.hits;
        if (msg.match && typeof msg.match === "object" && !Array.isArray(msg.match)) {
            response.match = msg.match;
        }
        if (Array.isArray(msg.apps))
            response.apps = msg.apps;
        for (const key of ["window","control","name"])
            if (typeof msg[key] === "string") response[key] = msg[key];
        if (typeof msg.error === "string")
            response.error = msg.error;
        entry.resolve(response);
    }
    rejectAll(error) {
        const entries = Array.from(this.pending.values());
        this.pending.clear();
        for (const entry of entries) {
            clearTimeout(entry.timer);
            if (entry.signal && entry.onAbort)
                entry.signal.removeEventListener("abort", entry.onAbort);
            entry.reject(error);
        }
    }
    clearTimers() {
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
        }
        if (this.stableTimer) {
            clearTimeout(this.stableTimer);
            this.stableTimer = null;
        }
        if (this.killTimer) {
            clearTimeout(this.killTimer);
            this.killTimer = null;
        }
    }
    scheduleRestart() {
        if (this.shutdownRequested || this.restartTimer || this.child)
            return;
        const delay = bridgeRestartDelay(this.restartAttempt, this.restartBaseMs, this.restartMaxMs);
        this.restartAttempt += 1;
        this.restartTimer = setTimeout(() => {
            this.restartTimer = null;
            if (this.shutdownRequested || this.child)
                return;
            this.ensureChild();
        }, delay);
        this.restartTimer.unref?.();
    }
    handleChildExit(child, error) {
        if (this.child !== child)
            return;
        this.child = null;
        if (this.stableTimer) {
            clearTimeout(this.stableTimer);
            this.stableTimer = null;
        }
        if (this.killTimer) {
            clearTimeout(this.killTimer);
            this.killTimer = null;
        }
        this.decoder.reset();
        this.rejectAll(error);
        this.scheduleRestart();
    }
    terminateChild(child, reason) {
        if (this.child !== child)
            return;
        this.child = null;
        if (this.stableTimer) {
            clearTimeout(this.stableTimer);
            this.stableTimer = null;
        }
        this.decoder.reset();
        try {
            child.stdin?.end?.();
        }
        catch {
            /* ignore */
        }
        try {
            child.kill("SIGTERM");
        }
        catch {
            /* ignore */
        }
        this.killTimer = setTimeout(() => {
            this.killTimer = null;
            try {
                child.kill("SIGKILL");
            }
            catch {
                /* ignore */
            }
        }, this.killGraceMs);
        this.killTimer.unref?.();
        this.rejectAll(reason);
        this.scheduleRestart();
    }
    /** Send one request over the persistent helper, starting it if needed. */
    request(input, opts = {}) {
        if (this.shutdownRequested) {
            return Promise.reject(new AtspiBridgeError("shutdown", "AT-SPI bridge is shut down"));
        }
        if (opts.signal?.aborted) {
            return Promise.reject(new AtspiBridgeError("aborted", "AT-SPI request aborted"));
        }
        this.ensureChild();
        const child = this.child;
        if (!child) {
            return Promise.reject(new AtspiBridgeError("spawn", "AT-SPI bridge could not start"));
        }
        const id = this.nextId;
        this.nextId += 1;
        const timeoutMs = Math.max(1, Math.round(opts.timeoutMs ?? this.timeoutMs));
        const payload = { id, ...input };
        return new Promise((resolve, reject) => {
            let settled = false;
            const cleanup = () => {
                const entry = this.pending.get(id);
                if (!entry)
                    return;
                this.pending.delete(id);
                clearTimeout(entry.timer);
                if (entry.signal && entry.onAbort)
                    entry.signal.removeEventListener("abort", entry.onAbort);
            };
            const settleError = (err) => {
                if (settled)
                    return;
                settled = true;
                cleanup();
                reject(err);
            };
            const onAbort = () => settleError(new AtspiBridgeError("aborted", "AT-SPI request aborted"));
            const timer = setTimeout(() => {
                if (!this.pending.has(id))
                    return;
                settleError(new AtspiBridgeError("timeout", `AT-SPI ${input.op} timed out after ${timeoutMs} ms`));
                // A stuck helper blocks every later request because it is single
                // threaded. Drop it so the next request gets a fresh process.
                if (this.child === child) {
                    this.terminateChild(child, new AtspiBridgeError("timeout", `AT-SPI ${input.op} timed out`));
                }
            }, timeoutMs);
            const entry = {
                resolve: (response) => {
                    if (settled)
                        return;
                    settled = true;
                    cleanup();
                    resolve(response);
                },
                reject: (err) => settleError(err),
                timer,
                signal: opts.signal,
                onAbort,
            };
            this.pending.set(id, entry);
            opts.signal?.addEventListener("abort", onAbort, { once: true });
            try {
                if (!child.stdin)
                    throw new Error("helper stdin is unavailable");
                child.stdin.write(JSON.stringify(payload) + "\n");
            }
            catch (err) {
                settleError(new AtspiBridgeError("write", `could not write to AT-SPI bridge: ${err instanceof Error ? err.message : String(err)}`));
            }
        });
    }
    /** Stop the helper and prevent automatic restarts. Safe to call repeatedly. */
    shutdown() {
        this.shutdownRequested = true;
        this.clearTimers();
        const child = this.child;
        this.child = null;
        this.rejectAll(new AtspiBridgeError("shutdown", "AT-SPI bridge shut down"));
        if (child) {
            this.decoder.reset();
            try {
                child.stdin?.end?.();
            }
            catch {
                /* ignore */
            }
            try {
                child.kill("SIGTERM");
            }
            catch {
                /* ignore */
            }
        }
    }
}
exports.AtspiBridge = AtspiBridge;
