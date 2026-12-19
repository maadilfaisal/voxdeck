"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CHROME_FLAG_WARNING = exports.CHROME_HELPER_UNAVAILABLE_WARNING = exports.CHROME_ACCESSIBILITY_WARNING = void 0;
exports.parseAtspiHits = parseAtspiHits;
exports.parseAtspiMatch = parseAtspiMatch;
exports.parseAtspiApps = parseAtspiApps;
exports.resolveScreenGeometry = resolveScreenGeometry;
exports.shouldUseX11ActiveWindow = shouldUseX11ActiveWindow;
exports.clampAtspiHit = clampAtspiHit;
exports.atspiHitsToGrid = atspiHitsToGrid;
exports.atspiRectToGrid = atspiRectToGrid;
exports.isRawCoordinateClick = isRawCoordinateClick;
exports.pointNearBox = pointNearBox;
exports.decideCoordinateClickReview = decideCoordinateClickReview;
exports.checkPointerTargetsStale = checkPointerTargetsStale;
exports.isChromeProcessName = isChromeProcessName;
exports.evaluateChromeAccessibility = evaluateChromeAccessibility;
exports.detectChromeProcesses = detectChromeProcesses;
exports.buildChromeRelaunchArgs = buildChromeRelaunchArgs;
exports.planChromeAccessibilityRelaunch = planChromeAccessibilityRelaunch;
exports.decideActionReview = decideActionReview;
const frameDiff_1 = require("./frameDiff");
const policy_1 = require("./policy");
function finiteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
}
/** Parse stdout from atspi_find.py into normalized hits, tolerating old output. */
function parseAtspiHits(raw) {
    try {
        const parsed = JSON.parse(String(raw || ""));
        if (!Array.isArray(parsed))
            return [];
        const out = [];
        for (const item of parsed) {
            if (!item || typeof item !== "object")
                continue;
            const h = item;
            if (!finiteNumber(h.x) || !finiteNumber(h.y) || !finiteNumber(h.width) || !finiteNumber(h.height))
                continue;
            out.push({
                name: typeof h.name === "string" ? h.name : "",
                role: typeof h.role === "string" ? h.role : "",
                score: finiteNumber(h.score) ? h.score : 0,
                x: h.x,
                y: h.y,
                width: h.width,
                height: h.height,
                window: typeof h.window === "string" ? h.window : "",
                control: typeof h.control === "string" ? h.control : "",
            });
            // Keep the raw window token visible to callers through atspiHitsToGrid.
            // Sibling-window fallback hits carry their own owning window token.
        }
        return out;
    }
    catch {
        return [];
    }
}
/** Parse --matches JSON {ok, x, y, width, height}. */
function parseAtspiMatch(raw) {
    try {
        const parsed = JSON.parse(String(raw || ""));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return { ok: false, error: "invalid match response" };
        }
        const m = parsed;
        if (m.ok === true) {
            if (!finiteNumber(m.x) ||
                !finiteNumber(m.y) ||
                !finiteNumber(m.width) ||
                !finiteNumber(m.height) ||
                m.width < 1 ||
                m.height < 1) {
                return { ok: false, error: "invalid control bounds" };
            }
            const result = { ok: true, x: m.x, y: m.y, width: m.width, height: m.height };
            if (typeof m.window === "string")
                result.window = m.window;
            if (typeof m.control === "string")
                result.control = m.control;
            if (typeof m.name === "string")
                result.name = m.name;
            return result;
        }
        return { ok: false, error: typeof m.error === "string" && m.error ? m.error : "control not found" };
    }
    catch {
        return { ok: false, error: "unreadable match response" };
    }
}
/** Parse --apps JSON into application descriptors. */
function parseAtspiApps(raw) {
    try {
        const parsed = JSON.parse(String(raw || ""));
        if (!Array.isArray(parsed))
            return [];
        const out = [];
        for (const item of parsed) {
            if (!item || typeof item !== "object")
                continue;
            const a = item;
            out.push({
                name: typeof a.name === "string" ? a.name : "",
                pid: finiteNumber(a.pid) ? a.pid : 0,
                windows: finiteNumber(a.windows) ? a.windows : 0,
                children: finiteNumber(a.children) ? a.children : 0,
                active: a.active === true,
                token: typeof a.token === "string" ? a.token : "",
            });
        }
        return out;
    }
    catch {
        return [];
    }
}
const clampGrid = (v) => Math.max(0, Math.min(1000, Math.round(v * 1000)));
/** Keep zero/negative portal stream offsets instead of falling back to the display origin. */
function resolveScreenGeometry(display, stream) {
    const pick = (value, fallback) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
    return {
        width: pick(stream?.width, display.width),
        height: pick(stream?.height, display.height),
        offsetX: pick(stream?.positionX, display.x),
        offsetY: pick(stream?.positionY, display.y),
    };
}
/**
 * Decide whether X11 _NET_ACTIVE_WINDOW should be consulted. On Wayland or
 * XWayland sessions it can be stale or point at VoxDeck's own XWayland window,
 * so the helper prefers the AT-SPI ACTIVE window role there instead.
 */
