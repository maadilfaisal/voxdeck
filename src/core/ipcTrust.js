"use strict";
/**
 * Pure IPC sender-trust helpers.
 *
 * Electron IPC handlers receive `event.sender` (a WebContents). Secret-bearing
 * handlers must only answer the window that legitimately owns that surface:
 * key reveal/clear to Settings, clipboard writes to Settings or Onboarding,
 * dependency installs to Settings or Onboarding, and bar controls to the bar.
 * The helpers below keep the comparison logic testable without Electron.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.senderIs = senderIs;
exports.isTrustedSenderId = isTrustedSenderId;
exports.isTrustedSender = isTrustedSender;
exports.senderIdOf = senderIdOf;
/** Compare two WebContents-like objects by identity when available, else by id. */
function senderIs(sender, expected) {
    if (!sender || !expected)
        return false;
    if (sender === expected)
        return true;
    const s = sender;
    const e = expected;
    if (typeof s.isDestroyed === "function" && s.isDestroyed())
        return false;
    if (typeof e.isDestroyed === "function" && e.isDestroyed())
        return false;
    if (typeof s.id === "number" && typeof e.id === "number")
        return s.id === e.id;
    return false;
}
/** True when `senderId` matches any live trusted window id. */
function isTrustedSenderId(senderId, trustedIds) {
    if (typeof senderId !== "number" || !Number.isFinite(senderId))
        return false;
    return trustedIds.some((id) => typeof id === "number" && Number.isFinite(id) && id === senderId);
}
/** True when the sender is one of the explicitly trusted window objects. */
function isTrustedSender(sender, trusted) {
    if (!sender)
        return false;
    for (const expected of trusted) {
        if (senderIs(sender, expected))
            return true;
    }
    return false;
}
/** Extract a WebContents id defensively from an Electron event. */
function senderIdOf(event) {
    try {
        const sender = event?.sender;
        return typeof sender?.id === "number" && Number.isFinite(sender.id) ? sender.id : null;
    }
    catch {
        return null;
    }
}
