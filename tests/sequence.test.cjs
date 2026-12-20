const { test } = require("node:test");
const assert = require("node:assert/strict");
// The same fixture catalog works on a headless runner without installed apps.
const apps = require("../src/platform/desktop-apps");
const catalog = [
  ["Google Chrome", "google-chrome", "chrome", "browser"],
  ["Firefox", "firefox_firefox"],
  ["Spotify", "spotify_spotify"],
  ["Calculator", "org.gnome.Calculator"],
  ["Files", "org.gnome.Nautilus"],
  ["ChatGPT", "chatgpt", "chat gpt"],
];
apps.resolveApp = (name) => {
  const key = name
    .toLowerCase()
    .replace(/^open /, "")
    .replace(/[.!?]$/, "");
  const app = catalog.find(
    ([title, , ...aliases]) =>
      title.toLowerCase() === key || aliases.includes(key),
  );
  return app ? { id: app[1] + ".desktop", name: app[0] } : null;
};
const {
  plan,
  execute,
  controls,
  repeats,
  remaining,
} = require("../src/platform/sequence");
async function dispatch(text, { approve = true, stopAfter = 0 } = {}) {
  const sequence = plan(text);
  assert(sequence, text);
  const controller = new AbortController(),
    calls = [];
  await execute(
    sequence,
    controller.signal,
    async () => approve,
    () => {},
    {
      launch: async (app, signal, tab, url) => {
        calls.push([app.name, url?.href || tab || false]);
        if (calls.length === stopAfter) controller.abort();
        return { ok: true };
      },
      close: async (app) => {
        calls.push(["close", app.name]);
        return "closed";
      },
      fetch: async () => {
        throw Error("No network in tests");
      },
    },
  );
  return calls;
}
const chain =
  "Open Firefox, search YouTube for jazz, then open Spotify and Calculator";
test("resolves a browser, scoped search and two native apps in order", async () => {
  assert.deepEqual(await dispatch(chain), [
    ["Firefox", "https://youtube.com/results?search_query=jazz"],
    ["Spotify", false],
    ["Calculator", false],
  ]);
});
test("one handoff for a typing test, including natural trailing words", async () => {
  assert.deepEqual(
    await dispatch(
      "Open Chrome and open Monkeytype.com and start typing test on it",
    ),
    [["Google Chrome", "https://monkeytype.com/"]],
  );
});
test("keeps paths case-sensitive and reuses the requested browser", async () => {
  assert.deepEqual(
    await dispatch(
      "Open Firefox. Go to example.org. Then open github.com/OpenAI and open Files.",
    ),
    [
      ["Firefox", "https://example.org/"],
      ["Firefox", "https://github.com/OpenAI"],
      ["Files", false],
    ],
  );
});
test("deduplicates URLs and searches, preserves intentional tabs", async () => {
  assert.equal(
    (await dispatch("Open Chrome then open example.org then open example.org"))
      .length,
    1,
  );
  assert.equal(
    (
      await dispatch(
        "Open Firefox and search for red apples then search for red apples",
      )
    ).length,
    1,
  );
  assert.equal(
    (await dispatch("Open Firefox and open a new tab then open a new tab"))
      .length,
    2,
  );
});
test("denial and cancellation stop the remaining actions", async () => {
  assert.deepEqual(
    await dispatch("close spotify and open example.org", { approve: false }),
    [],
  );
  assert.equal((await dispatch(chain, { stopAfter: 1 })).length, 1);
});
test("a failed first-result lookup falls back to the results page once", async () => {
  assert.deepEqual(
    await dispatch(
      "Open Firefox and search for cats and click on the first result",
    ),
    [["Firefox", "https://www.bing.com/search?q=cats"]],
  );
});
test("visual handoff has only remaining work and blocks repeated navigation", () => {
  const p = plan(
    "open YouTube and search for physics and play the first video",
  );
  assert.equal(p.tail, "play the first video");
  assert.match(remaining(p), /physics/);
  assert(repeats(p, { type: "type", text: "physics" }));
  assert(repeats(p, { type: "key", keys: ["ctrl", "l"] }));
});
test("local controls distinguish tabs, scroll, zoom and named controls", () => {
  assert.equal(controls("scroll down then zoom in and next tab").length, 3);
  assert.equal(controls("click Settings and then click Appearance").length, 2);
  assert.equal(controls("click Send and then click Send"), null);
});
test("does not turn ambiguous or unsafe input into direct launches", () => {
  for (const text of [
    "open file:///etc/passwd",
    "open 127.0.0.1",
    "open unknown app xyz",
    "open https://user@example.com",
    "open foo.local",
    "open foo.org/something.sh",
    "open example.org and delete my files",
    "open javascript:alert(1)",
    "type open chrome",
    "don't open spotify",
    "open example.com; reboot",
  ])
    assert.equal(plan(text), null, text);
  assert(plan("open chrome and open example.com.com").error);
});

test("a destination fills the requested tab without opening a stray blank tab", async () => {
  for (const browser of ["Chrome", "Firefox"]) {
    for (const destination of [
      "go to example.org",
      "search for jazz",
      "open github.com",
    ]) {
      const calls = await dispatch(
        `Open ${browser} and open a new tab then ${destination}`,
      );
      assert.equal(calls.length, 1);
      assert.equal(
        calls[0][0],
        browser === "Chrome" ? "Google Chrome" : browser,
      );
      assert.match(calls[0][1], /^https:/);
    }
  }
  assert.equal(
    (await dispatch("Open Firefox and open a new tab then open a new tab"))
      .length,
    2,
  );
});

test("ordered app pairs and website handoffs across spoken separators", async () => {
  for (const link of [" then ", " and ", ", then ", ". ", ", and then "]) {
    for (const [a] of catalog) {
      for (const [b] of catalog) {
        if (a === b) continue;
        const command = "Open " + a + link + "open " + b;
        assert.deepEqual(
          await dispatch(command),
          [
            [a, false],
            [b, false],
          ],
          command,
        );
      }
    }
    for (const browser of ["Google Chrome", "Firefox"]) {
      for (const domain of [
        "example.org",
        "example.net",
        "docs.python.org",
        "github.com/OpenAI",
        "www.wikipedia.org",
      ]) {
        const start = "Open " + browser + link;
        const destination = "go to " + domain;
        const expected = [[browser, new URL("https://" + domain).href]];
        for (const chain of [
          destination,
          "open a new tab" + link + destination,
          destination + link + destination,
        ]) {
          assert.deepEqual(
            await dispatch(start + chain),
            expected,
            start + chain,
          );
        }
      }
    }
  }
});
