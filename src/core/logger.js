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
exports.EventLogger = void 0;
/**
 * JSONL event + timing logger. Every run gets runs/<timestamp>-<label>/events.jsonl.
 * No secrets are ever written here; only action metadata and timings.
 */
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const scrub_1 = require("./scrub");
class EventLogger {
    dir;
    file;
    runId;
    startedAt = Date.now();
    seq = 0;
    constructor(label, root = process.env.OPENDIVE_RUNS_DIR || path.resolve(process.cwd(), "runs")) {
        this.runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${label.replace(/[^a-z0-9_-]+/gi, "-").slice(0, 32) || "run"}`;
        this.dir = path.join(root, this.runId);
        fs.mkdirSync(this.dir, { recursive: true });
        this.file = path.join(this.dir, "events.jsonl");
    }
    write(type, data = {}) {
        this.seq += 1;
        const secrets = (0, scrub_1.secretValuesFromEnv)();
        const event = {
            seq: this.seq,
            ts: Date.now(),
            relMs: Date.now() - this.startedAt,
            type: (0, scrub_1.scrubSecrets)(type, secrets),
            ...(0, scrub_1.scrubValue)(data, secrets),
        };
        try {
            fs.appendFileSync(this.file, (0, scrub_1.scrubSecrets)(JSON.stringify(event), secrets) + "\n", "utf8");
        }
        catch {
            // Logging must never take down the agent loop.
        }
    }
    close() {
        this.write("log.closed", {});
    }
}
exports.EventLogger = EventLogger;
