"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LiveAudioGate = exports.VoiceRecorder = exports.ContinuousVoiceListener = exports.RawMicStream = exports.VoiceActivityCollector = exports.VoiceError = void 0;
exports.abortError = abortError;
exports.encodeWav = encodeWav;
exports.rms16le = rms16le;
exports.clippingRatio = clippingRatio;
/**
 * Microphone capture + voice activity detection using ffmpeg (PulseAudio /
 * PipeWire) and pure TypeScript PCM analysis. No native modules, no Python.
 */
const node_child_process_1 = require("node:child_process");
const scrub_1 = require("../core/scrub");
class VoiceError extends Error {
    code;
    constructor(message, code) {
        super(message);
        this.name = "VoiceError";
        this.code = code;
    }
}
exports.VoiceError = VoiceError;
function abortError(reason) {
    const err = new Error(reason instanceof Error ? reason.message : "voice capture aborted");
    err.name = "AbortError";
    return err;
}
/** Build a PCM16 little-endian WAV file from raw mono PCM bytes. */
function encodeWav(pcm, sampleRate = 16000, channels = 1) {
    const bitsPerSample = 16;
    const blockAlign = channels * (bitsPerSample / 8);
    const byteRate = sampleRate * blockAlign;
    const header = Buffer.alloc(44);
    header.write("RIFF", 0, "ascii");
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write("WAVE", 8, "ascii");
    header.write("fmt ", 12, "ascii");
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); // PCM
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write("data", 36, "ascii");
    header.writeUInt32LE(pcm.length, 40);
    return Buffer.concat([header, pcm]);
}
/** Root-mean-square amplitude of mono PCM16 samples starting at a byte offset. */
function rms16le(pcm, byteOffset = 0, sampleCount) {
    const available = Math.floor((pcm.length - byteOffset) / 2);
    const count = Math.max(0, Math.min(sampleCount ?? available, available));
    if (count === 0)
        return 0;
    let sum = 0;
    for (let i = 0; i < count; i += 1) {
        const v = pcm.readInt16LE(byteOffset + i * 2);
        sum += v * v;
    }
    return Math.sqrt(sum / count);
}
// Reuse a padded endpoint only for silence or stationary broadband hiss.
// Require the pre-speech baseline, stable energy and noise-like zero crossings
// in every 10 ms block. A soft voiced ending must trigger a full decode.
function quietTailFrame(frame, threshold, floor) {
    const level = rms16le(frame);
    if (level < Math.min(90, threshold / 2)) return true;
    if (floor < 90 || floor > 350 || level < floor * .7 || level > floor * 1.32)
        return false;
    let crossings = 0;
    for (let i = 2; i < frame.length; i += 2)
        crossings += (frame.readInt16LE(i) < 0) !== (frame.readInt16LE(i - 2) < 0);
    const rate = crossings / (frame.length / 2 - 1);
    return rate >= .34 && rate <= .66;
}
function quietTail(tail, collector) {
    for (let i = 0; i < tail.length; i += 320)
        if (!quietTailFrame(tail.subarray(i, i + 320), collector.threshold, collector.noiseFloor))
            return false;
    return true;
}
/** Fraction of samples pinned at the int16 rails (clipping/distortion). */
function clippingRatio(pcm) {
    const samples = Math.floor(pcm.length / 2);
    if (samples <= 0)
        return 0;
    let clipped = 0;
    for (let i = 0; i < samples; i += 1) {
        if (Math.abs(pcm.readInt16LE(i * 2)) >= 32760)
            clipped += 1;
    }
    return clipped / samples;
}
/**
 * Pure PCM voice activity collector. Feed it raw 16 kHz mono PCM16 chunks; it
 * returns events and, once speech ends, the collected utterance PCM including
 * a short pre-roll and trailing silence.
 */
