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
exports.NativeExecutor = void 0;
exports.resolveNativePoint = resolveNativePoint;
exports.nativeLaunchCommand = nativeLaunchCommand;
exports.homeDirectory = homeDirectory;
/**
 * Experimental macOS and Windows executors.
 *
 * - macOS: a JXA (osascript -l JavaScript) helper drives CoreGraphics for the
 *   pointer, scroll, and key chords, and System Events for typing.
 * - Windows: a PowerShell helper uses user32 mouse_event/SetCursorPos and
 *   SendKeys for typing and chords.
 * Both need OS permissions: Accessibility on macOS and an interactive
 * desktop session on Windows. Linux uses PortalExecutor instead.
 */
const node_child_process_1 = require("node:child_process");
const fs = __importStar(require("node:fs"));
const os = __importStar(require("node:os"));
const path = __importStar(require("node:path"));
const scrub_1 = require("../core/scrub");
function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
}
/** Map normalized 0..1000 coordinates to screen pixels for the native bridge. */
function resolveNativePoint(nx, ny, width, height) {
    return {
        x: Math.round((clamp(Number.isFinite(nx) ? nx : 0, 0, 1000) / 1000) * width),
        y: Math.round((clamp(Number.isFinite(ny) ? ny : 0, 0, 1000) / 1000) * height),
    };
}
/** Choose a launch command for macOS or Windows without using a shell. */
function nativeLaunchCommand(platform, target) {
    const trimmed = target.trim();
    if (!trimmed)
        throw new Error("launch target is empty");
    const lower = trimmed.toLowerCase();
    const url = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : /^[\w-]+(\.[\w-]+)+(\/[^\s]*)?$/.test(trimmed)
            ? `https://${trimmed}`
            : null;
    if (platform === "darwin") {
        if (url)
            return { bin: "open", args: [url] };
        if (/\.app$/i.test(trimmed) && fs.existsSync(trimmed))
            return { bin: "open", args: [trimmed] };
        const apps = {
            chrome: "Google Chrome",
            "google-chrome": "Google Chrome",
            chromium: "Google Chrome",
            browser: "Google Chrome",
            terminal: "Terminal",
            files: "Finder",
            nautilus: "Finder",
            "text editor": "TextEdit",
            texteditor: "TextEdit",
            calculator: "Calculator",
            settings: "System Settings",
        };
        if (apps[lower])
            return { bin: "open", args: ["-a", apps[lower]] };
        if (/^[a-z0-9][a-z0-9 ._()+-]{0,80}$/i.test(trimmed))
            return { bin: "open", args: ["-a", trimmed] };
        throw new Error(`unsupported launch target ${JSON.stringify(target)}`);
    }
    if (platform === "win32") {
        if (url)
            return { bin: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
        if (/\.lnk$/i.test(trimmed) && fs.existsSync(trimmed))
            return { bin: "cmd", args: ["/c", "start", "", trimmed] };
        const apps = {
            chrome: "chrome",
            "google-chrome": "chrome",
            chromium: "chrome",
            browser: "chrome",
            terminal: "cmd",
            files: "explorer",
            nautilus: "explorer",
            "text editor": "notepad",
            texteditor: "notepad",
            calculator: "calc",
            settings: "ms-settings:",
        };
        if (apps[lower])
            return { bin: "cmd", args: ["/c", "start", "", apps[lower]] };
        if (/^[a-z0-9][a-z0-9 ._()+'-]{0,80}$/i.test(trimmed))
            return { bin: "cmd", args: ["/c", "start", "", trimmed] };
        throw new Error(`unsupported launch target ${JSON.stringify(target)}`);
    }
    throw new Error(`native launch is not implemented for ${platform}`);
}
class NativeExecutor {
    opts;
    timeoutMs;
    winChild = null;
    winBuffer = "";
    winSeq = 0;
    winPending = new Map();
    constructor(opts) {
        this.opts = opts;
        this.timeoutMs = opts.timeoutMs ?? 12_000;
    }
    killWindowsBridge() {
        const child = this.winChild;
        this.winChild = null;
        this.winBuffer = "";
        if (child) {
            try {
                child.kill();
            }
            catch {
                /* ignore */
            }
        }
        for (const [id, resolve] of this.winPending) {
            this.winPending.delete(id);
            resolve({ ok: false, error: "native input bridge stopped" });
        }
    }
    ensureWindowsBridge() {
        if (this.winChild && this.winChild.exitCode === null)
            return this.winChild;
        const script = path.join(this.opts.helpersDir, "windows", "opendive-input.ps1");
        const child = (0, node_child_process_1.spawn)("powershell.exe", ["-NoProfile", "-STA", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Stream"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: (0, scrub_1.minimalChildEnv)() });
        this.winChild = child;
        this.winBuffer = "";
        let stderr = "";
        child.stdout?.on("data", (chunk) => {
            this.winBuffer += chunk.toString("utf8");
            let nl = this.winBuffer.indexOf("\n");
            while (nl >= 0) {
                const line = this.winBuffer.slice(0, nl).trim();
                this.winBuffer = this.winBuffer.slice(nl + 1);
                nl = this.winBuffer.indexOf("\n");
                if (!line)
                    continue;
                try {
                    const parsed = JSON.parse(line);
                    const id = String(parsed.id || "");
                    const resolve = this.winPending.get(id);
                    if (!resolve)
                        continue;
                    this.winPending.delete(id);
                    if (parsed.ok === false)
                        resolve({ ok: false, error: String(parsed.error || "native input helper reported an error") });
                    else
                        resolve({ ok: true, detail: `native ${String(parsed.cmd || "input")}` });
                }
                catch {
                    /* ignore malformed line */
                }
            }
        });
        child.stderr?.on("data", (chunk) => {
            stderr = (stderr + chunk.toString("utf8")).slice(-1200);
        });
        child.on("error", (err) => {
            const msg = `native input helper failed: ${err.message}`;
            const pending = Array.from(this.winPending.values());
            this.winPending.clear();
            this.winChild = null;
            for (const resolve of pending)
                resolve({ ok: false, error: msg });
        });
        child.on("close", (code) => {
            if (this.winChild === child)
                this.winChild = null;
            const pending = Array.from(this.winPending.values());
            this.winPending.clear();
            const detail = (stderr.trim() || `powershell exited ${code ?? "?"}`).slice(-300);
            for (const resolve of pending)
                resolve({ ok: false, error: detail });
        });
        return child;
    }
    runWindowsBridge(cmd, signal) {
        if (signal?.aborted)
            return Promise.resolve({ ok: false, error: "aborted" });
        const child = this.ensureWindowsBridge();
        const id = `c${++this.winSeq}`;
        const line = `${id} ${Buffer.from(JSON.stringify(cmd), "utf8").toString("base64")}\n`;
        return new Promise((resolve) => {
            let settled = false;
            const finish = (result) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
                this.winPending.delete(id);
                resolve(result);
            };
            const timer = setTimeout(() => {
                this.killWindowsBridge();
                finish({ ok: false, error: `native input helper timed out: ${String(cmd.cmd)}` });
            }, this.timeoutMs);
            const onAbort = () => {
                this.killWindowsBridge();
                finish({ ok: false, error: "aborted" });
            };
            signal?.addEventListener("abort", onAbort, { once: true });
            this.winPending.set(id, finish);
            try {
                child.stdin?.write(line);
            }
            catch (err) {
                finish({ ok: false, error: `native input helper write failed: ${err instanceof Error ? err.message : String(err)}` });
            }
        });
    }
    point(nx, ny) {
        return resolveNativePoint(nx, ny, this.opts.width, this.opts.height);
    }
    runBridge(cmd, signal) {
        if (signal?.aborted)
            return Promise.resolve({ ok: false, error: "aborted" });
        const platform = this.opts.platform;
        if (platform === "win32")
            return this.runWindowsBridge(cmd, signal);
        let bin;
        let args;
        if (platform === "darwin") {
            bin = "osascript";
            args = [
                "-l",
                "JavaScript",
                path.join(this.opts.helpersDir, "macos", "opendive-input.js"),
                JSON.stringify(cmd),
            ];
        }
        else {
            return Promise.resolve({ ok: false, error: `native input bridge is not implemented for ${platform}` });
        }
        return new Promise((resolve) => {
            let stdout = "";
            let stderr = "";
            let settled = false;
            const child = (0, node_child_process_1.spawn)(bin, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: (0, scrub_1.minimalChildEnv)() });
            const finish = (result) => {
                if (settled)
                    return;
                settled = true;
                clearTimeout(timer);
                signal?.removeEventListener("abort", onAbort);
                resolve(result);
            };
            const timer = setTimeout(() => {
                try {
                    child.kill();
                }
                catch {
                    /* ignore */
                }
                finish({ ok: false, error: `native input helper timed out: ${String(cmd.cmd)}` });
            }, this.timeoutMs);
            const onAbort = () => {
                try {
                    child.kill();
                }
                catch {
                    /* ignore */
                }
                finish({ ok: false, error: "aborted" });
            };
            signal?.addEventListener("abort", onAbort, { once: true });
            child.stdout?.on("data", (chunk) => {
                stdout += chunk.toString("utf8");
            });
            child.stderr?.on("data", (chunk) => {
                stderr += chunk.toString("utf8");
            });
            child.on("error", (err) => finish({ ok: false, error: `native input helper failed: ${err.message}` }));
            child.on("close", (code) => {
                if (code !== 0) {
                    finish({ ok: false, error: (stderr || stdout || `native helper exited ${code}`).trim().slice(-300) });
                    return;
                }
                const lastLine = stdout.trim().split(/\r?\n/).pop() || "{}";
                try {
                    const parsed = JSON.parse(lastLine);
                    if (parsed && parsed.ok === false) {
                        finish({ ok: false, error: String(parsed.error || "native input helper reported an error") });
                    }
                    else {
                        finish({ ok: true, detail: `native ${String(cmd.cmd)}` });
                    }
                }
                catch {
                    finish({ ok: true, detail: `native ${String(cmd.cmd)}` });
                }
            });
        });
    }
    async move(nx, ny, signal) {
        const p = this.point(nx, ny);
        return this.runBridge({ cmd: "move", x: p.x, y: p.y }, signal);
    }
    async click(nx, ny, button = "left", count = 1, signal) {
        const p = this.point(nx, ny);
        return this.runBridge({ cmd: "click", x: p.x, y: p.y, button, count }, signal);
    }
    async drag(fromX, fromY, toX, toY, signal) {
        const a = this.point(fromX, fromY);
        const b = this.point(toX, toY);
        return this.runBridge({ cmd: "drag", from_x: a.x, from_y: a.y, to_x: b.x, to_y: b.y }, signal);
    }
    async scroll(nx, ny, dx, dy, signal) {
        const p = nx !== undefined && ny !== undefined ? this.point(nx, ny) : undefined;
        return this.runBridge({ cmd: "scroll", x: p?.x, y: p?.y, dx, dy }, signal);
    }
    async type(text, signal) {
        return this.runBridge({ cmd: "type", text }, signal);
    }
    async key(keys, signal) {
        return this.runBridge({ cmd: "key", keys }, signal);
    }
    async launch(target) {
        try {
            const { bin, args } = nativeLaunchCommand(this.opts.platform, target);
            await new Promise((resolve, reject) => {
                const child = (0, node_child_process_1.spawn)(bin, args, { stdio: "ignore", detached: true, windowsHide: true, env: (0, scrub_1.minimalChildEnv)() });
                child.once("error", (err) => reject(new Error(`could not launch ${bin}: ${err.message}`)));
                child.once("spawn", () => {
                    child.unref();
                    resolve();
                });
            });
            return { ok: true, detail: `launched ${target}` };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    }
}
exports.NativeExecutor = NativeExecutor;
function homeDirectory() {
    return os.homedir();
}