function shouldUseX11ActiveWindow(env = process.env) {
    if (env.OPENDIVE_ATSPI_NO_X11 === "1")
        return false;
    if (env.WAYLAND_DISPLAY)
        return false;
    const session = String(env.XDG_SESSION_TYPE || "").trim().toLowerCase();
    if (session === "wayland")
        return false;
    if (session === "x11")
        return Boolean(env.DISPLAY);
    if (session)
        return false;
    return Boolean(env.DISPLAY);
}
function clampAtspiHit(hit, geom) {
    if (geom.width <= 0 || geom.height <= 0)
        return null;
    const x1 = (hit.x - geom.offsetX) / geom.width;
    const y1 = (hit.y - geom.offsetY) / geom.height;
    const x2 = (hit.x - geom.offsetX + hit.width) / geom.width;
    const y2 = (hit.y - geom.offsetY + hit.height) / geom.height;
    const box = [clampGrid(x1), clampGrid(y1), clampGrid(x2), clampGrid(y2)];
    if (box[2] <= box[0] || box[3] <= box[1])
        return null;
    return {
        n: 0,
        name: hit.name,
        role: hit.role,
        click_x: clampGrid((hit.x - geom.offsetX + hit.width / 2) / geom.width),
        click_y: clampGrid((hit.y - geom.offsetY + hit.height / 2) / geom.height),
        box,
        window: hit.window || "",
        control: hit.control || "",
    };
}
/** Convert screen-pixel AT-SPI hits to 0..1000 grid cells with tokens. */
function atspiHitsToGrid(hits, geom) {
    const out = [];
    for (const h of hits) {
        const cell = clampAtspiHit(h, geom);
        if (!cell)
            continue;
        cell.n = out.length + 1;
        out.push(cell);
    }
    return out;
}
/** Convert an AT-SPI screen rectangle (e.g. --matches) into grid coordinates. */
function atspiRectToGrid(rect, geom) {
    return clampAtspiHit({ name: "", role: "", score: 0, x: rect.x, y: rect.y, width: rect.width, height: rect.height }, geom);
}
function isRawCoordinateClick(action) {
    if (action.type !== "click" && action.type !== "double_click" && action.type !== "right_click")
        return false;
    if (action.x == null || action.y == null)
        return false;
    if (action.target)
        return false;
    if (action.window || action.control)
        return false;
    return true;
}
function pointNearBox(x, y, x1, y1, x2, y2, margin = 18) {
    return x >= Math.min(x1, x2) - margin && x <= Math.max(x1, x2) + margin && y >= Math.min(y1, y2) - margin && y <= Math.max(y1, y2) + margin;
}
/**
 * Decide whether an unlabelled coordinate click needs a quick human review.
 * Benign clicks near an accessible control (or when AT-SPI exposes no controls
 * at all, e.g. a canvas-only app) stay frictionless. Risky context always asks.
 */