class VoiceActivityCollector {
    sampleRate;
    frameSamples;
    frameBytes;
    preRollFrames;
    silenceSamplesLimit;
    maxSamples;
    startSamples;
    threshold;
    loudNeeded;
    remainder = Buffer.alloc(0);
    preRoll = [];
    collected = [];
    allFrames = [];
    noiseFloor = 0;
    speaking = false;
    loudRun = 0;
    silentSamples = 0;
    totalSamples = 0;
    stopped = false;
    stopReason;
    speechStarted = false;
    recentRms = [];
    resumes = 0;
    constructor(opts = {}) {
        this.sampleRate = opts.sampleRate ?? 16000;
        const frameMs = opts.frameMs ?? 30;
        this.frameSamples = Math.round((this.sampleRate * frameMs) / 1000);
        this.frameBytes = this.frameSamples * 2;
        // -45 dBFS (RMS ~185 on int16) like Freefall's EnergyVAD, so quiet speech
        // still reaches the model; the adaptive noise floor raises it when needed.
        this.threshold = opts.speechThreshold ?? 185;
        this.isDictating = opts.isDictating;
        this.quietStart = opts.speechThreshold == null && opts.overlapLocalFinal;
        this.loudNeeded = Math.max(1, opts.speechFramesNeeded ?? 3);
        this.silenceSamplesLimit = Math.round(((opts.silenceMs ?? 400) * this.sampleRate) / 1000);
        this.maxSamples = Math.round(((opts.maxMs ?? 15000) * this.sampleRate) / 1000);
        this.startSamples = Math.round(((opts.startTimeoutMs ?? 8000) * this.sampleRate) / 1000);
        this.preRollFrames = Math.max(0, Math.ceil((opts.preRollMs ?? 200) / frameMs));
    }
    push(chunk) {
        const event = { speechStarted: false, done: false };
        if (this.stopped) {
            event.done = true;
            event.reason = this.stopReason;
            return event;
        }
        const data = this.remainder.length > 0 ? Buffer.concat([this.remainder, chunk]) : chunk;
        let offset = 0;
        while (offset + this.frameBytes <= data.length && !this.stopped) {
            const frame = Buffer.from(data.subarray(offset, offset + this.frameBytes));
            offset += this.frameBytes;
            const ev = this.processFrame(frame, event);
            if (ev.done)
                break;
        }
        this.remainder = Buffer.from(data.subarray(offset));
        return event;
    }
    processFrame(frame, event) {
        this.totalSamples += this.frameSamples;
        this.allFrames.push(frame);
        const rms = rms16le(frame);
        // Adaptive noise floor from the quiet part of the last ~750 ms. It handles
        // both a quiet mic and a loud/noisy capture path without touching the
        // user's system volume. Frozen while speaking so silence detection works.
        if (!this.speaking) {
            this.recentRms.push(rms);
            if (this.recentRms.length > 25)
                this.recentRms.shift();
            if (this.recentRms.length >= 5) {
                const sorted = [...this.recentRms].sort((a, b) => a - b);
                this.noiseFloor = sorted[Math.floor(sorted.length * 0.2)];
            }
        }
        // In an established quiet room, let a soft initial syllable start
        // capture. Keep the normal endpoint threshold once speech is active.
        const softStart = this.quietStart && !this.speaking &&
            this.recentRms.length >= 8 && this.noiseFloor < 40;
        const effectiveThreshold = Math.max(softStart ? 125 : this.threshold, this.noiseFloor * 1.7);
        const loud = rms >= effectiveThreshold;
        if (!this.speaking) {
            this.preRoll.push(frame);
            if (this.preRoll.length > this.preRollFrames)
                this.preRoll.shift();
            this.loudRun = loud ? this.loudRun + 1 : 0;
            if (this.loudRun >= this.loudNeeded) {
                // Sample the mode at onset, not collector creation. The previous
                // "start dictation" can still be decoding when we reset.
                this.dictation = !!this.isDictating?.();
                if (this.dictation)
                    this.silenceSamplesLimit = Math.min(this.silenceSamplesLimit, Math.round(.33 * this.sampleRate));
                this.speaking = true;
                this.speechStarted = true;
                event.speechStarted = true;
                this.collected = [...this.preRoll];
                this.preRoll = [];
                this.silentSamples = 0;
            }
            else if (this.totalSamples >= this.startSamples) {
                this.stopped = true;
                this.stopReason = "no-speech";
                event.done = true;
                event.reason = "no-speech";
                return event;
            }
        }
        else {
            this.collected.push(frame);
            if (loud) {
                if (this.silentSamples > 0)
                    this.resumes += 1;
                this.silentSamples = 0;
            }
            else {
                this.silentSamples += this.frameSamples;
            }
            const extraPause = !this.dictation && this.collected.length * this.frameSamples > this.sampleRate * 2.6
                && this.silenceSamplesLimit <= this.sampleRate * 0.7 ? 0.15 * this.sampleRate : 0;
            if (this.silentSamples >= this.silenceSamplesLimit + extraPause) {
                this.stopped = true;
                this.stopReason = "silence";
                event.done = true;
                event.reason = "silence";
                return event;
            }
        }
        if (this.totalSamples >= this.maxSamples) {
            this.stopped = true;
            this.stopReason = this.speaking ? "max-duration" : "no-speech";
            event.done = true;
            event.reason = this.stopReason;
        }
        return event;
    }
    get isSpeaking() {
        return this.speaking;
    }
    get speechDetected() {
        return this.speechStarted;
    }
    get done() {
        return this.stopped;
    }
    get reason() {
        return this.stopReason;
    }
    /** How many times speech resumed after a pause in the current utterance. */
    get speechResumes() {
        return this.resumes;
    }
    /** Trailing silence duration in the current utterance, in milliseconds. */
    get trailingSilenceMs() {
        return (this.silentSamples / this.sampleRate) * 1000;
    }
    /** Duration of the collected utterance PCM so far, in milliseconds. */
    get utteranceMs() {
        return (this.collected.length * this.frameSamples * 1000) / this.sampleRate;
    }
    /** Collected utterance PCM (empty until speech starts). */
    pcm() {
        if (!this.speaking)
            return Buffer.alloc(0);
        return Buffer.concat(this.collected);
    }
    /** Every frame received so far, including ambient audio before speech. */
    allPcm() {
        return Buffer.concat(this.allFrames);
    }
    /**
     * Unconsumed bytes after a stop event in the middle of a chunk. A continuous
     * listener hands these to the next collector so no audio is dropped.
     */
    drainRemainder() {
        const rest = this.remainder;
        this.remainder = Buffer.alloc(0);
        return rest;
    }
}
exports.VoiceActivityCollector = VoiceActivityCollector;
/** Continuous raw PCM16 mono 16 kHz mic stream for realtime live sessions. */
class RawMicStream {
    opts;
    child = null;
    stopped = false;
    stderrTail = "";
    constructor(opts) {
        this.opts = opts;
    }
    start() {
        if (this.stopped)
            return;
        const input = this.opts.input ?? process.env.OPENDIVE_AUDIO_INPUT ?? "default";
        const inputFormat = this.opts.inputFormat ?? process.env.OPENDIVE_AUDIO_FORMAT ?? "pulse";
        const binary = this.opts.ffmpegBinary ?? process.env.OPENDIVE_FFMPEG ?? "ffmpeg";
        const args = ["-hide_banner", "-loglevel", "error", "-f", inputFormat, "-i", input, "-ac", "1", "-ar", "16000", "-f", "s16le", "-acodec", "pcm_s16le", "pipe:1"];
        let child;
        try {
            child = (0, node_child_process_1.spawn)(binary, args, { stdio: ["ignore", "pipe", "pipe"], env: (0, scrub_1.minimalChildEnv)() });
        }
        catch (err) {
            this.stopped = true;
            this.opts.onFatal?.(new VoiceError(`could not start microphone stream: ${err instanceof Error ? err.message : String(err)}`, "spawn"));
            return;
        }
        this.child = child;
        child.stdout?.on("data", (chunk) => {
            if (!this.stopped)
                this.opts.onPcm(chunk);
        });
        child.stderr?.on("data", (chunk) => {
            this.stderrTail = (this.stderrTail + chunk.toString("utf8")).slice(-600);
        });
        child.on("error", (err) => {
            if (this.stopped)
                return;
            this.stopped = true;
            this.child = null;
            this.opts.onFatal?.(new VoiceError(`microphone stream failed: ${err.message}`, "spawn"));
        });
        child.on("exit", (code) => {
            if (this.stopped)
                return;
            this.stopped = true;
            this.child = null;
            const detail = this.stderrTail.trim().slice(0, 200);
            this.opts.onFatal?.(new VoiceError(`microphone stream stopped (ffmpeg exit ${code ?? "?"})${detail ? `: ${detail}` : ""}`, "capture"));
        });
    }
    stop() {
        this.stopped = true;
        const child = this.child;
        this.child = null;
        if (!child)
            return;
        try {
            child.stdout?.removeAllListeners();
            child.stderr?.removeAllListeners();
            child.removeAllListeners();
            if (child.exitCode === null && !child.killed)
                child.kill("SIGTERM");
        }
        catch {
            /* ignore */
        }
    }
}
exports.RawMicStream = RawMicStream;
/**
 * Always-on microphone capture. Keeps a single ffmpeg stream open and feeds it
 * to a rolling VAD collector, emitting one WAV per utterance and immediately
 * listening again. This is the default voice path in the Electron app.
 */
