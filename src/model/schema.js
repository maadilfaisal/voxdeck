"use strict";
/**
 * The `computer_action` tool schema plus a strict validator.
 *
 * The model layer is the only place that turns model output into an `Action`
 * (see `../types.ts`). Everything the platform layer executes has been through
 * `validateAction`, so a malformed model reply never reaches the desktop.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActionValidationError = exports.ACTION_TOOL_NAME = exports.ACTION_TOOL = exports.ACTION_PARAMETERS = exports.KNOWN_KEY_NAMES = exports.WAIT_DEFAULT_MS = exports.WAIT_MAX_MS = exports.WAIT_MIN_MS = exports.COORD_MAX = exports.COORD_MIN = exports.MOUSE_BUTTONS = exports.ACTION_NAMES = void 0;
exports.isActionType = isActionType;
exports.validateAction = validateAction;
/** Every action the actor may emit, in schema order. */
exports.ACTION_NAMES = [
    "move",
    "click",
    "double_click",
    "right_click",
    "drag",
    "scroll",
    "type",
    "key",
    "wait",
    "launch",
    "annotate",
    "done",
];
/** Mouse buttons accepted by the schema. */
exports.MOUSE_BUTTONS = ["left", "right", "middle"];
/** Normalized coordinate space: screenshots are addressed 0..1000 on both axes. */
exports.COORD_MIN = 0;
exports.COORD_MAX = 1000;
/** Wait bounds in milliseconds. */
exports.WAIT_MIN_MS = 0;
exports.WAIT_MAX_MS = 10_000;
exports.WAIT_DEFAULT_MS = 500;
/** Key names we normalize to lower case (modifiers and well-known key names). */
const MODIFIER_KEYS = [
    "ctrl",
    "control",
    "alt",
    "altgr",
    "shift",
    "super",
    "win",
    "meta",
    "cmd",
    "command",
    "fn",
    "capslock",
    "numlock",
    "scrolllock",
];
const NAMED_KEYS = [
    "enter",
    "return",
    "tab",
    "space",
    "spacebar",
    "backspace",
    "delete",
    "del",
    "esc",
    "escape",
    "home",
    "end",
    "pageup",
    "pagedown",
    "pgup",
    "pgdn",
    "up",
    "down",
    "left",
    "right",
    "insert",
    "menu",
    "printscreen",
    "prtsc",
];
const SINGLE_CHAR_KEYS = [
    ..."abcdefghijklmnopqrstuvwxyz",
    ..."0123456789",
    ..."-=[]\\;',./`",
];
/** Key parts the model may send that we lower-case before execution. */
exports.KNOWN_KEY_NAMES = new Set([
    ...MODIFIER_KEYS,
    ...NAMED_KEYS,
    ...SINGLE_CHAR_KEYS,
]);
const coord = (what) => ({
    type: "number",
    minimum: exports.COORD_MIN,
    maximum: exports.COORD_MAX,
    description: what,
});
/** JSON Schema for `computer_action`, also used to build the OpenAI tool. */
exports.ACTION_PARAMETERS = {
    type: "object",
    properties: {
        action: {
            type: "string",
            enum: exports.ACTION_NAMES,
            description: "The single action to perform this step.",
        },
        x: coord("Horizontal position in the screenshot, 0..1000 (0 = left edge, 1000 = right edge)."),
        y: coord("Vertical position in the screenshot, 0..1000 (0 = top edge, 1000 = bottom edge)."),
        from_x: coord("Drag start X, 0..1000."),
        from_y: coord("Drag start Y, 0..1000."),
        to_x: coord("Drag end X, 0..1000."),
        to_y: coord("Drag end Y, 0..1000."),
        button: {
            type: "string",
            enum: exports.MOUSE_BUTTONS,
            description: "Mouse button for click/double_click (default left). right_click implies right.",
        },
        text: {
            type: "string",
            description: "Literal text to type at the current focus; whitespace is preserved. Also used by annotate.",
        },
        keys: {
            type: "array",
            items: { type: "string" },
            description: 'Key chord parts in press order, e.g. ["ctrl", "l"] to open the address bar or ["enter"].',
        },
        dx: {
            type: "number",
            description: "Horizontal wheel ticks for scroll; positive scrolls right.",
        },
        dy: {
            type: "number",
            description: "Vertical wheel ticks for scroll; positive scrolls down.",
        },
        target: {
            type: "string",
            description: 'Launch target: a URL ("https://example.com") or an app name ("firefox").',
        },
        ms: {
            type: "number",
            minimum: exports.WAIT_MIN_MS,
            maximum: exports.WAIT_MAX_MS,
            description: `Duration to wait for wait, 0..${exports.WAIT_MAX_MS} (default ${exports.WAIT_DEFAULT_MS}).`,
        },
        color: {
            type: "string",
            description: 'CSS colour for annotate, e.g. "#ff3b30" or "red".',
        },
        summary: {
            type: "string",
            description: "One-line note for annotate, or the final summary for done.",
        },
    },
    required: ["action"],
    additionalProperties: false,
};
/**
 * OpenAI-compatible function tool definition. Passed as `tools` with
 * `tool_choice: "auto"` so the model answers with exactly one tool call.
 */
