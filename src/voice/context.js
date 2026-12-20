"use strict";

const apps = require("../platform/desktop-apps");
const { DANGEROUS_TYPED_RE, parseLocalCommand } = require("../core/policy");

// Read only accessibility metadata. Never infer a destination from screen pixels.
function fieldKey(snapshot) {
  const f = snapshot?.focused;
  if (!snapshot?.ok || !snapshot.window || !f?.control || !f.editable ||
      f.password || f.sensitive || f.terminal || !/^(entry|text|paragraph|edit bar|document text)$/i.test(f.role))
    return null;
  return JSON.stringify([snapshot.window, f.control]);
}

function shorthand(text, editing) {
  const clean = text.trim().replace(/[.!?]+$/, "");
  const back = /^(?:take me (?:back )?to|back to|bring (?:up|back)|switch back to|let me use) (.+)$/i.exec(clean);
  const name = back?.[1] ?? clean;
  if (!back && (editing || !/^(?:calculator|firefox|chrome|google chrome|spotify|files|calendar|settings|terminal|text editor|visual studio code)$/i.test(name))) return null;
  if (!/^[\p{L}\d .+-]{1,64}$/u.test(name) || !apps.resolveApp(name)) return null;
  return "open " + name;
}

const command = /^(?:hey |ok(?:ay)? |vox ?deck|open ?dive|can you|could you|would you|will you|please|open|launch|start|begin|end dictation|finish dictation|command mode|automatic mode|dictation mode|stop|pause|cancel|go to|go back|go forward|go home|go to sleep|take me|switch|back to|bring|let me use|show|visit|navigate|focus|load|close|quit|exit|search|look up|google|click|right click|double click|tap|press|hit|type|write|dictate|scroll|zoom|next tab|previous tab|new tab|new window|copy|paste|cut|undo|redo|select|save|refresh|reload|play|find|send|submit|buy|delete|remove|download|upload|accept|discard|correction|change that|replace that|never mind|nevermind|forget that|use that|use draft|keep it|literal|sign in|log in|summarize|explain|translate|describe|compare|create|move|rename|look for|ask chatgpt|calculate|compute|solve|add|subtract|multiply|divide|what is|what's)\b/i;

function plain(text) {
  if (/^in (?:the same|this) window[, ]+click\b/i.test(text.trim())) return false;
  const value = text.trim();
  return !!value && !/[\x00-\x1f\x7f]/.test(text) && !command.test(value.replace(/^please[, ]+(?!(?:stop|cancel)\b)/i,"")) &&
    !DANGEROUS_TYPED_RE.test(value) && !require("../platform/calculator").parse(value) && !parseLocalCommand(value);
}

module.exports = { fieldKey, shorthand, plain };
