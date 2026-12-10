// Logique pure (sans WebGL ni audio) : testable sous Node, réutilisée par app.js
(function (root) {
  const L = {};

  // Aléa déterministe (mulberry32)
  L.rng = function (seed) { let s = seed >>> 0; return function () { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };

  // ---------- Son → niveau ----------
  // RMS (0..1) + gain en dB → niveau 0..1 : −58 dB ≈ 0, −28 dB = 1 (très sensible : un léger souffle suffit ; le bruit de fond d'une pièce calme reste ignoré) ; un bruit de fond sous 3 % est ignoré
  L.level = function (rms, gainDb) {
    const db = 20 * Math.log10(Math.max(rms, 1e-9)) + (gainDb || 0), x = Math.max(0, ((db + 66) / 38 - 0.12) / 0.88);
    return x < 0.02 ? 0 : Math.min(1, x);
  };
  // Matrices 4x4 colonnes-majeures
  L.mul = function (a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
    }
    return o;
  };
  L.perspective = function (fov, asp, n, f) {
    const t = 1 / Math.tan(fov / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o;
  };
  L.translate = function (x, y, z) { const o = L.ident(); o[12] = x; o[13] = y; o[14] = z; return o; };
  L.ident = function () { const o = new Float32Array(16); o[0] = o[5] = o[10] = o[15] = 1; return o; };
  L.rotX = function (a) { const o = L.ident(), c = Math.cos(a), s = Math.sin(a); o[5] = c; o[6] = s; o[9] = -s; o[10] = c; return o; };
  L.rotY = function (a) { const o = L.ident(), c = Math.cos(a), s = Math.sin(a); o[0] = c; o[2] = -s; o[8] = s; o[10] = c; return o; };

  // Bruit de valeur 3D lissé (−0,5…0,5)
  L.noise3 = function (x, y, z) {
    const h = (a, b, c) => { const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return s - Math.floor(s); };
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z), fx = x - ix, fy = y - iy, fz = z - iz;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz), mix = (a, b, t) => a + (b - a) * t;
    return mix(mix(mix(h(ix, iy, iz), h(ix + 1, iy, iz), u), mix(h(ix, iy + 1, iz), h(ix + 1, iy + 1, iz), u), v),
      mix(mix(h(ix, iy, iz + 1), h(ix + 1, iy, iz + 1), u), mix(h(ix, iy + 1, iz + 1), h(ix + 1, iy + 1, iz + 1), u), v), w) - 0.5;
  };

  // Spécificité au souffle. db : spectre en dB (getFloatFrequencyData). Un souffle dans le micro est un bruit de turbulence :
  //  - presque toute son énergie est dans le grave (20–200 Hz) et il y en a très peu dans le médium (500–4000 Hz), ≥ 22 dB d'écart ;
  //    la voix (≈ 5–15 dB d'écart), la musique, un claquement ou un souffle d'air (sifflement) en ont beaucoup plus ou sont plats ;
  //  - aucune raie isolée : une note, un sifflement ou les harmoniques de la voix dépassent de plus de 14 dB leur voisinage.
  // Retourne { score 0..1, ratioDb, peak }.
  L.blowScore = function (db0, sr, fft) {
    const db = Float32Array.from(db0, x => Number.isFinite(x) ? Math.max(x, -200) : -200);   // silence numérique : l'analyseur renvoie −∞ dB
    const bin = sr / fft, k = f => Math.max(1, Math.min(db.length - 1, Math.round(f / bin)));
    const pw = (a, b) => { let s = 0; for (let i = k(a); i <= k(b); i++) s += Math.pow(10, db[i] / 10); return s; };
    const lo = pw(20, 200) / (k(200) - k(20) + 1), mid = pw(500, 4000) / (k(4000) - k(500) + 1);
    const ratioDb = 10 * Math.log10((lo + 1e-30) / (mid + 1e-30));
    let peak = 0; const w = 8;
    for (let i = k(60); i <= k(1000); i++) { let m = 0, c = 0; for (let j = i - w; j <= i + w; j++) if (j !== i && j >= 1 && j < db.length) { m += db[j]; c++; } peak = Math.max(peak, db[i] - m / c); }
    const clamp = x => Math.max(0, Math.min(1, x));
    const s1 = clamp((ratioDb - 12) / 12), s2 = clamp((22 - peak) / 8);
    return { score: s1 * s2, ratioDb, peak };
  };

  // Lissage du niveau : le tissu se gonfle vite, se dégonfle lentement
  L.smoothLevel = function (cur, target, dt) { return cur + (target - cur) * Math.min(1, dt * (target > cur ? 9 : 2.2)); };

  // ---------- Tissu : grille de particules (Verlet + contraintes de distance) ----------
  // Pièce rectangulaire w × h, nx × ny particules, accrochée par ses 4 coins à 4 points d'ancrage plus proches que ses dimensions
  // (mou = slack < 1) : au silence elle pend en plis, sous la pression elle se bombe comme une voile.
  L.newCloth = function (o) {
    const nx = o.nx, ny = o.ny, n = nx * ny, rnd = L.rng(o.seed || 1);
    const p = new Float32Array(3 * n), q = new Float32Array(3 * n), nrm = new Float32Array(3 * n);
    const cy = Math.cos(o.yaw), sy = Math.sin(o.yaw), cp = Math.cos(o.pitch), sp = Math.sin(o.pitch);
    const place = (x, y, z) => {   // pitch (autour de x) puis yaw (autour de y) puis translation
      let y1 = y * cp - z * sp, z1 = y * sp + z * cp;
      return [o.cx + x * cy + z1 * sy, o.cy + y1, o.cz - x * sy + z1 * cy];
    };
    const slx = o.top ? o.slackX : o.slack, sly = o.top ? o.slackY : o.slack;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i, x = (i / (nx - 1) - 0.5) * o.w * slx, y = (0.5 - j / (ny - 1)) * o.h * sly;
      const z = 0.08 * Math.sin(i / (nx - 1) * Math.PI) * Math.sin(j / (ny - 1) * Math.PI) + (rnd() - 0.5) * 0.004;
      const P = place(x, y, z); p[3 * k] = q[3 * k] = P[0]; p[3 * k + 1] = q[3 * k + 1] = P[1]; p[3 * k + 2] = q[3 * k + 2] = P[2];
    }
    const pin = o.top ? Array.from({ length: nx }, (_, i) => i) : [0, nx - 1, (ny - 1) * nx, n - 1], pinPos = pin.map(k => [p[3 * k], p[3 * k + 1], p[3 * k + 2]]);
    const cons = [], dx = o.w / (nx - 1), dy = o.h / (ny - 1);   // longueurs au repos = dimensions réelles de la pièce
    const add = (a, b, rest, k) => cons.push([a, b, rest, k]);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (i < nx - 1) add(k, k + 1, dx, 1);
      if (j < ny - 1) add(k, k + nx, dy, 1);
      if (i < nx - 1 && j < ny - 1) { const d = Math.hypot(dx, dy); add(k, k + nx + 1, d, 0.6); add(k + 1, k + nx, d, 0.6); }
      if (i < nx - 2) add(k, k + 2, 2 * dx, 0.12);
      if (j < ny - 2) add(k, k + 2 * nx, 2 * dy, 0.12);
    }
    const m = cons.length, ca = new Int32Array(m), cb = new Int32Array(m), cr = new Float32Array(m), ck = new Float32Array(m);
    cons.forEach((e, i) => { ca[i] = e[0]; cb[i] = e[1]; cr[i] = e[2]; ck[i] = e[3]; });
    return { nx, ny, n, p, q, nrm, pin, pinPos, cons: null, ca, cb, cr, ck, m, w: o.w, h: o.h, dx, dy, top: !!o.top, wave: o.wave || 0, pscale: o.pscale || 1, sway: rnd() * 6.28 };
  };
  // normales aux particules : produit vectoriel des différences centrées (sens fixé par la grille)
  L.clothNormals = function (c) {
    const { nx, ny, p, nrm } = c;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = j * nx + Math.max(0, i - 1), b = j * nx + Math.min(nx - 1, i + 1), u = Math.max(0, j - 1) * nx + i, d = Math.min(ny - 1, j + 1) * nx + i;
      const ex = p[3 * b] - p[3 * a], ey = p[3 * b + 1] - p[3 * a + 1], ez = p[3 * b + 2] - p[3 * a + 2];
      const fx = p[3 * u] - p[3 * d], fy = p[3 * u + 1] - p[3 * d + 1], fz = p[3 * u + 2] - p[3 * d + 2];   // vers le haut (v décroît)
      let X = ey * fz - ez * fy, Y = ez * fx - ex * fz, Z = ex * fy - ey * fx; const m = Math.hypot(X, Y, Z) || 1;
      const k = 3 * (j * nx + i); nrm[k] = X / m; nrm[k + 1] = Y / m; nrm[k + 2] = Z / m;
    }
    return nrm;
  };
  L.WIND = (() => { const m = Math.hypot(0.18, 0.06, 1); return [0.18 / m, 0.06 / m, -1 / m]; })();   // le vent souffle depuis l'écran : le tissu part vers l'arrière
  L.PRESSURE = 60;
  // Un pas de simulation (dt fixe conseillé : 1/60). P : niveau sonore lissé 0..1.
  L.stepCloth = function (c, dt, P, t) {
    const { n, p, q, nrm, ca, cb, cr, ck, m: nc } = c, W = L.WIND, g = 4.5;
    L.clothNormals(c);
    const pinned = c._pinned || (c._pinned = new Uint8Array(n)); c.pin.forEach(k => pinned[k] = 1);
    for (let k = 0; k < n; k++) {
      if (pinned[k]) continue;
      const ti = k % c.nx, tj = (k - ti) / c.nx, taper = 0.5 + 0.5 * Math.sin(Math.PI * ti / (c.nx - 1)) * Math.sin(Math.PI * tj / (c.ny - 1));   // la pression s'annule vers les coins
      const nx_ = nrm[3 * k], ny_ = nrm[3 * k + 1], nz_ = nrm[3 * k + 2], s = (nx_ * W[0] + ny_ * W[1] + nz_ * W[2]) >= 0 ? 1 : -1;
      const wv = c.wave * (0.35 + 5.5 * P) * Math.sin(p[3 * k + 1] * 3.2 - t * 3.6 + p[3 * k] * 1.9) * Math.sin(t * 1.1 + p[3 * k] * 0.9 + 1.3);   // ondes qui descendent le long du tissu
      const flap = wv + P * 2.5 * Math.sin(t * 9 + p[3 * k] * 5.3 + p[3 * k + 1] * 4.1) * Math.sin(t * 3.3 + p[3 * k + 2] * 6);   // claquements
      const acc = (L.PRESSURE * (c.pscale || 1) * Math.pow(P, 1.2) * (1 + (c.wave ? 0.3 * Math.sin(t * 1.7 + 0.5) : 0)) + flap) * s * taper, ax = nx_ * acc, ay = nx_ * 0 + ny_ * acc - g, az = nz_ * acc;
      for (let d = 0; d < 3; d++) { const i = 3 * k + d, cur = p[i], a = d === 0 ? ax : d === 1 ? ay : az; p[i] = cur + (cur - q[i]) * 0.985 + a * dt * dt; q[i] = cur; }
    }
    for (let it = 0; it < 8; it++) {
      for (let m = 0; m < nc; m++) {
        const a = ca[m], b = cb[m], ia = 3 * a, ib = 3 * b;
        const dx = p[ib] - p[ia], dy = p[ib + 1] - p[ia + 1], dz = p[ib + 2] - p[ia + 2], len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        const wa = pinned[a] ? 0 : 1, wb = pinned[b] ? 0 : 1, ws = wa + wb; if (!ws) continue;
        const f = (len - cr[m]) / len * ck[m] / ws;
        p[ia] += dx * f * wa; p[ia + 1] += dy * f * wa; p[ia + 2] += dz * f * wa;
        p[ib] -= dx * f * wb; p[ib + 1] -= dy * f * wb; p[ib + 2] -= dz * f * wb;
      }
      for (let k = 0; k < c.pin.length; k++) { const id = c.pin[k], pp = c.pinPos[k]; p[3 * id] = pp[0]; p[3 * id + 1] = pp[1]; p[3 * id + 2] = pp[2]; }
    }
    return c;
  };
  // Bombement : plus grande distance des particules au plan moyen des 4 coins
  L.clothBulge = function (c) {
    if (c.top) {
      const A = c.pinPos[0], B = c.pinPos[c.pinPos.length - 1], rx = B[0] - A[0], rz = B[2] - A[2], m = Math.hypot(rx, rz) || 1, nx_ = -rz / m, nz_ = rx / m;
      let mx = 0; for (let k = 0; k < c.n; k++) mx = Math.max(mx, Math.abs((c.p[3 * k] - A[0]) * nx_ + (c.p[3 * k + 2] - A[2]) * nz_)); return mx;
    }
    const { p, pin, nx, ny } = c, A = [0, 1, 2].map(d => p[3 * pin[0] + d]), B = [0, 1, 2].map(d => p[3 * pin[1] + d]), C = [0, 1, 2].map(d => p[3 * pin[2] + d]);
    const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    let N = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]; const m = Math.hypot(N[0], N[1], N[2]) || 1; N = N.map(x => x / m);
    let mx = 0; for (let k = 0; k < c.n; k++) { const d = Math.abs((p[3 * k] - A[0]) * N[0] + (p[3 * k + 1] - A[1]) * N[1] + (p[3 * k + 2] - A[2]) * N[2]); if (d > mx) mx = d; }
    return mx;
  };
  // Maillage de rendu pour une liste de tissus : uv, indices (triangles CCW vus du côté de la normale), id du tissu
  L.clothIndices = function (nx, ny) {
    const idx = []; for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1; idx.push(a, c, b, b, c, d); }
    return idx;
  };
  // Pièces de la scène : 9 voiles de tailles, couleurs et motifs variés, réparties dans l'espace
  L.PALETTE = [[0.55, 0.035, 0.06], [0.93, 0.90, 0.80], [0.08, 0.17, 0.46], [0.78, 0.52, 0.10], [0.05, 0.42, 0.42], [0.45, 0.55, 0.38], [0.85, 0.42, 0.50], [0.20, 0.20, 0.24], [0.88, 0.38, 0.12]];
  L.buildScene = function (seed, nx, ny) {
    const c = L.newCloth({ nx, ny, w: 5.2, h: 2.4, cx: 0, cy: 0.0, cz: 0, yaw: 0.35, pitch: 0.03, top: true, slackX: 0.9, slackY: 1.0, wave: 1, pscale: 0.15, seed: seed || 3 });
    return { cloths: [c], info: [{ color: L.PALETTE[0], pattern: 0, gloss: 0.15, dens: 92 * 2.5 }] };
  };

  if (typeof module !== 'undefined') module.exports = L; else root.SouffleLogique = L;
})(this);
