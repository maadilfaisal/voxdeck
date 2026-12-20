"use strict";
const apps = require("./desktop-apps"),
  sites = require("./direct-site"),
  web = require("./web-search");
const { parseLocalCommand } = require("../core/policy");
const seq = require("./app-sequence");
const aliases = new Map(
  Object.entries({
    "you tube": "youtube.com",
    youtube: "youtube.com",
    google: "google.com",
    github: "github.com",
    "git hub": "github.com",
    gmail: "mail.google.com",
    "google maps": "maps.google.com",
    "google drive": "drive.google.com",
    "google docs": "docs.google.com",
    wikipedia: "en.wikipedia.org",
    reddit: "reddit.com",
    linkedin: "linkedin.com",
    amazon: "amazon.com",
    stackoverflow: "stackoverflow.com",
    "stack overflow": "stackoverflow.com",
    instagram: "instagram.com",
    facebook: "facebook.com",
    netflix: "netflix.com",
    "whatsapp web": "web.whatsapp.com",
    bing: "bing.com",
    duckduckgo: "duckduckgo.com",
    "duck duck go": "duckduckgo.com",
    "monkey type": "monkeytype.com",
    monkeytype: "monkeytype.com",
    twitch: "twitch.tv",
    vimeo: "vimeo.com",
    pinterest: "pinterest.com",
  }),
);
const templates = new Map(
  Object.entries({
    "youtube.com": ["/results", "search_query"],
    "google.com": ["/search", "q"],
    "github.com": ["/search", "q"],
    "reddit.com": ["/search/", "q"],
    "en.wikipedia.org": ["/w/index.php", "search"],
    "wikipedia.org": ["https://en.wikipedia.org/w/index.php", "search"],
    "stackoverflow.com": ["/search", "q"],
    "amazon.com": ["/s", "k"],
    "bing.com": ["/search", "q"],
    "duckduckgo.com": ["/", "q"],
    "vimeo.com": ["/search", "q"],
    "twitch.tv": ["/search", "term"],
    "pinterest.com": ["/search/pins/", "q"],
  }),
);
const isBrowser = (a) =>
  ["google-chrome.desktop", "firefox_firefox.desktop"].includes(a?.id);
const normalize = (s) => s.trim().replace(/\s+/g, " ").toLowerCase();
const go =
  /^(?:open(?: up)?|switch to|bring up|visit|navigate to|launch|start|focus|show|go to|load) (.+)$/i;
