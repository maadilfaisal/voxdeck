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
exports.WhisperTranscriber = exports.DeepSeekTranscriber = exports.DEFAULT_DEEPSEEK_BASE_URL = exports.NimTranscriber = exports.TRANSCRIBE_PROMPT = exports.DEFAULT_NIM_BASE_URL = exports.DEFAULT_ASR_MODEL = void 0;
exports.cleanTranscript = cleanTranscript;
exports.createTranscriber = createTranscriber;
/**
 * Speech-to-text through NVIDIA NIM Nemotron 3 Nano Omni.
 *
 * The hosted NIM endpoint accepts audio as a base64 WAV data URL in an
 * `audio_url` content part. No extra ASR provider is required: the same NIM
 * key used for the actor also transcribes spoken commands.
 */
const node_child_process_1 = require("node:child_process");
const os = __importStar(require("node:os"));
const path = __importStar(require("node:path"));
const recorder_1 = require("./recorder");
const scrub_1 = require("../core/scrub");
exports.DEFAULT_ASR_MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
exports.DEFAULT_NIM_BASE_URL = "https://integrate.api.nvidia.com/v1";
exports.TRANSCRIBE_PROMPT = [
    "You are the speech input for VoxDeck, a Linux desktop-control agent.",
    "Transcribe the user's spoken command verbatim, in English.",
    "Return only the command text with no quotes, labels, or explanation.",
    "Do not answer the command or perform it. Do not add punctuation that was not spoken unless needed for clarity.",
    "If the audio contains no intelligible speech (only noise, silence, or far-away chatter), return exactly EMPTY.",
].join(" ");
/** Normalize raw ASR output into a voice command or an empty string. */
function cleanTranscript(raw) {
    let text = String(raw || "").trim();
    // Strip code fences or surrounding quotes some models add.
    text = text.replace(/^```[a-z]*\s*/i, "").replace(/\s*```$/i, "").trim();
    text = text.replace(/^(?:transcript|command|user)\s*:\s*/i, "").trim();
    if ((text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
        (text.startsWith("'") && text.endsWith("'") && text.length >= 2)) {
        text = text.slice(1, -1).trim();
    }
    // Push-to-talk already establishes that the user is addressing VoxDeck.
    // Strip an optional wake prefix when the model keeps it.
    text = text.replace(/^(?:hey\s+|ok(?:ay)?\s+)?opendive[,!.\s]+/i, "").trim();
    if (!text || /^empty[.!]?$/i.test(text) || /^\[(?:empty|silence|no speech)\]/i.test(text))
        return "";
    return text;
}
class NimTranscriber {
    model;
    baseURL;
    apiKey;
    timeoutMs;
    constructor(opts) {
        if (!opts.apiKey) {
            throw new recorder_1.VoiceError("NVIDIA_API_KEY is required for voice transcription through NIM", "missing_key");
        }
        this.apiKey = opts.apiKey;
        this.baseURL = (opts.baseURL || process.env.NVIDIA_BASE_URL || exports.DEFAULT_NIM_BASE_URL).replace(/\/$/, "");
        this.model = opts.model || process.env.OPENDIVE_VOICE_ASR_MODEL || exports.DEFAULT_ASR_MODEL;
        this.timeoutMs = opts.timeoutMs ?? 30_000;
    }
    async transcribe(wav, opts = {}) {
        if (opts.signal?.aborted)
            throw (0, recorder_1.abortError)(opts.signal.reason);
        const started = Date.now();
        const controller = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, this.timeoutMs);
        const onAbort = () => controller.abort();
        opts.signal?.addEventListener("abort", onAbort, { once: true });
        try {
            const response = await fetch(`${this.baseURL}/chat/completions`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
                signal: controller.signal,
                body: JSON.stringify({
                    model: this.model,
                    messages: [
                        {
                            role: "user",
                            content: [
                                { type: "audio_url", audio_url: { url: `data:audio/wav;base64,${wav.toString("base64")}` } },
                                { type: "text", text: opts.prompt || exports.TRANSCRIBE_PROMPT },
                            ],
                        },
                    ],
                    max_tokens: 128,
                    temperature: 0.1,
                    stream: false,
                    chat_template_kwargs: { enable_thinking: false },
                }),
            });
            const raw = await response.text();
            if (!response.ok) {
                let detail = raw.slice(0, 240);
                try {
                    const parsed = JSON.parse(raw);
                    detail = String(parsed?.error?.message || parsed?.detail || parsed?.title || detail).slice(0, 240);
                }
                catch {
                    /* keep raw snippet */
                }
                throw new recorder_1.VoiceError(`transcription failed (HTTP ${response.status}): ${detail}`, "http_error");
            }
            let payload;
            try {
                payload = JSON.parse(raw);
            }
            catch {
                throw new recorder_1.VoiceError("transcription returned invalid JSON", "bad_response");
            }
            const content = payload?.choices?.[0]?.message?.content;
            if (typeof content !== "string") {
                throw new recorder_1.VoiceError("transcription response had no text", "bad_response");
            }
            return { text: cleanTranscript(content), latencyMs: Date.now() - started, model: this.model };
        }
        catch (err) {
            if (err instanceof recorder_1.VoiceError)
                throw err;
            if (opts.signal?.aborted)
                throw (0, recorder_1.abortError)(opts.signal.reason);
            if (timedOut)
                throw new recorder_1.VoiceError(`transcription timed out after ${this.timeoutMs} ms`, "timeout");
            const message = err instanceof Error ? err.message : String(err);
            throw new recorder_1.VoiceError(`transcription request failed: ${message.slice(0, 240)}`, "network");
        }
        finally {
            clearTimeout(timer);
            opts.signal?.removeEventListener("abort", onAbort);
        }
    }
}
exports.NimTranscriber = NimTranscriber;
exports.DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
/**
 * DeepSeek batch speech-to-text. Measured at about 1.0-1.2 s for a 2.7 s clip,
 * faster than NIM Omni transcription, and billed per second of audio.
 */
