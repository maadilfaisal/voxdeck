"use strict";
// Resolve only known desktop applications. Voice input is never an executable,
// path, argument, URI, desktop ID or shell fragment.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const childProcess = require("node:child_process");
const home = os.homedir();
const system = "/usr/share/applications";
const snap = "/var/lib/snapd/desktop/applications";
const user = path.join(home, ".local/share/applications");
const userFlatpak = path.join(
  home,
  ".local/share/flatpak/exports/share/applications",
);
const ownDir = (dir) => dir === user || dir === userFlatpak;
const catalog = new Map();
const byId = new Map();
let indexedApps = new Map();
let indexExpires = 0;

function refreshInstalledApps() {
  if (Date.now() < indexExpires) return;
  indexExpires = Date.now() + 30000;
  const found = new Map();
  for (const dir of [
    user,
    userFlatpak,
    system,
    snap,
    "/usr/local/share/applications",
    "/var/lib/flatpak/exports/share/applications",
  ]) {
    let files;
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const id of files) {
      if (!/^[a-z0-9._-]+\.desktop$/i.test(id) || byId.has(id)) continue;
      try {
        const candidate = path.join(dir, id);
        const owner = ownDir(dir) ? process.getuid() : 0;
        const stat = fs.lstatSync(candidate);
        if (
          !stat.isFile() ||
          stat.uid !== owner ||
          stat.size > 512 * 1024 ||
          stat.mode & 0o022
        )
          continue;
        const metadata = section(
          fs.readFileSync(candidate, "utf8"),
          "Desktop Entry",
        );
        const name = metadata.get("Name");
        if (!name || name.length > 150) continue;
        const entry = { id, name, dir };
        if (!verifiedFile(entry)) continue;
        const key = name.toLowerCase().replace(/\s+/g, " ").trim();
        if (found.has(key)) found.set(key, null);
        else found.set(key, entry);
      } catch {
        continue;
      }
    }
  }
  indexedApps = found;
}
function installedMatch(target) {
  refreshInstalledApps();
  return indexedApps.get(target);
}
const executablePath = "/usr/local/bin:/usr/bin:/bin:/snap/bin";
function add(id, name, aliases = [], dir = system, userExec = null) {
  const entry = { id: id + ".desktop", name, dir, userExec };
  byId.set(entry.id, entry);
  for (const alias of [name, ...aliases]) {
    const key = alias.toLowerCase();
    if (!catalog.has(key)) catalog.set(key, []);
    catalog.get(key).push(entry);
  }
}
add("google-chrome", "Google Chrome", [
  "chrome",
  "chrome browser",
  "google chrome browser",
]);
add(
  "firefox_firefox",
  "Firefox",
  ["fire fox", "mozilla firefox", "firefox browser"],
  snap,
);
add("org.gnome.Nautilus", "Files", [
  "file manager",
  "file explorer",
  "nautilus",
  "files manager",
]);
add("org.gnome.Terminal", "Terminal", [
  "gnome terminal",
  "a terminal",
  "terminal window",
]);
add("org.gnome.Calculator", "Calculator", ["gnome calculator", "a calculator"]);
add("org.gnome.Calendar", "Calendar", ["gnome calendar"]);
add("org.gnome.Settings", "Settings", [
  "system settings",
  "ubuntu settings",
  "gnome settings",
]);
add("org.gnome.TextEditor", "Text Editor", [
  "text edit",
  "gnome text editor",
  "gedit",
  "notepad",
  "a text editor",
]);
add("org.gnome.SystemMonitor", "System Monitor", [
  "task manager",
  "gnome system monitor",
]);
add("org.gnome.clocks", "Clocks", ["clock"]);
add("org.gnome.Evince", "Document Viewer", ["pdf viewer", "evince"]);
add("org.gnome.eog", "Image Viewer", ["eye of gnome"]);
add("org.gnome.Shotwell", "Shotwell", ["photos", "photo manager"]);
add("org.gnome.Totem", "Videos", ["video player", "totem"]);
add("org.gnome.Rhythmbox3", "Rhythmbox", ["rhythm box"]);
add("org.gnome.FileRoller", "File Roller", ["archive manager"]);
add("org.gnome.Logs", "Logs", ["gnome logs"]);
add("org.gnome.Characters", "Characters");
add("org.gnome.baobab", "Disk Usage Analyzer", ["baobab"]);
add("org.gnome.font-viewer", "Fonts", ["font viewer"]);
add("com.mattjakeman.ExtensionManager", "Extension Manager", [
  "gnome extension manager",
]);
add("libreoffice-startcenter", "LibreOffice", ["libre office"]);
for (const component of ["Writer", "Calc", "Impress", "Draw", "Math"]) {
  add("libreoffice-" + component.toLowerCase(), "LibreOffice " + component, [
    "libre office " + component,
    component,
  ]);
}
add("chatgpt", "ChatGPT", ["chat gpt", "chat g p t", "chatgpt desktop"]);
add("cursor", "Cursor", ["cursor editor", "cursor ide"]);
const codeAliases = [
  "vs code",
  "v s code",
  "vscode",
  "visual studio code editor",
];
add("com.microsoft.VSCode", "Visual Studio Code", codeAliases);
add("code_code", "Visual Studio Code", codeAliases, snap);
add("spotify_spotify", "Spotify", [], snap);
add("steam_steam", "Steam", [], snap);
add(
  "thunderbird_thunderbird",
  "Thunderbird Mail",
  ["thunderbird", "mozilla thunderbird"],
  snap,
);
add(
  "snap-store_snap-store",
  "App Center",
  ["ubuntu app center", "software center", "app centre"],
  snap,
);

