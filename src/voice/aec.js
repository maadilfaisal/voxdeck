"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createEchoCancelSource = createEchoCancelSource;
const node_child_process_1 = require("node:child_process");
const scrub_1 = require("../core/scrub");
function pactl(args) {
    return new Promise((resolve, reject) => {
        (0, node_child_process_1.execFile)("pactl", args, { timeout: 3000, env: (0, scrub_1.minimalChildEnv)() }, (err, stdout) => {
            if (err)
                reject(err);
            else
                resolve(String(stdout).trim());
        });
    });
}
const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * Linux only: load a transient PulseAudio/PipeWire echo-cancel source that
 * pairs the default microphone with the default speaker, so video or music
 * playing on XWayland is subtracted from the mic before it reaches the
 * model. Returns null when unavailable; callers then keep the normal input.
 * Disable with OPENDIVE_LIVE_AEC=0.
 */
async function createEchoCancelSource() {
    if (process.platform !== "linux")
        return null;
    if ((process.env.OPENDIVE_LIVE_AEC || "").trim() === "0")
        return null;
    try {
        // Independent queries run in parallel so setup stays off the critical path.
        const [defaultSource, defaultSink, existing] = await Promise.all([
            pactl(["get-default-source"]),
            pactl(["get-default-sink"]),
            pactl(["list", "short", "modules"]).catch(() => ""),
        ]);
        if (!defaultSource || !defaultSink)
            return null;
        if (defaultSource.includes(".monitor"))
            return null;
        // Remove stale modules left by a previous crash or hard kill, in parallel.
        const stale = existing
            .split("\n")
            .filter((line) => /opendive_mic_|opendive_aec_sink_/.test(line))
            .map((line) => line.split(/\s+/)[0])
            .filter((id) => /^\d+$/.test(id));
        await Promise.all(stale.map((id) => pactl(["unload-module", id]).catch(() => "")));
        const name = `opendive_mic_${process.pid}`;
        const sinkName = `opendive_aec_sink_${process.pid}`;
        const moduleId = await pactl([
            "load-module",
            "module-echo-cancel",
            `source_name=${name}`,
            `sink_name=${sinkName}`,
            `source_master=${defaultSource}`,
            `sink_master=${defaultSink}`,
            "aec_method=webrtc",
        ]);
        if (!/^\d+$/.test(moduleId))
            return null;
        let ready = false;
        const deadline = Date.now() + 1500;
        while (Date.now() < deadline) {
            const sources = await pactl(["list", "short", "sources"]).catch(() => "");
            if (sources.split("\n").some((line) => line.split(/\s+/)[1] === name)) {
                ready = true;
                break;
            }
            await sleepMs(80);
        }
        if (!ready) {
            await pactl(["unload-module", moduleId]).catch(() => "");
            return null;
        }
        // Only touch the defaults if loading the module actually moved them.
        const [nowSource, nowSink] = await Promise.all([
            pactl(["get-default-source"]).catch(() => defaultSource),
            pactl(["get-default-sink"]).catch(() => defaultSink),
        ]);
        const restores = [];
        if (nowSource !== defaultSource)
            restores.push(pactl(["set-default-source", defaultSource]).catch(() => ""));
        if (nowSink !== defaultSink)
            restores.push(pactl(["set-default-sink", defaultSink]).catch(() => ""));
        if (restores.length)
            await Promise.all(restores);
        let unloaded = null;
        return {
            name,
            moduleId,
            cleanup() {
                if (!unloaded) {
                    unloaded = pactl(["unload-module", moduleId]).then(() => undefined, () => undefined);
                }
                return unloaded;
            },
        };
    }
    catch {
        return null;
    }
}