class DeepSeekTranscriber {
    model = "deepseek-asr";
    apiKey;
    url;
    timeoutMs;
    constructor(opts) {
        if (!opts.apiKey) {
            throw new recorder_1.VoiceError("DEEPSEEK_API_KEY is required for DeepSeek speech-to-text", "missing_key");
        }
        this.apiKey = opts.apiKey;
        const base = (opts.baseURL || process.env.DEEPSEEK_BASE_URL || exports.DEFAULT_DEEPSEEK_BASE_URL).replace(/\/+$/, "");
        this.url = base.endsWith("/v1") ? `${base}/tools/asr` : `${base}/v1/tools/asr`;
        this.timeoutMs = opts.timeoutMs ?? 30_000;
    }
    async transcribe(wav, opts = {}) {
        if (opts.signal?.aborted)
            throw (0, recorder_1.abortError)(opts.signal.reason);
        const started = Date.now();
        const controller = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, this.timeoutMs);
        const onAbort = () => controller.abort();
        opts.signal?.addEventListener("abort", onAbort, { once: true });
        try {
            const form = new FormData();
            form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "voice.wav");
            const response = await fetch(this.url, {
                method: "POST",
                headers: { Authorization: `Bearer ${this.apiKey}` },
                body: form,
                signal: controller.signal,
            });
            const raw = await response.text();
            if (!response.ok) {
                let detail = raw.slice(0, 240);
                try {
                    const parsed = JSON.parse(raw);
                    detail = String(parsed?.error?.message || parsed?.detail || parsed?.title || detail).slice(0, 240);
                }
                catch {
                    /* keep raw */
                }
                throw new recorder_1.VoiceError(`transcription failed (HTTP ${response.status}): ${detail}`, "http_error");
            }
            let payload;
            try {
                payload = JSON.parse(raw);
            }
            catch {
                throw new recorder_1.VoiceError("transcription returned invalid JSON", "bad_response");
            }
            if (typeof payload?.text !== "string") {
                throw new recorder_1.VoiceError("transcription response had no text", "bad_response");
            }
            return { text: cleanTranscript(payload.text), latencyMs: Date.now() - started, model: this.model };
        }
        catch (err) {
            if (err instanceof recorder_1.VoiceError)
                throw err;
            if (opts.signal?.aborted)
                throw (0, recorder_1.abortError)(opts.signal.reason);
            if (timedOut)
                throw new recorder_1.VoiceError(`transcription timed out after ${this.timeoutMs} ms`, "timeout");
            const message = err instanceof Error ? err.message : String(err);
            throw new recorder_1.VoiceError(`transcription request failed: ${message.slice(0, 240)}`, "network");
        }
        finally {
            clearTimeout(timer);
            opts.signal?.removeEventListener("abort", onAbort);
        }
    }
}
exports.DeepSeekTranscriber = DeepSeekTranscriber;
/**
 * Local whisper.cpp server client. The server keeps the model resident, so a
 * short command is transcribed in roughly 0.3-0.5 s with no network round trip.
 * The server is started on demand on loopback only and reused by later calls.
 */