exports.ACTION_TOOL = {
    type: "function",
    function: {
        name: "computer_action",
        description: "Perform exactly one desktop action for the screenshot you were just given. Call it once per step.",
        parameters: exports.ACTION_PARAMETERS,
    },
};
/** The tool name every actor must use. */
exports.ACTION_TOOL_NAME = exports.ACTION_TOOL.function.name;
/** Fields each action type accepts; anything else is stripped. */
const ACTION_FIELDS = {
    move: ["x", "y"],
    click: ["x", "y", "button"],
    double_click: ["x", "y", "button"],
    right_click: ["x", "y", "button"],
    drag: ["from_x", "from_y", "to_x", "to_y"],
    scroll: ["x", "y", "dx", "dy"],
    type: ["text"],
    key: ["keys"],
    wait: ["ms"],
    launch: ["target"],
    annotate: ["text", "x", "y", "color"],
    done: ["summary"],
};
/** Thrown when model output does not match the `computer_action` schema. */
class ActionValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = "ActionValidationError";
    }
}
exports.ActionValidationError = ActionValidationError;
/** Type guard for the `action` enum. */
function isActionType(value) {
    return typeof value === "string" && exports.ACTION_NAMES.includes(value);
}
function describe(value) {
    if (value === null)
        return "null";
    if (Array.isArray(value))
        return "an array";
    if (typeof value === "string")
        return JSON.stringify(value.length > 60 ? `${value.slice(0, 60)}…` : value);
    if (typeof value === "number" || typeof value === "boolean")
        return String(value);
    return typeof value;
}
function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}
function isMissing(value) {
    return value === undefined || value === null;
}
/** Reads a required numeric field; clamps into `[min, max]` and rejects NaN/Infinity. */
function readNumber(raw, key, bounds) {
    const value = raw[key];
    if (isMissing(value))
        return undefined;
    if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new ActionValidationError(`"${key}" must be a finite number, got ${describe(value)}`);
    }
    const min = bounds.min ?? -Infinity;
    const max = bounds.max ?? Infinity;
    return clamp(value, min, max);
}
function requireNumber(raw, key, bounds) {
    const value = readNumber(raw, key, bounds);
    if (value === undefined) {
        throw new ActionValidationError(`"${String(key)}" is required for this action`);
    }
    return value;
}
function readString(raw, key) {
    const value = raw[key];
    if (isMissing(value))
        return undefined;
    if (typeof value !== "string") {
        throw new ActionValidationError(`"${String(key)}" must be a string, got ${describe(value)}`);
    }
    return value;
}
function requireNonEmptyString(raw, key) {
    const value = readString(raw, key);
    if (value === undefined || value.trim().length === 0) {
        throw new ActionValidationError(`"${String(key)}" must be a non-empty string`);
    }
    return value.trim();
}
function readKeys(raw) {
    const value = raw.keys;
    if (!Array.isArray(value)) {
        throw new ActionValidationError(`"keys" must be an array of strings, got ${describe(value)}`);
    }
    const keys = [];
    for (const part of value) {
        if (typeof part !== "string") {
            throw new ActionValidationError(`"keys" entries must be strings, got ${describe(part)}`);
        }
        const trimmed = part.trim();
        if (trimmed.length === 0) {
            throw new ActionValidationError('"keys" entries must not be empty');
        }
        const lowered = trimmed.toLowerCase();
        keys.push(exports.KNOWN_KEY_NAMES.has(lowered) ? lowered : trimmed);
    }
    if (keys.length === 0) {
        throw new ActionValidationError('"keys" must contain at least one key');
    }
    return keys;
}
/** Maps the wire field (`action`) onto the shared contract field (`type`). */
function readActionType(raw) {
    const value = raw.action ?? raw.type;
    if (isMissing(value)) {
        throw new ActionValidationError('missing required field "action"');
    }
    if (!isActionType(value)) {
        throw new ActionValidationError(`unknown action ${describe(value)}; expected one of: ${exports.ACTION_NAMES.join(", ")}`);
    }
    return value;
}
/**
 * Validates raw model output and returns a clean `Action`.
 *
 * - Coordinates are clamped into 0..1000.
 * - Field types, enums and per-action required fields are enforced.
 * - Unknown properties and fields irrelevant to the action are dropped.
 *
 * @throws {ActionValidationError} when the input is not a valid action object.
 */
