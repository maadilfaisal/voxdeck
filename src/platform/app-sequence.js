"use strict";
const { resolveApp, launchApp } = require("./desktop-apps");
const { execFile } = require("node:child_process");
const path = require("node:path");
const closable = new Set([
  "firefox_firefox.desktop",
  "chatgpt.desktop",
  "spotify_spotify.desktop",
  "google-chrome.desktop",
]);
function parse(text) {
  const clean = text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|okay) )?open ?dive[, .]+/, "")
    .replace(/^(?:(?:can|could|would) you )?(?:please[, ]+)?/, "")
    .replace(/[.!?]+$/, "");
  if (!/^(?:open|launch|start|close|quit|exit) /.test(clean)) return null;
  const parts = clean.split(
    /\s*[,.;]+\s*(?:(?:and then|and|then) )?| (?:and then|then|and) /,
  );
  if (parts.length > 8) return null;
  const steps = [];
  let close;
  for (let part of parts) {
    const match = part.match(/^(open|launch|start|close|quit|exit) (.+)$/);
    if (match) {
      close = /^(close|quit|exit)$/.test(match[1]);
      part = match[2];
    }
    if (
      close === undefined ||
      !part ||
      /^(?:open|launch|start|show|close|quit|exit) /.test(part)
    )
      return null;
    const app = resolveApp(part.replace(/^chat g[. ]+p[. ]+t$/, "chatgpt"));
    if (!app || (close && !closable.has(app.id))) return null;
    steps.push({ app, close });
  }
  return steps.some((s) => s.close) || steps.length > 1 ? steps : null;
}
function closeWindow(app, signal) {
  return new Promise((resolve, reject) => {
    execFile(
      "/usr/bin/python3",
      [
        "-I",
        path.resolve(__dirname, "../../native/window-action.py"),
        app.id,
        "approved-close",
      ],
      {
        env: { ...require("./desktop-apps").desktopEnv(), GDK_BACKEND: "x11" },
        signal,
        timeout: 5000,
      },
      (err, out) =>
        err
          ? reject(Error("Couldn’t verify " + app.name + ". Stopped."))
          : resolve(out.trim()),
    );
  });
}
async function run(
  steps,
  signal,
  approve,
  status,
  closeFn = closeWindow,
  openFn = launchApp,
) {
  const plan = steps
    .map((s) => (s.close ? "Close " : "Open ") + s.app.name)
    .join(" → ");
  if (steps.some((s) => s.close)) {
    const warning = steps.some(
      (s) => s.close && s.app.id === "firefox_firefox.desktop",
    )
      ? "Firefox will quit all tabs without a save prompt. Unsaved work may be lost."
      : "This closes all matching windows. Save your work first.";
    if (signal.aborted || !(await approve(plan + "? " + warning, signal)))
      return "Cancelled. No apps changed.";
  }
  const done = [];
  for (const { app, close } of steps) {
    if (signal.aborted) return "Stopped.";
    status(
      done.length +
        1 +
        "/" +
        steps.length +
        " · " +
        (close ? "Closing " : "Opening ") +
        app.name +
        "…",
    );
    if (close) {
      const result = await closeFn(app, signal);
      if (result === "pending")
        throw Error(
          "Check " + app.name + " for a prompt. Remaining steps stopped.",
        );
      if (!["absent", "closed"].includes(result))
        throw Error("Couldn’t check " + app.name + ". Stopped.");
      done.push(
        app.name + (result === "absent" ? " already closed" : " closed"),
      );
    } else {
      const result = await openFn(app, signal);
      if (!result.ok) throw Error(result.error);
      done.push("Requested " + app.name);
    }
  }
  return done.join(" · ");
}
module.exports = { parse, run, closeWindow };