class ContinuousVoiceListener {
    opts;
    sampleRate;
    collector;
    child = null;
    stopped = false;
    stderrTail = "";
    lastClipNotify = 0;
    earlyAttempts = 0;
    earlyCurrent = null;
    constructor(opts) {
        this.opts = opts;
        this.sampleRate = opts.sampleRate ?? 16000;
        this.collector = this.makeCollector();
    }
    /** Start the next early attempt while quiet, or discard it if speech resumed. */
    maybePartial() {
        const c=this.collector, o=this.opts;
        const preview = o.previewTranscribe || o.earlyTranscribe;
        if (!o.onPartial || !preview || !c.isSpeaking || c.done || this.previewBusy ||
            c.trailingSilenceMs>60 || c.utteranceMs<480 ||
            (this.lastPreview||0)+Math.max(c.dictation ? 190 : 300, Math.min(450, c.utteranceMs*0.08))>Date.now()) return;
        this.previewBusy=true;
        this.lastPreview=Date.now();
        const wav=encodeWav(c.pcm(),this.sampleRate,1);
        preview(wav,{}).then(res=>{
            if(!this.stopped && c===this.collector && res?.text) o.onPartial(res.text, res.model);
        }).catch(()=>{}).finally(()=>{this.previewBusy=false;});
    }
    maybeStartEarlyTranscription() {
        const o = this.opts;
        if (!o.earlyTranscribe)
            return;
        const collector = this.collector;
        if (!collector.isSpeaking || collector.done || !collector.speechDetected)
            return;
        if (this.earlyCurrent && collector.speechResumes !== this.earlyCurrent.resumeCountAtStart) {
            this.discardEarly();
        }
        if (this.earlyCurrent || this.earlyAttempts >= (collector.dictation ? 4 : 2))
            return;
        const silenceMs = o.silenceMs ?? 400;
        const leadMs = Math.max(0, o.earlyTranscribeLeadMs ?? 140);
        const frameMs = (collector.frameSamples * 1000) / this.sampleRate;
        // About six quiet blocks or 140 ms before the silence stop, whichever is earlier.
        const triggerMs = o.overlapLocalFinal ? (collector.dictation ? 120 : 240) : Math.max(frameMs, Math.min(silenceMs - leadMs, frameMs * 6));
        if (collector.trailingSilenceMs < triggerMs)
            return;
        if (collector.utteranceMs > (o.earlyTranscribeMaxMs ?? 10500))
            return;
        // Decode concurrently with the endpoint timer. Fill only the expected
        // silence, then verify the real tail before returning this result.
        const pcm = collector.pcm();
        let pad = 0;
        if (o.overlapLocalFinal) {
            const base = collector.silenceSamplesLimit;
            const projected = pcm.length / 2 - collector.silentSamples + base;
            const extra = !collector.dictation && projected > this.sampleRate * 2.6 && base <= this.sampleRate * .7 ? .15 * this.sampleRate : 0;
            pad = Math.max(0, Math.ceil((base + extra - collector.silentSamples) / collector.frameSamples) * collector.frameBytes);
        }
        const filler = Buffer.alloc(pad);
        // Avoid an abrupt cut to digital silence on a noisy microphone.
        // Repeat only verified background, never a voiced or tonal ending.
        if (pad && collector.noiseFloor >= 90) {
            const background = pcm.subarray(-collector.frameBytes * 4);
            if (quietTail(background, collector)) filler.fill(background);
        }
        const wav = encodeWav(pad ? Buffer.concat([pcm, filler]) : pcm, this.sampleRate, 1);
        const controller = new AbortController();
        const resumeCountAtStart = collector.speechResumes;
        this.earlyAttempts += 1;
        const transcribe = o.earlyTranscribe;
        const promise = Promise.resolve()
            .then(() => transcribe(wav, { signal: controller.signal }))
            .then((res) => {
            if (controller.signal.aborted)
                return null;
            return { text: String(res?.text ?? ""), latencyMs: res?.latencyMs, model: res?.model, dictation: res?.dictation, review: res?.review === true };
        })
            .catch(() => null);
        this.earlyCurrent = { controller, promise, resumeCountAtStart, pcmBytes:pcm.length, pad };
    }
    discardEarly() {
        const current = this.earlyCurrent;
        this.earlyCurrent = null;
        if (!current)
            return;
        try {
            current.controller.abort();
        }
        catch {
            /* ignore */
        }
    }
    earlyForUtteranceEnd() {
        const current = this.earlyCurrent;
        if (!current)
            return undefined;
        if (this.collector.speechResumes !== current.resumeCountAtStart) {
            this.discardEarly();
            return undefined;
        }
        if (this.opts.overlapLocalFinal) {
            const c = this.collector;
            const tail = c.pcm().subarray(current.pcmBytes);
            let valid = c.reason === "silence" && tail.length === current.pad;
            // A low-level final consonant may be below the endpoint threshold.
            if (!valid || !quietTail(tail, c)) {
                this.discardEarly();
                return undefined;
            }
        }
        // Detach without aborting: the handler may await the in-flight transcript.
        this.earlyCurrent = null;
        return current.promise;
    }
    resetEarly() {
        this.discardEarly();
        this.earlyAttempts = 0;
    }
    makeCollector() {
        return new VoiceActivityCollector({ ...this.opts, sampleRate: this.sampleRate });
    }
    get running() {
        return this.child !== null && !this.stopped;
    }
    start() {
        if (this.stopped)
            return;
        const o = this.opts;
        const input = o.input ?? process.env.OPENDIVE_AUDIO_INPUT ?? "default";
        const inputFormat = o.inputFormat ?? process.env.OPENDIVE_AUDIO_FORMAT ?? "pulse";
        const nativeInput = input === "system" || input === "default" || input === "builtin";
        const target = input === "system" ? "" : process.env.OPENDIVE_PREFERRED_MIC || "";
        const usePipeWire = process.platform === "linux" && nativeInput &&
            inputFormat === "pulse" && process.env.OPENDIVE_VOICE_ASR_PROVIDER === "moonshine" &&
            require("node:fs").existsSync("/usr/bin/pw-record") && require("node:fs").existsSync("/usr/bin/stdbuf");
        const binary = usePipeWire ? "/usr/bin/stdbuf" : o.ffmpegBinary ?? process.env.OPENDIVE_FFMPEG ?? "ffmpeg";
        const args = usePipeWire ? [
            "-o0", "/usr/bin/pw-record", "--rate="+this.sampleRate, "--channels=1", "--format=s16",
            "--latency=30ms",
            ...(target ? ["--target="+target] : []),
            "-P", '{ application.name = "VoxDeck" node.name = "VoxDeck" }', "-"
        ] : [
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            inputFormat,
            "-i",
            input,
            "-ac",
            "1",
            "-ar",
            String(this.sampleRate),
            "-f",
            "s16le",
            "-acodec",
            "pcm_s16le",
            "pipe:1",
        ];
        let child;
        try {
            const spawnFn = o.spawnProcess ?? node_child_process_1.spawn;
            child = spawnFn(binary, args, { stdio: ["ignore", "pipe", "pipe"], env: (0, scrub_1.minimalChildEnv)() });
        }
        catch (err) {
            this.stopped = true;
            o.onFatal?.(new VoiceError(`could not start microphone capture: ${err instanceof Error ? err.message : String(err)}`, "spawn"));
            return;
        }
        this.child = child;
        child.stdout?.on("data", (chunk) => {
            if (this.stopped)
                return;
            const ratio = clippingRatio(chunk);
            if (ratio > 0.2) {
                const now = Date.now();
                if (now - this.lastClipNotify > 5000) {
                    this.lastClipNotify = now;
                    this.opts.onClipping?.(ratio);
                }
            }
            let pending = chunk;
            while (pending.length > 0 && !this.stopped) {
                const ev = this.collector.push(pending);
                if (ev.speechStarted)
                    this.opts.onSpeech?.();
                if (!ev.done) {
                    this.maybePartial();
                    this.maybeStartEarlyTranscription();
                    break;
                }
                const hadSpeech = this.collector.speechDetected;
                const pcm = this.collector.pcm();
                const early = hadSpeech ? this.earlyForUtteranceEnd() : undefined;
                this.resetEarly();
                pending = this.collector.drainRemainder();
                this.collector = this.makeCollector();
                if (hadSpeech) {
                    this.opts.onUtterance(encodeWav(pcm, this.sampleRate, 1), early);
                }
            }
        });
        child.stderr?.on("data", (chunk) => {
            this.stderrTail = (this.stderrTail + chunk.toString("utf8")).slice(-1200);
        });
        child.on("error", (err) => {
            if (this.stopped)
                return;
            this.stopped = true;
            this.child = null;
            o.onFatal?.(new VoiceError(`microphone capture failed: ${err.message}`, "spawn"));
        });
        child.on("exit", (code) => {
            if (this.stopped)
                return;
            this.stopped = true;
            this.child = null;
            const detail = this.stderrTail.trim().slice(0, 300);
            o.onFatal?.(new VoiceError(`microphone capture stopped (ffmpeg exit ${code ?? "?"})${detail ? `: ${detail}` : ""}`, "capture"));
        });
    }
    stop() {
        this.stopped = true;
        this.resetEarly();
        const child = this.child;
        this.child = null;
        if (!child)
            return;
        try {
            child.stdout?.removeAllListeners();
            child.stderr?.removeAllListeners();
            child.removeAllListeners();
            if (child.exitCode === null && !child.killed)
                child.kill("SIGTERM");
        }
        catch {
            /* ignore */
        }
        const killTimer = setTimeout(() => {
            try {
                if (child.exitCode === null)
                    child.kill("SIGKILL");
            }
            catch {
                /* ignore */
            }
        }, 500);
        killTimer.unref?.();
    }
}
exports.ContinuousVoiceListener = ContinuousVoiceListener;
/**
 * Spawns ffmpeg to capture mono 16 kHz PCM from the mic, applies VAD, and
 * resolves with a WAV clip once the utterance ends or the limit is reached.
 */
