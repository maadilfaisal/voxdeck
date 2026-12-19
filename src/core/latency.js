"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LIVE_IDLE_FRAME_GAP_MS = exports.LIVE_ACTIVE_WINDOW_MS = exports.LIVE_KEYBOARD_WAIT_MS = exports.LIVE_POINTER_WAIT_MS = exports.LIVE_SETTLE_LAUNCH = exports.LIVE_SETTLE_NORMAL = void 0;
exports.liveSettleOptions = liveSettleOptions;
exports.liveLineWaitMs = liveLineWaitMs;
/**
 * Live-path latency budgets and pacing constants.
 *
 * Cloud model round trips dominate end-to-end voice latency; these values
 * reduce the controllable local overhead after an action (screen settle
 * wait), between batched command lines, and in the frame loop. Launch still
 * uses the longer stable window because a newly opened window paints slowly.
 */
exports.LIVE_SETTLE_NORMAL = { minMs: 80, settleMs: 120, timeoutMs: 450 };
exports.LIVE_SETTLE_LAUNCH = { minMs: 150, settleMs: 320, timeoutMs: 2800 };
/** Per-command beat after pointer actions and after keyboard actions. */
exports.LIVE_POINTER_WAIT_MS = 50;
exports.LIVE_KEYBOARD_WAIT_MS = 16;
/** Frames may stream at the provider max fps for this long after an action. */
exports.LIVE_ACTIVE_WINDOW_MS = 8000;
/** Quiet-screen keepalive frame gap while idle. */
exports.LIVE_IDLE_FRAME_GAP_MS = 2000;
function liveSettleOptions(launchesWindow) {
    return launchesWindow ? { ...exports.LIVE_SETTLE_LAUNCH } : { ...exports.LIVE_SETTLE_NORMAL };
}
function liveLineWaitMs(actionType) {
    return actionType === "type" || actionType === "key" || actionType === "launch"
        ? exports.LIVE_KEYBOARD_WAIT_MS
        : exports.LIVE_POINTER_WAIT_MS;
}
