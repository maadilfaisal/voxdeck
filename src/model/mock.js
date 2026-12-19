"use strict";
/**
 * Deterministic actor for tests and the virtual demo loop: replays a script of
 * actions and finishes with `done` once the script is exhausted.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MockActor = exports.DEFAULT_MOCK_SCRIPT = void 0;
const schema_1 = require("./schema");
/** Default script: launch a page, settle, interact, finish. */
exports.DEFAULT_MOCK_SCRIPT = [
    { type: "launch", target: "https://example.com" },
    { type: "wait", ms: 400 },
    { type: "click", x: 500, y: 300 },
    { type: "type", text: "hello from opendive" },
    { type: "done", summary: "Mock task complete." },
];
class MockActor {
    name = "mock";
    script;
    cursor = 0;
    constructor(script) {
        this.script = (script ?? [...exports.DEFAULT_MOCK_SCRIPT]).map((action) => (0, schema_1.validateAction)(action));
    }
    async decide(req) {
        if (req.signal?.aborted) {
            const error = new Error("the request was aborted");
            error.name = "AbortError";
            throw error;
        }
        const action = this.script[this.cursor] ?? {
            type: "done",
            summary: "Mock script exhausted.",
        };
        this.cursor += 1;
        return {
            action,
            rawText: JSON.stringify(action),
            ttftMs: 1,
            totalMs: 2,
            model: this.name,
        };
    }
}
exports.MockActor = MockActor;
