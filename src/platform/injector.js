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
exports.VirtualExecutor = exports.LocalLaunchExecutor = exports.PortalExecutor = void 0;
exports.listInstalledApps = listInstalledApps;
exports.launchCommand = launchCommand;
exports.spawnLaunch = spawnLaunch;
/**
 * Executors: real Wayland input through the portal, and a virtual executor for
 * tests/dry-runs that never touches the desktop.
 */
const node_child_process_1 = require("node:child_process");
const fs = __importStar(require("node:fs"));
const os = __importStar(require("node:os"));
const path = __importStar(require("node:path"));
const scrub_1 = require("../core/scrub");
const keys_1 = require("./keys");
const native_1 = require("./native");
const BUTTON_CODE = { left: 272, right: 273, middle: 274 };
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
async function abortableSleep(ms, signal) {
    if (!signal)
        return sleep(ms);
    if (signal.aborted)
        return;
    await new Promise((resolve) => {
        const timer = setTimeout(done, ms);
        function done() {
            clearTimeout(timer);
            signal?.removeEventListener("abort", done);
            resolve();
        }
        signal.addEventListener("abort", done, { once: true });
    });
}
function aborted(signal) {
    return signal?.aborted ? { ok: false, error: "aborted" } : null;
}
function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
}
function parseExecLine(line) {
    const tokens = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m;
    while ((m = re.exec(line)))
        tokens.push(m[1] ?? m[2] ?? m[3]);
    return tokens.filter((t) => !/^%[a-zA-Z]$/.test(t));
}
let desktopCache = null;
function appTokens(value) {
    return value
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
}
/**
 * Index installed desktop applications (including Chromium web-app PWAs) so
 * "open <app>" resolves against the real app list instead of a hardcoded
 * key-value table. User-local entries shadow system ones with the same id.
 */
