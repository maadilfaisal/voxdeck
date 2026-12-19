"use strict";
const { resolveApp, launchApp } = require("./desktop-apps");
const { isIP } = require("node:net");
function parseSite(input) {
  const s = input
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:(?:hey|okay) )?open ?dive[, .]+/, "")
    .replace(/^(?:(?:can|could|would) you )?(?:please[, ]+)?/, "")
    .replace(/[.!?]+$/, "")
    .replace(/[,;.]+ +/g, " then ")
    .replace(/\bthen (?:and )?(?:then )?/g, "then ")
    .replace(/\bfire fox\b/g, "firefox")
    .replace(/\bmonkey type\b/g, "monkeytype")
    .replace(/ +dot +/g, ".")
    .replace(/ *\. +(?=com\b|org\b|net\b|io\b)/g, ".");
  const m =
    /^(?:(?:open|launch|start|switch to|go to) (google chrome|chrome|firefox|browser) (?:and then |then |and )?)?(open|visit|go to|navigate to|load|start)(?: up)? (?:the )?([a-z0-9.-]+)(?: (?:in|on) (google chrome|chrome|firefox|browser))?( (?:and then |then |and )?(?:start|begin|take) (?:the |a |my )?(?:typing |typing speed |speed typing )?test(?: (?:on (?:it|there|that site|that website)|there|for me))?)?$/.exec(
      s,
    );
  if (!m || (m[1] && m[4])) return null;
  let host = m[3];
  if (host === "monkeytype") host = "monkeytype.com";
  const monkey = /^(www\.)?monkeytype\.com$/.test(host);
  if ((m[5] || m[2] === "start") && !monkey) return null;
  if (
    host.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(host) ||
    /(^|\.)(?:localhost|local|home|internal|lan|test|invalid|onion|exe|zip|sh|bat|deb|msi)$/.test(
      host,
    ) ||
    /(^|\.)xn--/.test(host) ||
    isIP(host)
  )
    return null;
  const app = resolveApp(m[1] || m[4] || "browser");
  if (
    !app ||
    !["google-chrome.desktop", "firefox_firefox.desktop"].includes(app.id)
  )
    return null;
  return { app, url: new URL("https://" + host + "/"), monkey };
}
async function runSite(cmd, signal, launch = launchApp) {
  const result = await launch(cmd.app, signal, false, cmd.url);
  if (!result.ok) return result;
  return {
    ok: true,
    summary: cmd.monkey
      ? "Monkeytype · Start typing to begin the test."
      : "Sent " + cmd.url.hostname + " to " + cmd.app.name + ".",
  };
}
function unresolvedNavigation(task) {
  return (
    /^(?:(?:hey|okay) open ?dive[, ]+)?(?:(?:can|could|would) you )?(?:please )?(?:go to|open|visit|launch|start|navigate to|load|switch to)\b/i.test(
      task,
    ) && /\bmonkey\s*type\b/i.test(task)
  );
}
module.exports = { parseSite, runSite, unresolvedNavigation };
