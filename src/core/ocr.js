"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseTesseractTsv = parseTesseractTsv;
exports.ocrTokens = ocrTokens;
exports.groupOcrLines = groupOcrLines;
exports.matchOcrWords = matchOcrWords;
exports.ocrLabelAt = ocrLabelAt;
exports.ocrWordsToGrid = ocrWordsToGrid;
function num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}
/** Parse `tesseract ... tsv` output into word boxes with confidence >= 25. */
function parseTesseractTsv(tsv) {
    const lines = String(tsv || "").split(/\r?\n/);
    const out = [];
    for (let i = 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line.trim())
            continue;
        const cols = line.split("\t");
        if (cols.length < 12)
            continue;
        if (num(cols[0]) !== 5)
            continue;
        const text = cols.slice(11).join("\t").trim();
        if (!text)
            continue;
        const conf = num(cols[10]);
        if (conf < 25)
            continue;
        const width = num(cols[8]);
        const height = num(cols[9]);
        if (width < 3 || height < 3)
            continue;
        out.push({
            text,
            x: num(cols[6]),
            y: num(cols[7]),
            width,
            height,
            conf,
            block: num(cols[2]),
            par: num(cols[3]),
            line: num(cols[4]),
        });
    }
    return out;
}
/** Unicode-aware fold: NFKC + lowercase + strip combining marks for comparison. */
function foldText(text) {
    return String(text || "")
        .normalize("NFKC")
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{M}+/gu, "");
}
/** Split on whitespace after Unicode case folding, trimming outer punctuation. */
function ocrTokens(text) {
    const out = [];
    for (const part of foldText(text).split(/\s+/)) {
        const token = part.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "");
        if (token)
            out.push(token);
    }
    return out;
}
function tokenHit(tokens, words) {
    let hit = 0;
    for (const t of tokens) {
        if (words.some((x) => x === t || (t.length > 2 && (x.startsWith(t) || t.startsWith(x)))))
            hit += 1;
    }
    return hit;
}
/** Group Tesseract words by block/paragraph/line into combined phrase boxes. */
function groupOcrLines(words) {
    const groups = new Map();
    const order = [];
    for (let i = 0; i < words.length; i += 1) {
        const w = words[i];
        const key = w.block != null && w.par != null && w.line != null
            ? `${w.block}:${w.par}:${w.line}`
            : `no-meta:${i}`;
        if (!groups.has(key)) {
            groups.set(key, []);
            order.push(key);
        }
        groups.get(key).push(w);
    }
    const out = [];
    for (const key of order) {
        const group = groups.get(key);
        if (!group.length)
            continue;
        const x1 = Math.min(...group.map((w) => w.x));
        const y1 = Math.min(...group.map((w) => w.y));
        const x2 = Math.max(...group.map((w) => w.x + w.width));
        const y2 = Math.max(...group.map((w) => w.y + w.height));
        const conf = group.reduce((sum, w) => sum + w.conf, 0) / group.length;
        const meta = group[0];
        out.push({
            text: group.map((w) => w.text).join(" "),
            x: x1,
            y: y1,
            width: x2 - x1,
            height: y2 - y1,
            conf,
            block: meta.block,
            par: meta.par,
            line: meta.line,
        });
    }
    return out;
}
/** Rank OCR words/lines against a fuzzy Unicode-aware name query. */
function matchOcrWords(words, query, limit = 6) {
    const tokens = ocrTokens(query);
    if (!tokens.length)
        return [];
    const queryPhrase = tokens.join(" ");
    const scored = [];
    const matchedLineKeys = new Set();
    const lineKey = (w, index) => w.block != null && w.par != null && w.line != null ? `${w.block}:${w.par}:${w.line}` : `no-meta:${index ?? -1}`;
    if (tokens.length > 1) {
        const lines = groupOcrLines(words);
        for (const line of lines) {
            const lw = ocrTokens(line.text);
            if (!lw.length)
                continue;
            const hit = tokenHit(tokens, lw);
            const phrase = lw.join(" ");
            const exact = phrase === queryPhrase;
            const allHit = tokens.every((t) => lw.some((x) => x === t || (t.length > 2 && (x.startsWith(t) || t.startsWith(x)))));
            if (!hit && !exact)
                continue;
            if (hit > 0 || exact) {
                const score = hit * 10 + (exact ? 20 : 0) + (allHit ? 10 : 0) + Math.min(5, Math.max(0, Math.round(line.conf / 25)));
                scored.push({ ...line, score });
                if (line.block != null && line.par != null && line.line != null)
                    matchedLineKeys.add(`${line.block}:${line.par}:${line.line}`);
            }
        }
    }
    for (let i = 0; i < words.length; i += 1) {
        const w = words[i];
        const ww = ocrTokens(w.text);
        if (!ww.length)
            continue;
        if (matchedLineKeys.has(lineKey(w, i)))
            continue;
        const hit = tokenHit(tokens, ww);
        const phrase = ww.join(" ");
        const exact = phrase === queryPhrase || ww.some((x) => x === queryPhrase);
        if (!hit && !exact)
            continue;
        const score = hit * 10 + (exact ? 20 : 0) + Math.min(5, Math.max(0, Math.round(w.conf / 25)));
        scored.push({ ...w, score });
    }
    scored.sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x);
    return scored.slice(0, limit);
}
/**
 * Find the OCR line label nearest a normalized point (0..1000 grid), used to
 * give semantic risk review a label when AT-SPI exposes no control there.
 */
