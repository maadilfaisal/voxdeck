"use strict";
function chord(action) {
  if (action.type !== "key") return "";
  return (action.keys || [])
    .join("+")
    .toLowerCase()
    .replace(/\s/g, "")
    .replace(/control/g, "ctrl")
    .replace(/return/g, "enter");
}
function address(text) {
  if (!/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i.test(text))
    return "";
  try {
    const url = new URL(/^https?:/i.test(text) ? text : "https://" + text);
    return (
      url.hostname.replace(/^www\./, "") + url.pathname + url.search + url.hash
    );
  } catch {
    return "";
  }
}
function navigationGuard(history, action) {
  const past = history.filter((r) => r.ok).map((r) => r.action);
  const focus = (a) => ["ctrl+l", "alt+d", "f6"].includes(chord(a));
  if (focus(action) && past.filter(focus).length >= 2)
    return "Stopped before focusing the address bar a third time.";
  const last = past
    .filter((a) =>
      ["key", "type", "click", "double_click", "right_click"].includes(a.type),
    )
    .at(-1);
  if (
    chord(action) === "ctrl+enter" &&
    last?.type === "type" &&
    address(last.text.trim())
  )
    return "Stopped before Ctrl+Enter could change the address.";
  if (action.type !== "type") return "";
  const target = address(action.text.trim());
  if (
    target &&
    past.some((a) => a.type === "type" && address(a.text.trim()) === target)
  )
    return "Stopped before entering the same address again.";
  if (last && focus(last)) {
    const query = action.text.trim().toLowerCase().replace(/\s+/g, " ");
    if (
      past.some(
        (a, i) =>
          a.type === "type" &&
          i &&
          focus(past[i - 1]) &&
          a.text.trim().toLowerCase().replace(/\s+/g, " ") === query,
      )
    )
      return "Stopped before repeating the same search.";
  }
  return "";
}
module.exports = { navigationGuard };
