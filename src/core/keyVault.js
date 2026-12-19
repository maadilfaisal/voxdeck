"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.isWeakSafeStorageBackend = isWeakSafeStorageBackend;
exports.selectedSafeStorageBackend = selectedSafeStorageBackend;
exports.keyStorageInfo = keyStorageInfo;
exports.isKeysEnvelope = isKeysEnvelope;
exports.normalizeKeys = normalizeKeys;
exports.encodeKeysEnvelope = encodeKeysEnvelope;
exports.decodeKeysText = decodeKeysText;
exports.readKeysFile = readKeysFile;
exports.writeKeysFile = writeKeysFile;
exports.isSafeStorageAvailable = safeIsAvailable;
/**
 * Encrypted key storage using Electron safeStorage when available.
 *
 * On-disk format (encrypted):
 *   { "format": "opendive-keys", "version": 1, "encrypted": true, "ciphertext": "<base64>" }
 * where ciphertext is safeStorage.encryptString(JSON.stringify(keys)).
 *
 * Legacy plaintext keys.json files (a flat object of key fields) are migrated
 * in place on read when safeStorage is available. When it is not available
 * (for example a headless Linux session without a keyring), keys stay in a
 * plaintext file written with mode 0600 inside a 0700 directory.
 */
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
/**
 * Linux safeStorage can fall back to `basic_text`, a hardcoded obfuscation
 * that is not real encryption. Treat it as unavailable so keys are never
 * reported as encrypted at rest with that backend.
 */
function isWeakSafeStorageBackend(backend) {
    return typeof backend === "string" && backend.trim().toLowerCase() === "basic_text";
}
/** Read the selected backend defensively; null when the platform has none. */
function selectedSafeStorageBackend(storage) {
    if (!storage)
        return null;
    try {
        if (typeof storage.getSelectedStorageBackend !== "function")
            return null;
        const backend = storage.getSelectedStorageBackend();
        return typeof backend === "string" && backend.trim() ? backend.trim() : null;
    }
    catch {
        return null;
    }
}
/** Status shown in Settings without exposing any key material. */
function keyStorageInfo(storage, encryptedAtRest) {
    const backend = selectedSafeStorageBackend(storage) || "none";
    const weakBackend = isWeakSafeStorageBackend(backend);
    return {
        encrypted: Boolean(encryptedAtRest) && !weakBackend,
        backend,
        weakBackend,
    };
}
const defaultFs = fs;
function safeIsAvailable(storage) {
    if (!storage)
        return false;
    try {
        if (storage.isEncryptionAvailable() !== true)
            return false;
        return !isWeakSafeStorageBackend(selectedSafeStorageBackend(storage));
    }
    catch {
        return false;
    }
}
/** Decrypting an existing envelope is allowed even on the weak backend so it can be migrated. */
function canDecrypt(storage) {
    if (!storage)
        return false;
    try {
        return storage.isEncryptionAvailable() === true;
    }
    catch {
        return false;
    }
}
/** True when parsed JSON is in our encrypted envelope format. */
function isKeysEnvelope(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return false;
    const v = value;
    return v.format === "opendive-keys" && v.version === 1 && v.encrypted === true && typeof v.ciphertext === "string";
}
/** Keep only string-valued entries so stored settings never smuggle other types. */
function normalizeKeys(value) {
    const out = {};
    if (!value || typeof value !== "object" || Array.isArray(value))
        return out;
    for (const [key, item] of Object.entries(value)) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key))
            continue;
        if (typeof item !== "string")
            continue;
        const clean = item.trim();
        if (clean)
            out[key] = clean;
    }
    return out;
}
/** Encrypt keys into the versioned envelope text. */
function encodeKeysEnvelope(keys, storage) {
    if (!safeIsAvailable(storage))
        throw new Error("safeStorage is not available");
    const plain = JSON.stringify(normalizeKeys(keys));
    const ciphertext = storage.encryptString(plain).toString("base64");
    const envelope = { format: "opendive-keys", version: 1, encrypted: true, ciphertext };
    return JSON.stringify(envelope, null, 2);
}
/**
 * Decode keys file content without touching disk. Encrypted envelopes require
 * an available safeStorage implementation; if decryption fails, returns no
 * keys plus an error instead of silently dropping the file.
 */
