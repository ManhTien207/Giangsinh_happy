/* heart.js - HeartFX: a heart made of glowing points on ONE full-screen canvas, built for weak devices.
 *
 * API (all optional to call, nothing throws if the canvas is missing):
 *   HeartFX.init(canvas)          start the loop (stars and drifting glyphs run from the start)
 *   HeartFX.setAnchor({x,y,w,h})  viewport rect where the heart is centred and fitted
 *   HeartFX.reset()               back to nothing (points scattered, no beat)
 *   HeartFX.setProgress(p)        0..1, the heart forms from glowing points
 *   HeartFX.complete()            heart finishes forming, starts to beat, light sweeps through it
 *   HeartFX.setReduced(bool)      prefers-reduced-motion: calm picture; only a soft heartbeat once complete
 *   HeartFX.pause() / resume() / info() / setLevel(n)
 *
 * Why it is light:
 *   - no shadowBlur, no ctx.filter: every glow is a small pre-rendered sprite drawn with drawImage;
 *   - typed arrays, no objects or allocations inside the frame loop;
 *   - quality levels (ultra, low, mid, high) change counts, resolution and frame cap;
 *   - a monitor measures real frame time and steps the level DOWN when the device is slow
 *     (it never climbs back above a level that was too slow); ?q=ultra|low|mid|high forces a level;
 *   - the loop stops when the tab is hidden, and the heart costs nothing before it starts forming.
 */