function loadDesktopEntries() {
    const now = Date.now();
    if (desktopCache && now - desktopCache.at < 5000)
        return desktopCache.entries;
    const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
    const dirs = [
        path.join(dataHome, "applications"),
        ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share")
            .split(":")
            .filter(Boolean)
            .map((d) => path.join(d, "applications")),
        "/var/lib/snapd/desktop/applications",
        "/var/lib/flatpak/exports/share/applications",
        path.join(dataHome, "flatpak", "exports", "share", "applications"),
    ];
    const entries = [];
    const seen = new Set();
    for (const dir of dirs) {
        let names = [];
        try {
            names = fs.readdirSync(dir).filter((n) => n.endsWith(".desktop")).sort();
        }
        catch {
            continue;
        }
        for (const file of names) {
            const id = file.replace(/\.desktop$/, "");
            if (seen.has(id))
                continue;
            let text = "";
            try {
                text = fs.readFileSync(path.join(dir, file), "utf8");
            }
            catch {
                continue;
            }
            if (!/^Type=Application$/m.test(text))
                continue;
            if (/^(?:NoDisplay|Hidden)=true$/m.test(text))
                continue;
            const name = /^Name=(.+)$/m.exec(text)?.[1]?.trim() || id;
            const genericName = /^GenericName=(.+)$/m.exec(text)?.[1]?.trim() || "";
            const keywordsRaw = /^Keywords=(.+)$/m.exec(text)?.[1]?.trim() || "";
            const keywords = keywordsRaw.split(";").map((k) => k.trim()).filter(Boolean);
            const execRaw = /^Exec=(.+)$/m.exec(text)?.[1]?.trim();
            if (!execRaw)
                continue;
            const tokens = parseExecLine(execRaw);
            if (tokens.length === 0)
                continue;
            seen.add(id);
            // Include desktop id and executable metadata so phrases like
            // "<app> in <browser>" can disambiguate multiple web-app entries.
            const meta = appTokens([id, genericName, ...keywords, tokens[0], path.basename(tokens[0]), ...tokens.slice(1)].join(" "));
            entries.push({
                id,
                name,
                genericName,
                keywords,
                exec: { cmd: tokens[0], args: tokens.slice(1) },
                metaTokens: Array.from(new Set(meta)),
            });
        }
    }
    desktopCache = { at: now, entries };
    return entries;
}
function desktopMatches(target) {
    const tokens = appTokens(target);
    if (tokens.length === 0)
        return [];
    const wanted = tokens.join(" ");
    const matches = [];
    for (const entry of loadDesktopEntries()) {
        let score = -1;
        const names = [entry.name, entry.genericName, ...entry.keywords].map(appTokens).filter((c) => c.length > 0);
        for (const cand of names) {
            const candText = cand.join(" ");
            if (candText === wanted)
                score = Math.max(score, 100);
            else {
                const set = new Set(cand);
                if (tokens.every((t) => set.has(t)))
                    score = Math.max(score, 60 - Math.max(0, cand.length - tokens.length));
            }
        }
        // Exact desktop id (for example from an ambiguity error or list_apps).
        if (entry.id.toLowerCase() === wanted)
            score = Math.max(score, 110);
        // Disambiguating metadata match: target tokens all appear in name/id/
        // executable metadata. This lets "app in browser" choose the right entry.
        if (score < 0) {
            const meta = new Set([...appTokens(entry.name), ...entry.metaTokens]);
            if (tokens.every((t) => meta.has(t)))
                score = 30;
        }
        if (score >= 0)
            matches.push({ entry, score });
    }
    return matches;
}
function resolveDesktopEntry(target) {
    const matches = desktopMatches(target);
    if (matches.length === 0)
        return null;
    const top = Math.max(...matches.map((m) => m.score));
    const best = matches.filter((m) => m.score === top);
    if (best.length > 1) {
        const names = best.map((m) => `${m.entry.name} (${m.entry.id})`).slice(0, 8).join("; ");
        throw new Error(`Ambiguous app ${JSON.stringify(target)} matches multiple installed apps: ${names}. Ask the user which one, or say which app/browser to use.`);
    }
    // Launch through the desktop entry id so GLib expands field codes and sets
    // the startup notification / activation token. Spawning the raw Exec
    // instead makes windows open unfocused in the background on Wayland.
    return { cmd: "gtk-launch", args: [best[0].entry.id] };
}
/** Basenames of executables and argv[0] currently running (Linux /proc). */
let runningCache = null;
// Wrapper/launcher binaries must not mark every app that uses them as running.
const WRAPPER_BINS = new Set([
    "flatpak",
    "snap",
    "env",
    "sh",
    "bash",
    "dash",
    "zsh",
    "python",
    "python3",
    "java",
    "node",
    "npx",
    "xdg-open",
    "gtk-launch",
    "gio",
    "setsid",
    "nohup",
]);
function runningProcessNames() {
    if (process.platform !== "linux")
        return new Set();
    if (runningCache && Date.now() - runningCache.at < 3000)
        return runningCache.names;
    const names = new Set();
    let pids = [];
    try {
        pids = fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n));
    }
    catch {
        return names;
    }
    for (const pid of pids) {
        try {
            const exe = path.basename(fs.readlinkSync(`/proc/${pid}/exe`)).toLowerCase();
            if (exe)
                names.add(exe.replace(/[^a-z0-9]+/g, "-"));
            if (exe)
                names.add(exe);
        }
        catch {
            /* permission or kernel thread */
        }
        try {
            const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
            const argv0 = path.basename(cmdline.split("\u0000")[0] || "").toLowerCase();
            if (argv0)
                names.add(argv0);
        }
        catch {
            /* ignore */
        }
    }
    runningCache = { at: Date.now(), names };
    return names;
}
function desktopEntryRunning(entry, running) {
    const exeBase = path.basename(entry.exec.cmd).toLowerCase();
    const isWrapper = WRAPPER_BINS.has(exeBase);
    if (!isWrapper && running.has(exeBase))
        return true;
    if (isWrapper) {
        // Flatpak/Snap/wrapper entries name the real app in their arguments.
        const idLower = entry.id.toLowerCase();
        const args = entry.exec.args.map((a) => a.toLowerCase());
        if (args.some((a) => a === idLower || a.endsWith("." + idLower) || a.includes(idLower))) {
            const appId = args.find((a) => a.includes(".")) || idLower;
            if (running.has(path.basename(appId)) || [...running].some((n) => n.includes(idLower)))
                return true;
        }
        return false;
    }
    const tokens = new Set(appTokens(`${entry.id} ${entry.name}`));
    for (const name of running) {
        if (name.length < 4 || WRAPPER_BINS.has(name))
            continue;
        const clean = name.replace(/[^a-z0-9]+/g, "-");
        if (tokens.has(name) || tokens.has(clean))
            return true;
    }
    return false;
}
function walkAppFiles(root, filter, maxDepth, out, depth = 0) {
    if (depth > maxDepth || out.length >= 400)
        return;
    let items = [];
    try {
        items = fs.readdirSync(root, { withFileTypes: true });
    }
    catch {
        return;
    }
    for (const item of items) {
        if (out.length >= 400)
            break;
        const full = path.join(root, item.name);
        if (item.isDirectory())
            walkAppFiles(full, filter, maxDepth, out, depth + 1);
        else if (filter(full))
            out.push(full);
    }
}
/** List installed applications (for the live model to disambiguate by environment). */
function listInstalledApps(query = "") {
    const qTokens = appTokens(query);
    if (process.platform === "win32") {
        const files = [];
        const roots = [
            process.env.APPDATA ? path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs") : "",
            process.env.ProgramData ? path.join(process.env.ProgramData, "Microsoft", "Windows", "Start Menu", "Programs") : "",
            path.join(os.homedir(), "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs"),
        ].filter(Boolean);
        for (const root of roots)
            walkAppFiles(root, (f) => /\.(lnk|url)$/i.test(f), 4, files);
        const results = files
            .map((full) => ({ name: path.basename(full).replace(/\.(lnk|url)$/i, ""), id: full, genericName: "Windows shortcut", exec: full }))
            .filter((e) => {
            if (!qTokens.length)
                return true;
            const meta = new Set(appTokens(e.name + " " + e.id));
            return qTokens.every((t) => meta.has(t));
        });
        const seen = new Set();
        return results
            .filter((e) => {
            const key = e.name.toLowerCase();
            if (seen.has(key))
                return false;
            seen.add(key);
            return true;
        })
            .slice(0, 40);
    }
    if (process.platform === "darwin") {
        const files = [];
        for (const root of ["/Applications", path.join(os.homedir(), "Applications")]) {
            let entries = [];
            try {
                entries = fs.readdirSync(root, { withFileTypes: true });
            }
            catch {
                continue;
            }
            for (const e of entries)
                if (/\.app$/i.test(e.name))
                    files.push(path.join(root, e.name));
        }
        return files
            .map((full) => ({ name: path.basename(full, ".app"), id: full, genericName: "macOS application", exec: full }))
            .filter((e) => {
            if (!qTokens.length)
                return true;
            const meta = new Set(appTokens(e.name + " " + e.id));
            return qTokens.every((t) => meta.has(t));
        })
            .slice(0, 40);
    }
    const entries = loadDesktopEntries();
    const filtered = qTokens.length === 0
        ? entries
        : entries.filter((e) => {
            const meta = new Set([...appTokens(e.name), ...appTokens(e.genericName), ...e.metaTokens]);
            return qTokens.every((t) => meta.has(t));
        });
    if (!filtered.length)
        return [];
    const running = runningProcessNames();
    return filtered.slice(0, 40).map((e) => ({
        name: e.name,
        id: e.id,
        genericName: e.genericName,
        exec: [e.exec.cmd, ...e.exec.args].join(" "),
        running: desktopEntryRunning(e, running),
    }));
}
function launchCommand(target) {
    const trimmed = target.trim();
    if (!trimmed)
        throw new Error("launch target is empty");
    const key = trimmed.toLowerCase();
    const isUrl = /^https?:\/\//i.test(trimmed);
    const isDomain = /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(trimmed);
    if (isUrl || isDomain) {
        const url = isUrl ? trimmed : `https://${trimmed}`;
        // Use the desktop's default browser instead of assuming a specific one.
        return { cmd: "xdg-open", args: [url] };
    }
    const installed = resolveDesktopEntry(key);
    if (installed)
        return installed;
    if (/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(trimmed)) {
        return { cmd: "gtk-launch", args: [trimmed] };
    }
    throw new Error(`unsupported launch target ${JSON.stringify(target)}`);
}
class PortalExecutor {
    portal;
    width;
    height;
    clickHoldMs;
    doubleClickGapMs;
    dragSteps;
    moveSteps;
    moveStepMs;
    lastPointer;
    constructor(portal, opts = {}) {
        this.portal = portal;
        this.width = opts.logicalWidth || portal.stream.width || 1920;
        this.height = opts.logicalHeight || portal.stream.height || 1080;
        this.clickHoldMs = opts.clickHoldMs ?? 30;
        this.doubleClickGapMs = opts.doubleClickGapMs ?? 70;
        this.dragSteps = Math.max(2, opts.dragSteps ?? 8);
        this.moveSteps = Math.max(1, opts.moveSteps ?? 9);
        this.moveStepMs = Math.max(1, opts.moveStepMs ?? 14);
        // Start from screen center so the first cursor travel is also visible.
        this.lastPointer = { x: Math.round(this.width / 2), y: Math.round(this.height / 2) };
    }
    /** Move the visible cursor along a short interpolated path. */
    async glideTo(x, y, signal) {
        const from = this.lastPointer;
        const dx = x - from.x;
        const dy = y - from.y;
        const dist = Math.hypot(dx, dy);
        const steps = this.moveSteps <= 1 || dist < 3 ? 1 : Math.min(this.moveSteps, Math.max(2, Math.ceil(dist / 55)));
        for (let i = 1; i <= steps; i += 1) {
            const t = i / steps;
            const px = Math.round(from.x + dx * t);
            const py = Math.round(from.y + dy * t);
            await this.portal.moveAbsolute(px, py);
            this.lastPointer = { x: px, y: py };
            if (i < steps && this.moveStepMs > 0)
                await abortableSleep(this.moveStepMs, signal);
            if (signal?.aborted)
                return false;
        }
        return true;
    }
    /** Map normalized 0..1000 action coordinates to portal logical coordinates. */
    resolve(nx, ny) {
        return {
            x: (clamp(nx, 0, 1000) / 1000) * this.width,
            y: (clamp(ny, 0, 1000) / 1000) * this.height,
        };
    }
    async move(nx, ny, signal) {
        const stop = aborted(signal);
        if (stop)
            return stop;
        try {
            const p = this.resolve(nx, ny);
            if (!(await this.glideTo(p.x, p.y, signal)))
                return { ok: false, error: "aborted" };
            return { ok: true, detail: `move -> ${Math.round(p.x)},${Math.round(p.y)}` };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    }
    async click(nx, ny, button = "left", count = 1, signal) {
        const stop = aborted(signal);
        if (stop)
            return stop;
        const code = BUTTON_CODE[button] ?? BUTTON_CODE.left;
        const p = this.resolve(nx, ny);
        let pressed = false;
        try {
            if (!(await this.glideTo(p.x, p.y, signal)))
                return { ok: false, error: "aborted" };
            await abortableSleep(35, signal);
            if (signal?.aborted)
                return { ok: false, error: "aborted" };
            for (let i = 0; i < Math.max(1, count); i += 1) {
                await this.portal.pointerButton(code, 1);
                pressed = true;
                await abortableSleep(this.clickHoldMs, signal);
                await this.portal.pointerButton(code, 0);
                pressed = false;
                if (i < count - 1)
                    await abortableSleep(this.doubleClickGapMs, signal);
                if (signal?.aborted)
                    return { ok: false, error: "aborted" };
            }
            return { ok: true, detail: `${button} click x${count} -> ${Math.round(p.x)},${Math.round(p.y)}` };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        finally {
            if (pressed) {
                await this.portal.pointerButton(code, 0).catch(() => { });
            }
        }
    }
    async drag(fromX, fromY, toX, toY, signal) {
        const stop = aborted(signal);
        if (stop)
            return stop;
        const a = this.resolve(fromX, fromY);
        const b = this.resolve(toX, toY);
        let pressed = false;
        try {
            if (!(await this.glideTo(a.x, a.y, signal)))
                return { ok: false, error: "aborted" };
            await abortableSleep(30, signal);
            await this.portal.pointerButton(BUTTON_CODE.left, 1);
            pressed = true;
            for (let i = 1; i <= this.dragSteps; i += 1) {
                if (signal?.aborted)
                    return { ok: false, error: "aborted" };
                const t = i / this.dragSteps;
                const px = Math.round(a.x + (b.x - a.x) * t);
                const py = Math.round(a.y + (b.y - a.y) * t);
                await this.portal.moveAbsolute(px, py);
                this.lastPointer = { x: px, y: py };
                await abortableSleep(12, signal);
            }
            await this.portal.pointerButton(BUTTON_CODE.left, 0);
            pressed = false;
            return { ok: true, detail: `drag ${Math.round(a.x)},${Math.round(a.y)} -> ${Math.round(b.x)},${Math.round(b.y)}` };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        finally {
            if (pressed) {
                await this.portal.pointerButton(BUTTON_CODE.left, 0).catch(() => { });
            }
        }
    }
    async scroll(nx, ny, dx, dy, signal) {
        const stop = aborted(signal);
        if (stop)
            return stop;
        try {
            if (nx !== undefined && ny !== undefined) {
                const p = this.resolve(nx, ny);
                if (!(await this.glideTo(p.x, p.y, signal)))
                    return { ok: false, error: "aborted" };
                await abortableSleep(20, signal);
            }
            if (signal?.aborted)
                return { ok: false, error: "aborted" };
            // Schema ticks are roughly wheel clicks; GNOME's discrete axis uses the
            // same sign convention (positive vertical = down, positive horizontal = right).
            // Models sometimes send pixel-like values (e.g. 400). Treat small
            // numbers as wheel ticks and scale big ones down so a "scroll a bit"
            // never becomes hundreds of wheel notches.
            const toTicks = (value) => {
                const n = Math.round(value);
                if (!n)
                    return 0;
                if (Math.abs(n) <= 25)
                    return n;
                return Math.sign(n) * Math.min(30, Math.max(1, Math.round(Math.abs(n) / 40)));
            };
            const vTicks = toTicks(dy);
            const hTicks = toTicks(dx);
            if (vTicks !== 0)
                await this.portal.pointerAxisDiscrete(0, vTicks);
            if (hTicks !== 0)
                await this.portal.pointerAxisDiscrete(1, hTicks);
            return { ok: true, detail: `scroll dx=${hTicks} dy=${vTicks}` };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
    }
    async type(text, signal) {
        return require("./fast-type").typeViaPortal(this.portal, text, signal, keys_1.textToKeysyms);
    }
    async key(keys, signal) {
        const stop = aborted(signal);
        if (stop)
            return stop;
        let pressedMods = [];
        try {
            const chord = (0, keys_1.parseChord)(keys);
            for (const mod of chord.modifiers) {
                if (signal?.aborted)
                    return { ok: false, error: "aborted" };
                await this.portal.keySym(mod, 1);
                pressedMods.push(mod);
            }
            for (const key of chord.keys) {
                if (signal?.aborted)
                    return { ok: false, error: "aborted" };
                await this.portal.keySym(key, 1);
                await this.portal.keySym(key, 0);
            }
            return { ok: true, detail: `key ${chord.label}` };
        }
        catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
        finally {
            for (const mod of pressedMods.reverse()) {
                await this.portal.keySym(mod, 0).catch(() => { });
            }
            pressedMods = [];
        }
    }
    async launch(target) {
        return spawnLaunch(target);
    }
}
exports.PortalExecutor = PortalExecutor;
/** Spawn an app/URL without involving the model or desktop portal. */
async function spawnLaunch(target) {
    try {
        // Linux resolves installed desktop entries; macOS and Windows use their
        // native open/start commands instead of Linux gtk-launch or xdg-open.
        const command = process.platform === "darwin" || process.platform === "win32"
            ? (() => {
                const native = (0, native_1.nativeLaunchCommand)(process.platform, target);
                return { cmd: native.bin, args: native.args };
            })()
            : launchCommand(target);
        const { cmd, args } = command;
        const isLauncher = process.platform === "linux" && (cmd === "gtk-launch" || cmd === "xdg-open");
        await new Promise((resolve, reject) => {
            const child = (0, node_child_process_1.spawn)(cmd, args, { stdio: ["ignore", "ignore", "pipe"], detached: true, env: (0, scrub_1.minimalChildEnv)() });
            let stderr = "";
            child.stderr?.on("data", (chunk) => {
                stderr = (stderr + chunk.toString("utf8")).slice(-300);
            });
            let settled = false;
            const finish = (fn) => {
                if (settled)
                    return;
                settled = true;
                if (timer)
                    clearTimeout(timer);
                fn();
            };
            let timer = null;
            child.once("error", (err) => finish(() => reject(new Error(`could not launch ${cmd}: ${err.message}`))));
            child.once("spawn", () => {
                if (!isLauncher) {
                    child.unref();
                    finish(resolve);
                    return;
                }
                // Launchers (gtk-launch/xdg-open) exit quickly and report failure by
                // exit code; wait briefly so a bad desktop entry is not reported ok.
                timer = setTimeout(() => {
                    child.unref();
                    finish(resolve);
                }, 600);
                timer.unref?.();
            });
            child.once("exit", (code) => {
                if (!isLauncher)
                    return;
                if (code === 0)
                    finish(resolve);
                else
                    finish(() => reject(new Error(`${cmd} exited ${code ?? "?"}${stderr.trim() ? `: ${stderr.trim().slice(0, 160)}` : ""}`)));
            });
        });
        return { ok: true, detail: `launched ${target}` };
    }
    catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}
/**
 * Minimal executor for instant local commands that do not need the desktop
 * portal. It launches apps/URLs directly and rejects everything else.
 */
class LocalLaunchExecutor {
    constructor(match) { this.match = match; }
    async launch(target, signal) {
        const match = this.match;
        if (!match?.app || target !== match.app.name || match.action?.type !== "launch")
            return {ok:false,error:"Only a directly requested installed application can be opened."};
        return require("./desktop-apps").launchApp(match.app, signal, !!match.newTab);
    }
    unsupported(action) {
        return Promise.resolve({ ok: false, error: `${action} needs desktop control` });
    }
    move() {
        return this.unsupported("move");
    }
    click() {
        return this.unsupported("click");
    }
    drag() {
        return this.unsupported("drag");
    }
    scroll() {
        return this.unsupported("scroll");
    }
    type() {
        return this.unsupported("type");
    }
    key() {
        return this.unsupported("key");
    }
}
exports.LocalLaunchExecutor = LocalLaunchExecutor;
/** Dry-run executor: logs every action, never touches the desktop. */
class VirtualExecutor {
    opts;
    actions = [];
    constructor(opts = {}) {
        this.opts = opts;
    }
    async record(action, signal) {
        if (signal?.aborted)
            return { ok: false, error: "aborted" };
        if (this.opts.latencyMs)
            await abortableSleep(this.opts.latencyMs, signal);
        if (signal?.aborted)
            return { ok: false, error: "aborted" };
        this.actions.push(action);
        this.opts.onAction?.(action);
        return { ok: true, detail: `virtual ${action.type}` };
    }
    move(x, y, signal) {
        return this.record({ type: "move", x, y }, signal);
    }
    click(x, y, button = "left", count = 1, signal) {
        return this.record({ type: count > 1 ? "double_click" : button === "right" ? "right_click" : "click", x, y }, signal);
    }
    drag(from_x, from_y, to_x, to_y, signal) {
        return this.record({ type: "drag", from_x, from_y, to_x, to_y }, signal);
    }
    scroll(x, y, dx, dy, signal) {
        return this.record({ type: "scroll", x, y, dx, dy }, signal);
    }
    type(text, signal) {
        return this.record({ type: "type", text }, signal);
    }
    key(keys, signal) {
        return this.record({ type: "key", keys }, signal);
    }
    launch(target) {
        return this.record({ type: "launch", target });
    }
}
exports.VirtualExecutor = VirtualExecutor;