function section(text, wanted) {
  let active = false;
  const fields = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("[")) {
      if (active) break;
      active = line.trim() === "[" + wanted + "]";
    } else if (active) {
      const split = line.indexOf("=");
      if (split > 0)
        fields.set(line.slice(0, split).trim(), line.slice(split + 1).trim());
    }
  }
  return fields;
}

function defaultBrowser() {
  try {
    const f = path.join(
      process.env.XDG_CONFIG_HOME || path.join(home, ".config"),
      "mimeapps.list",
    );
    const defaults = section(
      fs.readFileSync(f, "utf8"),
      "Default Applications",
    );
    const id = (
      defaults.get("x-scheme-handler/https") ||
      defaults.get("x-scheme-handler/http") ||
      ""
    ).split(";")[0];
    if (id === "google-chrome.desktop" || id === "firefox_firefox.desktop")
      return byId.get(id);
  } catch {
    /* Unknown default: leave selection to the normal planner. */
  }
  return null;
}
function executable(exe) {
  if (!exe) return false;
  const choices = path.isAbsolute(exe)
    ? [exe]
    : executablePath.split(":").map((d) => path.join(d, exe));
  return choices.some((file) => {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  });
}
function verifiedFile(entry) {
  if (!entry) return null;
  const file = path.join(entry.dir, entry.id);
  try {
    const stat = fs.lstatSync(file);
    if (
      !stat.isFile() ||
      stat.size > 512 * 1024 ||
      stat.uid !== (ownDir(entry.dir) ? process.getuid() : 0) ||
      stat.mode & 0o022
    )
      return null;
    const fields = section(fs.readFileSync(file, "utf8"), "Desktop Entry");
    if (
      fields.get("Type") !== "Application" ||
      ["Hidden", "NoDisplay", "Terminal"].some((k) =>
        /^true$/i.test(fields.get(k) || ""),
      )
    )
      return null;
    const command = fields.get("Exec") || "";
    if (entry.userExec && command !== entry.userExec) return null;
    const executableName = command.split(/\s+/)[0];
    if (
      !executable(executableName) ||
      (fields.has("TryExec") && !executable(fields.get("TryExec")))
    )
      return null;
    return file;
  } catch {
    return null;
  }
}
function resolveApp(input) {
  if (
    typeof input !== "string" ||
    input.length > 160 ||
    /[\x00-\x1f\x7f]/.test(input)
  )
    return null;
  const target = input
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:(?:hey|ok|okay) )?open ?dive[,! .]+/, "")
    .replace(/^(?:(?:can|could|would|will) you )?(?:please[, ]+)?/, "")
    .replace(/^(?:open|launch|start|show)[, ]+/, "")
    .replace(/^(?:the|my) /, "")
    .replace(/[.!?,]+$/, "")
    .replace(/[, ]+please$/, "")
    .replace(/ (?:app|application)$/, "")
    .trim();
  const entries = /^(?:web |internet |default |default web )?browser$/.test(
    target,
  )
    ? [defaultBrowser()]
    : catalog.get(target) || [];
  for (const entry of entries) {
    if (verifiedFile(entry)) return { id: entry.id, name: entry.name };
  }
  const installed = installedMatch(target);
  if (verifiedFile(installed))
    return { id: installed.id, name: installed.name };
  return null;
}
function desktopEnv() {
  const env = { HOME: home, PATH: executablePath };
  for (const k of [
    "USER",
    "LOGNAME",
    "LANG",
    "LANGUAGE",
    "LC_ALL",
    "LC_CTYPE",
    "LC_MESSAGES",
    "TZ",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "DBUS_SESSION_BUS_ADDRESS",
    "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP",
    "XDG_SESSION_TYPE",
    "XDG_SESSION_DESKTOP",
    "XDG_DATA_HOME",
    "XDG_DATA_DIRS",
    "XDG_CONFIG_HOME",
    "XDG_CONFIG_DIRS",
    "XDG_CACHE_HOME",
    "SSH_AUTH_SOCK",
    "AT_SPI_BUS_ADDRESS",
  ]) {
    if (process.env[k]) env[k] = process.env[k];
  }
  return env;
}
function installedMatchIfNeeded(curated, name) {
  return curated
    ? null
    : installedMatch(name.toLowerCase().replace(/\s+/g, " ").trim());
}
let dockHandler = null;
function setDockHandler(fn) {
  dockHandler = fn;
}
async function activateExisting(id, signal) {
  if (
    !process.resourcesPath ||
    (!/^[A-Za-z_][a-zA-Z0-9_-]*(?:\.[A-Za-z_][a-zA-Z0-9_-]*)+\.desktop$/.test(
      id,
    ) &&
      ![
        "chatgpt",
        "spotify_spotify",
        "google-chrome",
        "firefox_firefox",
        "cursor",
        "code_code",
      ].includes(id.slice(0, -8)))
  )
    return false;
  const result = await new Promise((resolve) => {
    childProcess.execFile(
      path.resolve(__dirname, "../../native/focus-app"),
      [id, dockHandler ? "dock" : "focus"],
      { env: desktopEnv(), signal, timeout: 550 },
      (err, out) => resolve(err ? (err.killed ? "uncertain" : "") : out.trim()),
    );
  });
  if (result === "uncertain")
    throw Error("Activation not confirmed. Stopped to avoid opening it twice.");
  if (result === "focus") return true;
  if (/^dock:[1-9]$/.test(result) && dockHandler && !signal?.aborted)
    return dockHandler(result.slice(-1), signal);
  return false;
}
async function launchApp(app, signal, newTab = false, browserUrl = null) {
  if (signal?.aborted) return { ok: false, error: "aborted" };
  const curated = byId.get(app?.id);
  const indexed =
    typeof app?.name === "string"
      ? installedMatchIfNeeded(curated, app.name)
      : null;
  const entry = curated || (indexed?.id === app?.id ? indexed : null);
  const file = entry && app?.name === entry.name && verifiedFile(entry);
  if (!file)
    return {
      ok: false,
      error: "That application is not available for direct launch.",
    };
  if (
    (newTab || browserUrl) &&
    !["google-chrome.desktop", "firefox_firefox.desktop"].includes(entry.id)
  )
    return { ok: false, error: "Choose Chrome or Firefox for a new tab." };
  if (!newTab && !browserUrl && (await activateExisting(app.id, signal)))
    return { ok: true, detail: "Activated " + app.name };
  if (signal?.aborted) return { ok: false, error: "aborted" };
  const args = ["launch", file];
  if (browserUrl) {
    if (
      !(browserUrl instanceof URL) ||
      !/^https?:$/.test(browserUrl.protocol) ||
      browserUrl.username ||
      browserUrl.password ||
      browserUrl.href.length > 4096
    )
      return { ok: false, error: "Invalid browser result address." };
    args.push(browserUrl.href);
  } else if (newTab) {
    args.push("about:blank");
  }
  return new Promise((resolve) => {
    let child, timer;
    let done = false;
    function finish(result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      resolve(result);
    }
    function cancel() {
      try {
        child?.kill("SIGTERM");
      } catch {}
      finish({ ok: false, error: "aborted" });
    }
    const failure = {
      ok: false,
      error: "Could not launch " + entry.name + ".",
    };
    try {
      child = childProcess.spawn("/usr/bin/gio", args, {
        env: desktopEnv(),
        cwd: home,
        shell: false,
        stdio: "ignore",
        detached: true,
      });
      child.once("error", () => finish(failure));
      child.once("exit", (code) => finish(code === 0 ? { ok: true } : failure));
      signal?.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {}
        finish({
          ok: false,
          error: entry.name + " did not confirm its launch.",
        });
      }, 4000);
      if (signal?.aborted) cancel();
    } catch {
      finish(failure);
    }
  });
}
function parseAppLaunches(text) {
  const clauses = text.trim().split(/\s*,?\s+(?:and then|then|and)\s+/i);
  if (clauses.length < 2 || clauses.length > 5) return null;
  if (!clauses.every((clause) => /^(?:open|start|launch)\s+/i.test(clause)))
    return null;
  const apps = clauses.map(resolveApp);
  return apps.every(Boolean) ? apps : null;
}

