"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenAiStyleLiveBackend = exports.GeminiLiveBackend = void 0;
exports.resamplePcm16 = resamplePcm16;
exports.createLiveBackend = createLiveBackend;
/**
 * Realtime live voice + screen backends.
 *
 * One persistent WebSocket session receives continuous mic PCM and the latest
 * changed JPEG frames, and emits speech activity, transcripts and tool calls.
 * Gemini Live is the default, with OpenRouter realtime and OpenAI Realtime as
 * alternates. Mirrors the wire behavior used by the working reference apps.
 */
const ws_1 = __importDefault(require("ws"));
let fallbackCallSeq = 0;
/** Unique id for providers that omit a call id; never reused across messages. */
function nextCallId() {
    fallbackCallSeq += 1;
    return `call_${Date.now().toString(36)}_${fallbackCallSeq}`;
}
/** Linear resample of mono PCM16LE. */
function resamplePcm16(pcm, src, dst) {
    if (src === dst || pcm.length < 2)
        return pcm;
    const n = Math.floor(pcm.length / 2);
    const m = Math.max(1, Math.round((n * dst) / src));
    const out = Buffer.alloc(m * 2);
    const ratio = src / dst;
    for (let i = 0; i < m; i += 1) {
        const x = i * ratio;
        const j = Math.floor(x);
        const f = x - j;
        const s0 = pcm.readInt16LE(Math.min(n - 1, j) * 2);
        const s1 = j + 1 < n ? pcm.readInt16LE((j + 1) * 2) : s0;
        out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s0 + (s1 - s0) * f))), i * 2);
    }
    return out;
}
class BaseLive {
    model;
    audioRate;
    maxFps = 1;
    ready;
    ws;
    listeners = new Set();
    readyResolve;
    readyReject;
    closed = false;
    queue = [];
    opts;
    constructor(url, opts, headers = {}, audioRate = 16000) {
        this.opts = opts;
        this.model = opts.model;
        this.audioRate = audioRate;
        this.ready = new Promise((resolve, reject) => {
            this.readyResolve = resolve;
            this.readyReject = reject;
        });
        // Avoid unhandled rejection noise when nobody awaits ready yet.
        void this.ready.catch(() => { });
        this.ws = new ws_1.default(url, { headers, handshakeTimeout: 12000, perMessageDeflate: false });
        this.ws.on("open", () => {
            this.sendRaw(JSON.stringify(this.setupMessage()));
            for (const msg of this.queue.splice(0))
                this.sendRaw(msg);
        });
        this.ws.on("message", (data) => {
            try {
                const msg = JSON.parse(data.toString());
                if (process.env.OPENDIVE_LIVE_DEBUG === "1") {
                    console.error("[live raw]", JSON.stringify(msg).slice(0, 1200));
                }
                this.handle(msg);
            }
            catch (err) {
                this.emit({ kind: "error", message: `invalid live message: ${err instanceof Error ? err.message : String(err)}` });
            }
        });
        this.ws.on("error", (err) => {
            this.emit({ kind: "error", message: err.message });
            if (!this.closed)
                this.readyReject(err);
        });
        this.ws.on("close", (code, reason) => {
            this.closed = true;
            const why = reason?.toString() || `code ${code}`;
            if (code !== 1000)
                this.readyReject(new Error(`live socket closed: ${why}`));
            this.emit({ kind: "closed", reason: why });
        });
    }
    onEvent(cb) {
        this.listeners.add(cb);
    }
    emit(ev) {
        for (const cb of this.listeners) {
            try {
                cb(ev);
            }
            catch {
                /* listener errors must not kill the socket */
            }
        }
    }
    sendRaw(text) {
        if (this.closed)
            return;
        if (this.ws.readyState === ws_1.default.OPEN)
            this.ws.send(text);
        else if (this.ws.readyState === ws_1.default.CONNECTING)
            this.queue.push(text);
    }
    sendJson(obj) {
        this.sendRaw(JSON.stringify(obj));
    }
    sendAudio(pcm) {
        if (!pcm.length)
            return;
        this.sendAudioImpl(pcm);
    }
    sendFrame(jpeg) {
        if (!jpeg.length)
            return;
        this.sendFrameImpl(jpeg);
    }
    sendText(text) {
        this.sendTextImpl(text);
    }
    sendToolResult(callId, name, output, frame) {
        this.sendToolResultImpl(callId, name, output, frame);
    }
    close() {
        if (this.closed)
            return;
        this.closed = true;
        try {
            this.ws.close();
        }
        catch {
            /* ignore */
        }
    }
}
/** Google AI Studio Gemini Live (BidiGenerateContent). */
class GeminiLiveBackend extends BaseLive {
    provider = "gemini";
    constructor(opts) {
        const url = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=" +
            encodeURIComponent(opts.apiKey);
        super(url, opts, {}, 16000);
    }
    setupMessage() {
        return {
            setup: {
                model: `models/${this.opts.model}`,
                generationConfig: { responseModalities: ["AUDIO"] },
                systemInstruction: { parts: [{ text: this.opts.prompt }] },
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 260 } },
                contextWindowCompression: { slidingWindow: {} },
                sessionResumption: this.opts.resumeHandle ? { handle: this.opts.resumeHandle } : {},
                tools: [
                    {
                        functionDeclarations: this.opts.tools.map((t) => ({
                            name: t.name,
                            description: t.description,
                            parametersJsonSchema: t.parameters,
                            behavior: "NON_BLOCKING",
                        })),
                    },
                ],
            },
        };
    }
    handle(msg) {
        if (msg.setupComplete) {
            this.readyResolve();
            this.emit({ kind: "ready" });
            return;
        }
        if (msg.error) {
            this.emit({ kind: "error", message: String(msg.error.message || "Gemini Live error") });
            return;
        }
        const resumption = msg.sessionResumptionUpdate;
        if (resumption?.newHandle && resumption.resumable !== false) {
            this.opts.onResumeHandle?.(String(resumption.newHandle));
        }
        const activity = msg.voiceActivity?.type;
        if (activity === "ACTIVITY_START")
            this.emit({ kind: "speech_start" });
        if (activity === "ACTIVITY_END")
            this.emit({ kind: "speech_end" });
        // Gemini Live delivers tool calls at the top level, without serverContent.
        const calls = msg.toolCall?.functionCalls;
        if (Array.isArray(calls) && calls.length > 0) {
            const parsed = [];
            for (const c of calls) {
                if (!c?.name)
                    continue;
                let args = {};
                if (typeof c.args === "string") {
                    try {
                        args = JSON.parse(c.args);
                    }
                    catch {
                        args = {};
                    }
                }
                else if (c.args && typeof c.args === "object")
                    args = c.args;
                parsed.push({ id: String(c.id || c.callId || nextCallId()), name: String(c.name), args });
            }
            if (parsed.length)
                this.emit({ kind: "tool_call", calls: parsed });
        }
        const cancelled = msg.toolCallCancellation?.ids;
        if (Array.isArray(cancelled) && cancelled.length) {
            this.emit({ kind: "tool_cancel", ids: cancelled.map(String) });
        }
        const sc = msg.serverContent;
        if (!sc)
            return;
        if (sc.interrupted === true) {
            // The server discarded the model's in-progress turn.
            this.emit({ kind: "interrupted" });
            return;
        }
        if (typeof sc.inputTranscription?.text === "string" && sc.inputTranscription.text) {
            const finished = sc.inputTranscription.finished === true || !!sc.turnComplete;
            this.emit({ kind: "user_transcript", text: sc.inputTranscription.text, final: finished });
        }
        if (typeof sc.outputTranscription?.text === "string" && sc.outputTranscription.text) {
            this.emit({ kind: "agent_text", text: sc.outputTranscription.text, final: false });
        }
        if (sc.turnComplete) {
            this.emit({ kind: "agent_text", text: "", final: true });
            this.emit({ kind: "turn_complete" });
        }
    }
    sendAudioImpl(pcm) {
        this.sendJson({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${this.audioRate}`, data: pcm.toString("base64") } } });
    }
    sendFrameImpl(jpeg) {
        this.sendJson({ realtimeInput: { video: { mimeType: "image/jpeg", data: jpeg.toString("base64") } } });
    }
    sendTextImpl(text) {
        this.sendJson({
            clientContent: {
                turns: [{ role: "user", parts: [{ text }] }],
                turnComplete: true,
            },
        });
    }
    sendToolResultImpl(callId, name, output, frame) {
        // Attach the fresh post-action screen image directly to the tool response.
        // Realtime video can be reordered relative to tool results; inline parts
        // keep observation tied to the exact action that produced it.
        const entry = { id: callId, name, response: { output } };
        if (frame && frame.length) {
            entry.parts = [{ inlineData: { mimeType: "image/jpeg", data: frame.toString("base64") } }];
        }
        this.sendJson({ toolResponse: { functionResponses: [entry] } });
    }
}
exports.GeminiLiveBackend = GeminiLiveBackend;
/** OpenAI Realtime and OpenRouter realtime share an OpenAI-style event loop. */
class OpenAiStyleLiveBackend extends BaseLive {
    provider;
    useOpenAiTools;
    constructor(provider, opts) {
        const url = provider === "openrouter"
            ? `wss://openrouter.ai/api/alpha/realtime?model=${encodeURIComponent(opts.model)}`
            : `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(opts.model)}`;
        const headers = provider === "openrouter"
            ? { Authorization: `Bearer ${opts.apiKey}`, "X-Title": "VoxDeck" }
            : { Authorization: `Bearer ${opts.apiKey}` };
        super(url, opts, headers, 24000);
        this.provider = provider;
        this.useOpenAiTools = provider === "openai";
    }
    setupMessage() {
        const tools = this.useOpenAiTools
            ? this.opts.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters }))
            : [{ type: "function", name: "desktop", description: "Run desktop command lines", parameters: { type: "object", properties: { lines: { type: "array", items: { type: "string" } } }, required: ["lines"] } }];
        return {
            type: "session.update",
            session: {
                type: "realtime",
                output_modalities: this.provider === "openai" ? ["text"] : ["audio"],
                instructions: this.opts.prompt,
                tools,
                audio: {
                    input: {
                        format: { type: "audio/pcm", rate: 24000 },
                        turn_detection: {
                            type: "server_vad",
                            silence_duration_ms: 270,
                            prefix_padding_ms: 300,
                            create_response: true,
                            interrupt_response: true,
                        },
                    },
                },
            },
        };
    }
    handle(msg) {
        switch (msg.type) {
            case "session.created":
            case "session.updated":
                if (msg.type === "session.updated") {
                    this.readyResolve();
                    this.emit({ kind: "ready" });
                }
                break;
            case "input_audio_buffer.speech_started":
                this.emit({ kind: "speech_start" });
                break;
            case "input_audio_buffer.speech_stopped":
                this.emit({ kind: "speech_end" });
                break;
            case "conversation.item.input_audio_transcription.completed":
                if (typeof msg.transcript === "string" && msg.transcript.trim()) {
                    this.emit({ kind: "user_transcript", text: msg.transcript, final: true });
                }
                break;
            case "response.output_text.delta":
            case "response.output_audio_transcript.delta":
                if (typeof msg.delta === "string")
                    this.emit({ kind: "agent_text", text: msg.delta, final: false });
                break;
            case "response.done": {
                const out = msg.response?.output || [];
                const parsed = [];
                for (const item of out) {
                    if (item?.type === "function_call" && item.name) {
                        let args = {};
                        try {
                            args = typeof item.arguments === "string" ? JSON.parse(item.arguments) : item.arguments || {};
                        }
                        catch {
                            args = {};
                        }
                        parsed.push({ id: String(item.call_id || item.id || nextCallId()), name: item.name, args });
                    }
                }
                this.emit({ kind: "agent_text", text: "", final: true });
                if (parsed.length)
                    this.emit({ kind: "tool_call", calls: parsed });
                else
                    this.emit({ kind: "turn_complete" });
                break;
            }
            case "error":
                this.emit({ kind: "error", message: String(msg.error?.message || "Realtime error") });
                break;
            default:
                break;
        }
    }
    sendAudioImpl(pcm) {
        this.sendJson({ type: "input_audio_buffer.append", audio: pcm.toString("base64") });
    }
    sendFrameImpl(jpeg) {
        this.sendJson({
            type: "conversation.item.create",
            item: {
                type: "message",
                role: "user",
                content: [{ type: "input_image", image_url: `data:image/jpeg;base64,${jpeg.toString("base64")}` }],
            },
        });
    }
    sendTextImpl(text) {
        this.sendJson({
            type: "conversation.item.create",
            item: { type: "message", role: "user", content: [{ type: "input_text", text }] },
        });
        this.sendJson({ type: "response.create" });
    }
    sendToolResultImpl(callId, name, output, frame) {
        if (frame && frame.length)
            this.sendFrameImpl(frame);
        this.sendJson({
            type: "conversation.item.create",
            item: { type: "function_call_output", call_id: callId, output },
        });
        this.sendJson({ type: "response.create" });
    }
}
exports.OpenAiStyleLiveBackend = OpenAiStyleLiveBackend;
function createLiveBackend(provider, opts) {
    if (provider === "gemini")
        return new GeminiLiveBackend(opts);
    return new OpenAiStyleLiveBackend(provider, opts);
}
