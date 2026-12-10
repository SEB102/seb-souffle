(function () {
  const L = window.SouffleLogique;
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl', { antialias: true });
  const msg = document.getElementById('msg'), btn = document.getElementById('start');
  function fail(t) { msg.style.display = 'block'; msg.textContent = t; }
  if (!gl) return fail('WebGL indisponible');

  const NX = 62, NY = 30;
  const scene = L.buildScene(3, NX, NY), cloths = scene.cloths, NC = cloths.length, NP = NX * NY;

  // ---------- Tissu : tissage, plis, soie/lin, translucidité, éclairage de studio ----------
  const VS = `precision highp float;
  attribute vec3 a_pos, a_nrm, a_col; attribute vec2 a_uv; attribute vec4 a_pat; attribute float a_fold;
  uniform mat4 u_vp; varying vec3 v_w, v_n, v_col; varying vec2 v_uv; varying vec4 v_pat; varying float v_fold;
  void main(){ v_w = a_pos; v_n = a_nrm; v_col = a_col; v_uv = a_uv; v_pat = a_pat; v_fold = a_fold; gl_Position = u_vp * vec4(a_pos, 1.0); }`;
  const FS = `precision highp float;
  varying vec3 v_w, v_n, v_col; varying vec2 v_uv; varying vec4 v_pat; varying float v_fold;
  uniform vec3 u_eye;
  float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
  vec3 box(vec3 d, vec3 L, vec3 U, vec2 sz, vec3 col){
    float dl = dot(d, L); if (dl < 0.05) return vec3(0.0);
    vec3 R = normalize(cross(U, L)); U = cross(L, R);
    vec2 q = vec2(dot(d, R), dot(d, U)) / dl; vec2 m = (1.0 - smoothstep(sz - 0.15, sz, abs(q)));
    return col * m.x * m.y;
  }
  vec3 env(vec3 d){
    vec3 c = mix(vec3(0.006), vec3(0.05, 0.055, 0.07), smoothstep(-0.3, 1.0, d.y));
    c += box(d, normalize(vec3(-0.55, 0.50, 0.66)), vec3(0, 1, 0), vec2(0.62, 0.78), vec3(5.0, 4.8, 4.4));
    c += box(d, normalize(vec3(0.95, 0.20, 0.15)), vec3(0, 1, 0), vec2(0.18, 0.95), vec3(3.5, 3.8, 4.4));
    c += box(d, normalize(vec3(0.0, 1.0, 0.0)), vec3(0, 0, -1), vec2(0.55, 0.55), vec3(2.4, 2.4, 2.4));
    c += box(d, normalize(vec3(0.25, 0.30, -0.9)), vec3(0, 1, 0), vec2(0.7, 0.4), vec3(3.0, 3.4, 4.2));
    return c;
  }
  vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
  void main(){
    float u = v_uv.x, v = v_uv.y, dens = v_pat.y, type = v_pat.x, gloss = v_pat.z, aspect = v_pat.w;   // aspect = largeur / hauteur
    // forme : bords légèrement ondulés, coins conservés (les anneaux y sont fixés)
    float ex = min(u, 1.0 - u) * aspect, ey = min(v, 1.0 - v);               // distances aux bords, en unités de hauteur
    float wob = (vnoise(vec2(u * 14.0, v * 14.0) + v_col.r * 30.0) - 0.5) * 0.045 * (1.0 - exp(-min(ex, ey) * 40.0)) * smoothstep(0.0, 0.18, min(ex, ey) + 0.0);
    float d = min(ex, ey);
    float corner = smoothstep(0.0, 0.12, min(min(u, 1.0 - u) * aspect, 1.0) + min(v, 1.0 - v) - 0.0);
    if (d < wob * 0.0 - 0.0005) discard;
    // tissage toile : fils de chaîne et de trame alternés
    vec2 g = vec2(u * aspect, v) * dens, id = floor(g), f = fract(g) - 0.5;
    float over = mod(id.x + id.y, 2.0);
    float warp = 1.0 - 4.0 * f.x * f.x, weft = 1.0 - 4.0 * f.y * f.y;
    float h = over > 0.5 ? warp : weft;                                          // hauteur du fil visible
    float thread = 0.62 + 0.38 * h;
    float jit = 0.90 + 0.2 * h21(id + (over > 0.5 ? 3.0 : 7.0)) ;                // chaque fil a sa teinte
    float fiber = 0.92 + 0.16 * vnoise(vec2(u * aspect * dens * 0.5, v * dens * 3.0) * (over > 0.5 ? vec2(0.2, 1.0) : vec2(1.0, 0.2)) + id);
    // motifs teints dans le fil
    vec3 base = v_col; float m = 0.0;
    if (type > 0.5 && type < 1.5) m = step(0.5, fract(u * aspect * 3.2));                                        // rayures
    else if (type > 1.5 && type < 2.5) m = max(step(0.5, fract(u * aspect * 4.0)), step(0.5, fract(v * 5.0))) * 0.7 + 0.15 * step(0.5, fract(u * aspect * 4.0)) * step(0.5, fract(v * 5.0));   // tartan
    else if (type > 2.5) m = max(step(1.0 - v, 0.10) + step(v, 0.10), step(abs(u - 0.5), 0.035)) ;                // bandes
    vec3 alt = mix(base, vec3(0.93, 0.9, 0.82), 0.7);
    base = mix(base, (type > 2.5) ? alt : base * 0.45 + vec3(0.03), clamp(m, 0.0, 1.0));
    // ourlet cousu : double épaisseur + points
    float hem = smoothstep(0.034, 0.028, d / 1.0), stitch = smoothstep(0.004, 0.0, abs(d - 0.026)) * step(0.5, fract((d < 1.0 ? (ex < ey ? v : u * aspect) : 0.0) * 70.0));
    base *= 1.0 - 0.18 * hem; base = mix(base, base * 0.55, stitch);
    vec3 alb = base * thread * jit * fiber;
    // normale : bosselage des fils + plis
    vec3 V = normalize(u_eye - v_w), N = normalize(v_n); if (!gl_FrontFacing) N = -N;
    vec3 T = normalize(cross(N, vec3(0.0, 1.0, 0.001))), B = cross(N, T);
    float bump = (over > 0.5 ? -f.x : -f.y) * 0.5;
    N = normalize(N + (over > 0.5 ? T : B) * bump * 0.28);
    float NV = max(dot(N, V), 0.0);
    // lumière : hémisphère + grande boîte + contre-jour ; transmission à travers l'étoffe ; sheen de fibres
    vec3 Lk = normalize(vec3(-0.55, 0.50, 0.66)), Lb = normalize(vec3(0.25, 0.30, -0.9)), Lr = normalize(vec3(0.95, 0.20, 0.15));
    float dk = dot(N, Lk), db = dot(N, Lb), dr = dot(N, Lr);
    vec3 irr = mix(vec3(0.03, 0.03, 0.04), vec3(0.20, 0.21, 0.24), N.y * 0.5 + 0.5);
    irr += vec3(1.0, 0.95, 0.88) * 1.1 * max(dk * 0.85 + 0.15, 0.0) + vec3(0.7, 0.8, 1.0) * 0.45 * max(db, 0.0) + vec3(0.75, 0.85, 1.0) * 0.3 * max(dr, 0.0);
    vec3 col = alb * irr;
    vec3 trans = alb * alb * (vec3(1.0, 0.93, 0.85) * 1.3 * max(-dk, 0.0) + vec3(0.7, 0.8, 1.0) * 0.9 * max(-db, 0.0));   // lumière qui traverse le tissu
    col += trans * 0.9;
    float fold = clamp(1.0 - v_fold * 2.4, 0.35, 1.0); col *= fold;                                      // creux des plis plus sombres
    col += mix(alb, vec3(1.0), 0.5) * pow(1.0 - NV, 3.0) * 0.22 * (0.5 + gloss);                         // sheen
    vec3 R = reflect(-V, N); float F = 0.04 + 0.96 * pow(1.0 - NV, 5.0);
    col += min(env(normalize(R + (vec3(vnoise(v_w.xy * 25.0), vnoise(v_w.yz * 25.0), vnoise(v_w.zx * 25.0)) - 0.5) * 0.6)), vec3(2.0)) * gloss * 0.10 * (0.4 + F) * alb;   // reflet de satin
    col = pow(aces(col), vec3(1.0 / 2.2));
    gl_FragColor = vec4(col, 1.0);
  }`;
  const VSP = `attribute vec3 a_pos; uniform mat4 u_vp; void main(){ gl_Position = u_vp * vec4(a_pos, 1.0); gl_PointSize = 13.0; }`;
  const FSP = `precision mediump float; void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0;
    float ring = smoothstep(1.0, 0.92, r) * smoothstep(0.52, 0.62, r); vec3 c = mix(vec3(0.35), vec3(0.95, 0.93, 0.88), smoothstep(-0.3, 0.4, q.x - q.y));
    if (ring < 0.05) discard; gl_FragColor = vec4(c * ring, 1.0); }`;
  const VSL = `attribute vec3 a_pos; attribute float a_t; uniform mat4 u_vp; varying float v_t; void main(){ v_t = a_t; gl_Position = u_vp * vec4(a_pos, 1.0); }`;
  const FSL = `precision mediump float; varying float v_t; void main(){ gl_FragColor = vec4(vec3(0.55, 0.53, 0.5) * (1.0 - v_t), 1.0); }`;
  function prog(vs, fs) {
    const mk = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p;
  }
  let pc, pp, pl;
  try { pc = prog(VS, FS); pp = prog(VSP, FSP); pl = prog(VSL, FSL); } catch (e) { return fail('Shader : ' + e.message); }

  // ---------- Tampons ----------
  const total = NC * NP, pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), fold = new Float32Array(total);
  const uv = new Float32Array(total * 2), col = new Float32Array(total * 3), pat = new Float32Array(total * 4), idx = [];
  const base = L.clothIndices(NX, NY);
  cloths.forEach((c, k) => {
    const inf = scene.info[k];
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const v = k * NP + j * NX + i;
      uv[2 * v] = i / (NX - 1); uv[2 * v + 1] = j / (NY - 1);
      col.set(inf.color, 3 * v); pat.set([inf.pattern, inf.dens, inf.gloss, c.w / c.h], 4 * v);
    }
    base.forEach(x => idx.push(x + k * NP));
  });
  const mk = (data, usage) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage); return b; };
  const bPos = mk(pos, gl.DYNAMIC_DRAW), bNrm = mk(nrm, gl.DYNAMIC_DRAW), bFold = mk(fold, gl.DYNAMIC_DRAW), bUv = mk(uv, gl.STATIC_DRAW), bCol = mk(col, gl.STATIC_DRAW), bPat = mk(pat, gl.STATIC_DRAW);
  const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
  const attr = (p, name, b, size) => { const l = gl.getAttribLocation(p, name); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0); };
  // anneaux d'accroche et cordons (vers l'extérieur de la pièce, qui s'estompent dans le noir)
  const ringPos = new Float32Array(NC * 2 * 3), cordPos = new Float32Array(NC * 3 * 2 * 3), cordT = new Float32Array(NC * 3 * 2);
  for (let i = 0; i < cordT.length; i += 2) { cordT[i] = 0; cordT[i + 1] = (i % 6 === 0) ? 0.3 : 1; }
  const bRing = mk(ringPos, gl.DYNAMIC_DRAW), bCord = mk(cordPos, gl.DYNAMIC_DRAW), bCordT = mk(cordT, gl.STATIC_DRAW);

  // ---------- Audio (même principe que le vase : RMS du micro → niveau 0..1, gain réglable) ----------
  const sel = document.getElementById('dev'), gainEl = document.getElementById('gain'), gainV = document.getElementById('gainv'); let gainDb = 0;
  gainEl.addEventListener('input', () => { gainDb = +gainEl.value; gainV.textContent = (gainDb > 0 ? '+' : '') + gainDb + ' dB'; });
  let analyser = null, tbuf = null, fbuf = null, blowS = 0, stream = null, actx = null;
  async function startMic(deviceId) {
    try {
      if (stream) stream.getTracks().forEach(t => t.stop());
      if (actx) await actx.close();
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      if (deviceId) audio.deviceId = { exact: deviceId };
      stream = await navigator.mediaDevices.getUserMedia({ audio });
      actx = new (window.AudioContext || window.webkitAudioContext)(); await actx.resume();
      analyser = actx.createAnalyser(); analyser.fftSize = 4096; analyser.smoothingTimeConstant = 0.3; actx.createMediaStreamSource(stream).connect(analyser);
      tbuf = new Float32Array(analyser.fftSize); fbuf = new Float32Array(analyser.frequencyBinCount); msg.style.display = 'none'; btn.style.display = 'none';
      await listDevices(stream.getAudioTracks()[0].getSettings().deviceId);
    } catch (e) { fail('Entrée audio indisponible : ' + e.message); btn.style.display = 'block'; }
  }
  async function listDevices(current) {
    const ins = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    sel.innerHTML = ''; ins.forEach((d, i) => { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || 'Entrée ' + (i + 1); sel.appendChild(o); });
    if (current) sel.value = current; sel.style.display = ins.length ? 'block' : 'none';
  }
  sel.addEventListener('change', () => startMic(sel.value));
  if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', () => { if (stream) listDevices(sel.value); });
  // Ouverture automatique : le micro démarre dès le chargement (le navigateur ne demande l'autorisation qu'une fois) ;
  // le plein écran, lui, ne peut être demandé par un navigateur qu'après un geste : le premier clic / toucher / touche l'enclenche
  const inFs = () => document.fullscreenElement || document.webkitFullscreenElement;
  const enterFs = () => { const el = document.documentElement; try { (el.requestFullscreen || el.webkitRequestFullscreen).call(el); } catch (e) {} };
  const toggleFs = () => { if (inFs()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); else enterFs(); };
  const firstGesture = e => {
    if (e.target && e.target.closest && e.target.closest('#bar')) return;      // régler le gain ne doit pas déclencher le plein écran
    if (actx && actx.state === 'suspended') actx.resume();
    if (!inFs()) enterFs();
    ['pointerdown', 'keydown', 'touchend'].forEach(ev => removeEventListener(ev, firstGesture, true));
  };
  ['pointerdown', 'keydown', 'touchend'].forEach(ev => addEventListener(ev, firstGesture, true));
  btn.addEventListener('click', () => startMic());     // secours : si l'autorisation du micro a été refusée ou n'est pas encore donnée
  canvas.addEventListener('dblclick', toggleFs);
  btn.style.display = 'none'; startMic();

  const scale = () => { const cw = canvas.clientWidth || 1, ch = canvas.clientHeight || 1; return Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.6e6 / (cw * ch))); };
  function resize() { const d = scale(); canvas.width = Math.round(canvas.clientWidth * d); canvas.height = Math.round(canvas.clientHeight * d); gl.viewport(0, 0, canvas.width, canvas.height); }
  addEventListener('resize', resize); document.addEventListener('fullscreenchange', resize); document.addEventListener('webkitfullscreenchange', resize); resize();
  let yawOff = 0, elOff = 0, drag = null;
  canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => drag = null);
  canvas.addEventListener('pointermove', e => { if (drag) { yawOff += (e.clientX - drag[0]) * 0.005; elOff = Math.max(-0.5, Math.min(0.8, elOff + (e.clientY - drag[1]) * 0.003)); drag = [e.clientX, e.clientY]; } });

  // ---------- Boucle ----------
  let loudS = 0, tPrev = 0, acc = 0, simT = 0; const t0 = performance.now();
  gl.enable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 1);
  function frame() {
    if (canvas.width !== Math.round(canvas.clientWidth * scale())) resize();
    const t = (performance.now() - t0) / 1000, dtr = Math.min(0.1, t - tPrev); tPrev = t;
    let loud = 0;
    if (analyser) { analyser.getFloatTimeDomainData(tbuf); let s = 0; for (let i = 0; i < tbuf.length; i++) s += tbuf[i] * tbuf[i]; loud = L.level(Math.sqrt(s / tbuf.length), gainDb);
      analyser.getFloatFrequencyData(fbuf); const bs = L.blowScore(fbuf, actx.sampleRate, analyser.fftSize).score;   // seul un souffle (bruit grave sans raies) agit
      blowS += ((Number.isFinite(bs) ? bs : 0) - blowS) * 0.5; loud *= blowS * blowS * (3 - 2 * blowS); }
    if (!Number.isFinite(loud)) loud = 0;
    loudS = L.smoothLevel(loudS, Math.min(1, loud), dtr);
    acc += dtr; let steps = 0;
    while (acc >= 1 / 60 && steps < 3) { simT += 1 / 60; cloths.forEach(c => L.stepCloth(c, 1 / 60, loudS, simT)); acc -= 1 / 60; steps++; }
    if (steps === 3) acc = 0;
    cloths.forEach((c, k) => { if (!Number.isFinite(c.p[0] + c.p[NP * 3 - 1])) cloths[k] = L.buildScene(3, NX, NY).cloths[0]; });   // garde-fou : un tissu devenu NaN est remis à neuf
    // sommets, normales, plis
    cloths.forEach((c, k) => {
      pos.set(c.p, k * NP * 3); const nn = L.clothNormals(c); nrm.set(nn, k * NP * 3);
      for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
        const a = 3 * (j * NX + i); let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= NX || jj >= NY) continue; const b = 3 * (jj * NX + ii); sx += nn[b]; sy += nn[b + 1]; sz += nn[b + 2]; cnt++; }
        const m = Math.hypot(sx, sy, sz) || 1; fold[k * NP + j * NX + i] = Math.max(0, 1 - (nn[a] * sx + nn[a + 1] * sy + nn[a + 2] * sz) / m);
      }
      const e0 = c.pin[0], e1 = c.pin[c.pin.length - 1], P0 = [c.p[3 * e0], c.p[3 * e0 + 1], c.p[3 * e0 + 2]], P1 = [c.p[3 * e1], c.p[3 * e1 + 1], c.p[3 * e1 + 2]];
      ringPos.set(P0, k * 6); ringPos.set(P1, k * 6 + 3);
      const r = [P1[0] - P0[0], P1[1] - P0[1], P1[2] - P0[2]], rm = Math.hypot(r[0], r[1], r[2]) || 1, o = k * 18;   // tringle + deux cordons qui s'estompent
      cordPos.set(P0, o); cordPos.set(P1, o + 3);
      cordPos.set(P0, o + 6); cordPos.set([P0[0] - r[0] / rm * 0.6, P0[1] + 0.25, P0[2] - r[2] / rm * 0.6], o + 9);
      cordPos.set(P1, o + 12); cordPos.set([P1[0] + r[0] / rm * 0.6, P1[1] + 0.25, P1[2] + r[2] / rm * 0.6], o + 15);
    });
    // caméra
    const asp = canvas.width / canvas.height, yaw = yawOff + Math.sin(t * 0.07) * 0.18, el = 0.24 + elOff, D = 6.6 / Math.min(1, asp * 0.85);
    const tgt = [0, 0, -0.2];
    const eye = [tgt[0] - Math.sin(yaw) * D * Math.cos(el), tgt[1] + D * Math.sin(el), tgt[2] + Math.cos(yaw) * D * Math.cos(el)];
    const view = L.mul(L.translate(0, 0, -D), L.mul(L.rotX(el), L.mul(L.rotY(yaw), L.translate(-tgt[0], -tgt[1], -tgt[2]))));
    const vp = L.mul(L.perspective(0.62, asp, 0.1, 60), view);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(pc);
    gl.bindBuffer(gl.ARRAY_BUFFER, bPos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
    gl.bindBuffer(gl.ARRAY_BUFFER, bNrm); gl.bufferSubData(gl.ARRAY_BUFFER, 0, nrm);
    gl.bindBuffer(gl.ARRAY_BUFFER, bFold); gl.bufferSubData(gl.ARRAY_BUFFER, 0, fold);
    attr(pc, 'a_pos', bPos, 3); attr(pc, 'a_nrm', bNrm, 3); attr(pc, 'a_col', bCol, 3); attr(pc, 'a_uv', bUv, 2); attr(pc, 'a_pat', bPat, 4); attr(pc, 'a_fold', bFold, 1);
    gl.uniformMatrix4fv(gl.getUniformLocation(pc, 'u_vp'), false, vp); gl.uniform3f(gl.getUniformLocation(pc, 'u_eye'), eye[0], eye[1], eye[2]);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
    gl.useProgram(pl); gl.bindBuffer(gl.ARRAY_BUFFER, bCord); gl.bufferSubData(gl.ARRAY_BUFFER, 0, cordPos);
    attr(pl, 'a_pos', bCord, 3); attr(pl, 'a_t', bCordT, 1); gl.uniformMatrix4fv(gl.getUniformLocation(pl, 'u_vp'), false, vp); gl.drawArrays(gl.LINES, 0, NC * 6);
    gl.useProgram(pp); gl.bindBuffer(gl.ARRAY_BUFFER, bRing); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ringPos);
    attr(pp, 'a_pos', bRing, 3); gl.uniformMatrix4fv(gl.getUniformLocation(pp, 'u_vp'), false, vp); gl.drawArrays(gl.POINTS, 0, NC * 2);
    window.__stats = { loud, loudS, bulge: cloths.map(c => +L.clothBulge(c).toFixed(2)) };
    requestAnimationFrame(frame);
  }
  frame();
})();