function destination(value, browser) {
  let name = value
    .trim()
    .replace(/^https:\/\//i, "")
    .replace(/\s+dot\s+/gi, ".")
    .replace(/\s*\.\s+(?=com\b|org\b|net\b|io\b)/gi, ".");
  const suffix = name.match(
    / (?:in|on|using) (google chrome|chrome|firefox|browser)$/i,
  );
  if (suffix) {
    browser = apps.resolveApp(suffix[1]);
    name = name.slice(0, suffix.index);
  }
  const slash = name.indexOf("/");
  const root = slash < 0 ? name : name.slice(0, slash),
    path = slash < 0 ? "" : name.slice(slash);
  if (
    path &&
    (!/^\/[a-z0-9_~./%+-]*$/i.test(path) ||
      path.includes("..") ||
      /\.(?:exe|zip|sh|msi|deb|bat|cmd|appimage)$/i.test(path))
  )
    return null;
  const host = aliases.get(normalize(root)) || root;
  const parsed = sites.parseSite("open " + host);
  if (
    !parsed ||
    /\.(?:com|net|org)\.(?:com|net|org)$/i.test(parsed.url.hostname)
  )
    return null;
  if (path) parsed.url.pathname = path;
  if (browser) parsed.app = browser;
  return { kind: "site", ...parsed };
}
function scoped(site, query) {
  const t = templates.get(site.url.hostname.replace(/^www\./, ""));
  if (!t || site.url.pathname !== "/" || !query || query.length > 300)
    return null;
  const url = new URL(t[0], site.url);
  url.searchParams.set(t[1], query);
  return { ...site, url, query };
}
function plan(raw) {
  if (raw.length > 1400 || /[\x00-\x1f\x7f]/.test(raw)) return null;
  const text = raw
    .trim()
    .replace(/^(?:(?:hey|ok|okay) )?open ?dive[,!. ]+/i, "")
    .replace(/^(?:(?:can|could|would|will) you )?(?:please[, ]+)?/i, "")
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
  if (
    /^(?:open|visit|go to|launch|navigate to) .*\.(?:com|org|net)\.(?:com|org|net)\b/i.test(
      text,
    )
  )
    return {
      error: "The address has two endings. Please say the domain once.",
    };
  if (
    !/^(?:open|launch|switch to|bring up|focus|show|visit|navigate to|start|go to|load|close|quit|exit|search|look up|google|new tab)\b/i.test(
      text,
    )
  )
    return null;
  const direct = sites.parseSite(text);
  if (
    direct &&
    !/\.(?:com|net|org)\.(?:com|net|org)$/i.test(direct.url.hostname)
  )
    return { steps: [{ kind: "site", ...direct }] };
  const clauses = text.split(
    /(?:\s*[,;]+\s*|\. +| +(?:and then|then|and) +)(?:(?:and then|and|then) +)?(?=(?:open|visit|go to|navigate to|launch|load|show|start|close|quit|exit|switch to|focus|bring up|search|look up|google|click|play|select|choose|follow|press|type|write|scroll|send|submit|delete|download|buy|add|new tab|log in|sign in|find|watch)\b)/i,
  );
  if (clauses.length > 12)
    return { error: "Please split this into commands of 12 steps or fewer." };
  const steps = [];
  let browser = null,
    tail = "";
  function add(step) {
    const prev = steps.at(-1);
    if (
      ["site", "search", "tab"].includes(step.kind) &&
      (prev?.kind === "app" || (prev?.kind === "tab" && step.kind !== "tab")) &&
      prev.app.id === step.app.id
    )
      steps.pop();
    steps.push(step);
  }
  for (let i = 0; i < clauses.length; i++) {
    const part = clauses[i],
      prev = steps.at(-1),
      match = go.exec(part);
    if (/^(?:close|quit|exit) /i.test(part)) {
      const list = seq.parse(part);
      if (!list || !list.every((x) => x.close)) return null;
      for (const x of list) {
        add({ ...x, kind: "close" });
        if (browser?.id === x.app.id) browser = null;
      }
      continue;
    }
    if (
      /^(?:open|follow|click(?: on)?) (?:the )?first (?:search )?result$/i.test(
        part,
      ) &&
      prev?.kind === "search"
    ) {
      prev.openFirst = true;
      continue;
    }
    if (/^(?:search|look up|google) /i.test(part)) {
      const suffix = part.match(
        /^(?:search(?: for)?|look up) (.+?) (?:on|in) (.+)$/i,
      );
      const suffixSite = suffix && destination(suffix[2], browser);
      if (suffixSite) {
        const target = scoped(suffixSite, suffix[1]);
        if (!target) {
          add(suffixSite);
          tail = ["search for " + suffix[1], ...clauses.slice(i + 1)].join(
            " then ",
          );
          break;
        }
        add(target);
        continue;
      }
      const named = part.match(/^search (?!for )(?:on |in )?(.+?) for (.+)$/i);
      if (named && !/^(?:the web|the internet|web)$/i.test(named[1])) {
        const target = destination(named[1], browser);
        const step = target && scoped(target, named[2]);
        if (!step) {
          if (!target) return null;
          add(target);
          tail = ["search for " + named[2], ...clauses.slice(i + 1)].join(
            " then ",
          );
          break;
        }
        add(step);
        continue;
      }
      const q = web.parseSearchCommand(part);
      if (!q?.app) return null;
      if (prev?.kind === "site" && !/^search the web /i.test(part)) {
        const step = scoped(prev, q.query);
        if (!step) {
          tail = clauses.slice(i).join(" then ");
          break;
        }
        steps.pop();
        add(step);
        continue;
      }
      if (
        prev?.kind === "app" &&
        !isBrowser(prev.app) &&
        !/^search the web /i.test(part)
      ) {
        tail = clauses.slice(i).join(" then ");
        break;
      }
      if (
        browser &&
        !/ (?:in|on) (?:google chrome|chrome|firefox|browser)$/i.test(part)
      )
        q.app = browser;
      add({ kind: "search", ...q });
      continue;
    }
    const local = parseLocalCommand(part);
    if (local?.newTab) {
      add({
        kind: "tab",
        app:
          browser && !/\b(?:chrome|firefox)\b/i.test(part)
            ? browser
            : local.app,
      });
      continue;
    }
    if (match) {
      let target = match[1];
      const inline = target.match(
        /^(google chrome|chrome|firefox|browser) (?:to |on |at )?(.+)$/i,
      );
      if (inline && destination(inline[2])) {
        browser = apps.resolveApp(inline[1]);
        target = inline[2];
      }
      const items = target.split(/\s*,\s*(?:and )?|\s+and\s+/i);
      for (const item of items) {
        const app = apps.resolveApp(item);
        if (app) {
          if (isBrowser(app)) browser = app;
          add({ kind: "app", app });
          continue;
        }
        const site = destination(item, browser);
        if (!site) {
          if (
            prev?.query &&
            /^open (?:the )?first (?:video|result|link)$/i.test(part)
          ) {
            tail = clauses.slice(i).join(" then ");
            break;
          }
          return null;
        }
        add(site);
      }
      if (tail) break;
      continue;
    }
    if (
      steps.length &&
      /^(?:click|select|play|choose|watch|scroll|find|follow|press|type|write)\b/i.test(
        part,
      )
    ) {
      tail = clauses.slice(i).join(" then ");
      break;
    }
    return null;
  }
  if (!steps.length) return null;
  if (steps.length > 12)
    return { error: "Please split this into commands of 12 steps or fewer." };
  if (tail && (steps.some((s) => s.kind === "close") || steps.at(-1).monkey))
    return null;
  const seen = new Set(),
    unique = [];
  for (const step of steps) {
    const id = step.app.id;
    if (step.kind === "close")
      for (const item of seen)
        if (item.startsWith("site:" + id) || item.startsWith("search:" + id))
          seen.delete(item);
    const key =
      step.kind +
      ":" +
      id +
      ":" +
      (step.url?.href || "") +
      (step.kind === "search" ? normalize(step.query) : "");
    if (seen.has(key) && ["site", "search"].includes(step.kind)) {
      if (
        tail &&
        step === steps.at(-1) &&
        unique.at(-1)?.url?.href !== step.url?.href
      )
        return {
          error:
            "The destination repeats. Please give the last action separately.",
        };
      continue;
    }
    if (
      step.kind === "app" &&
      unique.at(-1)?.kind === "app" &&
      unique.at(-1).app.id === id
    )
      continue;
    seen.add(key);
    unique.push(step);
  }
  return { steps: unique, tail };
}
function label(s) {
  return s.kind === "close"
    ? "Close " + s.app.name
    : s.kind === "tab"
      ? "New tab in " + s.app.name
      : s.kind === "site"
        ? (s.query ? "Search " : "Open ") + s.url.hostname
        : s.kind === "search"
          ? "Search the web"
          : "Open " + s.app.name;
}
async function execute(plan, signal, approve, status, io = {}) {
  if (plan.error) throw Error(plan.error);
  const { steps } = plan;
  if (steps.some((s) => s.kind === "close")) {
    const warn = steps.some(
      (s) => s.kind === "close" && s.app.id === "firefox_firefox.desktop",
    )
      ? "Firefox quits all tabs without a save prompt. "
      : "";
    if (
      signal.aborted ||
      !(await approve(
        steps.map(label).join(" → ") + "? " + warn + "Save your work first.",
        signal,
      ))
    )
      return { summary: "Cancelled. Nothing changed." };
  }
  const launch = io.launch || apps.launchApp;
  let summary = "";
  for (const [i, s] of steps.entries()) {
    if (signal.aborted) return { summary: "Stopped." };
    status(i + 1 + "/" + steps.length + " · " + label(s) + "…");
    let r;
    if (s.kind === "close") {
      const result = await (io.close || seq.closeWindow)(s.app, signal);
      if (!["closed", "absent"].includes(result))
        throw Error("Check " + s.app.name + " before continuing.");
      r = { ok: true, summary: s.app.name + " closed." };
    } else if (s.kind === "site") r = await sites.runSite(s, signal, launch);
    else if (s.kind === "search")
      r = await web.runSearch(s, signal, { launch, fetch: io.fetch });
    else r = await launch(s.app, signal, s.kind === "tab");
    if (!r.ok) throw Error(r.error || "Stopped at " + label(s));
    summary = r.summary || r.detail || "Requested " + s.app.name + ".";
  }
  return {
    summary: (steps.length > 1 ? steps.length + " steps · " : "") + summary,
    tail: plan.tail,
  };
}
module.exports = { plan, execute, label, nativeOwner: apps.nativeOwner };

function remaining(plan) {
  const last = plan.steps.at(-1);
  const context =
    last.kind === "site"
      ? last.url.hostname + " in " + last.app.name
      : last.app.name;
  const requested = last.query
    ? " The search for " +
      JSON.stringify(last.query) +
      " was already requested."
    : "";
  return (
    "Already dispatched locally: " +
    context +
    "." +
    requested +
    " Never reopen the app, navigate via the address bar, or repeat an existing search. Verify the intended app/page is visible. If it is still loading wait briefly, and if the target cannot be verified stop with done. Only perform this remaining request: " +
    plan.tail
  );
}
function repeats(plan, a) {
  if (
    a.type === "key" &&
    /^(?:ctrl\+(?:l|t|n|enter|return)|alt\+d|f6)$/.test(
      (a.keys || []).join("+").toLowerCase().replace("control", "ctrl"),
    )
  )
    return true;
  if (a.type !== "type") return false;
  const typed = normalize(a.text)
    .replace(/^https?:\/\/(?:www\.)?/, "")
    .replace(/\/$/, "");
  return plan.steps.some(
    (s) =>
      (s.query && normalize(s.query) === typed) ||
      (s.url &&
        [s.url.hostname, s.url.href].some(
          (value) =>
            normalize(value)
              .replace(/^https?:\/\/(?:www\.)?/, "")
              .replace(/\/$/, "") === typed,
        )),
  );
}
function controls(task) {
  if (
    !/^(?:click|scroll|zoom|next tab|previous tab|switch to (?:the )?(?:next|previous) tab)\b/i.test(
      task,
    )
  )
    return null;
  const parts = task
    .replace(/[.!?]+$/, "")
    .split(
      /(?:,? +(?:and then|then|and) +|, +)(?=click |scroll |zoom |next tab|previous tab|switch to )/i,
    );
  if (parts.length > 8) return null;
  const out = [];
  for (const text of parts) {
    const target = text.match(
      /^click (?:on )?(?:the )?([\p{L}\p{N} _-]{1,70})$/iu,
    )?.[1];
    if (target && !/\b(?:then|and|or|first|second|third)\b/i.test(target)) {
      if (out.some((i) => i.target?.toLowerCase() === target.toLowerCase()))
        return null;
      out.push({ text, target });
      continue;
    }
    const match = parseLocalCommand(text);
    if (
      !match ||
      !["key", "scroll"].includes(match.action.type) ||
      !/^(?:scroll |zoom |next tab|previous tab|switch to (?:the )?(?:next|previous) tab)/i.test(
        text,
      )
    )
      return null;
    out.push({ text, match });
  }
  return out.length > 1 || out[0]?.target ? out : null;
}
Object.assign(module.exports, { controls, remaining, repeats });

const knownHosts = new Set(aliases.values());
module.exports.knownHost = host => knownHosts.has(host.toLowerCase());
