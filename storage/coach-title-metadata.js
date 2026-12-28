// A derived title has its own clock, bound to the exact user prompt revision.
// It is never a newer message body, restore or delete. SHA-256 uses the
// existing backup fallback algorithm so synchronous native merges can verify
// the proof without retaining private prompt excerpts.
// @ts-nocheck
function sha256(bytes) {
    const k = [
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    const h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const msg = [...bytes, 0x80];
    while ((msg.length % 64) !== 56) msg.push(0);
    const bitLen = bytes.length * 8;
    const high = Math.floor(bitLen / 0x100000000);
    const low = bitLen >>> 0;
    msg.push((high >>> 24) & 255, (high >>> 16) & 255, (high >>> 8) & 255, high & 255);
    msg.push((low >>> 24) & 255, (low >>> 16) & 255, (low >>> 8) & 255, low & 255);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    const w = new Array(64);
    for (let i = 0; i < msg.length; i += 64) {
        for (let t = 0; t < 16; t++) {
            const j = i + t * 4;
            w[t] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0;
        }
        for (let t = 16; t < 64; t++) {
            const s0 = (rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3)) >>> 0;
            const s1 = (rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10)) >>> 0;
            w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, hh] = h;
        for (let t = 0; t < 64; t++) {
            const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
            const ch = ((e & f) ^ (~e & g)) >>> 0;
            const temp1 = (hh + s1 + ch + k[t] + w[t]) >>> 0;
            const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
            const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
            const temp2 = (s0 + maj) >>> 0;
            hh = g; g = f; f = e; e = (d + temp1) >>> 0;
            d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
        }
        h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
        h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    return h.map(v => v.toString(16).padStart(8, '0')).join('');
}


const fields = ['coachSessionTitle','coachSessionTitleSource','coachSessionTitleAt'];
const liveUser = row => row?.role === 'user' && typeof row.coachSessionId === 'string' && row.coachSessionId !== 'legacy' && !!row.coachSessionId && !row.deleted && !row.deletedAt;
export function coachPromptProof(row) {
    if (!liveUser(row) || typeof row.content !== 'string') return '';
    const identity = [row.id,row.coachSessionId,row.updatedAt ?? null,row.at ?? null,row.editedAt ?? null,row.content];
    return sha256(new TextEncoder().encode(JSON.stringify(identity)));
}
export function readCoachTitle(row) {
    if (!liveUser(row) || typeof row.coachSessionTitle !== 'string' || !row.coachSessionTitle.trim()
        || row.coachSessionTitle.length > 40 || !Number.isFinite(row.coachSessionTitleAt) || row.coachSessionTitleAt <= 0
        || !row.coachSessionTitleSource || row.coachSessionTitleSource !== coachPromptProof(row)) return null;
    return Object.fromEntries(fields.map(key=>[key,row[key]]));
}
export function withoutCoachTitle(row) {
    if (!row || !fields.some(key=>Object.hasOwn(row,key))) return row;
    const body = {...row};
    for (const key of fields) delete body[key];
    return body;
}
export function makeCoachTitle(row,text,now=Date.now()) {
    return {coachSessionTitle:text,coachSessionTitleSource:coachPromptProof(row),coachSessionTitleAt:now};
}
// Require actual prompt identity too; the proof does not authorize replacing
// any body field. When titles disagree choose independently by title clock,
// then title string on an equal clock for deterministic cross-device merges.
const samePrompt = (a,b) => liveUser(a)&&liveUser(b)&&a.id===b.id&&a.coachSessionId===b.coachSessionId
    &&a.updatedAt===b.updatedAt&&a.at===b.at&&a.editedAt===b.editedAt&&a.content===b.content;
export function mergeCoachTitle(body,...candidates) {
    if (!body || ![body,...candidates].some(row=>row&&fields.some(key=>Object.hasOwn(row,key)))) return body;
    const titles=[body,...candidates].filter(row=>samePrompt(body,row)).map(readCoachTitle).filter(Boolean);
    const selected=titles.sort((a,b)=>b.coachSessionTitleAt-a.coachSessionTitleAt
        || (a.coachSessionTitle < b.coachSessionTitle ? 1 : a.coachSessionTitle > b.coachSessionTitle ? -1 : 0))[0];
    return selected ? {...withoutCoachTitle(body),...selected} : withoutCoachTitle(body);
}
if (typeof window !== 'undefined') window.coachTitleMetadata = {readCoachTitle};
