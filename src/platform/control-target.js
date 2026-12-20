"use strict";

function pick(action, controls) {
  if (!["click","double_click","right_click"].includes(action.type)) return null;
  if (!Number.isFinite(action.x) || !Number.isFinite(action.y)) throw Error("The pointer target is invalid.");
  const hits = controls.filter(c => c.window && c.control && c.name && c.box?.length === 4 &&
    action.x >= c.box[0] && action.x <= c.box[2] && action.y >= c.box[1] && action.y <= c.box[3] &&
    (!action.target || c.name.toLowerCase() === action.target.toLowerCase()));
  const unique = [...new Map(hits.map(c => [c.window+"|"+c.control,c])).values()];
  if (unique.length !== 1) throw Error("Could not identify one control at that position. Stopped before clicking.");
  return unique[0];
}
module.exports = {pick};
