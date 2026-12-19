"use strict";

const { isIP } = require("node:net");
const { resolveApp, launchApp } = require("./desktop-apps");
const { parseStringPromise } = require("xml2js");
const SEARCH_HOST = "https://www.bing.com/search";

function parseSearchCommand(input) {
  const text = input
    .trim()
    .replace(/^(?:(?:hey|okay|ok) )?open ?dive[,!. ]+/i, "")
    .replace(/^(?:(?:can|could|would|will) you )?(?:please[, ]+)?/i, "")
    .replace(/[.!?]+$/, "");
  const browser = "(google chrome|chrome|firefox|browser)";
  const prefix = new RegExp(
    "^(?:(?:open|launch|start) (?:the )?" +
      browser +
      "(?:[,.;]\\s*|\\s+(?:and\\s+)?(?:then\\s+)?))?(?:search(?: the web)?(?: for)?|look up|google)\\s+",
    "i",
  );
  const match = prefix.exec(text);
  if (!match) return null;
  let query = text.slice(match[0].length).trim();
  const firstResult =
    /(?:[,.;]\s*|\s+(?:and\s+)?(?:then\s+)?)(?:click(?: on)?|open|follow) (?:on )?(?:the )?first (?:search )?result$/i;
  const openFirst = firstResult.test(query);
  if (openFirst)
    query = query
      .replace(firstResult, "")
      .replace(/[,;]\s*$/, "")
      .trim();
  const browserSuffix = new RegExp(
    "\\s+(?:in|on) (?:the )?" + browser + "$",
    "i",
  );
  const suffix = browserSuffix.exec(query);
  if (suffix) query = query.slice(0, suffix.index).trim();
  if (/^["“].*["”]$/.test(query)) query = query.slice(1, -1).trim();
  if (
    !query ||
    query.length > 300 ||
    /[\x00-\x1f\x7f]/.test(query) ||
    /\b(?:and then|then click|then open|then type|and click|and open|and send)\b/i.test(
      query,
    )
  )
    return null;
  const app =
    resolveApp(match[1] || suffix?.[1] || "browser") ||
    (!match[1] && !suffix ? resolveApp("chrome") : null);
  return { app, query, openFirst };
}

function searchUrl(query, format) {
  const url = new URL(SEARCH_HOST);
  url.searchParams.set("q", query);
  if (format) url.searchParams.set("format", format);
  return url;
}

const ignored = new Set([
  "how",
  "what",
  "where",
  "when",
  "which",
  "who",
  "why",
  "the",
  "for",
  "and",
  "are",
  "you",
  "get",
  "with",
  "from",
  "does",
  "can",
  "make",
]);
function words(text) {
  return (
    text
      .normalize("NFKD")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || []
  );
}

async function firstSearchResult(query, signal, fetchResult = fetch) {
  const response = await fetchResult(searchUrl(query, "rss"), {
    signal,
    redirect: "error",
    headers: { Accept: "application/rss+xml, application/xml" },
  });
  if (
    !response.ok ||
    !/xml|rss/i.test(response.headers.get("content-type") || "")
  )
    return null;
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 192 * 1024) return null;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const xml = Buffer.concat(chunks).toString("utf8");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return null;
  const tree = await parseStringPromise(xml);
  const first = tree.rss?.channel?.[0]?.item?.[0];
  if (
    typeof first?.link?.[0] !== "string" ||
    typeof first.title?.[0] !== "string"
  )
    return null;
  const url = new URL(first.link[0]);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !/^https?:$/.test(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    isIP(host.replace(/^\[|\]$/g, "")) ||
    !host.includes(".") ||
    /\.(?:local|localhost|internal|test|onion|lan|home|invalid)$/.test(host) ||
    /(?:^|\.)bing\.com$/.test(host) ||
    /\.(?:exe|msi|deb|rpm|dmg|zip|sh|apk|bat|ps1|appimage)$/i.test(url.pathname)
  )
    return null;

  const terms = [
    ...new Set(
      words(query).filter((word) => word.length > 2 && !ignored.has(word)),
    ),
  ];
  const normalize = (word) => (word.length > 4 ? word.replace(/s$/, "") : word);
  const headline = new Set(
    words(first.title[0] + " " + host + " " + url.pathname).map(normalize),
  );
  const matched = terms.filter((word) => headline.has(normalize(word))).length;
  if (!terms.length || matched < Math.min(2, terms.length)) return null;
  return url;
}

async function runSearch(command, signal, dependencies = {}) {
  if (!command.app) return { ok: false, error: "That browser is unavailable." };
  if (signal.aborted) return { ok: false, error: "aborted" };
  const { query, openFirst } = command;
  let result = null;
  if (openFirst) {
    try {
      result = await firstSearchResult(
        query,
        AbortSignal.any([signal, AbortSignal.timeout(2400)]),
        dependencies.fetch,
      );
    } catch {
      // Search remains available in the browser if the feed is unavailable.
    }
  }
  if (signal.aborted) return { ok: false, error: "aborted" };
  // Dispatch the final URL directly through the selected browser. The browser
  // uses its own open window and profile if it already has a running instance.
  const opened = await (dependencies.launch || launchApp)(
    command.app,
    signal,
    false,
    result || searchUrl(query),
  );
  if (!opened.ok) return opened;
  const summary = result
    ? "Opened the first result."
    : openFirst
      ? "Opened search results. The first result could not be verified."
      : "Opened search results.";
  return { ok: true, summary };
}

module.exports = { parseSearchCommand, runSearch };