function nativeOwner(app) {
  if (
    !app ||
    ["google-chrome.desktop", "firefox_firefox.desktop"].includes(app.id)
  )
    return null;
  const entry = byId.get(app.id) || installedMatch(app.name.toLowerCase());
  const file = entry?.id === app.id && verifiedFile(entry);
  if (!file) return null;
  try {
    const binary = section(fs.readFileSync(file, "utf8"), "Desktop Entry")
      .get("Exec")
      .split(/\s+/)[0];
    if (!/^(?:\/usr\/bin\/)?[a-zA-Z0-9_.-]+$/.test(binary)) return null;
    const exe = fs.realpathSync(path.join("/usr/bin", path.basename(binary)));
    if (
      /\/(?:sh|bash|env|flatpak|snap|java|electron|gjs|python[.0-9]*)$/.test(
        exe,
      )
    )
      return null;
    return (token) => {
      const pid = /^(?:atspi|x11):(\d+):/.exec(token)?.[1];
      try {
        return !!pid && fs.readlinkSync("/proc/" + pid + "/exe") === exe;
      } catch {
        return false;
      }
    };
  } catch {
    return null;
  }
}
module.exports = {
  nativeOwner,
  setDockHandler,
  desktopEnv,
  resolveApp,
  launchApp,
  refreshInstalledApps,
  parseAppLaunches,
};