class VoiceRecorder {
    options;
    constructor(options = {}) {
        this.options = options;
    }
    record(opts = {}) {
        const o = this.options;
        const sampleRate = o.sampleRate ?? 16000;
        const input = o.input ?? process.env.OPENDIVE_AUDIO_INPUT ?? "default";
        const inputFormat = o.inputFormat ?? process.env.OPENDIVE_AUDIO_FORMAT ?? "pulse";
        const binary = o.ffmpegBinary ?? process.env.OPENDIVE_FFMPEG ?? "ffmpeg";
        const maxMs = o.maxMs ?? 15000;
        const startTimeoutMs = o.startTimeoutMs ?? 8000;
        const wallTimeoutMs = startTimeoutMs + maxMs + 6000;
        // One-shot capture uses the same VAD/stop defaults as the continuous listener.
        if (opts.signal?.aborted)
            return Promise.reject(abortError(opts.signal.reason));
        return new Promise((resolve, reject) => {
            const collector = new VoiceActivityCollector({ ...o, sampleRate });
            const args = [
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                inputFormat,
                "-i",
                input,
                "-ac",
                "1",
                "-ar",
                String(sampleRate),
                "-f",
                "s16le",
                "-acodec",
                "pcm_s16le",
                "pipe:1",
            ];
            let child;
            try {
                child = (0, node_child_process_1.spawn)(binary, args, { stdio: ["ignore", "pipe", "pipe"], env: (0, scrub_1.minimalChildEnv)() });
            }
            catch (err) {
                reject(new VoiceError(`could not start microphone capture: ${err instanceof Error ? err.message : String(err)}`, "spawn"));
                return;
            }
            let settled = false;
            let stderrTail = "";
            let wallTimer;
            const cleanup = () => {
                if (wallTimer)
                    clearTimeout(wallTimer);
                opts.signal?.removeEventListener("abort", onAbort);
                try {
                    child.stdout?.removeAllListeners();
                    child.stderr?.removeAllListeners();
                    child.removeAllListeners();
                }
                catch {
                    /* ignore */
                }
                try {
                    if (child.exitCode === null && !child.killed)
                        child.kill("SIGTERM");
                }
                catch {
                    /* ignore */
                }
                const killTimer = setTimeout(() => {
                    try {
                        if (child.exitCode === null)
                            child.kill("SIGKILL");
                    }
                    catch {
                        /* ignore */
                    }
                }, 500);
                killTimer.unref?.();
            };
            const fail = (err) => {
                if (settled)
                    return;
                settled = true;
                cleanup();
                reject(err);
            };
            const succeed = (wav) => {
                if (settled)
                    return;
                settled = true;
                opts.onState?.("processing");
                cleanup();
                resolve(wav);
            };
            const onAbort = () => fail(abortError(opts.signal?.reason));
            opts.signal?.addEventListener("abort", onAbort, { once: true });
            opts.onState?.("listening");
            child.stdout?.on("data", (chunk) => {
                if (settled)
                    return;
                const ev = collector.push(chunk);
                if (ev.speechStarted)
                    opts.onState?.("speech");
                if (ev.done) {
                    if (!collector.speechDetected) {
                        // Do not throw the audio away when the VAD misses quiet speech.
                        // Send what was captured to ASR; it can still transcribe, and it
                        // returns EMPTY for pure noise or silence.
                        const fallback = collector.allPcm();
                        if (fallback.length === 0) {
                            fail(new VoiceError("I did not hear any speech. Tap the mic and try again.", "no-speech"));
                        }
                        else {
                            succeed(encodeWav(fallback, sampleRate, 1));
                        }
                    }
                    else {
                        succeed(encodeWav(collector.pcm(), sampleRate, 1));
                    }
                }
            });
            child.stderr?.on("data", (chunk) => {
                stderrTail = (stderrTail + chunk.toString("utf8")).slice(-1200);
            });
            child.on("error", (err) => {
                fail(new VoiceError(`microphone capture failed: ${err.message}`, "spawn"));
            });
            child.on("exit", (code) => {
                if (!settled) {
                    const detail = stderrTail.trim().slice(0, 300);
                    fail(new VoiceError(`microphone capture stopped (ffmpeg exit ${code ?? "?"})${detail ? `: ${detail}` : ""}`, "capture"));
                }
            });
            wallTimer = setTimeout(() => {
                fail(new VoiceError("microphone capture timed out", "timeout"));
            }, wallTimeoutMs);
        });
    }
}
exports.VoiceRecorder = VoiceRecorder;
/**
 * Streaming speech gate for realtime sessions. Feed it continuous 16 kHz mono
 * PCM16; it returns only the frames around speech (pre-roll, speech, and a
 * short trailing silence) and drops idle or steady background audio instead of
 * streaming it to the model. An adaptive noise floor raises the threshold when
 * music or a video is playing nearby, so constant sound stays gated.
 */