function decideCoordinateClickReview(action, task, history, gridBoxes, margin = 18) {
    if (!isRawCoordinateClick(action))
        return { review: false, reason: "", question: "" };
    const summary = (0, policy_1.describeAction)(action);
    const risky = (0, policy_1.assessRisk)(action, task, history).risky || (0, policy_1.isRiskyContext)(task, history);
    if (risky) {
        return {
            review: true,
            reason: "risky",
            question: `Review ${summary}: consequential context. Approve?`,
        };
    }
    if (!gridBoxes.length)
        return { review: false, reason: "", question: "" };
    const x = action.x ?? 0;
    const y = action.y ?? 0;
    const near = gridBoxes.some((g) => {
        const b = g.box || [];
        return b.length === 4 && pointNearBox(x, y, b[0], b[1], b[2], b[3], margin);
    });
    if (near)
        return { review: false, reason: "", question: "" };
    return {
        review: true,
        reason: "no-accessible-control",
        question: `Review ${summary}: no accessible control near the target. Approve?`,
    };
}
/**
 * Compare the patch around each coordinate pointer action between the frame
 * the model actually saw and the current frame right before dispatch.
 */
function checkPointerTargetsStale(reference, current, targets, radius = 40) {
    if (!reference || !current || reference.width !== current.width || reference.height !== current.height) {
        return { stale: false };
    }
    for (const t of targets) {
        const diff = (0, frameDiff_1.roiDiff)(reference.data, current.data, current.width, current.height, t.x, t.y, radius);
        if (diff.changed)
            return { stale: true, nx: t.x, ny: t.y, diff };
    }
    return { stale: false };
}
exports.CHROME_ACCESSIBILITY_WARNING = "Chrome is running but does not expose Linux accessibility (AT-SPI). Start Chrome with --force-renderer-accessibility or enable accessibility at chrome://accessibility; VoxDeck will not restart Chrome automatically.";
exports.CHROME_HELPER_UNAVAILABLE_WARNING = "Chrome is running, but the Linux AT-SPI helper could not run, so accessibility could not be verified. Install python3-gi and gir1.2-atspi-2.0, then check Settings again; VoxDeck will not restart Chrome automatically.";
exports.CHROME_FLAG_WARNING = "Chrome is running with --force-renderer-accessibility, but it has not exposed Linux accessibility (AT-SPI) yet. If controls stay missing, use Enable Chrome accessibility in Settings to restart it, or check chrome://accessibility.";
/** True for Chrome/Chromium executable basenames (including truncated comm fallbacks). */
function isChromeProcessName(name) {
    const raw = String(name || "").trim().toLowerCase();
    const base = raw.split(/[\\/]/).pop() || "";
    if (!base)
        return false;
    if (/crashpad/.test(base))
        return false;
    return (base === "chrome" ||
        base === "chromium" ||
        base === "google-chrome" ||
        base === "google-chrome-stable" ||
        base === "chromium-browser" ||
        /^(?:google-)?chrome(?:-[a-z0-9._-]+)?$/.test(base) ||
        /^chromium(?:-[a-z0-9._-]+)?$/.test(base));
}
/**
 * Decide whether running Chrome is accessible through AT-SPI. A window node is
 * not enough: Chrome must expose at least one accessible child/control. When
 * the helper itself is unavailable, report that instead of blaming Chrome.
 */
function evaluateChromeAccessibility(chromeRunning, apps, now = Date.now(), helperAvailable = true, forceRendererAccessibility = false) {
    if (!chromeRunning) {
        return {
            running: false,
            exposed: true,
            forceRendererAccessibility: false,
            helperAvailable: true,
            warning: "",
            checkedAt: now,
        };
    }
    if (!helperAvailable) {
        return {
            running: true,
            exposed: false,
            forceRendererAccessibility,
            helperAvailable: false,
            warning: exports.CHROME_HELPER_UNAVAILABLE_WARNING,
            checkedAt: now,
        };
    }
    const exposed = apps.some((a) => /chrom(e|ium)/i.test(a.name || "") && a.windows > 0 && (a.children ?? 0) > 0);
    return {
        running: true,
        exposed,
        forceRendererAccessibility,
        helperAvailable: true,
        warning: exposed ? "" : forceRendererAccessibility ? exports.CHROME_FLAG_WARNING : exports.CHROME_ACCESSIBILITY_WARNING,
        checkedAt: now,
    };
}
function chromeBaseName(value) {
    const raw = String(value || "").trim();
    return raw.split(/[\\/]/).pop() || "";
}
function optionArgs(args, name) {
    const out = [];
    for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        if (arg === name) {
            if (i + 1 < args.length) {
                out.push(arg, args[i + 1]);
                i += 1;
            }
        }
        else if (arg.startsWith(name + "=")) {
            out.push(arg);
        }
    }
    return out;
}
/**
 * Extract Chrome/Chromium browser process records from /proc-like entries.
 * Renderer, GPU, crashpad and other helper processes are ignored.
 */
