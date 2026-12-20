"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GstPipeWireCapture = exports.FrameBus = void 0;
exports.extractJpegs = extractJpegs;
/**
 * Screen capture for the portal PipeWire stream.
 *
 * GStreamer (gst-launch-1.0) connects to the portal's PipeWire node, scales
 * the live desktop to a small JPEG stream, and writes frames to stdout as
 * concatenated JPEGs (SOI..EOI). We parse them into a FrameBus ring buffer.
 *
 * Capture is free-running: the model always reads the latest frame, and the
 * session loop can await the first frame captured *after* an action.
 */
const node_child_process_1 = require("node:child_process");
const scrub_1 = require("../core/scrub");
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
/**
 * Pull complete JPEGs out of an arbitrary byte stream. Returns the unconsumed
 * tail (a partial JPEG). Pure, exported for tests.
 */
function extractJpegs(input, onJpeg) {
    let buf = input;
    for (;;) {
        const start = buf.indexOf(SOI);
        if (start === -1) {
            // Keep a possible trailing 0xFF that may begin the next SOI.
            return buf.length > 0 && buf[buf.length - 1] === 0xff ? buf.subarray(buf.length - 1) : Buffer.alloc(0);
        }
        if (start > 0)
            buf = buf.subarray(start);
        const end = buf.indexOf(EOI, 2);
        if (end === -1)
            return buf;
        onJpeg(Buffer.from(buf.subarray(0, end + 2)));
        buf = buf.subarray(end + 2);
        if (buf.length === 0)
            return buf;
    }
}
class FrameBus {
    retain;
    frames = [];
    nextId = 1;
    waiters = [];
    pushed = 0;
    bytes = 0;
    lastPushAt = 0;
    lastCaptureStartedAt = 0;
    constructor(retain = 3) {
        this.retain = retain;
    }
    push(jpeg, width, height, logical) {
        const now = Date.now();
        const frame = {
            id: this.nextId++,
            jpeg,
            width,
            height,
            capturedAt: now,
            logicalWidth: logical?.width ?? width,
            logicalHeight: logical?.height ?? height,
        };
        this.frames.push(frame);
        if (this.frames.length > this.retain)
            this.frames.shift();
        this.pushed += 1;
        this.bytes += jpeg.length;
        this.lastPushAt = now;
        this.onObservation?.(frame);
        const remaining = [];
        for (const w of this.waiters) {
            if (w.afterId === null || frame.id > w.afterId) {
                clearTimeout(w.timer);
                w.resolve(frame);
            }
            else {
                remaining.push(w);
            }
        }
        this.waiters = remaining;
        return frame;
    }
    latest() {
        return this.frames.length ? this.frames[this.frames.length - 1] : null;
    }
    /** Wait until a frame newer than afterId exists (or null: any frame). */
    waitForNext(afterId, timeoutMs = 10_000, signal) {
        if (signal?.aborted) return Promise.resolve(null);
        const latest = this.latest();
        if (latest && (afterId === null || latest.id > afterId))
            return Promise.resolve(latest);
        return new Promise((resolve) => {
            const finish = (frame) => {
                clearTimeout(waiter.timer);
                signal?.removeEventListener("abort", cancel);
                resolve(frame);
            };
            const cancel = () => {
                this.waiters = this.waiters.filter(w => w !== waiter);
                finish(null);
            };
            const waiter = {afterId, resolve:finish, timer:setTimeout(cancel,timeoutMs)};
            signal?.addEventListener("abort", cancel, {once:true});
            this.waiters.push(waiter);
        });
    }
    /** Wait for the next captured frame strictly after `afterCreatedAt` ms (or any newer than afterId). */
    stats() {
        return {
            frames: this.pushed,
            bytes: this.bytes,
            lastPushAt: this.lastPushAt,
            latestId: this.nextId - 1,
        };
    }
    clear() {
        this.frames = [];
    }
}
exports.FrameBus = FrameBus;
class GstPipeWireCapture {
    opts;
    child = null;
    running = false;
    frames = 0;
    bytes = 0;
    startedAt = 0;
    lastFrameAt = 0;
    stderrTail = "";
    stdbuf = Buffer.alloc(0);
    bus;
    width;
    height;
    fps;
    nodeId;
    constructor(opts) {
        this.opts = opts;
        this.bus = opts.bus;
        this.nodeId = opts.nodeId;
        this.width = opts.width ?? 1280;
        this.height = opts.height ?? 800;
        this.fps = opts.fps ?? 4;
    }
    pipelineArgs() {
        return [
            "-q",
            "pipewiresrc",
            `path=${this.nodeId}`,
            "always-copy=true",
            "keepalive-time=250",
            "!",
            "videoconvert",
            "!",
            "videoscale",
            "!",
            "videorate",
            "!",
            `video/x-raw,width=${this.width},height=${this.height},framerate=${this.fps}/1`,
            "!",
            "jpegenc",
            `quality=${this.opts.jpegQuality ?? 75}`,
            "!",
            "fdsink",
            "fd=1",
        ];
    }
    start() {
        if (this.running)
            return;
        this.running = true;
        this.startedAt = Date.now();
        this.bus.lastCaptureStartedAt = this.startedAt;
        const binary = this.opts.gstBinary ?? "gst-launch-1.0";
        const child = (0, node_child_process_1.spawn)(binary, this.pipelineArgs(), { stdio: ["ignore", "pipe", "pipe"], env: (0, scrub_1.minimalChildEnv)() });
        this.child = child;
        child.stdout?.on("data", (chunk) => {
            const combined = this.stdbuf.length ? Buffer.concat([this.stdbuf, chunk]) : chunk;
            this.stdbuf = extractJpegs(combined, (jpeg) => {
                this.frames += 1;
                this.bytes += jpeg.length;
                this.lastFrameAt = Date.now();
                this.bus.push(jpeg, this.width, this.height, {
                    width: this.opts.logicalWidth ?? this.width,
                    height: this.opts.logicalHeight ?? this.height,
                });
                try {
                    this.opts.onFrame?.(jpeg);
                }
                catch {
                    /* recorder errors must never stop capture */
                }
            });
        });
        child.stderr?.on("data", (chunk) => {
            this.stderrTail = (this.stderrTail + chunk.toString("utf8")).slice(-3000);
            for (const line of chunk.toString("utf8").split(/\r?\n/)) {
                if (line.trim())
                    this.opts.onLog?.(line.trim());
            }
        });
        child.on("error", (err) => {
            this.running = false;
            this.stderrTail = (this.stderrTail + `\nspawn error: ${err.message}`).slice(-3000);
            this.opts.onExit?.(null, this.stderrTail);
        });
        child.on("exit", (code) => {
            this.running = false;
            this.child = null;
            this.opts.onExit?.(code, this.stderrTail);
        });
    }
    stats() {
        const elapsed = Math.max(1, (this.lastFrameAt || this.startedAt) - this.startedAt) / 1000;
        return {
            running: this.running,
            frames: this.frames,
            bytes: this.bytes,
            startedAt: this.startedAt,
            lastFrameAt: this.lastFrameAt,
            fps: this.frames / elapsed,
            stderrTail: this.stderrTail,
        };
    }
    async stop() {
        const child = this.child;
        this.running = false;
        this.child = null;
        if (!child)
            return;
        await new Promise((resolve) => {
            const done = () => {
                clearTimeout(killTimer);
                resolve();
            };
            child.once("exit", done);
            child.kill("SIGTERM");
            const killTimer = setTimeout(() => {
                try {
                    child.kill("SIGKILL");
                }
                catch {
                    /* already gone */
                }
                resolve();
            }, 700);
        });
    }
}
exports.GstPipeWireCapture = GstPipeWireCapture;