function validateAction(input) {
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new ActionValidationError(`action must be an object, got ${describe(input)}`);
    }
    const raw = input;
    const type = readActionType(raw);
    const fields = ACTION_FIELDS[type];
    const wants = (field) => fields.includes(field);
    const action = { type };
    if (type === "scroll") {
        // Scroll x/y are an optional pointer anchor; dx/dy are the wheel ticks.
        // Supply both coordinates or neither.
        if (isMissing(raw.x) !== isMissing(raw.y)) {
            throw new ActionValidationError('"scroll" needs both x and y, or neither');
        }
        action.x = readNumber(raw, "x", { min: exports.COORD_MIN, max: exports.COORD_MAX });
        action.y = readNumber(raw, "y", { min: exports.COORD_MIN, max: exports.COORD_MAX });
    }
    else {
        if (wants("x"))
            action.x = requireNumber(raw, "x", { min: exports.COORD_MIN, max: exports.COORD_MAX });
        if (wants("y"))
            action.y = requireNumber(raw, "y", { min: exports.COORD_MIN, max: exports.COORD_MAX });
    }
    if (wants("from_x")) {
        action.from_x = requireNumber(raw, "from_x", { min: exports.COORD_MIN, max: exports.COORD_MAX });
    }
    if (wants("from_y")) {
        action.from_y = requireNumber(raw, "from_y", { min: exports.COORD_MIN, max: exports.COORD_MAX });
    }
    if (wants("to_x"))
        action.to_x = requireNumber(raw, "to_x", { min: exports.COORD_MIN, max: exports.COORD_MAX });
    if (wants("to_y"))
        action.to_y = requireNumber(raw, "to_y", { min: exports.COORD_MIN, max: exports.COORD_MAX });
    if (wants("button")) {
        const rawButton = raw.button;
        if (isMissing(rawButton)) {
            // `right_click` is a right-button click; `click`/`double_click` default to left.
            action.button = type === "right_click" ? "right" : "left";
        }
        else if (typeof rawButton === "string" && exports.MOUSE_BUTTONS.includes(rawButton)) {
            action.button = rawButton;
        }
        else {
            throw new ActionValidationError(`"button" must be one of ${exports.MOUSE_BUTTONS.join(", ")}, got ${describe(rawButton)}`);
        }
    }
    if (wants("text")) {
        const text = readString(raw, "text");
        if (type === "type") {
            // Whitespace is meaningful, but an all-blank string types nothing.
            if (text === undefined || text.trim().length === 0) {
                throw new ActionValidationError('"type" requires non-empty "text"');
            }
            action.text = text;
        }
        else if (text !== undefined) {
            action.text = text;
        }
    }
    if (wants("keys"))
        action.keys = readKeys(raw);
    if (wants("dx"))
        action.dx = readNumber(raw, "dx", { min: -10_000, max: 10_000 }) ?? 0;
    if (wants("dy"))
        action.dy = readNumber(raw, "dy", { min: -10_000, max: 10_000 }) ?? 0;
    if (wants("ms")) {
        action.ms = readNumber(raw, "ms", { min: exports.WAIT_MIN_MS, max: exports.WAIT_MAX_MS }) ?? exports.WAIT_DEFAULT_MS;
    }
    if (wants("target"))
        action.target = requireNonEmptyString(raw, "target");
    if (wants("color")) {
        const color = readString(raw, "color");
        if (color !== undefined && color.trim().length > 0)
            action.color = color.trim();
    }
    if (wants("summary")) {
        const summary = readString(raw, "summary");
        if (summary !== undefined)
            action.summary = summary;
    }
    return action;
}