function detectChromeProcesses(records) {
    const out = [];
    for (const record of records) {
        if (!record || !Number.isFinite(record.pid))
            continue;
        const argv = Array.isArray(record.argv)
            ? record.argv.map((x) => String(x || ""))
            : String(record.argv || "")
                .split(/\0|\s+/)
                .filter(Boolean);
        const exeName = chromeBaseName(record.exe || "");
        const arg0 = argv[0] || "";
        const arg0Name = chromeBaseName(arg0);
        const exeIsChrome = Boolean(exeName && isChromeProcessName(exeName));
        const arg0IsChrome = Boolean(arg0Name && isChromeProcessName(arg0Name));
        if (!exeIsChrome && !arg0IsChrome)
            continue;
        const args = argv.slice(1);
        const typeArg = args.find((arg) => arg.startsWith("--type="));
        if (typeArg && typeArg.slice("--type=".length).toLowerCase() !== "browser")
            continue;
        const binary = exeIsChrome ? String(record.exe) : arg0;
        if (!binary)
            continue;
        const forceRendererAccessibility = args.some((arg) => arg === "--force-renderer-accessibility" || arg.startsWith("--force-renderer-accessibility="));
        out.push({
            pid: Math.round(record.pid),
            binary,
            args,
            forceRendererAccessibility,
            userDataDirArgs: optionArgs(args, "--user-data-dir"),
            profileArgs: optionArgs(args, "--profile-directory"),
        });
    }
    return out;
}
/** Preserve user-data-dir/profile arguments and add accessibility + restore flags. */
function buildChromeRelaunchArgs(args) {
    const source = Array.isArray(args) ? args.map(String) : [];
    // Only profile-related options are preserved; other runtime flags (remote
    // debugging ports, temporary modes) are intentionally not carried over.
    const out = [...optionArgs(source, "--user-data-dir"), ...optionArgs(source, "--profile-directory")];
    out.push("--force-renderer-accessibility", "--restore-last-session");
    return out;
}
/** Decide whether the explicit Settings button should restart Chrome. */
function planChromeAccessibilityRelaunch(processes, currentlyExposed) {
    if (!processes.length) {
        return { needed: false, reason: "not-running", message: "Chrome is not running." };
    }
    if (currentlyExposed) {
        return { needed: false, reason: "already-exposed", message: "Chrome already exposes accessibility." };
    }
    const main = processes[0];
    return { needed: true, pid: main.pid, binary: main.binary, args: buildChromeRelaunchArgs(main.args) };
}
/**
 * Shared confirmation/review decision used by live, delegate, and legacy
 * session paths. Risky actions always use the deterministic policy question;
 * otherwise unlabelled coordinate clicks get the accessible-control review.
 */
function decideActionReview(action, task, history, gridBoxes, margin = 18) {
    if ((0, policy_1.requiresConfirmation)(action, task, history)) {
        return {
            review: true,
            risky: true,
            reason: "risky",
            question: (0, policy_1.confirmationQuestion)(action, task, history),
        };
    }
    if (!isRawCoordinateClick(action)) {
        return { review: false, risky: false, reason: "", question: "" };
    }
    const decision = decideCoordinateClickReview(action, task, history, gridBoxes, margin);
    return { review: decision.review, risky: false, reason: decision.reason, question: decision.question };
}
