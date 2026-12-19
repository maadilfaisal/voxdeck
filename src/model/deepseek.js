"use strict";
/**
 * DeepSeek actor: one screenshot in, one validated `Action` out.
 *
 * Talks to any OpenAI-compatible chat-completions endpoint (DeepSeek, a local
 * mock server, ...), streams the response, and parses the first
 * `computer_action` tool call. Retries are handled here so the underlying
 * client stays at `maxRetries: 0`.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeepSeekActor = exports.GatewayError = exports.COORDINATE_FORMAT_HINT = exports.BACKOFF_MAX_MS = exports.BACKOFF_BASE_MS = exports.DEFAULT_MAX_RETRIES = exports.DEFAULT_TIMEOUT_MS = exports.DEFAULT_TEMPERATURE = exports.DEFAULT_MAX_TOKENS = exports.DEFAULT_MODEL = exports.DEFAULT_BASE_URL = void 0;
exports.normalizeCoordinateFractions = normalizeCoordinateFractions;
exports.normalizeModelPayload = normalizeModelPayload;
exports.abortError = abortError;
const openai_1 = __importDefault(require("openai"));
const schema_1 = require("./schema");
const prompts_1 = require("./prompts");
/** Defaults; every value can be overridden through `GatewayConfig`/env. */
exports.DEFAULT_BASE_URL = "https://api.deepseek.com";
exports.DEFAULT_MODEL = "deepseek-flash";
exports.DEFAULT_MAX_TOKENS = 512;
exports.DEFAULT_TEMPERATURE = 0.1;
exports.DEFAULT_TIMEOUT_MS = 45_000;
exports.DEFAULT_MAX_RETRIES = 2;
/** Bounded exponential backoff for retryable gateway failures. */
exports.BACKOFF_BASE_MS = 400;
exports.BACKOFF_MAX_MS = 5_000;
/** How much of a malformed tool payload we echo back in errors. */
const ARGS_PREVIEW_LIMIT = 200;
/**
 * Appended to the shared system prompt. Nemotron 3 Nano Omni and Nemotron 3.5
 * Super VL on NVIDIA NIM sometimes emit 0..1 fractions; this hint plus the
 * normalizer below protect against mis-scaled clicks.
 */
exports.COORDINATE_FORMAT_HINT = [
    "Coordinate format: always output integers from 0 to 1000, for example x=231, y=126.",
    "Never output fractions between 0 and 1: the screenshot center is x=500, y=500, not 0.5, 0.5.",
    "For scroll, include the pointer anchor x and y plus dx, dy wheel ticks.",
    "For annotate, include x and y (and optional text and color).",
    "Always include the action field in every computer_action call.",
    "The VoxDeck control bar is hidden while you work, so never target the top-center edge unless an app control is visibly there. If your previous click did not change the screen, do not repeat the same click; choose a different target or finish.",
].join(" ");
function scalePair(a, b) {
    if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b)) {
        return [a, b];
    }
    const inUnit = a >= 0 && a <= 1 && b >= 0 && b <= 1;
    if (!inUnit)
        return [a, b];
    const fractional = !Number.isInteger(a) || !Number.isInteger(b);
    const bothOne = a === 1 && b === 1;
    // Scale only when the pair clearly looks like 0..1 fractions. Integer 0..1000
    // targets such as x=0, y=1 stay untouched.
    if (fractional || bothOne)
        return [Math.round(a * 1000), Math.round(b * 1000)];
    return [a, b];
}
/**
 * Normalize a model action whose coordinate pairs are 0..1 fractions into the
 * 0..1000 space used by the schema. Exported for tests.
 */
function normalizeCoordinateFractions(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input))
        return input;
    const copy = { ...input };
    const scale = (ak, bk) => {
        if (copy[ak] === undefined && copy[bk] === undefined)
            return;
        const [a, b] = scalePair(copy[ak], copy[bk]);
        if (a !== copy[ak])
            copy[ak] = a;
        if (b !== copy[bk])
            copy[bk] = b;
    };
    scale("x", "y");
    scale("from_x", "from_y");
    scale("to_x", "to_y");
    return copy;
}
/**
 * Tolerate small schema variations seen from NIM models:
 * - Nemotron 3.5 Super VL sometimes omits `action` and sends only x/y (click).
 * - DeepSeek/Omni occasionally wrap the action in `type` instead of `action`.
 */
