/*
 * r5-lotus-3d.js — 工筆立體荷花 · 翡翠荷葉 · 清池微瀾
 *
 * Zero-dependency Canvas 2D module. The blossom is a true 3D parametric model
 * (26 curved petal surfaces in 4 whorls + stamen crown + seedpod) that is
 * re-projected, depth-sorted (painter's algorithm) and Gongbi-shaded every frame.
 * Leaves, mist and paper are painted once into sprites and only transformed.
 *
 *   window.initR5LotusPond(canvas, sectionEl) -> { setVisible(v), renderAt(tSec) }
 *   canvas._r5DrawAt = renderAt
 *
 * All drawing happens in a 1024x576 reference space that is mapped onto the
 * canvas anchored to the right/bottom edges (the stage is a locked 16:9 box).
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  var REF_W = 1024, REF_H = 576;
  var DEG = Math.PI / 180, TAU = Math.PI * 2;

  var FLOWER_X = 772, FLOWER_Y = 228;
  var STEM_BASE_X = 799, STEM_BASE_Y = 524;
  var WATER_Y = 476;
  var REFL_X = 440, REFL_W = 584, REFL_SQ = 0.42;
  var REFL_H = REF_H - WATER_Y;
  var REFL_SRC_Y = WATER_Y - REFL_H / REFL_SQ;
  var RIPPLE_X = 799, RIPPLE_Y = 512;

  var POD_TOP = 22, POD_BOT = 8;
  var CAM_ELEV = 20 * DEG;
  var FOCAL = 1500;
  var FLOWER_SCALE = 1.12;
  var LIGHT = norm3(-0.52, 0.62, 0.58);

  var FLOWER_BOX = { x: 560, y: 50, w: 464, h: 340 };

  var NU = 12, NV = 11;
  var VLIST = [-1, -0.8, -0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8, 1];
  var U = [], WP = [];
  (function () {
    for (var i = 0; i < NU; i++) {
      var u = i / (NU - 1);
      U.push(u);
      WP.push(Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 1.25))), 0.72) + 0.2 * Math.pow(1 - u, 3));
    }
  })();
  var TIP_I = (NU - 1) * NV + 5;

  var INNER_STOPS = [
    [0.00, '#F6CD72'], [0.12, '#FAD882'], [0.24, '#FCE49A'], [0.38, '#FFF5DE'],
    [0.52, '#FFFDF9'], [0.72, '#FEFAF7'], [0.84, '#FCF0EF'], [0.93, '#F6D3DB'], [1.00, '#EDAABB']
  ];
  var OUTER_STOPS = [
    [0.00, '#EEE3BC'], [0.18, '#F9F2DE'], [0.42, '#FFFBF7'], [0.7, '#FEF8F6'],
    [0.86, '#F8DCE2'], [1.00, '#EBA5B7']
  ];
  var ANTHER_COLS = ['#F5C84F', '#EAB13D', '#D8982F'];

  // Whorls from the outermost (wide, drooping) to the heart (cradling the crown).
  // open: extra opening for petals facing the viewer so the golden heart reads.
  // The heart whorl leaves a gap toward the viewer so the stamen crown stays visible.
  var WHORLS = [
    { n: 8, az0: 22.5, len: 122, hw: 41, r0: 21, y0: -13, tilt: 70, bend: 18, curl: -14, cup: 0.26, open: 14, flex: 1.0 },
    { n: 7, az0: 0, len: 116, hw: 40, r0: 20, y0: -9, tilt: 50, bend: 10, curl: -8, cup: 0.3, open: 36, flex: 0.78 },
    { n: 6, az0: 30, len: 114, hw: 36, r0: 18, y0: -5, tilt: 26, bend: 6, curl: -5, cup: 0.36, open: 50, flex: 0.56 },
    { n: 5, azList: [88, -84, 138, -136, 178], len: 76, hw: 28, r0: 16, y0: -2, tilt: 14, bend: -4, curl: -9, cup: 0.42, open: 0, flex: 0.36 }
  ];

  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function smoothstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function norm3(x, y, z) { var l = Math.sqrt(x * x + y * y + z * z) || 1; return [x / l, y / l, z / l]; }
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }
  function a3(x) { return x <= 0 ? '0' : (x >= 1 ? '1' : x.toFixed(3)); }

  function matMul(a, b) {
    return [
      a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
      a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
      a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8]
    ];
  }
  function rotX(b) { var c = Math.cos(b), s = Math.sin(b); return [1, 0, 0, 0, c, -s, 0, s, c]; }
  function rotY(p) { var c = Math.cos(p), s = Math.sin(p); return [c, 0, s, 0, 1, 0, -s, 0, c]; }
  function rotZ(r) { var c = Math.cos(r), s = Math.sin(r); return [c, s, 0, -s, c, 0, 0, 0, 1]; }

  // ---- Breeze: calm -> gentle breeze -> calm pause -> softer breeze -> calm (12 s) ----
  var CYCLE = 12;
  function breeze(t) {
    var c = ((t % CYCLE) + CYCLE) % CYCLE;
    var x1 = (c - 3.8) / 1.25, x2 = (c - 8.7) / 1.05;
    var env = Math.exp(-x1 * x1) + 0.58 * Math.exp(-x2 * x2);
    return env * (0.84 + 0.11 * Math.sin(t * 2.3 + 0.4) + 0.05 * Math.sin(t * 5.1 + 1.3));
  }
  // Elastic cantilever stem: quasi-static deflection + lagged resonant overshoot + idle drift.
  function stemSway(t) {
    return 14.5 * breeze(t - 0.35) +
      3.6 * breeze(t - 0.9) * Math.sin(t * TAU * 0.62) +
      2.0 * Math.sin(t * 0.83 + 0.6) + 0.9 * Math.sin(t * 1.71 + 2.1);
  }

  // ---- Static model data (seeded so every load and every QA frame is identical) ----
  var PETALS = [];
  (function buildPetals() {
    var rnd = mulberry32(20261212);
    function j(a) { return (rnd() * 2 - 1) * a; }
    WHORLS.forEach(function (W, wi) {
      for (var k = 0; k < W.n; k++) {
        var az = ((W.azList ? W.azList[k] : W.az0 + k * 360 / W.n) + j(5)) * DEG;
        var front = Math.pow(0.5 + 0.5 * Math.cos(az), 2);
        PETALS.push({
          w: wi, az: az,
          len: W.len * (1 + j(0.07)), hw: W.hw * (1 + j(0.07)),
          r0: W.r0, y0: W.y0 + j(1.5),
          tilt: (W.tilt + W.open * front + j(4)) * DEG,
          bend: (W.bend + j(4)) * DEG, curl: (W.curl + j(4)) * DEG,
          cup: W.cup * (1 + j(0.15)), flex: W.flex * (1 + j(0.12)),
          roll: j(5) * DEG, wave: rnd() * TAU,
          f1: TAU * (1.1 + rnd() * 0.9), f2: TAU * (0.7 + rnd() * 0.6), f3: TAU * (1.6 + rnd() * 1.1),
          p1: rnd() * TAU, p2: rnd() * TAU, p3: rnd() * TAU,
          lag: 0.08 + 0.3 * (Math.sin(az) + 1) * 0.5 + wi * 0.06 + rnd() * 0.08,
          pink: 0.86 + rnd() * 0.28,
          sx: new Float32Array(NU * NV), sy: new Float32Array(NU * NV),
          depth: 0, inner: true, lamC: 0.5, lamM: 0.5, lamP: 0.5, phw: 30,
          Nl: [0, 0, 0], Wl: [0, 0, 0]
        });
      }
    });
  })();

  var STAMENS = [];
  (function buildStamens() {
    var rnd = mulberry32(4242);
    var golden = Math.PI * (3 - Math.sqrt(5));
    for (var k = 0; k < 44; k++) {
      STAMENS.push({
        th: k * golden + (rnd() - 0.5) * 0.3,
        rt: 15 + rnd() * 9, ht: 15 + rnd() * 12, rb: 10, hb: 7,
        col: k % 3, f: TAU * (0.9 + rnd() * 1.4), ph: rnd() * TAU,
        sx: 0, sy: 0, mx: 0, my: 0, tx: 0, ty: 0, td: 0
      });
    }
  })();

  var LEAVES = [
    { id: 'farR', layer: 0, cx: 966, cy: 232, rx: 112, ry: 44, lip: 56, seed: 11, alpha: 0.6, fade: 0.0, fadeL: 0.5, amp: 0.5, f: 0.31, ph: 0.4, wind: 0.5, lag: 1.0, bob: 0.6, tilt: -0.25 },
    { id: 'farL', layer: 0, cx: 552, cy: 342, rx: 86, ry: 26, lip: 15, seed: 23, alpha: 0.42, fade: -0.1, fadeL: 0.7, amp: 0.6, f: 0.27, ph: 2.1, wind: 0.5, lag: 0.3, bob: 0.5, tilt: 0.2 },
    { id: 'midL', layer: 1, cx: 512, cy: 418, rx: 72, ry: 22, lip: 14, seed: 37, alpha: 0.36, fade: -0.2, fadeL: 0.8, amp: 0.7, f: 0.36, ph: 4.0, wind: 0.6, lag: 0.25, bob: 0.6, tilt: 0.1 },
    { id: 'mid', layer: 1, cx: 642, cy: 394, rx: 124, ry: 40, lip: 34, seed: 51, alpha: 0.58, fade: 0.1, fadeL: 0.45, amp: 0.8, f: 0.33, ph: 1.2, wind: 0.8, lag: 0.45, bob: 0.9, tilt: -0.15 },
    { id: 'midR', layer: 1, cx: 1000, cy: 320, rx: 74, ry: 30, lip: 30, seed: 63, alpha: 0.58, fade: 0.2, fadeL: 0.0, amp: 0.7, f: 0.29, ph: 3.3, wind: 0.7, lag: 1.1, bob: 0.8, tilt: 0.3 },
    { id: 'hero', layer: 2, cx: 882, cy: 380, rx: 168, ry: 66, lip: 78, seed: 79, alpha: 0.86, fade: 0.25, fadeL: 0.0, amp: 0.9, f: 0.38, ph: 0.0, wind: 1.3, lag: 0.7, bob: 1.3, tilt: -0.28 },
    { id: 'front', layer: 3, cx: 1004, cy: 492, rx: 84, ry: 22, lip: 22, seed: 97, alpha: 0.62, fade: -0.2, fadeL: 0.0, amp: 0.6, f: 0.41, ph: 5.1, wind: 0.9, lag: 1.0, bob: 0.9, tilt: 0.1 }
  ];

  var MISTS = [
    { layer: 0, cx: 936, cy: 262, w: 360, h: 120, a: 0.55, sp: 0.07, amp: 22, ph: 0.3 },
    { layer: 0, cx: 610, cy: 366, w: 390, h: 130, a: 0.62, sp: 0.06, amp: 26, ph: 1.7 },
    { layer: 1, cx: 720, cy: 446, w: 480, h: 120, a: 0.72, sp: 0.05, amp: 24, ph: 2.9 },
    { layer: 1, cx: 1010, cy: 410, w: 300, h: 110, a: 0.5, sp: 0.08, amp: 18, ph: 4.4 },
    { layer: 3, cx: 880, cy: 478, w: 540, h: 112, a: 0.78, sp: 0.045, amp: 20, ph: 5.2 },
    { layer: 3, cx: 580, cy: 474, w: 500, h: 104, a: 0.72, sp: 0.055, amp: 28, ph: 0.9 },
    { layer: 4, cx: 760, cy: 548, w: 640, h: 92, a: 0.42, sp: 0.04, amp: 30, ph: 3.6 }
  ];

  var STREAKS = [];
  (function buildStreaks() {
    var rnd = mulberry32(909);
    for (var k = 0; k < 34; k++) {
      var dy = Math.pow(rnd(), 1.3);
      STREAKS.push({
        y: WATER_Y + 5 + dy * 92, x: 220 + rnd() * 800,
        len: 26 + rnd() * 70 + dy * 130, sp: 0.5 + rnd(), ph: rnd() * TAU, light: rnd() < 0.62
      });
    }
  })();

  // ---- Painters for the static sprites (rebuilt only when the device scale changes) ----
  function paintGrainTile() {
    var n = 160, c = makeCanvas(n, n), g = c.getContext('2d');
    var img = g.createImageData(n, n), d = img.data, rnd = mulberry32(31337);
    for (var i = 0; i < n * n; i++) {
      var r = rnd(), o = i * 4;
      d[o] = 128; d[o + 1] = 106; d[o + 2] = 78;
      d[o + 3] = r < 0.45 ? 0 : Math.round((r - 0.45) * 30);
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  function paintMist() {
    var c = makeCanvas(400, 160), g = c.getContext('2d');
    var blobs = [[200, 80, 170, 1], [118, 90, 100, 0.8], [288, 76, 110, 0.8], [62, 96, 60, 0.5], [344, 92, 55, 0.5], [200, 62, 92, 0.6]];
    for (var i = 0; i < blobs.length; i++) {
      var b = blobs[i];
      g.save();
      g.translate(b[0], b[1]);
      g.scale(1, 0.42);
      var rg = g.createRadialGradient(0, 0, 0, 0, 0, b[2]);
      rg.addColorStop(0, 'rgba(251,247,239,' + a3(0.58 * b[3]) + ')');
      rg.addColorStop(0.5, 'rgba(250,246,237,' + a3(0.3 * b[3]) + ')');
      rg.addColorStop(1, 'rgba(250,246,237,0)');
      g.fillStyle = rg;
      g.beginPath();
      g.arc(0, 0, b[2], 0, TAU);
      g.fill();
      g.restore();
    }
    return c;
  }

  function smoothClosed(g, pts) {
    var n = pts.length;
    var m0x = (pts[n - 1][0] + pts[0][0]) * 0.5, m0y = (pts[n - 1][1] + pts[0][1]) * 0.5;
    g.moveTo(m0x, m0y);
    for (var k = 0; k < n; k++) {
      var p = pts[k], q = pts[(k + 1) % n];
      g.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) * 0.5, (p[1] + q[1]) * 0.5);
    }
    g.closePath();
  }

  // Cupped lotus leaf seen from a low angle: sunlit inner bowl with radiating veins,
  // a darker outer wall under the front rim, ruffled rim and watercolor pigment pooling.
  function paintLeaf(o, S) {
    var pad = 10;
    var wRef = o.rx * 2 + pad * 2, hRef = o.ry * 2 + o.lip * 1.5 + pad * 2;
    var cvs = makeCanvas(wRef * S, hRef * S), g = cvs.getContext('2d');
    g.setTransform(S, 0, 0, S, 0, 0);
    g.translate(pad + o.rx, pad + o.ry);
    var rnd = mulberry32(o.seed * 7919);
    var s1 = rnd() * TAU, s2 = rnd() * TAU, s3 = rnd() * TAU, s4 = rnd() * TAU, s5 = rnd() * TAU, s6 = rnd() * TAU;
    var N = 96, rim = [], k;
    for (k = 0; k < N; k++) {
      var th = k / N * TAU;
      var rr = 1 + 0.045 * Math.sin(5 * th + s1) + 0.03 * Math.sin(9 * th + s2) + 0.016 * Math.sin(15 * th + s3);
      rim.push([
        Math.cos(th) * o.rx * rr,
        Math.sin(th) * o.ry * rr + o.ry * 0.11 * Math.sin(7 * th + s4) + o.ry * 0.06 * Math.sin(12 * th + s5) + o.tilt * Math.cos(th) * o.ry
      ]);
    }

    var half = N / 2, low = [];
    for (k = 0; k <= half; k++) {
      var tk = k / N * TAU, sn = Math.sin(tk);
      var lh = o.lip * Math.pow(Math.max(0, sn), 1.15) * (0.72 + 0.28 * Math.sin(6 * tk + s6));
      low.push([rim[k % N][0] * (1 - 0.06 * sn), rim[k % N][1] + lh]);
    }
    var band = new Path2D();
    band.moveTo(rim[0][0], rim[0][1]);
    for (k = 1; k <= half; k++) band.lineTo(rim[k % N][0], rim[k % N][1]);
    for (k = half; k >= 0; k--) band.lineTo(low[k][0], low[k][1]);
    band.closePath();
    var ug = g.createLinearGradient(0, 0, 0, o.ry + o.lip);
    ug.addColorStop(0, 'rgba(143,164,140,0.95)');
    ug.addColorStop(0.55, 'rgba(170,190,166,0.8)');
    ug.addColorStop(1, 'rgba(201,214,196,0.5)');
    g.fillStyle = ug;
    g.fill(band);
    g.save();
    g.clip(band);
    var stalkY = o.ry + o.lip * 2.6;
    g.lineWidth = 0.7;
    g.strokeStyle = 'rgba(236,242,230,0.38)';
    g.beginPath();
    for (k = 2; k < half; k += 3) {
      g.moveTo(rim[k][0], rim[k][1]);
      g.quadraticCurveTo(rim[k][0] * 0.6, (rim[k][1] + stalkY) * 0.5, rim[k][0] * 0.12, stalkY);
    }
    g.stroke();
    g.strokeStyle = 'rgba(104,128,100,0.18)';
    g.translate(0.8, 0.6);
    g.stroke();
    g.restore();

    var inner = new Path2D();
    smoothClosed(inner, rim);
    var ig = g.createRadialGradient(-o.rx * 0.15, o.ry * 0.12, 2, -o.rx * 0.1, o.ry * 0.05, o.rx * 1.08);
    ig.addColorStop(0, '#E2EADD');
    ig.addColorStop(0.35, '#DCE5D8');
    ig.addColorStop(0.7, '#C9D6C4');
    ig.addColorStop(1, '#B5C7B2');
    g.fillStyle = ig;
    g.fill(inner);

    g.save();
    g.clip(inner);
    var bs = g.createLinearGradient(0, -o.ry * 1.15, 0, o.ry * 0.1);
    bs.addColorStop(0, 'rgba(128,152,126,0.36)');
    bs.addColorStop(1, 'rgba(128,152,126,0)');
    g.fillStyle = bs;
    g.fillRect(-o.rx * 1.2, -o.ry * 1.4, o.rx * 2.4, o.ry * 1.6);
    var mot = ['220,229,216', '181,199,178', '201,214,196', '234,238,222', '166,187,163', '143,164,140'];
    for (k = 0; k < 13; k++) {
      var mx = (rnd() * 2 - 1) * o.rx * 0.85, my = (rnd() * 2 - 1) * o.ry * 0.8, mr = o.rx * (0.12 + rnd() * 0.24);
      var mg = g.createRadialGradient(mx, my, 0, mx, my, mr);
      mg.addColorStop(0, 'rgba(' + mot[k % mot.length] + ',' + a3(0.12 + rnd() * 0.16) + ')');
      mg.addColorStop(1, 'rgba(' + mot[k % mot.length] + ',0)');
      g.fillStyle = mg;
      g.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
    }
    var sun = g.createRadialGradient(-o.rx * 0.32, -o.ry * 0.05, 0, -o.rx * 0.32, -o.ry * 0.05, o.rx * 0.55);
    sun.addColorStop(0, 'rgba(250,252,242,0.38)');
    sun.addColorStop(1, 'rgba(250,252,242,0)');
    g.fillStyle = sun;
    g.fillRect(-o.rx * 1.2, -o.ry * 1.4, o.rx * 2.4, o.ry * 2.8);

    var nvx = o.rx * 0.04, nvy = o.ry * 0.3, RAYS = 24;
    var veins = new Path2D(), twigs = new Path2D();
    for (k = 0; k < RAYS; k++) {
      var ri = Math.round(k * N / RAYS) % N, e = rim[ri];
      var vx = e[0] - nvx, vy = e[1] - nvy, bend = (rnd() - 0.5) * 0.12;
      var cx = nvx + vx * 0.5 - vy * bend, cy = nvy + vy * 0.5 + vx * bend * 0.4;
      veins.moveTo(nvx, nvy);
      veins.quadraticCurveTo(cx, cy, e[0] * 0.97, e[1] * 0.97 + nvy * 0.03);
      var fx = nvx + vx * 0.64, fy = nvy + vy * 0.64;
      var l1 = rim[(ri + Math.round(N / (RAYS * 2))) % N], l2 = rim[(ri - Math.round(N / (RAYS * 2)) + N) % N];
      twigs.moveTo(fx, fy); twigs.lineTo(l1[0] * 0.95, l1[1] * 0.95);
      twigs.moveTo(fx, fy); twigs.lineTo(l2[0] * 0.95, l2[1] * 0.95);
    }
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(118,144,114,0.16)';
    g.lineWidth = 0.7;
    g.translate(0.7, 0.9);
    g.stroke(veins);
    g.translate(-0.7, -0.9);
    g.strokeStyle = 'rgba(245,249,238,0.55)';
    g.lineWidth = 0.95;
    g.stroke(veins);
    g.strokeStyle = 'rgba(245,249,238,0.3)';
    g.lineWidth = 0.5;
    g.stroke(twigs);
    g.strokeStyle = 'rgba(132,156,128,0.17)';
    g.lineWidth = 8;
    g.stroke(inner);
    g.restore();

    g.fillStyle = 'rgba(236,241,226,0.85)';
    g.beginPath();
    g.ellipse(nvx, nvy, 3.2, 1.5, 0, 0, TAU);
    g.fill();
    g.strokeStyle = 'rgba(132,154,124,0.35)';
    g.lineWidth = 0.6;
    g.stroke();
    g.strokeStyle = 'rgba(116,140,112,0.45)';
    g.lineWidth = 0.9;
    g.stroke(inner);

    g.globalCompositeOperation = 'destination-out';
    var fd = g.createLinearGradient(0, o.ry * o.fade, 0, o.ry + o.lip * 1.45);
    fd.addColorStop(0, 'rgba(0,0,0,0)');
    fd.addColorStop(0.55, 'rgba(0,0,0,0.55)');
    fd.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = fd;
    g.fillRect(-o.rx - pad, -o.ry - pad, wRef, hRef);
    if (o.fadeL > 0) {
      var fl = g.createLinearGradient(-o.rx, 0, -o.rx * (1 - o.fadeL * 1.4), 0);
      fl.addColorStop(0, 'rgba(0,0,0,' + a3(o.fadeL + 0.2) + ')');
      fl.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = fl;
      g.fillRect(-o.rx - pad, -o.ry - pad, wRef, hRef);
    }
    g.globalCompositeOperation = 'source-over';
    return { c: cvs, w: wRef, h: hRef, ax: pad + o.rx, ay: pad + o.ry };
  }

  // =====================================================================
  window.initR5LotusPond = function (canvas, sectionEl) {
    var noop = { setVisible: function () {}, renderAt: function () {} };
    if (!canvas || !canvas.getContext || typeof Path2D === 'undefined') return noop;
    var ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return noop;

    var W = 0, H = 0, S = 1, ox = 0, oy = 0;
    var bgC = null, mistC = null, grainTile = null, grainPat = null;
    var flowerC = null, fctx = null, fx0 = 0, fy0 = 0;
    var scratchC = null, sctx = null, reflC = null, rctx = null;
    var ready = false, visible = true, rafId = 0, lastTs = 0, clock = 0;
    var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var reduced = !!(mq && mq.matches);

    var pose = { M: null, ox: 0, oy: 0, stemTop: [0, 0], stemDir: [0, 1] };
    var items = [];
    var HEART_ITEM = { heart: true, depth: -1e6 }, GLOW_ITEM = { glow: true, depth: 0 }, CORE_ITEM = { core: true, depth: 0 };
    var tmp = [0, 0, 0];

    function project(M, Ox, Oy, x, y, z, out) {
      var vx = M[0] * x + M[1] * y + M[2] * z;
      var vy = M[3] * x + M[4] * y + M[5] * z;
      var vz = M[6] * x + M[7] * y + M[8] * z;
      var k = FOCAL / (FOCAL - vz) * FLOWER_SCALE;
      out[0] = Ox + vx * k; out[1] = Oy - vy * k; out[2] = vz;
      return out;
    }

    function resize() {
      var rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      var nw = Math.round(rect.width * dpr), nh = Math.round(rect.height * dpr);
      if (nw === W && nh === H && bgC) return true;
      W = nw; H = nh;
      canvas.width = W; canvas.height = H;
      S = Math.max(W / REF_W, H / REF_H);
      ox = Math.round(W - REF_W * S);
      oy = Math.round(H - REF_H * S);
      rebake();
      return true;
    }

    function rebake() {
      if (!grainTile) grainTile = paintGrainTile();
      if (!mistC) mistC = paintMist();
      grainPat = ctx.createPattern(grainTile, 'repeat');

      bgC = makeCanvas(W, H);
      var g = bgC.getContext('2d');
      g.setTransform(S, 0, 0, S, ox, oy);
      var x0 = -ox / S - 2, y0 = -oy / S - 2, ww = W / S + 4, hh = H / S + 4;
      var lg = g.createLinearGradient(0, 0, 0, REF_H);
      lg.addColorStop(0, '#FCF8F1');
      lg.addColorStop(0.55, '#FAF6EE');
      lg.addColorStop(0.8, '#F7F2E8');
      lg.addColorStop(1, '#F1F0E8');
      g.fillStyle = lg;
      g.fillRect(x0, y0, ww, hh);
      var glow = g.createRadialGradient(792, 196, 10, 792, 196, 360);
      glow.addColorStop(0, 'rgba(255,238,212,0.62)');
      glow.addColorStop(0.5, 'rgba(255,244,226,0.2)');
      glow.addColorStop(1, 'rgba(255,244,226,0)');
      g.fillStyle = glow;
      g.fillRect(x0, y0, ww, hh);
      var haze = g.createRadialGradient(900, 360, 10, 900, 360, 340);
      haze.addColorStop(0, 'rgba(214,224,208,0.38)');
      haze.addColorStop(1, 'rgba(214,224,208,0)');
      g.fillStyle = haze;
      g.fillRect(x0, y0, ww, hh);
      var rnd = mulberry32(555);
      g.lineCap = 'round';
      for (var i = 0; i < 520; i++) {
        var fx = rnd() * REF_W, fy = rnd() * REF_H, fl = 5 + rnd() * 18, fa = rnd() * TAU;
        g.strokeStyle = 'rgba(176,156,120,' + a3(0.035 + rnd() * 0.05) + ')';
        g.lineWidth = 0.3 + rnd() * 0.35;
        g.beginPath();
        g.moveTo(fx, fy);
        g.quadraticCurveTo(fx + Math.cos(fa) * fl * 0.5 + (rnd() - 0.5) * 3, fy + Math.sin(fa) * fl * 0.5 + (rnd() - 0.5) * 3,
          fx + Math.cos(fa) * fl, fy + Math.sin(fa) * fl);
        g.stroke();
      }
      g.fillStyle = g.createPattern(grainTile, 'repeat');
      g.fillRect(x0, y0, ww, hh);

      for (var li = 0; li < LEAVES.length; li++) LEAVES[li].sprite = paintLeaf(LEAVES[li], S);

      fx0 = Math.floor(ox + FLOWER_BOX.x * S);
      fy0 = Math.floor(oy + FLOWER_BOX.y * S);
      flowerC = makeCanvas(FLOWER_BOX.w * S + 2, FLOWER_BOX.h * S + 2);
      fctx = flowerC.getContext('2d');

      scratchC = makeCanvas(REFL_W * S * 0.5, (WATER_Y - REFL_SRC_Y) * S * 0.5);
      sctx = scratchC.getContext('2d');
      reflC = makeCanvas(REFL_W * S * 0.5, REFL_H * S * 0.5);
      rctx = reflC.getContext('2d');
    }

    // ---- Pose: stem cantilever + blossom nod/roll/torsion, all analytic in t ----
    function computePose(t) {
      var sway = stemSway(t);
      var roll = -4 * DEG + sway * 0.0056 + 0.5 * DEG * Math.sin(t * 1.13 + 0.3);
      var pitch = 1.0 * DEG * Math.sin(t * 0.53 + 1.0) + 1.6 * DEG * breeze(t - 0.5);
      var yaw = 4 * DEG + 2.2 * DEG * Math.sin(t * 0.19 + 0.5) + 3.2 * DEG * breeze(t - 0.7);
      var M = matMul(rotX(CAM_ELEV + pitch), matMul(rotZ(roll), rotY(yaw)));
      pose.M = M;
      pose.ox = FLOWER_X + sway;
      pose.oy = FLOWER_Y + sway * sway * 0.006 + 0.4 * Math.sin(t * 0.9);
      project(M, pose.ox, pose.oy, 0, -20, 0, tmp);
      pose.stemTop[0] = tmp[0]; pose.stemTop[1] = tmp[1];
      var dx = -M[1], dy = M[4], dl = Math.sqrt(dx * dx + dy * dy) || 1;
      pose.stemDir[0] = dx / dl; pose.stemDir[1] = dy / dl;
    }

    function computePetal(p, t) {
      var M = pose.M, Ox = pose.ox, Oy = pose.oy;
      var b = breeze(t - p.lag);
      var sa = Math.sin(p.az), ca = Math.cos(p.az);
      var fl = p.flex;
      var down = sa > 0 ? sa : 0, up = sa < 0 ? -sa : 0;
      var trem = (0.75 + 3.8 * b) * fl * DEG * (Math.sin(t * p.f1 + p.p1) + 0.38 * Math.sin(t * p.f1 * 2.37 + p.p2));
      var a0 = p.tilt + trem + (6.6 * up - 2.6 * down) * b * fl * DEG + 1.3 * DEG * Math.sin(t * 0.42 + p.p3);
      var rollA = p.roll + (1.1 + 5.2 * b) * fl * DEG * Math.sin(t * p.f2 + p.p2);
      var curlA = p.curl + b * (0.30 + 0.80 * down) * fl * 12.5 * DEG * Math.sin(t * p.f3 + p.p3) - 4.5 * DEG * b * down * fl;
      var wx = 11.0 * b * fl, wy = -2.1 * b * fl * down, wz = 3.4 * b * fl * Math.sin(t * 0.9 + p.p1);
      var L = p.len, du = 1 / (NU - 1);
      var px = p.r0 * sa, py = p.y0, pz = p.r0 * ca;
      var tx = ca, tz = -sa;
      var sx = p.sx, sy = p.sy;
      for (var i = 0; i < NU; i++) {
        var u = U[i];
        if (i > 0) {
          var um = u - du * 0.5;
          var am = a0 + p.bend * um + curlA * smoothstep(0.55, 1, um);
          var sm = Math.sin(am);
          px += sm * sa * L * du; py += Math.cos(am) * L * du; pz += sm * ca * L * du;
        }
        var a = a0 + p.bend * u + curlA * smoothstep(0.55, 1, u);
        var s = Math.sin(a), c = Math.cos(a);
        var nx = -c * sa, ny = s, nz = -c * ca;
        var rho = rollA * u + 0.05 * Math.sin(u * 5 + p.wave);
        var cr = Math.cos(rho), sr = Math.sin(rho);
        var Wx = tx * cr + nx * sr, Wy = ny * sr, Wz = tz * cr + nz * sr;
        var Nx = nx * cr - tx * sr, Ny = ny * cr, Nz = nz * cr - tz * sr;
        var u2 = u * u;
        var cx = px + wx * u2, cy = py + wy * u2, cz = pz + wz * u2;
        var hwu = p.hw * WP[i];
        for (var j = 0; j < NV; j++) {
          var v = VLIST[j];
          var o = hwu * v, l = hwu * (p.cup * v * v + 0.05 * v * Math.sin(u * 6 + p.wave));
          var X = cx + Wx * o + Nx * l, Y = cy + Wy * o + Ny * l, Z = cz + Wz * o + Nz * l;
          var vx = M[0] * X + M[1] * Y + M[2] * Z;
          var vy = M[3] * X + M[4] * Y + M[5] * Z;
          var vz = M[6] * X + M[7] * Y + M[8] * Z;
          var k = FOCAL / (FOCAL - vz) * FLOWER_SCALE;
          var idx = i * NV + j;
          sx[idx] = Ox + vx * k; sy[idx] = Oy - vy * k;
          if (idx === 5 * NV + 5) p.depth = vz + p.w * 1.5;
        }
        if (i === 6) {
          p.Nl[0] = Nx; p.Nl[1] = Ny; p.Nl[2] = Nz;
          p.Wl[0] = Wx; p.Wl[1] = Wy; p.Wl[2] = Wz;
          p.phw = hwu;
        }
      }
      var Nl = p.Nl;
      p.inner = (M[6] * Nl[0] + M[7] * Nl[1] + M[8] * Nl[2]) > 0;
      p.lamC = lamFor(p, 0);
      p.lamM = lamFor(p, -0.7);
      p.lamP = lamFor(p, 0.7);
    }

    function lamFor(p, v) {
      var M = pose.M, N = p.Nl, Wv = p.Wl, k = 2 * p.cup * v;
      var nx = N[0] - Wv[0] * k, ny = N[1] - Wv[1] * k, nz = N[2] - Wv[2] * k;
      var vx = M[0] * nx + M[1] * ny + M[2] * nz;
      var vy = M[3] * nx + M[4] * ny + M[5] * nz;
      var vz = M[6] * nx + M[7] * ny + M[8] * nz;
      var l = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
      var d = (vx * LIGHT[0] + vy * LIGHT[1] + vz * LIGHT[2]) / l;
      if (!p.inner) d = -d;
      return 0.5 + 0.5 * d;
    }

    function shadeCol(l) {
      return l < 0.5 ? 'rgba(158,100,108,' + a3((0.5 - l) * 0.5) + ')' : 'rgba(255,253,248,' + a3((l - 0.5) * 0.55) + ')';
    }

    function petalPath(p) {
      var sx = p.sx, sy = p.sy, path = new Path2D(), i, a, b;
      path.moveTo(sx[0], sy[0]);
      for (i = 1; i < NU - 1; i++) {
        a = i * NV; b = a + NV;
        path.quadraticCurveTo(sx[a], sy[a], (sx[a] + sx[b]) * 0.5, (sy[a] + sy[b]) * 0.5);
      }
      path.lineTo(sx[TIP_I], sy[TIP_I]);
      for (i = NU - 2; i >= 1; i--) {
        a = i * NV + NV - 1; b = a - NV;
        path.quadraticCurveTo(sx[a], sy[a], (sx[a] + sx[b]) * 0.5, (sy[a] + sy[b]) * 0.5);
      }
      path.lineTo(sx[NV - 1], sy[NV - 1]);
      path.quadraticCurveTo(sx[5], sy[5], sx[0], sy[0]);
      path.closePath();
      return path;
    }

    function drawPetal(g, p) {
      var sx = p.sx, sy = p.sy;
      var path = petalPath(p);
      var bx = sx[5], by = sy[5], tx = sx[TIP_I], ty = sy[TIP_I];
      var plen = Math.sqrt((tx - bx) * (tx - bx) + (ty - by) * (ty - by)) || 1;
      var pk = p.pink, k, j, i;

      // Contact shadow / ambient occlusion lands only on petals already painted behind.
      g.globalCompositeOperation = 'source-atop';
      g.fillStyle = 'rgba(156,98,90,0.13)';
      g.translate(1.3, 1.9); g.fill(path);
      g.fillStyle = 'rgba(156,98,90,0.07)';
      g.translate(2.6, 3.6); g.fill(path);
      g.translate(-3.9, -5.5);
      g.globalCompositeOperation = 'source-over';

      var stops = p.inner ? INNER_STOPS : OUTER_STOPS;
      var gr = g.createLinearGradient(bx, by, tx, ty);
      for (k = 0; k < stops.length; k++) gr.addColorStop(stops[k][0], stops[k][1]);
      g.fillStyle = gr;
      g.fill(path);

      g.save();
      g.clip(path);
      var ra = g.createRadialGradient(bx, by, 0, bx, by, Math.max(10, plen * 0.45));
      if (p.inner) {
        ra.addColorStop(0, 'rgba(222,162,70,0.36)');
        ra.addColorStop(0.5, 'rgba(240,194,104,0.13)');
      } else {
        ra.addColorStop(0, 'rgba(176,170,110,0.28)');
        ra.addColorStop(0.5, 'rgba(214,204,150,0.1)');
      }
      ra.addColorStop(1, 'rgba(250,216,130,0)');
      g.fillStyle = ra;
      g.fill(path);

      var e1 = 6 * NV + 1, e2 = 6 * NV + 9;
      var cg = g.createLinearGradient(sx[e1], sy[e1], sx[e2], sy[e2]);
      var midCol = p.lamC < 0.55 ? 'rgba(150,98,104,' + a3((0.55 - p.lamC) * 0.34) + ')'
        : 'rgba(255,253,248,' + a3((p.lamC - 0.62) * 0.4) + ')';
      cg.addColorStop(0, shadeCol(p.lamM));
      cg.addColorStop(0.5, midCol);
      cg.addColorStop(1, shadeCol(p.lamP));
      g.fillStyle = cg;
      g.fill(path);

      var tr = g.createRadialGradient(tx, ty, 0, tx, ty, Math.max(8, plen * 0.4));
      tr.addColorStop(0, 'rgba(216,110,137,' + a3(0.66 * pk) + ')');
      tr.addColorStop(0.3, 'rgba(226,134,160,' + a3(0.3 * pk) + ')');
      tr.addColorStop(1, 'rgba(232,155,174,0)');
      g.fillStyle = tr;
      g.fill(path);

      var eg = g.createLinearGradient(bx, by, tx, ty);
      eg.addColorStop(0, 'rgba(232,155,174,0)');
      eg.addColorStop(0.55, 'rgba(234,165,182,0)');
      eg.addColorStop(0.8, 'rgba(232,150,172,' + a3(0.14 * pk) + ')');
      eg.addColorStop(1, 'rgba(216,110,137,' + a3(0.34 * pk) + ')');
      g.strokeStyle = eg;
      g.lineJoin = 'round';
      g.lineWidth = p.hw * 0.5;
      g.stroke(path);
      var eg2 = g.createLinearGradient(bx, by, tx, ty);
      eg2.addColorStop(0, 'rgba(232,155,174,0)');
      eg2.addColorStop(0.5, 'rgba(232,155,174,0)');
      eg2.addColorStop(0.78, 'rgba(226,138,162,' + a3(0.2 * pk) + ')');
      eg2.addColorStop(1, 'rgba(216,110,137,' + a3(0.5 * pk) + ')');
      g.strokeStyle = eg2;
      g.lineWidth = p.hw * 0.09;
      g.stroke(path);

      var vp = new Path2D();
      for (j = 1; j < NV - 1; j++) {
        var i0 = NV + j;
        vp.moveTo(sx[i0], sy[i0]);
        for (i = 2; i < NU - 1; i++) {
          var a = i * NV + j, b = a + NV;
          if (i < NU - 2) vp.quadraticCurveTo(sx[a], sy[a], (sx[a] + sx[b]) * 0.5, (sy[a] + sy[b]) * 0.5);
          else vp.lineTo(sx[a] * 0.6 + sx[b] * 0.4, sy[a] * 0.6 + sy[b] * 0.4);
        }
      }
      var vg = g.createLinearGradient(bx, by, tx, ty);
      vg.addColorStop(0, 'rgba(214,160,72,0.34)');
      vg.addColorStop(0.38, 'rgba(226,186,160,0.16)');
      vg.addColorStop(0.75, 'rgba(214,122,148,' + a3(0.26 + (p.inner ? 0 : 0.06)) + ')');
      vg.addColorStop(1, 'rgba(208,104,132,0.34)');
      g.strokeStyle = vg;
      g.lineWidth = 0.42;
      g.stroke(vp);
      g.restore();

      var og = g.createLinearGradient(bx, by, tx, ty);
      og.addColorStop(0, 'rgba(206,170,108,0.34)');
      og.addColorStop(0.6, 'rgba(222,150,168,0.4)');
      og.addColorStop(1, 'rgba(200,96,126,0.58)');
      g.strokeStyle = og;
      g.lineWidth = 0.6;
      g.stroke(path);
    }

    var coreScr = [0, 0, 0];
    var ringPts = [];
    for (var ri = 0; ri < 14; ri++) ringPts.push([0, 0]);

    // Receptacle under the petal bases so no paper shows through the flower's heart.
    function drawHeart(g) {
      var M = pose.M;
      for (var k = 0; k < 14; k++) {
        var th = k / 14 * TAU;
        project(M, pose.ox, pose.oy, 25 * Math.sin(th), -7, 25 * Math.cos(th), tmp);
        ringPts[k][0] = tmp[0]; ringPts[k][1] = tmp[1];
      }
      var hp = new Path2D();
      smoothClosed(hp, ringPts);
      var hg = g.createRadialGradient(coreScr[0], coreScr[1], 0, coreScr[0], coreScr[1] + 6, 30);
      hg.addColorStop(0, '#F8DC8C');
      hg.addColorStop(0.6, '#F3E2B0');
      hg.addColorStop(1, '#EFE4C4');
      g.fillStyle = hg;
      g.fill(hp);
    }

    function drawGlow(g) {
      g.globalCompositeOperation = 'source-atop';
      var cx = coreScr[0], cy = coreScr[1];
      var rg = g.createRadialGradient(cx, cy, 0, cx, cy, 82);
      rg.addColorStop(0, 'rgba(252,220,128,0.55)');
      rg.addColorStop(0.45, 'rgba(252,228,154,0.2)');
      rg.addColorStop(1, 'rgba(252,228,154,0)');
      g.fillStyle = rg;
      g.fillRect(cx - 84, cy - 84, 168, 168);
      g.globalCompositeOperation = 'source-over';
    }

    var podTop = [], podBot = [];
    for (var pi = 0; pi < 16; pi++) { podTop.push([0, 0]); podBot.push([0, 0]); }

    function drawStamenSet(g, front, cDepth) {
      var k, s, fil = new Path2D(), anth = [new Path2D(), new Path2D(), new Path2D()], hi = new Path2D();
      for (k = 0; k < STAMENS.length; k++) {
        s = STAMENS[k];
        if ((s.td >= cDepth) !== front) continue;
        fil.moveTo(s.sx, s.sy);
        fil.quadraticCurveTo(s.mx, s.my, s.tx, s.ty);
        var ang = Math.atan2(s.ty - s.my, s.tx - s.mx);
        anth[s.col].moveTo(s.tx + Math.cos(ang) * 2.5, s.ty + Math.sin(ang) * 2.5);
        anth[s.col].ellipse(s.tx, s.ty, 2.5, 1.3, ang, 0, TAU);
        hi.moveTo(s.tx + 0.6, s.ty - 0.4);
        hi.arc(s.tx - 0.1, s.ty - 0.4, 0.6, 0, TAU);
      }
      g.strokeStyle = 'rgba(242,218,140,0.92)';
      g.lineWidth = 0.7;
      g.stroke(fil);
      for (k = 0; k < 3; k++) { g.fillStyle = ANTHER_COLS[k]; g.fill(anth[k]); }
      g.fillStyle = 'rgba(255,244,190,0.85)';
      g.fill(hi);
    }

    function drawCore(g, t) {
      var M = pose.M, Ox = pose.ox, Oy = pose.oy, k, s;
      var b = breeze(t - 0.3);
      var cDepth = coreScr[2];
      for (k = 0; k < STAMENS.length; k++) {
        s = STAMENS[k];
        var sh = (0.4 + 1.5 * b) * Math.sin(t * s.f + s.ph);
        var sinT = Math.sin(s.th), cosT = Math.cos(s.th);
        var push = 1.8 * b * (s.ht / 20);
        project(M, Ox, Oy, s.rb * sinT, s.hb, s.rb * cosT, tmp);
        s.sx = tmp[0]; s.sy = tmp[1];
        var rm = (s.rb + s.rt) * 0.54;
        project(M, Ox, Oy, rm * sinT + push * 0.4, (s.hb + s.ht) * 0.5 + 1.5, rm * cosT, tmp);
        s.mx = tmp[0]; s.my = tmp[1];
        project(M, Ox, Oy, s.rt * sinT + sh * cosT + push, s.ht + sh * 0.35, s.rt * cosT - sh * sinT, tmp);
        s.tx = tmp[0]; s.ty = tmp[1]; s.td = tmp[2];
      }

      g.save();
      g.translate(coreScr[0], coreScr[1] - 2);
      g.scale(1, 0.62);
      var dome = g.createRadialGradient(0, -4, 0, 0, 0, 38);
      dome.addColorStop(0, 'rgba(252,222,118,1)');
      dome.addColorStop(0.5, 'rgba(247,204,92,0.85)');
      dome.addColorStop(0.8, 'rgba(240,190,80,0.35)');
      dome.addColorStop(1, 'rgba(240,190,80,0)');
      g.fillStyle = dome;
      g.beginPath();
      g.arc(0, 0, 38, 0, TAU);
      g.fill();
      g.restore();

      drawStamenSet(g, false, cDepth);

      for (k = 0; k < 16; k++) {
        var th = k / 16 * TAU;
        project(M, Ox, Oy, 10.5 * Math.sin(th), POD_TOP, 10.5 * Math.cos(th), tmp);
        podTop[k][0] = tmp[0]; podTop[k][1] = tmp[1];
        project(M, Ox, Oy, 7 * Math.sin(th), POD_BOT, 7 * Math.cos(th), tmp);
        podBot[k][0] = tmp[0]; podBot[k][1] = tmp[1];
      }
      var side = new Path2D(), top = new Path2D();
      smoothClosed(side, podBot);
      var lt = 0, rt = 0, lb = 0, rb = 0;
      for (k = 1; k < 16; k++) {
        if (podTop[k][0] < podTop[lt][0]) lt = k;
        if (podTop[k][0] > podTop[rt][0]) rt = k;
        if (podBot[k][0] < podBot[lb][0]) lb = k;
        if (podBot[k][0] > podBot[rb][0]) rb = k;
      }
      side.moveTo(podTop[lt][0], podTop[lt][1]);
      side.lineTo(podTop[rt][0], podTop[rt][1]);
      side.lineTo(podBot[rb][0], podBot[rb][1]);
      side.lineTo(podBot[lb][0], podBot[lb][1]);
      side.closePath();
      g.fillStyle = '#DCC66E';
      g.fill(side);
      smoothClosed(top, podTop);
      project(M, Ox, Oy, 0, POD_TOP, 0, tmp);
      var pcx = tmp[0], pcy = tmp[1];
      var pg = g.createRadialGradient(pcx - 2, pcy - 1, 0, pcx, pcy, 13);
      pg.addColorStop(0, '#F3E6A0');
      pg.addColorStop(0.7, '#E6D586');
      pg.addColorStop(1, '#CDB863');
      g.fillStyle = pg;
      g.fill(top);
      g.strokeStyle = 'rgba(176,150,70,0.5)';
      g.lineWidth = 0.5;
      g.stroke(top);
      var dots = new Path2D();
      for (k = 0; k < 8; k++) {
        var r = k === 0 ? 0 : 6.2, a = k * TAU / 7;
        project(M, Ox, Oy, r * Math.sin(a), POD_TOP + 0.2, r * Math.cos(a), tmp);
        dots.moveTo(tmp[0] + 1.1, tmp[1]);
        dots.ellipse(tmp[0], tmp[1], 1.1, 0.7, 0, 0, TAU);
      }
      g.fillStyle = 'rgba(184,160,72,0.75)';
      g.fill(dots);

      drawStamenSet(g, true, cDepth);
    }

    function drawFlower(t) {
      var g = fctx;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, flowerC.width, flowerC.height);
      g.setTransform(S, 0, 0, S, ox - fx0, oy - fy0);
      for (var i = 0; i < PETALS.length; i++) computePetal(PETALS[i], t);
      project(pose.M, pose.ox, pose.oy, 0, POD_TOP - 4, 0, coreScr);
      items.length = 0;
      items.push(HEART_ITEM);
      for (i = 0; i < PETALS.length; i++) items.push(PETALS[i]);
      GLOW_ITEM.depth = coreScr[2] - 6;
      CORE_ITEM.depth = coreScr[2];
      items.push(GLOW_ITEM, CORE_ITEM);
      items.sort(function (a, b) { return a.depth - b.depth; });
      for (i = 0; i < items.length; i++) {
        var it = items[i];
        if (it.heart) drawHeart(g);
        else if (it.glow) drawGlow(g);
        else if (it.core) drawCore(g, t);
        else drawPetal(g, it);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(flowerC, fx0, fy0);
      ctx.setTransform(S, 0, 0, S, ox, oy);
    }

    function drawStem() {
      var T = pose.stemTop, td = pose.stemDir;
      var Bx = STEM_BASE_X, By = STEM_BASE_Y;
      var dx = Bx - T[0], dy = By - T[1], Ls = Math.sqrt(dx * dx + dy * dy);
      var p1x = T[0] + td[0] * Ls * 0.38, p1y = T[1] + td[1] * Ls * 0.38;
      var p2x = Bx - 1.5, p2y = By - Ls * 0.42;
      var n = 22, L = [], R = [], hiL = new Path2D(), loR = new Path2D(), dots = new Path2D();
      for (var k = 0; k <= n; k++) {
        var s = k / n, is = 1 - s;
        var x = is * is * is * T[0] + 3 * is * is * s * p1x + 3 * is * s * s * p2x + s * s * s * Bx;
        var y = is * is * is * T[1] + 3 * is * is * s * p1y + 3 * is * s * s * p2y + s * s * s * By;
        var tx = 3 * is * is * (p1x - T[0]) + 6 * is * s * (p2x - p1x) + 3 * s * s * (Bx - p2x);
        var ty = 3 * is * is * (p1y - T[1]) + 6 * is * s * (p2y - p1y) + 3 * s * s * (By - p2y);
        var tl = Math.sqrt(tx * tx + ty * ty) || 1;
        var nx = -ty / tl, ny = tx / tl, hw = 2.2 + 0.9 * s;
        L.push([x + nx * hw, y + ny * hw]);
        R.push([x - nx * hw, y - ny * hw]);
        if (k === 0) { hiL.moveTo(x + nx * hw * 0.45, y + ny * hw * 0.45); loR.moveTo(x - nx * hw * 0.8, y - ny * hw * 0.8); }
        else { hiL.lineTo(x + nx * hw * 0.45, y + ny * hw * 0.45); loR.lineTo(x - nx * hw * 0.8, y - ny * hw * 0.8); }
        if (k > 0 && k < n && k % 2 === 0) {
          var sd = (k % 4 === 0) ? 1 : -1;
          var dx2 = x + nx * (hw + 0.5) * sd, dy2 = y + ny * (hw + 0.5) * sd;
          dots.moveTo(dx2 + 0.5, dy2);
          dots.arc(dx2, dy2, 0.5, 0, TAU);
        }
      }
      var path = new Path2D();
      path.moveTo(L[0][0], L[0][1]);
      for (k = 1; k <= n; k++) path.lineTo(L[k][0], L[k][1]);
      for (k = n; k >= 0; k--) path.lineTo(R[k][0], R[k][1]);
      path.closePath();
      var sg = ctx.createLinearGradient(T[0], T[1], Bx, By);
      sg.addColorStop(0, '#BAC79D');
      sg.addColorStop(0.5, '#A8B98F');
      sg.addColorStop(1, '#97AB89');
      ctx.fillStyle = sg;
      ctx.fill(path);
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(238,242,220,0.62)';
      ctx.lineWidth = 0.7;
      ctx.stroke(hiL);
      ctx.strokeStyle = 'rgba(102,122,90,0.36)';
      ctx.lineWidth = 0.6;
      ctx.stroke(loR);
      ctx.fillStyle = 'rgba(112,128,90,0.42)';
      ctx.fill(dots);
    }

    function drawLeaf(Lf, t) {
      var sp = Lf.sprite;
      var b = breeze(t - Lf.lag);
      var ang = (Lf.amp * Math.sin(t * Lf.f + Lf.ph) + Lf.wind * b * (1 + 0.3 * Math.sin(t * 1.7 + Lf.ph))) * DEG;
      var bob = Lf.bob * Math.sin(t * Lf.f * 0.77 + Lf.ph + 1.3);
      var sY = 1 + 0.014 * Math.sin(t * Lf.f * 0.6 + Lf.ph + 0.4) + 0.01 * b;
      var pvx = Lf.cx, pvy = Lf.cy + Lf.ry * 0.9;
      ctx.save();
      ctx.globalAlpha = Lf.alpha;
      ctx.translate(pvx, pvy + bob);
      ctx.rotate(ang);
      ctx.scale(1, sY);
      ctx.drawImage(sp.c, -sp.ax, -sp.ay - Lf.ry * 0.9, sp.w, sp.h);
      ctx.restore();
    }

    function drawLeafLayer(layer, t) {
      for (var i = 0; i < LEAVES.length; i++) if (LEAVES[i].layer === layer) drawLeaf(LEAVES[i], t);
    }

    function drawMistLayer(layer, t) {
      for (var i = 0; i < MISTS.length; i++) {
        var m = MISTS[i];
        if (m.layer !== layer) continue;
        var dx = m.amp * Math.sin(t * m.sp + m.ph);
        var br = 0.9 + 0.1 * Math.sin(t * m.sp * 1.7 + m.ph * 2);
        ctx.globalAlpha = m.a * br;
        ctx.drawImage(mistC, m.cx - m.w * 0.5 + dx, m.cy - m.h * 0.5, m.w, m.h);
      }
      ctx.globalAlpha = 1;
    }

    function drawWater(t) {
      var scW = scratchC.width, scH = scratchC.height, rs = scW / REFL_W;
      sctx.setTransform(1, 0, 0, 1, 0, 0);
      sctx.clearRect(0, 0, scW, scH);
      sctx.drawImage(canvas, ox + REFL_X * S, oy + REFL_SRC_Y * S, REFL_W * S, (WATER_Y - REFL_SRC_Y) * S, 0, 0, scW, scH);

      var wg = ctx.createLinearGradient(0, WATER_Y - 24, 0, REF_H);
      wg.addColorStop(0, 'rgba(246,244,236,0)');
      wg.addColorStop(0.2, 'rgba(242,242,235,0.55)');
      wg.addColorStop(0.42, 'rgba(237,240,233,0.8)');
      wg.addColorStop(1, 'rgba(229,236,229,0.92)');
      ctx.fillStyle = wg;
      ctx.fillRect(0, WATER_Y - 24, REF_W, REF_H - WATER_Y + 24);
      var cg = ctx.createLinearGradient(REFL_X - 20, 0, REF_W, 0);
      cg.addColorStop(0, 'rgba(206,218,202,0)');
      cg.addColorStop(0.6, 'rgba(196,212,194,0.22)');
      cg.addColorStop(1, 'rgba(196,212,194,0.14)');
      ctx.fillStyle = cg;
      ctx.fillRect(REFL_X - 20, WATER_Y, REF_W - REFL_X + 20, REFL_H);

      var rW = reflC.width, rH = reflC.height, b = breeze(t - 1.0);
      rctx.setTransform(1, 0, 0, 1, 0, 0);
      rctx.clearRect(0, 0, rW, rH);
      var NS = 25, hS = REFL_H / NS;
      for (var k = 0; k < NS; k++) {
        var d0 = k * hS, d1 = d0 + hS;
        var srcTop = (WATER_Y - d1 / REFL_SQ - REFL_SRC_Y) * rs;
        var srcH = (hS / REFL_SQ) * rs;
        var wob = (0.6 + 0.09 * k) * Math.sin(k * 0.83 + t * 1.7) + (0.5 + 1.2 * b) * Math.sin(k * 0.31 - t * 0.9);
        rctx.setTransform(1, 0, 0, -1, wob * rs, d1 * rs);
        rctx.drawImage(scratchC, 0, Math.max(0, srcTop), scW, srcH, 0, 0, rW, hS * rs + 0.8);
      }
      rctx.setTransform(1, 0, 0, 1, 0, 0);
      rctx.globalCompositeOperation = 'destination-out';
      var fv = rctx.createLinearGradient(0, 0, 0, rH);
      fv.addColorStop(0, 'rgba(0,0,0,0.1)');
      fv.addColorStop(1, 'rgba(0,0,0,0.88)');
      rctx.fillStyle = fv;
      rctx.fillRect(0, 0, rW, rH);
      var fh = rctx.createLinearGradient(0, 0, rW * 0.22, 0);
      fh.addColorStop(0, 'rgba(0,0,0,1)');
      fh.addColorStop(1, 'rgba(0,0,0,0)');
      rctx.fillStyle = fh;
      rctx.fillRect(0, 0, rW * 0.22, rH);
      rctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.4;
      ctx.drawImage(reflC, REFL_X, WATER_Y, REFL_W, REFL_H);
      ctx.globalAlpha = 1;

      var lightP = new Path2D(), darkP = new Path2D();
      for (k = 0; k < STREAKS.length; k++) {
        var s = STREAKS[k];
        var x = s.x + 14 * Math.sin(t * 0.22 * s.sp + s.ph) + 6 * b * s.sp;
        var hl = s.len * (0.5 + 0.12 * Math.sin(t * 0.6 * s.sp + s.ph * 2)) * (1 + 0.15 * b);
        var th = 0.42 + (s.y - WATER_Y) * 0.006;
        var P = s.light ? lightP : darkP;
        P.moveTo(x + hl, s.y);
        P.ellipse(x, s.y, hl, th, 0, 0, TAU);
      }
      ctx.fillStyle = 'rgba(255,255,252,0.6)';
      ctx.fill(lightP);
      ctx.fillStyle = 'rgba(138,160,140,0.16)';
      ctx.fill(darkP);

      ctx.lineWidth = 0.85;
      for (k = 0; k < 4; k++) {
        var ph = ((t / 7 + k / 4) % 1 + 1) % 1;
        var rx = 6 + ph * 124, ry = rx * 0.17;
        var al = Math.pow(1 - ph, 1.6) * smoothstep(0, 0.08, ph) * 0.45;
        if (al < 0.004) continue;
        ctx.strokeStyle = 'rgba(255,255,252,' + a3(al) + ')';
        ctx.beginPath();
        ctx.ellipse(RIPPLE_X, RIPPLE_Y, rx, ry, 0, 0, TAU);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(128,152,130,' + a3(al * 0.45) + ')';
        ctx.beginPath();
        ctx.ellipse(RIPPLE_X, RIPPLE_Y + 1.3, rx * 0.99, ry, 0, 0, TAU);
        ctx.stroke();
      }

      var mb = ctx.createLinearGradient(0, WATER_Y - 32, 0, WATER_Y + 30);
      mb.addColorStop(0, 'rgba(250,246,238,0)');
      mb.addColorStop(0.5, 'rgba(250,246,238,0.6)');
      mb.addColorStop(1, 'rgba(250,246,238,0)');
      ctx.fillStyle = mb;
      ctx.fillRect(0, WATER_Y - 32, REF_W, 62);
    }

    function renderAt(tSec) {
      var t = +tSec || 0;
      if (!W && !resize()) return;
      if (!bgC) return;
      var t0 = (window.performance && performance.now) ? performance.now() : 0;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(bgC, 0, 0);
      ctx.setTransform(S, 0, 0, S, ox, oy);

      drawLeafLayer(0, t);
      drawMistLayer(0, t);
      drawLeafLayer(1, t);
      drawMistLayer(1, t);
      drawLeafLayer(2, t);

      computePose(t);
      drawStem();
      drawFlower(t);

      drawMistLayer(3, t);
      drawLeafLayer(3, t);
      drawWater(t);
      drawMistLayer(4, t);

      var vg = ctx.createLinearGradient(0, 0, 560, 0);
      vg.addColorStop(0, 'rgba(251,247,240,0.9)');
      vg.addColorStop(0.73, 'rgba(251,247,240,0.55)');
      vg.addColorStop(1, 'rgba(251,247,240,0)');
      ctx.fillStyle = vg;
      ctx.fillRect(-ox / S - 2, -oy / S - 2, 562 + ox / S, H / S + 4);

      ctx.globalAlpha = 0.55;
      ctx.fillStyle = grainPat;
      ctx.fillRect(380, 0, REF_W - 380, REF_H);
      ctx.globalAlpha = 1;

      if (t0) canvas._r5LastFrameMs = performance.now() - t0;
      if (!ready) {
        ready = true;
        canvas.classList.add('r5-gl-ready');
        var scope = canvas.parentElement || sectionEl;
        var fb = (scope && scope.querySelector('.r5-welcome-pond')) || (sectionEl && sectionEl.querySelector('.r5-welcome-pond'));
        if (fb) fb.style.visibility = 'hidden';
      }
    }

    function loop(ts) {
      rafId = 0;
      if (!visible || document.hidden || reduced) { lastTs = 0; return; }
      rafId = requestAnimationFrame(loop);
      if (lastTs) clock += Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;
      renderAt(clock);
    }
    function start() {
      if (rafId || reduced || !visible || document.hidden) return;
      lastTs = 0;
      rafId = requestAnimationFrame(loop);
    }
    function stop() {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      lastTs = 0;
    }

    var resizeQueued = false;
    function onResize() {
      if (resizeQueued) return;
      resizeQueued = true;
      requestAnimationFrame(function () {
        resizeQueued = false;
        var pw = W, ph = H;
        if (resize() && (pw !== W || ph !== H)) renderAt(clock);
      });
    }

    resize();
    renderAt(0);
    canvas._r5DrawAt = renderAt;

    window.addEventListener('resize', onResize, { passive: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(onResize).observe(canvas);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stop(); else start();
    });
    if (mq) {
      var onMq = function () {
        reduced = mq.matches;
        if (reduced) { stop(); clock = 0; renderAt(0); } else start();
      };
      if (mq.addEventListener) mq.addEventListener('change', onMq);
      else if (mq.addListener) mq.addListener(onMq);
    }
    start();

    return {
      setVisible: function (v) {
        visible = !!v;
        if (visible) start(); else stop();
      },
      renderAt: renderAt
    };
  };
})();