function ocrLabelAt(words, nx, ny, geom, radius = 28) {
    if (!words.length || geom.width <= 0 || geom.height <= 0)
        return null;
    const lines = groupOcrLines(words);
    let best = null;
    for (const line of lines) {
        const text = line.text.replace(/\s+/g, " ").trim();
        if (!text)
            continue;
        const box = [
            ((line.x - geom.offsetX) / geom.width) * 1000,
            ((line.y - geom.offsetY) / geom.height) * 1000,
            ((line.x - geom.offsetX + line.width) / geom.width) * 1000,
            ((line.y - geom.offsetY + line.height) / geom.height) * 1000,
        ];
        const clamped = box.map((v) => Math.max(0, Math.min(1000, v)));
        const dx = nx < clamped[0] ? clamped[0] - nx : nx > clamped[2] ? nx - clamped[2] : 0;
        const dy = ny < clamped[1] ? clamped[1] - ny : ny > clamped[3] ? ny - clamped[3] : 0;
        const distance = Math.hypot(dx, dy);
        if (distance > radius)
            continue;
        if (!best || distance < best.distance) {
            best = { text: text.slice(0, 80), box: clamped.map((v) => Math.round(v)), distance };
        }
    }
    return best;
}
function clampGrid(v) {
    return Math.max(0, Math.min(1000, Math.round(v * 1000)));
}
/** Convert OCR words into 0..1000 grid boxes/click points like AT-SPI hits. */
function ocrWordsToGrid(words, geom) {
    if (geom.width <= 0 || geom.height <= 0)
        return [];
    const out = [];
    for (const w of words) {
        const box = [
            clampGrid((w.x - geom.offsetX) / geom.width),
            clampGrid((w.y - geom.offsetY) / geom.height),
            clampGrid((w.x - geom.offsetX + w.width) / geom.width),
            clampGrid((w.y - geom.offsetY + w.height) / geom.height),
        ];
        if (box[2] <= box[0] || box[3] <= box[1])
            continue;
        out.push({
            n: out.length + 1,
            name: w.text.slice(0, 80),
            role: "ocr text",
            source: "ocr",
            click_x: clampGrid((w.x - geom.offsetX + w.width / 2) / geom.width),
            click_y: clampGrid((w.y - geom.offsetY + w.height / 2) / geom.height),
            box,
        });
    }
    return out;
}