class WhisperTranscriber {
    model;
    serverBin;
    modelPath;
    baseURL;
    threads;
    startPromise = null;
    constructor(opts) {
        const bin = (opts.serverBin || process.env.OPENDIVE_WHISPER_SERVER || "").trim();
        const modelPath = (opts.modelPath || process.env.OPENDIVE_WHISPER_MODEL || "").trim();
        if (!bin || !modelPath) {
            throw new recorder_1.VoiceError("Local Whisper is not installed (whisper-server and model missing)", "missing_key");
        }
        this.serverBin = bin;
        this.modelPath = modelPath;
        const port = opts.port ?? Number(process.env.OPENDIVE_WHISPER_PORT || 8178);
        this.baseURL = `http://127.0.0.1:${port}`;
        this.threads = opts.threads ?? Math.min(12, Math.max(2, os.cpus().length));
        this.model = `whisper-${path.basename(modelPath).replace(/^ggml-/, "").replace(/\.bin$/, "")}`;
    }
    async healthy() {
        try {
            const res = await fetch(`${this.baseURL}/health`, { signal: AbortSignal.timeout(400) });
            if (!res.ok)
                return false;
            const json = await res.json().catch(() => null);
            return !json || json.status === "ok" || json.status === "no_state" || res.ok;
        }
        catch {
            return false;
        }
    }
    async ensureServer() {
        if (await this.healthy())
            return;
        if (process.env.OPENDIVE_READY_FILE) throw new recorder_1.VoiceError("Local Whisper is unavailable. Quit and reopen VoxDeck.", "server");
        if (this.startPromise)
            return this.startPromise;
        this.startPromise = (async () => {
            try {
                const child = (0, node_child_process_1.spawn)(this.serverBin, ["-m", this.modelPath, "--host", "127.0.0.1", "--port", this.baseURL.split(":").pop(), "-t", String(this.threads)], { stdio: "ignore", detached: true, env: (0, scrub_1.minimalChildEnv)() });
                child.once("error", () => {
                    /* surfaced by the health timeout below */
                });
                child.unref();
            }
            catch {
                /* health loop reports the failure */
            }
            for (let i = 0; i < 120; i += 1) {
                await new Promise((r) => setTimeout(r, 100));
                if (await this.healthy())
                    return;
            }
            throw new recorder_1.VoiceError("whisper-server did not become ready on loopback", "server");
        })().finally(() => {
            this.startPromise = null;
        });
        return this.startPromise;
    }
    async transcribe(wav, opts = {}) {
        if (opts.signal?.aborted)
            throw (0, recorder_1.abortError)(opts.signal.reason);
        const started = Date.now();
        try {
            await this.ensureServer();
            if (opts.signal?.aborted)
                throw (0, recorder_1.abortError)(opts.signal.reason);
            const form = new FormData();
            form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "command.wav");
            form.append("response_format", "json");
            form.append("temperature", "0");
            form.append("language", "en");
            form.append("translate", "false");
            const res = await fetch(`${this.baseURL}/inference`, {
                method: "POST",
                body: form,
                signal: opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
            });
            const raw = await res.text();
            if (!res.ok)
                throw new recorder_1.VoiceError(`local transcription failed (HTTP ${res.status})`, "http_error");
            let payload;
            try {
                payload = JSON.parse(raw);
            }
            catch {
                throw new recorder_1.VoiceError("local transcription returned invalid JSON", "bad_response");
            }
            if (typeof payload?.text !== "string")
                throw new recorder_1.VoiceError("local transcription response had no text", "bad_response");
            return { text: cleanTranscript(payload.text), latencyMs: Date.now() - started, model: this.model };
        }
        catch (err) {
            if (err instanceof recorder_1.VoiceError)
                throw err;
            if (opts.signal?.aborted)
                throw (0, recorder_1.abortError)(opts.signal.reason);
            const message = err instanceof Error ? err.message : String(err);
            throw new recorder_1.VoiceError(`local transcription failed: ${message.slice(0, 200)}`, "network");
        }
    }
}
exports.WhisperTranscriber = WhisperTranscriber;
/** Pick local Whisper (fastest), DeepSeek ASR, or NIM Omni transcription. */
function createTranscriber(opts) {
    const pref = String(opts.provider || "auto").toLowerCase();
    if (pref === "moonshine") {
        const key = process.env.OPENDIVE_ASR_TOKEN;
        const port = Number(process.env.OPENDIVE_WHISPER_PORT);
        if (!key || !Number.isInteger(port) || port < 1024 || port > 65535)
            throw new recorder_1.VoiceError("Reopen VoxDeck to start local speech.", "server");
        return {
            model: "Moonshine Base",
            async transcribe(wav, {signal, preview=false}={}) {
                const started = Date.now();
                const timeout = AbortSignal.timeout(preview ? 3000 : 13000);
                const endpoint = preview ? "/preview" : "/recognize";
                const res = await fetch("http://127.0.0.1:"+port+endpoint, {
                    method:"POST", redirect:"error", body:wav,
                    headers:{"Content-Type":"audio/wav", "Authorization":"Bearer "+key},
                    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
                });
                if (!res.ok) throw new recorder_1.VoiceError("Local speech recognition failed. Please try again.", "server");
                const response = await res.json();
                const text = cleanTranscript(response.text);
                return {text, latencyMs:Date.now()-started, model:response.model || "Moonshine Base"};
            }
        };
    }
    const ds = (opts.deepseekApiKey || "").trim();
    const nv = (opts.nvidiaApiKey || "").trim();
    const whisperBin = (opts.whisperServerBin || "").trim();
    const whisperModel = (opts.whisperModel || "").trim();
    if (pref === "whisper" || pref === "local") {
        return new WhisperTranscriber({ apiKey: "", serverBin: whisperBin, modelPath: whisperModel, port: opts.whisperPort });
    }
    if (pref === "auto" && whisperBin && whisperModel) {
        return new WhisperTranscriber({ apiKey: "", serverBin: whisperBin, modelPath: whisperModel, port: opts.whisperPort });
    }
    if (pref === "deepseek" || (pref !== "nim" && ds.length > 0)) {
        if (!ds)
            throw new recorder_1.VoiceError("DEEPSEEK_API_KEY is required for DeepSeek speech-to-text", "missing_key");
        return new DeepSeekTranscriber({ apiKey: ds, baseURL: opts.deepseekBaseURL });
    }
    if (!nv) {
        throw new recorder_1.VoiceError("Voice input needs local Whisper, DEEPSEEK_API_KEY, or NVIDIA_API_KEY for speech-to-text", "missing_key");
    }
    return new NimTranscriber({ apiKey: nv, baseURL: opts.nvidiaBaseURL, model: opts.nvidiaModel });
}