function normalizeModelPayload(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input))
        return input;
    const copy = { ...input };
    if (copy.action === undefined && copy.type !== undefined)
        copy.action = copy.type;
    if (copy.action === undefined) {
        if (Array.isArray(copy.keys))
            copy.action = "key";
        else if (typeof copy.target === "string")
            copy.action = "launch";
        else if (copy.from_x !== undefined || copy.to_x !== undefined)
            copy.action = "drag";
        else if (copy.x !== undefined || copy.y !== undefined)
            copy.action = "click";
        else if (typeof copy.text === "string")
            copy.action = "type";
    }
    return normalizeCoordinateFractions(copy);
}
/** An error raised by the model gateway, safe to log (never contains the key). */
class GatewayError extends Error {
    status;
    retryable;
    code;
    constructor(message, options = {}) {
        super(message);
        this.name = "GatewayError";
        this.status = options.status;
        this.retryable = options.retryable ?? false;
        this.code = options.code;
    }
}
exports.GatewayError = GatewayError;
/** Node-style abort error so callers can treat abort and gateway errors alike. */
function abortError(reason) {
    const message = reason instanceof Error ? reason.message : "the request was aborted";
    const error = new Error(message);
    error.name = "AbortError";
    return error;
}
function isAbortError(error) {
    return (error instanceof Error &&
        (error.name === "AbortError" || error.name === "APIUserAbortError" || error.name === "TimeoutError"));
}
function shortMessage(error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.length > 300 ? `${message.slice(0, 300)}…` : message;
}
/** Statuses worth another attempt (429/5xx plus the gateway's own timeouts). */
function isRetryableStatus(status) {
    if (status === undefined)
        return false;
    return status === 408 || status === 429 || status >= 500;
}
/** Turns an OpenAI SDK error into a `GatewayError` with a retry hint. */
function toGatewayError(error) {
    if (error instanceof GatewayError)
        return error;
    if (error instanceof openai_1.default.APIError) {
        return new GatewayError(`gateway request failed (HTTP ${error.status ?? "?"}): ${shortMessage(error)}`, {
            status: error.status,
            retryable: isRetryableStatus(error.status),
            code: error.code ?? error.name,
        });
    }
    if (error instanceof openai_1.default.APIConnectionError) {
        return new GatewayError(`gateway connection error: ${shortMessage(error)}`, {
            retryable: true,
            code: error.name,
        });
    }
    if (error instanceof openai_1.default.APIUserAbortError) {
        return new GatewayError("gateway request aborted", { retryable: false, code: error.name });
    }
    return new GatewayError(`gateway request failed: ${shortMessage(error)}`, {
        retryable: false,
        code: error instanceof Error ? error.name : undefined,
    });
}
function throwIfAborted(signal) {
    if (signal?.aborted)
        throw abortError(signal.reason);
}
/** Abortable sleep used between retries. */
function sleep(ms, signal) {
    if (signal?.aborted)
        return Promise.reject(abortError(signal.reason));
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(abortError(signal?.reason));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}
class DeepSeekActor {
    name;
    client;
    model;
    maxTokens;
    temperature;
    maxRetries;
    retryBaseMs;
    extraBody;
    constructor(config) {
        const baseURL = config.baseURL || process.env.DEEPSEEK_BASE_URL || exports.DEFAULT_BASE_URL;
        this.model = config.model || process.env.OPENDIVE_MODEL || exports.DEFAULT_MODEL;
        this.name = this.model;
        this.maxTokens = config.maxTokens ?? exports.DEFAULT_MAX_TOKENS;
        this.temperature = config.temperature ?? exports.DEFAULT_TEMPERATURE;
        this.maxRetries = config.maxRetries ?? exports.DEFAULT_MAX_RETRIES;
        this.retryBaseMs = config.retryBaseMs ?? exports.BACKOFF_BASE_MS;
        this.extraBody = config.extraBody ?? {};
        this.client = new openai_1.default({
            apiKey: config.apiKey,
            baseURL,
            timeout: config.timeoutMs ?? exports.DEFAULT_TIMEOUT_MS,
            maxRetries: 0,
        });
    }
    async decide(req) {
        throwIfAborted(req.signal);
        const startedAt = performance.now();
        let attempt = 0;
        for (;;) {
            try {
                return await this.streamOnce(req, startedAt);
            }
            catch (error) {
                // An aborted request is never retried, whatever the failure looked like.
                if (isAbortError(error) || req.signal?.aborted)
                    throw abortError(req.signal?.reason);
                const gatewayError = toGatewayError(error);
                if (!gatewayError.retryable || attempt >= this.maxRetries)
                    throw gatewayError;
                const backoff = Math.min(this.retryBaseMs * 2 ** attempt, exports.BACKOFF_MAX_MS);
                attempt += 1;
                if (req.signal?.aborted)
                    throw abortError(req.signal.reason);
                await sleep(backoff, req.signal);
            }
        }
    }
    /** Single attempt: stream the completion, then parse the first tool call. */
    async streamOnce(req, startedAt) {
        const requestOptions = { signal: req.signal ?? undefined };
        const stream = await this.client.chat.completions.create(this.buildBody(req), requestOptions);
        let ttftMs;
        let text = "";
        const calls = new Map();
        for await (const chunk of stream) {
            const delta = chunk.choices?.[0]?.delta;
            if (!delta)
                continue;
            if (ttftMs === undefined) {
                const hasText = typeof delta.content === "string" && delta.content.length > 0;
                const hasToolCall = Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0;
                const hasReasoning = typeof delta.reasoning_content === "string" &&
                    (delta.reasoning_content?.length ?? 0) > 0;
                if (hasText || hasToolCall || hasReasoning)
                    ttftMs = performance.now() - startedAt;
            }
            if (typeof delta.content === "string")
                text += delta.content;
            for (const fragment of delta.tool_calls ?? []) {
                const index = fragment.index ?? 0;
                let buffer = calls.get(index);
                if (!buffer) {
                    buffer = { name: "", args: "" };
                    calls.set(index, buffer);
                }
                if (fragment.function?.name)
                    buffer.name += fragment.function.name;
                if (fragment.function?.arguments)
                    buffer.args += fragment.function.arguments;
            }
        }
        const totalMs = performance.now() - startedAt;
        const action = this.parseAction(calls, text);
        const trimmed = text.trim();
        return {
            action,
            rawText: trimmed.length > 0 ? trimmed : undefined,
            ttftMs: ttftMs ?? totalMs,
            totalMs,
            model: this.model,
        };
    }
    buildBody(req) {
        const image = req.frame.jpeg.toString("base64");
        const messages = [
            { role: "system", content: `${prompts_1.SYSTEM_PROMPT}\n\n${exports.COORDINATE_FORMAT_HINT}` },
            {
                role: "user",
                content: [
                    { type: "text", text: (0, prompts_1.buildUserPrompt)(req) },
                    { type: "image_url", image_url: { url: `data:image/jpeg;base64,${image}` } },
                ],
            },
        ];
        return {
            ...this.extraBody,
            model: this.model,
            messages,
            tools: [schema_1.ACTION_TOOL],
            tool_choice: "auto",
            stream: true,
            temperature: this.temperature,
            max_tokens: this.maxTokens,
        };
    }
    /** Resolves the first `computer_action` call into a validated `Action`. */
    parseAction(calls, text) {
        for (const buffer of calls.values()) {
            if (buffer.name && buffer.name !== schema_1.ACTION_TOOL_NAME)
                continue;
            if (buffer.args.length === 0)
                continue;
            return this.parseArguments(buffer.args);
        }
        // Some models answer with plain JSON instead of a tool call.
        const fallback = text.trim();
        if (fallback.length > 0) {
            const start = fallback.indexOf("{");
            const end = fallback.lastIndexOf("}");
            if (start >= 0 && end > start) {
                return this.parseArguments(fallback.slice(start, end + 1));
            }
        }
        throw new GatewayError("actor returned no usable computer_action tool call", {
            code: "no_tool_call",
        });
    }
    parseArguments(args) {
        let payload;
        try {
            payload = JSON.parse(args);
        }
        catch {
            throw new GatewayError(`tool arguments were not valid JSON: ${args.slice(0, ARGS_PREVIEW_LIMIT)}`, { code: "invalid_json" });
        }
        try {
            return (0, schema_1.validateAction)(normalizeModelPayload(payload));
        }
        catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            throw new GatewayError(`tool arguments failed validation: ${reason}`, {
                code: "invalid_action",
            });
        }
    }
}
exports.DeepSeekActor = DeepSeekActor;
