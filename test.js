const L = require('./logique.js'); const assert = require('assert'); let n = 0;
const ok = (c, m) => { assert(c, m); n++; };
ok(L.level(0, 0) === 0 && L.level(1, 0) === 1 && L.level(0.3, 0) > L.level(0.03, 0), 'niveau sonore');
let a = 0; for (let i = 0; i < 30; i++) a = L.smoothLevel(a, 1, 1 / 60); let b = a; for (let i = 0; i < 30; i++) b = L.smoothLevel(b, 0, 1 / 60);
ok(a > 0.9 && b > 0.3 * a, 'gonfle vite, dégonfle lentement');
const NX = 62, NY = 30, sc = L.buildScene(3, NX, NY), c0 = sc.cloths[0];
ok(sc.cloths.length === 1 && sc.info.length === 1, 'un seul tissu');
const col = sc.info[0].color; ok(col[0] > 2 * col[1] && col[0] > 2 * col[2] && col[0] > 0.4, 'tissu rouge');
ok(c0.w > 5 && c0.w > 2 * c0.h, 'grande pièce : ' + c0.w + ' × ' + c0.h);
ok(c0.top && c0.pin.length === NX && c0.pin.every((k, i) => k === i), 'accroché seulement par le bord du haut');
const R = P => { const s = L.buildScene(3, NX, NY), c = s.cloths[0]; let t = 0, mx = 0; for (let f = 0; f < 300; f++) { t += 1 / 60; L.stepCloth(c, 1 / 60, P, t); if (f > 200) mx = Math.max(mx, L.clothBulge(c)); } return { c, mx }; };
const lv = [0, 0.1, 0.25, 0.5, 0.75, 1], bs = lv.map(P => R(P).mx);
for (let i = 1; i < bs.length - 1; i++) ok(bs[i] > bs[i - 1], 'plus fort = plus gonflé : ' + bs.map(x => x.toFixed(2)).join(' < '));
ok(bs[0] < 0.2 && bs[5] > 1.4, 'pend au silence, se soulève à plein volume (saturation proche de l\'horizontale)');
const cz = (() => { const s = L.buildScene(3, NX, NY), c = s.cloths[0]; let t = 0; for (let f = 0; f < 300; f++) { t += 1 / 60; L.stepCloth(c, 1 / 60, 0.7, t); } let z = 0, zr = 0; for (let k = 0; k < c.n; k++) z += c.p[3 * k + 2]; for (const q of c.pinPos) zr += q[2]; return z / c.n - zr / c.pinPos.length; })();
ok(cz < -0.3, 'le souffle repousse le tissu vers l\'arrière (z moyen ' + cz.toFixed(2) + ' par rapport à la tringle)');
ok(L.level(Math.pow(10, -45 / 20), 0) > 0.4 && L.level(Math.pow(10, -65 / 20), 0) < 0.05, 'sensible au souffle, sourd au bruit de fond');
const full = R(1).c;
ok(full.p.every(Number.isFinite), 'pas de NaN');
c0.pin.forEach((id, q) => { const f2 = full.pin[q]; ok(Math.hypot(full.p[3 * f2] - full.pinPos[q][0], full.p[3 * f2 + 1] - full.pinPos[q][1], full.p[3 * f2 + 2] - full.pinPos[q][2]) < 1e-5, 'point ' + q + ' de la tringle fixe'); });
// ondulation : à volume moyen la forme change nettement au cours du temps
const s2 = L.buildScene(3, NX, NY), c2 = s2.cloths[0]; let t2 = 0; const zs = [];
for (let f = 0; f < 600; f++) { t2 += 1 / 60; L.stepCloth(c2, 1 / 60, 0.4, t2); if (f > 200 && f % 20 === 0) { const k = 3 * (Math.floor(NY * 0.75) * NX + Math.floor(NX / 2)); zs.push(c2.p[k + 2]); } }
ok(Math.max(...zs) - Math.min(...zs) > 0.25, 'le tissu ondule : amplitude ' + (Math.max(...zs) - Math.min(...zs)).toFixed(2));
const ex = []; for (let m = 0; m < full.m; m++) { if (full.ck[m] < 1) continue; const a1 = 3 * full.ca[m], b1 = 3 * full.cb[m]; ex.push(Math.abs(Math.hypot(full.p[a1] - full.p[b1], full.p[a1 + 1] - full.p[b1 + 1], full.p[a1 + 2] - full.p[b1 + 2]) / full.cr[m] - 1)); }
ex.sort((x, y) => x - y); const mean = ex.reduce((s, x) => s + x, 0) / ex.length;
ok(mean < 0.12 && ex[Math.floor(ex.length * 0.97)] < 0.4, 'quasi inextensible : moyenne ' + mean.toFixed(3));
// dégonflement
const s3 = L.buildScene(3, NX, NY), c3 = s3.cloths[0]; let t3 = 0;
for (let f = 0; f < 300; f++) { t3 += 1 / 60; L.stepCloth(c3, 1 / 60, 1, t3); }
const hi = L.clothBulge(c3); for (let f = 0; f < 420; f++) { t3 += 1 / 60; L.stepCloth(c3, 1 / 60, 0, t3); }
ok(L.clothBulge(c3) < 0.3 * hi, 'au silence le tissu retombe : ' + hi.toFixed(2) + ' → ' + L.clothBulge(c3).toFixed(2));
const idx = L.clothIndices(NX, NY); ok(idx.length === (NX - 1) * (NY - 1) * 6 && Math.max(...idx) === NX * NY - 1, 'indices valides');
const nn = L.clothNormals(full); let bad = 0; for (let k = 0; k < full.n; k++) if (Math.abs(Math.hypot(nn[3 * k], nn[3 * k + 1], nn[3 * k + 2]) - 1) > 1e-3) bad++; ok(bad === 0, 'normales unitaires');