class LiveAudioGate {
    sampleRate;
    frameBytes;
    preRollFrames;
    openFrames;
    warmupFrames;
    closeSilenceFrames;
    threshold;
    recentRms = [];
    preRoll = [];
    remainder = Buffer.alloc(0);
    gateOpen = false;
    loudRun = 0;
    silentFrames = 0;
    noiseFloor = 0;
    effectiveThreshold = 650;
    totalFrames = 0;
    constructor(opts = {}) {
        this.sampleRate = opts.sampleRate ?? 16000;
        const frameMs = opts.frameMs ?? 20;
        this.frameBytes = Math.round((this.sampleRate * frameMs) / 1000) * 2;
        const frameMsActual = (this.frameBytes / 2 / this.sampleRate) * 1000;
        this.preRollFrames = Math.max(1, Math.ceil((opts.preRollMs ?? 300) / frameMsActual));
        this.openFrames = Math.max(1, opts.openFrames ?? 2);
        this.closeSilenceFrames = Math.max(1, Math.ceil((opts.closeSilenceMs ?? 500) / frameMsActual));
        // ~200 ms of audio to estimate the idle noise floor before opening.
        this.warmupFrames = Math.max(1, Math.ceil(200 / frameMsActual));
        // -45 dBFS (RMS ~185 on int16) like Freefall's EnergyVAD, so quiet speech
        // still reaches the model; the adaptive noise floor raises it when needed.
        this.threshold = opts.speechThreshold ?? 185;
    }
    /** True while speech is being forwarded. */
    get speaking() {
        return this.gateOpen;
    }
    push(chunk) {
        if (!chunk.length)
            return Buffer.alloc(0);
        const data = this.remainder.length > 0 ? Buffer.concat([this.remainder, chunk]) : chunk;
        const out = [];
        let offset = 0;
        while (offset + this.frameBytes <= data.length) {
            const frame = Buffer.from(data.subarray(offset, offset + this.frameBytes));
            offset += this.frameBytes;
            this.totalFrames += 1;
            const rms = rms16le(frame);
            if (!this.gateOpen) {
                this.recentRms.push(rms);
                if (this.recentRms.length > 50)
                    this.recentRms.shift();
                if (this.recentRms.length >= 5) {
                    const sorted = [...this.recentRms].sort((a, b) => a - b);
                    this.noiseFloor = sorted[Math.floor(sorted.length * 0.2)];
                }
                this.effectiveThreshold = Math.max(this.threshold, this.noiseFloor * 2.0);
                const loud = rms >= this.effectiveThreshold;
                this.loudRun = loud ? this.loudRun + 1 : 0;
                this.preRoll.push(frame);
                if (this.preRoll.length > this.preRollFrames)
                    this.preRoll.shift();
                // Do not open while the noise floor is still being measured; the
                // pre-roll keeps any speech from that window.
                if (this.totalFrames >= this.warmupFrames && this.loudRun >= this.openFrames) {
                    this.gateOpen = true;
                    this.silentFrames = 0;
                    for (const buffered of this.preRoll)
                        out.push(buffered);
                    this.preRoll = [];
                }
            }
            else {
                out.push(frame);
                if (rms >= this.effectiveThreshold)
                    this.silentFrames = 0;
                else
                    this.silentFrames += 1;
                if (this.silentFrames >= this.closeSilenceFrames) {
                    this.gateOpen = false;
                    this.loudRun = 0;
                    this.silentFrames = 0;
                    // Reset the rolling window so the first idle frames after speech
                    // adapt the noise floor again.
                    this.recentRms.length = 0;
                }
            }
        }
        this.remainder = Buffer.from(data.subarray(offset));
        return out.length ? Buffer.concat(out) : Buffer.alloc(0);
    }
}
exports.LiveAudioGate = LiveAudioGate;