function decodeKeysText(text, storage) {
    let parsed;
    try {
        parsed = JSON.parse(text);
    }
    catch {
        return { keys: {}, encrypted: false, legacyPlaintext: false, error: "keys file is not valid JSON" };
    }
    if (isKeysEnvelope(parsed)) {
        if (!canDecrypt(storage)) {
            return { keys: {}, encrypted: true, legacyPlaintext: false, error: "encrypted keys file needs safeStorage, which is unavailable" };
        }
        try {
            const decrypted = storage.decryptString(Buffer.from(parsed.ciphertext, "base64"));
            const keys = normalizeKeys(JSON.parse(decrypted));
            return { keys, encrypted: true, legacyPlaintext: false };
        }
        catch {
            return { keys: {}, encrypted: true, legacyPlaintext: false, error: "could not decrypt keys file with safeStorage" };
        }
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { keys: normalizeKeys(parsed), encrypted: false, legacyPlaintext: true };
    }
    return { keys: {}, encrypted: false, legacyPlaintext: false, error: "keys file has an unexpected shape" };
}
function writePrivateFile(file, data, fops) {
    const dir = path.dirname(file);
    fops.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp-${process.pid}`;
    try {
        fops.writeFileSync(tmp, data, { encoding: "utf8", mode: 0o600 });
        try {
            fops.chmodSync(tmp, 0o600);
        }
        catch {
            /* chmod can fail on filesystems that do not support modes */
        }
        fops.renameSync(tmp, file);
    }
    catch (err) {
        try {
            fops.rmSync(tmp, { force: true });
        }
        catch {
            /* ignore cleanup failure */
        }
        throw err;
    }
    try {
        fops.chmodSync(file, 0o600);
    }
    catch {
        /* non-fatal */
    }
    try {
        fops.chmodSync(dir, 0o700);
    }
    catch {
        /* non-fatal */
    }
}
/**
 * Read keys from disk, migrating legacy plaintext files to encrypted storage
 * when safeStorage is available and tightening permissions when it is not.
 */
function readKeysFile(file, storage, fops = defaultFs) {
    if (!fops.existsSync(file)) {
        return { keys: {}, encrypted: false, migrated: false, wrote: false };
    }
    let text = "";
    try {
        text = fops.readFileSync(file, "utf8");
    }
    catch {
        return { keys: {}, encrypted: false, migrated: false, wrote: false, error: "could not read keys file" };
    }
    const decoded = decodeKeysText(text, storage);
    if (decoded.error) {
        return { keys: {}, encrypted: decoded.encrypted, migrated: false, wrote: false, error: decoded.error };
    }
    if (decoded.encrypted) {
        if (isWeakSafeStorageBackend(selectedSafeStorageBackend(storage))) {
            // An envelope written under the weak basic_text backend is readable but
            // must not stay marked as encrypted at rest; rewrite it as a warned 0600 file.
            try {
                writePrivateFile(file, JSON.stringify(decoded.keys, null, 2), fops);
                return {
                    keys: decoded.keys,
                    encrypted: false,
                    migrated: true,
                    wrote: true,
                    warning: "safeStorage selected the weak basic_text backend; rewrote keys as a mode 0600 plaintext file instead",
                };
            }
            catch {
                return {
                    keys: decoded.keys,
                    encrypted: false,
                    migrated: false,
                    wrote: false,
                    warning: "safeStorage selected the weak basic_text backend; keys are not encrypted at rest",
                };
            }
        }
        return { keys: decoded.keys, encrypted: true, migrated: false, wrote: false };
    }
    if (!decoded.legacyPlaintext) {
        return { keys: {}, encrypted: false, migrated: false, wrote: false };
    }
    // Legacy plaintext file: migrate to encrypted when possible, otherwise
    // rewrite with restrictive permissions only.
    let encrypted = false;
    try {
        if (safeIsAvailable(storage)) {
            const envelopeText = encodeKeysEnvelope(decoded.keys, storage);
            writePrivateFile(file, envelopeText, fops);
            encrypted = true;
            return { keys: decoded.keys, encrypted: true, migrated: true, wrote: true };
        }
        writePrivateFile(file, JSON.stringify(decoded.keys, null, 2), fops);
        return {
            keys: decoded.keys,
            encrypted: false,
            migrated: false,
            wrote: true,
            warning: isWeakSafeStorageBackend(selectedSafeStorageBackend(storage))
                ? "safeStorage selected the weak basic_text backend; keys stay in a mode 0600 plaintext file instead"
                : "safeStorage is unavailable; keys stay in a mode 0600 plaintext file on this system",
        };
    }
    catch {
        return {
            keys: decoded.keys,
            encrypted: false,
            migrated: false,
            wrote: false,
            warning: "could not persist keys file migration; using keys from memory",
        };
    }
}
/** Write keys encrypted with safeStorage when available, else plaintext mode 0600. */
function writeKeysFile(file, keys, storage, fops = defaultFs) {
    const normalized = normalizeKeys(keys);
    if (safeIsAvailable(storage)) {
        writePrivateFile(file, encodeKeysEnvelope(normalized, storage), fops);
        return { encrypted: true, plaintextFallback: false };
    }
    writePrivateFile(file, JSON.stringify(normalized, null, 2), fops);
    return { encrypted: false, plaintextFallback: true };
}