(function () {
  'use strict';

  var TAU = Math.PI * 2, PHI = 0.6180339887498949, PSI = 0.7548776662466927;
  var LEVELS = [
    { name: 'ultra', outline: 100, fill: 200,  dust: 8,  stars: 16,  glyphs: 0,  dpr: 1,    maxPx: 0.7e6, cap: 20, sweep: false, haze: 1 },
    { name: 'low',   outline: 160, fill: 380,  dust: 18, stars: 30,  glyphs: 0,  dpr: 1,    maxPx: 1.1e6, cap: 30, sweep: false, haze: 1 },
    { name: 'mid',   outline: 260, fill: 820,  dust: 44, stars: 64,  glyphs: 10, dpr: 1.25, maxPx: 2.0e6, cap: 60, sweep: true,  haze: 2 },
    { name: 'high',  outline: 380, fill: 1400, dust: 80, stars: 100, glyphs: 18, dpr: 1.75, maxPx: 3.2e6, cap: 60, sweep: true,  haze: 2 }
  ];
  var MAXO = 380, MAXF = 1400, N = MAXO + MAXF, MAXD = 80, MAXS = 100, MAXG = 18;

  // ---- state
  var canvas = null, ctx = null, W = 0, H = 0, dpr = 1;
  var level = 3, ceiling = 3, locked = false, lv = LEVELS[3];
  var reduced = false, paused = false, running = false, raf = 0;
  var anchor = { x: 0, y: 0, w: 0, h: 0 };
  var prog = 0, progTarget = 0, completed = false, beatStart = 0, sweepStart = -99, lastSweepAt = -99;
  var last = 0, lastDraw = 0, prevNow = 0, ivSum = 0, ivN = 0, goodWin = 0, badWin = 0;
  var info = { fps: 0, level: 'high' };

  // ---- particle data (typed arrays, generated once)
  var tx = new Float32Array(N), ty = new Float32Array(N), tz = new Float32Array(N), sx = new Float32Array(N), sy = new Float32Array(N);
  var th = new Float32Array(N), ph = new Float32Array(N), sp = new Float32Array(N);
  var col = new Uint8Array(N), szb = new Uint8Array(N);
  var dA = new Float32Array(MAXD), dR = new Float32Array(MAXD), dS = new Float32Array(MAXD), dP = new Float32Array(MAXD), dZ = new Uint8Array(MAXD);
  var stX = new Float32Array(MAXS), stY = new Float32Array(MAXS), stV = new Float32Array(MAXS), stP = new Float32Array(MAXS), stZ = new Float32Array(MAXS);
  var gX = new Float32Array(MAXG), gY = new Float32Array(MAXG), gV = new Float32Array(MAXG), gC = new Uint8Array(MAXG), gP = new Float32Array(MAXG);
  var hgI = new Uint16Array(MAXG), hgC = new Uint8Array(MAXG), hgP = new Float32Array(MAXG); // glyphs inside the heart

  var SPR = [], HAZE = [], GLY = [];                      // pre-rendered sprites
  var SIZES = [6, 9, 13];                                  // base sprite diameters (css px) for size buckets
  var GLYPH_CHARS = ['0', '1', '{', '}', '<', '>', '/', '=', ';', '#', '::', '()', '[]', '&&', '</>', '♥'];

  function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) >>> 0; var t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function heartX(t) { var s = Math.sin(t); return 16 * s * s * s; }
  function heartY(t) { return 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t); }

  // ---- build data
  function build() {
    var r = rng(20240214), i, t, d, k, a, rs;
    for (i = 0; i < N; i++) {
      var outline = i < MAXO;
      if (outline) {
        t = ((i * PHI) % 1) * TAU;
        var jit = (r() - 0.5) * 0.7;
        tx[i] = heartX(t) + jit; ty[i] = -(heartY(t) + 2.5) + (r() - 0.5) * 0.7; tz[i] = (r() - 0.5) * 3.2;
        d = Math.abs(t - Math.PI) / Math.PI;                  // 0 at the bottom tip, 1 at the top dip: both sides trace upward
        th[i] = 0.04 + 0.6 * d + r() * 0.03;
        szb[i] = r() < 0.22 ? 2 : 1;
      } else {
        k = i - MAXO;
        t = ((k * PHI) % 1) * TAU;
        rs = Math.sqrt((k * PSI) % 1) * 0.97;
        tx[i] = rs * heartX(t) + (r() - 0.5) * 0.9; ty[i] = -rs * (heartY(t) + 2.5) + (r() - 0.5) * 0.9; tz[i] = (r() * 2 - 1) * 9 * Math.sqrt(Math.max(0.03, 1 - rs * rs));
        th[i] = 0.2 + 0.78 * (0.6 * (1 - rs) + 0.4 * r());
        szb[i] = r() < 0.7 ? 0 : 1;
      }
      a = r() * TAU; rs = 26 + r() * 30;
      sx[i] = Math.cos(a) * rs; sy[i] = Math.sin(a) * rs * 0.8;
      ph[i] = r() * TAU; sp[i] = 1.2 + r() * 2.2;
      col[i] = outline ? (r() < 0.65 ? 0 : 3) : (r() < 0.6 ? 1 : (r() < 0.5 ? 0 : 2));
    }
    for (i = 0; i < MAXD; i++) { dA[i] = r() * TAU; dR[i] = 21 + r() * 14; dS[i] = (0.05 + r() * 0.16) * (r() < 0.5 ? -1 : 1); dP[i] = r() * TAU; dZ[i] = r() < 0.7 ? 0 : 1; }
    for (i = 0; i < MAXS; i++) { stX[i] = r(); stY[i] = r(); stV[i] = 0.0016 + r() * 0.004; stP[i] = r() * TAU; stZ[i] = r() < 0.12 ? 2 : 1; }
    for (i = 0; i < MAXG; i++) { gX[i] = r(); gY[i] = r(); gV[i] = 0.004 + r() * 0.01; gC[i] = (r() * GLYPH_CHARS.length) | 0; gP[i] = r() * TAU; }
    for (i = 0; i < MAXG; i++) { hgI[i] = MAXO + ((r() * (MAXF * 0.8)) | 0); hgC[i] = (r() * GLYPH_CHARS.length) | 0; hgP[i] = r() * TAU; }
  }

  // ---- sprites
  function glow(size, rgb, core) {
    var c = document.createElement('canvas'); c.width = c.height = size;
    var g = c.getContext('2d'), h = size / 2, gr = g.createRadialGradient(h, h, 0, h, h, h);
    gr.addColorStop(0, 'rgba(255,255,255,' + core + ')');
    gr.addColorStop(0.2, 'rgba(' + rgb + ',0.95)');
    gr.addColorStop(0.42, 'rgba(' + rgb + ',0.4)');
    gr.addColorStop(0.7, 'rgba(' + rgb + ',0.05)');
    gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
    return c;
  }
  function haze(size, rgb, a) {
    var c = document.createElement('canvas'); c.width = c.height = size;
    var g = c.getContext('2d'), h = size / 2, gr = g.createRadialGradient(h, h, 0, h, h, h);
    gr.addColorStop(0, 'rgba(' + rgb + ',' + a + ')');
    gr.addColorStop(0.45, 'rgba(' + rgb + ',' + (a * 0.38) + ')');
    gr.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = gr; g.fillRect(0, 0, size, size);
    return c;
  }
  function glyphSprite(ch, rgb) {
    var c = document.createElement('canvas'); c.width = 36; c.height = 28;
    var g = c.getContext('2d'); g.font = '600 17px "JetBrains Mono", ui-monospace, Consolas, Menlo, monospace';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = 'rgb(' + rgb + ')'; g.fillText(ch, 18, 15);
    return c;
  }
  function makeSprites() {
    var rgbs = ['255,122,168', '255,77,141', '190,170,255', '255,236,242'], i, j;
    for (i = 0; i < rgbs.length; i++) { SPR[i] = []; for (j = 0; j < SIZES.length; j++) SPR[i][j] = glow(32, rgbs[i], i === 3 ? 0.75 : 0.5); }
    HAZE = [haze(128, '255,70,130', 0.26), haze(128, '150,110,255', 0.16)];
    for (i = 0; i < GLYPH_CHARS.length; i++) GLY[i] = [glyphSprite(GLYPH_CHARS[i], '190,170,255'), glyphSprite(GLYPH_CHARS[i], '255,150,190')];
  }

  // ---- sizing and level
  function resize() {
    if (!canvas) return;
    var cw = window.innerWidth || 800, chh = window.innerHeight || 600;
    var d = Math.min(window.devicePixelRatio || 1, lv.dpr);
    while (cw * d * chh * d > lv.maxPx && d > 0.5) d *= 0.92;
    dpr = d; W = cw; H = chh;
    canvas.width = Math.max(1, Math.floor(cw * d)); canvas.height = Math.max(1, Math.floor(chh * d));
    canvas.style.width = '100%'; canvas.style.height = '100%';
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ivSum = ivN = goodWin = badWin = 0;
    needDraw();
  }
  function setLevel(n) {
    n = clamp(n | 0, 0, LEVELS.length - 1);
    if (n === level && lv === LEVELS[n]) return;
    level = n; lv = LEVELS[n]; info.level = lv.name;
    resize();
  }
  function pickLevel() {
    var m = /[?&]q=(ultra|low|mid|high)/.exec(location.search);
    if (m) { locked = true; return ['ultra', 'low', 'mid', 'high'].indexOf(m[1]); }
    var hc = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 8;
    var coarse = window.matchMedia && window.matchMedia('(pointer:coarse)').matches;
    var l = 3;
    if (hc <= 2 || mem <= 1) l = 0;
    else if (hc <= 4 || mem <= 2) l = 1;
    else if (coarse || hc <= 6 || mem <= 4) l = 2;
    return l;
  }

  // ---- frame monitor: step down when the real frame interval is too long
  function monitor(now) {
    if (prevNow) { var dd = now - prevNow; if (dd < 400) { ivSum += dd; ivN++; } }
    prevNow = now;
    if (ivN < 40 && !(ivN >= 6 && ivSum > 1500)) return;
    var avg = ivSum / ivN; ivSum = ivN = 0; info.fps = Math.round(1000 / avg);
    if (locked || reduced || prog < 0.02) { goodWin = badWin = 0; return; }   // judge only while the heart is on screen
    var expect = lv.cap ? 1000 / lv.cap : 16.7;
    if (avg > expect * 1.45 + 2) {
      goodWin = 0;
      if (++badWin >= 2) { badWin = 0; if (level > 0) { ceiling = level - 1; setLevel(level - 1); } }
    } else {
      badWin = 0;
      if (avg < expect * 1.18) { if (++goodWin >= 8 && level < ceiling) { goodWin = 0; setLevel(level + 1); } } else goodWin = 0;
    }
  }

  // ---- drawing
  function beatCurve(tm) {
    var p = (tm % 1.15) / 1.15, a = (p - 0.05) / 0.07, b = (p - 0.27) / 0.09;
    return Math.exp(-a * a) + 0.65 * Math.exp(-b * b);
  }

  function draw(now) {
    var time = now / 1000, i, x, y, a, k, e, s, spr, r;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);
    var calm = reduced;

    // stars (cheap squares)
    ctx.fillStyle = '#ebe1ff';
    var ns = lv.stars;
    for (i = 0; i < ns; i++) {
      var sy2 = calm ? stY[i] : (stY[i] - time * stV[i]) % 1; if (sy2 < 0) sy2 += 1;
      a = calm ? 0.55 : 0.32 + 0.3 * Math.sin(time * 0.9 + stP[i]);
      ctx.globalAlpha = a * (stZ[i] > 1 ? 1 : 0.7);
      ctx.fillRect(stX[i] * W, sy2 * H, stZ[i], stZ[i]);
    }

    ctx.globalCompositeOperation = 'lighter';

    // drifting code glyphs in the background
    var ng = lv.glyphs;
    for (i = 0; i < ng; i++) {
      var gy = calm ? gY[i] : (gY[i] - time * gV[i]) % 1; if (gy < 0) gy += 1;
      ctx.globalAlpha = calm ? 0.1 : 0.07 + 0.07 * Math.sin(time * 0.6 + gP[i]);
      ctx.drawImage(GLY[gC[i]][i & 1], gX[i] * W, gy * H);
    }

    if (prog > 0.001 && anchor.w > 20 && anchor.h > 20) drawHeart(time);
  }

  function drawHeart(time) {
    var i, x, y, a, k, e, spr, r;
    var cx = anchor.x + anchor.w / 2, cy = anchor.y + anchor.h / 2;
    var R = Math.min(anchor.w / 34, anchor.h / 32) * 0.94;             // px per heart unit
    var curve = 0, beat = 1;
    if (completed) { curve = beatCurve(time - beatStart); beat = 1 + 0.045 * curve; }
    else if (!reduced) { beat = 1 + 0.008 * Math.sin(time * 2.2); }
    var sc = R * beat, P = prog;

    // soft haze behind the heart
    var hz = lv.haze, hs = R * 40 * (1 + 0.07 * curve), ha = (0.12 + 0.5 * P * P) * (0.9 + 0.25 * curve);
    ctx.globalAlpha = Math.min(1, ha);
    ctx.drawImage(HAZE[0], cx - hs / 2, cy - hs / 2, hs, hs);
    if (hz > 1) { var hs2 = R * 56; ctx.globalAlpha = Math.min(1, 0.55 * P); ctx.drawImage(HAZE[1], cx - hs2 / 2, cy - hs2 / 2, hs2, hs2); }

    // light sweep state
    var sweeping = false, sweepPos = 0;
    if (lv.sweep && !reduced && completed) {
      if (time - lastSweepAt > 7) { sweepStart = time; lastSweepAt = time; }
      var st = (time - sweepStart) / 1.7;
      if (st >= 0 && st <= 1) { sweeping = true; sweepPos = -1.15 + 2.3 * st; }
    }

    var szScale = clamp(R / 12, 0.6, 1.5);
    var rot = reduced ? 0 : 0.55 * Math.sin(time * 0.45) + 0.12 * Math.sin(time * 1.3), cr = Math.cos(rot), sr = Math.sin(rot), jt = reduced ? 0 : 1, zz, ps, xx;
    var no = lv.outline, nf = lv.fill, tw, g, d2, sb, rr, j, idx;
    for (j = 0; j < no + nf; j++) {
      i = j < no ? j : MAXO + (j - no);
      e = (P - th[i] * 0.78) / 0.22;
      if (e <= 0) continue;
      if (e > 1) e = 1;
      k = 1 - (1 - e) * (1 - e) * (1 - e);
      x = sx[i] + (tx[i] - sx[i]) * k; y = sy[i] + (ty[i] - sy[i]) * k;
      if (k < 1) { x += -sy[i] * (1 - k) * 0.18; y += sx[i] * (1 - k) * 0.18; }
      tw = reduced ? 1 : 0.76 + 0.24 * Math.sin(time * sp[i] + ph[i]);
      a = k * tw * (i < MAXO ? 0.7 : 0.6);
      if (jt) { var ja = (i < MAXO ? 0.16 : 0.3) * k; x += Math.sin(time * sp[i] * 0.7 + ph[i]) * ja; y += Math.cos(time * sp[i] * 0.55 + ph[i] * 1.7) * ja; }
      zz = tz[i] * k + (jt ? Math.sin(time * sp[i] * 0.4 + ph[i] * 2.3) * 0.9 : 0);
      xx = x * cr + zz * sr; zz = zz * cr - x * sr; x = xx;
      ps = 50 / (50 - zz); x *= ps; y *= ps;
      a *= 0.55 + 0.45 * clamp((ps - 0.86) / 0.3, 0, 1);
      sb = 1;
      if (sweeping) {
        d2 = (tx[i] * 0.7 + ty[i] * 0.35) / 22 - sweepPos;
        g = Math.exp(-d2 * d2 * 26);
        if (g > 0.02) { a += g * 0.3; sb = 1 + g * 0.3; }
      }
      spr = SPR[col[i]][szb[i]];
      rr = SIZES[szb[i]] * szScale * sb * ps * (0.55 + 0.45 * k);
      ctx.globalAlpha = a > 1 ? 1 : a;
      ctx.drawImage(spr, cx + x * sc - rr, cy + y * sc - rr, rr * 2, rr * 2);
    }

    // glyphs living inside the heart
    var nh = lv.glyphs >> 1;
    if (nh && P > 0.82) {
      var gAlpha = clamp((P - 0.82) / 0.18, 0, 1);
      for (j = 0; j < nh; j++) {
        idx = hgI[j];
        ctx.globalAlpha = gAlpha * (reduced ? 0.4 : 0.22 + 0.22 * Math.sin(time * 1.3 + hgP[j]));
        ctx.drawImage(GLY[hgC[j]][1], cx + tx[idx] * sc - 18, cy + ty[idx] * sc - 14);
      }
    }

    // dust orbiting the heart
    var nd = lv.dust;
    for (j = 0; j < nd; j++) {
      var ang = dA[j] + (reduced ? 0 : time * dS[j]);
      rr = SIZES[dZ[j]] * szScale * 0.55;
      ctx.globalAlpha = P * (0.18 + 0.32 * (0.5 + 0.5 * Math.sin(time * 0.8 + dP[j])));
      ctx.drawImage(SPR[2][dZ[j]], cx + Math.cos(ang) * dR[j] * sc - rr, cy + Math.sin(ang) * dR[j] * sc * 0.86 - rr, rr * 2, rr * 2);
    }
  }

  // ---- loop
  function schedule() { if (!raf && running && !paused && (!reduced || completed)) raf = requestAnimationFrame(frame); }
  function needDraw() {
    if (!canvas || raf) return;
    if (reduced || paused || !running) { raf = requestAnimationFrame(function (now) { raf = 0; draw(now); schedule(); }); }
  }
  function frame(now) {
    raf = 0;
    if (paused || document.hidden || (reduced && !completed)) return;
    var cp = reduced ? 30 : lv.cap;
    if (cp && now - lastDraw < 1000 / cp - 3) { schedule(); return; }
    var dt = Math.min(now - (last || now), 100) / 1000; last = now; lastDraw = now;
    // ease the visible progress toward the target (smooths jumps), snap at the end
    var diff = progTarget - prog;
    prog = Math.abs(diff) < 0.002 ? progTarget : prog + diff * Math.min(1, dt * 9);
    draw(now);
    monitor(now);
    schedule();
  }
  function onVisibility() { if (document.hidden) { prevNow = 0; last = 0; } else { schedule(); needDraw(); } }

  // ---- public API
  var HeartFX = {
    init: function (c) {
      if (!c || !c.getContext || running) return;
      canvas = c; ctx = c.getContext('2d');
      if (!ctx) return;
      level = pickLevel(); ceiling = level; lv = LEVELS[level]; info.level = lv.name;
      build(); makeSprites();
      resize();
      window.addEventListener('resize', function () { if (!HeartFX._rz) { HeartFX._rz = requestAnimationFrame(function () { HeartFX._rz = 0; resize(); }); } });
      document.addEventListener('visibilitychange', onVisibility);
      running = true;
      schedule(); needDraw();
    },
    setAnchor: function (r) { if (!r) return; anchor.x = r.x || 0; anchor.y = r.y || 0; anchor.w = r.w || r.width || 0; anchor.h = r.h || r.height || 0; needDraw(); },
    reset: function () { prog = progTarget = 0; completed = false; sweepStart = lastSweepAt = -99; needDraw(); },
    setProgress: function (p) { progTarget = clamp(+p || 0, 0, 1); if (reduced) { prog = progTarget; needDraw(); } },
    complete: function () {
      progTarget = 1; completed = true; beatStart = performance.now() / 1000; sweepStart = lastSweepAt = beatStart;
      if (reduced) { prog = 1; needDraw(); schedule(); }
    },
    setReduced: function (b) { reduced = !!b; if (raf) { cancelAnimationFrame(raf); raf = 0; } if (reduced) { prog = progTarget; } schedule(); needDraw(); },
    pause: function () { paused = true; },
    resume: function () { paused = false; schedule(); },
    setLevel: function (n) { locked = true; setLevel(n); },
    info: function () { return { level: info.level, fps: info.fps, dpr: +dpr.toFixed(2), particles: lv.outline + lv.fill, ceiling: LEVELS[ceiling].name, dbg: [ivN, badWin, goodWin, locked, +prog.toFixed(2)].join() }; }
  };
  window.HeartFX = HeartFX;
})();