// ---------- spécificité au souffle : spectres de signaux synthétiques ----------
function fft(re, im) { const N = re.length; for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= N; len <<= 1) { const ang = -2 * Math.PI / len; for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) { const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = i + k, b = i + k + len / 2;
    const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } } }
const SR = 48000, FN = 4096, rnd = L.rng(5);
function spectrum(sig) { const re = new Float64Array(FN), im = new Float64Array(FN); for (let i = 0; i < FN; i++) re[i] = sig[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / FN)); fft(re, im);
  const db = new Float32Array(FN / 2); for (let k = 0; k < FN / 2; k++) db[k] = 20 * Math.log10(Math.hypot(re[k], im[k]) / FN + 1e-12); return db; }
const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rnd(); return s - 3; };
function noise(filter) { const re = new Float64Array(FN), im = new Float64Array(FN); for (let i = 0; i < FN; i++) re[i] = gauss(); fft(re, im);
  for (let k = 0; k <= FN / 2; k++) { const g = filter(k * SR / FN); re[k] *= g; im[k] *= g; if (k > 0 && k < FN / 2) { re[FN - k] *= g; im[FN - k] *= g; } }
  for (let i = 0; i < FN; i++) im[i] = -im[i]; fft(re, im); return Array.from(re, x => x / FN); }
const score = sig => L.blowScore(spectrum(sig), SR, FN).score;
const breath = noise(f => f < 20 ? 0.05 : 1 / (1 + Math.pow(f / 90, 2.2)));                    // turbulence : grave, pente raide
const breath2 = noise(f => f < 20 ? 0.05 : 1 / (1 + Math.pow(f / 150, 1.6)) + 0.002);         // souffle plus « aérien »
const white = noise(() => 1), pink = noise(f => 1 / Math.sqrt(Math.max(f, 30)));
const tone = i => Math.sin(2 * Math.PI * 440 * i / SR);
const voice = Array.from({ length: FN }, (_, i) => { let s = 0; for (let h = 1; h < 30; h++) { const f = 130 * h, env = Math.exp(-Math.pow((Math.log(f / 600)) / 0.9, 2)) + 0.5 * Math.exp(-Math.pow((Math.log(f / 1700)) / 0.5, 2)) + 0.3 / h; s += env * Math.sin(2 * Math.PI * f * i / SR + h); } return s; });
const voiceN = voice.map((x, i) => x + 0.05 * gauss() * 5);
const clap = Array.from({ length: FN }, (_, i) => (i > 1000 && i < 1100 ? gauss() * Math.exp(-(i - 1000) / 25) : 0));
const sB = score(breath), sB2 = score(breath2);
ok(sB > 0.8 && sB2 > 0.6, 'souffle reconnu : ' + sB.toFixed(2) + ' / ' + sB2.toFixed(2));
const others = { 'note 440 Hz': score(Array.from({ length: FN }, (_, i) => tone(i))), voix: score(voice), 'voix + bruit': score(voiceN), 'bruit blanc': score(white), 'bruit rose': score(pink), claquement: score(clap) };
for (const [k, v] of Object.entries(others)) ok(v < 0.15, k + ' ignoré : ' + v.toFixed(2));
ok(Object.values(others).every(v => v < sB * 0.2), 'le souffle est nettement au-dessus de tout le reste');
const inf = new Float32Array(FN / 2).fill(-Infinity), nanS = L.blowScore(inf, SR, FN);
ok(Number.isFinite(nanS.score) && nanS.score === 0, 'silence numérique (−∞ dB) : score fini et nul');
ok(Number.isFinite(L.blowScore(new Float32Array(FN / 2).fill(-Infinity).map((x, i) => i % 7 ? x : -80), SR, FN).score), 'spectre partiellement −∞ : score fini');
console.log(n + ' vérifications OK');
