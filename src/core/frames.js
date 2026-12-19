"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StaticFrameProvider = void 0;
exports.syntheticFrame = syntheticFrame;
/**
 * Synthetic frame providers for virtual runs, UI dry-runs, and tests.
 */
const node_child_process_1 = require("node:child_process");
const scrub_1 = require("./scrub");
const TINY_FALLBACK_JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
function syntheticFrame(width = 1280, height = 800) {
    let jpeg;
    try {
        jpeg = (0, node_child_process_1.execFileSync)("ffmpeg", [
            "-loglevel", "error", "-f", "lavfi", "-i", `color=c=0x10161f:s=${width}x${height}`,
            "-frames:v", "1", "-q:v", "8", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1",
        ], { timeout: 5000, maxBuffer: 8 * 1024 * 1024, env: (0, scrub_1.minimalChildEnv)() });
    }
    catch {
        jpeg = TINY_FALLBACK_JPEG;
    }
    const fallback = jpeg === TINY_FALLBACK_JPEG;
    return {
        id: 0,
        jpeg,
        width: fallback ? 1 : width,
        height: fallback ? 1 : height,
        capturedAt: Date.now(),
        logicalWidth: width,
        logicalHeight: height,
    };
}
/** Repeats one frame, assigning a new id each time the loop asks for a fresh observation. */
class StaticFrameProvider {
    frame;
    constructor(frame) {
        this.frame = frame;
    }
    latest() {
        return this.frame;
    }
    async waitForNext(_afterId, _timeoutMs) {
        this.frame = { ...this.frame, id: this.frame.id + 1, capturedAt: Date.now() };
        return this.frame;
    }
    refresh(frame) {
        this.frame = frame;
    }
}
exports.StaticFrameProvider = StaticFrameProvider;
