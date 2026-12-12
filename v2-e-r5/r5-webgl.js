/* ==========================================================================
   Round 5 — Real-Time GPU WebGL Per-Pixel Living Art Engine + Pure Land Scenes
   Zero external dependencies | 60fps DPR-aware | Offscreen Auto-Pause | A11y Safe
   ========================================================================== */
(function () {
  'use strict';

  const REDUCED_MOTION =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Shared 12-second Intermittent Left -> Right Breeze Envelope:
  // Calm stillness -> Gust #1 (L->R) -> Calm pause -> Gust #2 (softer L->R) -> Calm rest
  function computeBreeze(timeSec) {
    const phase = ((timeSec % 12.0) + 12.0) % 12.0 / 12.0;
    const g1 = Math.exp(-Math.pow((phase - 0.245) / 0.072, 2.0));
    const g2 = 0.72 * Math.exp(-Math.pow((phase - 0.685) / 0.068, 2.0));
    return Math.min(1.0, g1 + g2);
  }

  // ---- Shared WebGL Helpers ----
  const VERT_SRC = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn('R5 WebGL shader compile error:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function createProgram(gl, fragSrc) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('R5 WebGL link error:', gl.getProgramInfoLog(prog));
      return null;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    return prog;
  }

  function uploadTexture(gl, unit, img) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    return tex;
  }

  function loadImg(src) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => resolve(im);
      im.onerror = reject;
      im.src = src;
    });
  }

  // ---- 1. Section 01: Per-Pixel GPU Living Amitabha Buddha Shader ----
  // Every single pixel of amitabha-seamless.webp is reconstructed continuously:
  // - Intermittent Left -> Right silk cloth ripple + specular fold shading
  // - Traveling Left -> Right painted cloud & lotus petal breeze wave
  // - Soft-skinned anatomical micro-motion: compassionate head nod, welcoming right hand (接引印), lotus left hand (托蓮手)
  // - Volumetric golden head halo rays strictly on halo disc
  const BUDDHA_FRAG_SRC = `
    precision highp float;
    uniform sampler2D u_img;
    uniform sampler2D u_rig;
    uniform float u_time;
    uniform vec2 u_aspect;
    varying vec2 v_uv;

    float gustAt(float t, float xPos) {
      // Breeze sweeps physically from LEFT (x=0) -> RIGHT (x=1) with 1.15s travel lag
      // Strict GLSL ES 1.00 safe (d*d instead of pow(negative, 2.0) for 100% iOS/Android GPU compatibility!)
      float phase = fract((t - xPos * 1.15) / 12.0);
      float d1 = (phase - 0.245) / 0.075;
      float d2 = (phase - 0.685) / 0.070;
      float g1 = exp(-(d1 * d1));
      float g2 = 0.74 * exp(-(d2 * d2));
      return clamp(g1 + g2, 0.0, 1.0);
    }

    vec2 rotateAround(vec2 uv, vec2 pivot, float angle, vec2 asp) {
      vec2 d = (uv - pivot) * asp;
      float c = cos(angle);
      float s = sin(angle);
      vec2 r = vec2(d.x * c - d.y * s, d.x * s + d.y * c);
      return pivot + r / asp;
    }

    void main() {
      vec4 rig = texture2D(u_rig, v_uv);
      float cloth = rig.r;
      float cloudLotus = rig.g;
      float limb = rig.b;
      float halo = rig.a;

      float gust = gustAt(u_time, v_uv.x);
      vec2 uv = v_uv;

      // A. Soft-Skinned Lifelike Body Articulation (Head, Welcoming Right Hand, Lotus Left Hand)
      if (limb > 0.002) {
        // 1. Buddha's Head (y < 0.28): serene compassionate micro-nod & breath
        if (v_uv.y < 0.285) {
          float headAng = 0.015 * sin(u_time * 0.56) + 0.006 * sin(u_time * 1.12 - 0.7);
          vec2 headPivot = vec2(0.513, 0.262);
          vec2 rotUv = rotateAround(uv, headPivot, -headAng * limb, u_aspect);
          rotUv.y += 0.0014 * sin(u_time * 0.56) * limb;
          uv = rotUv;
        }
        // 2. Right Welcoming Hand 接引印 (viewer's left): tender compassionate welcoming sway
        else if (v_uv.x < 0.41 && v_uv.y > 0.47 && v_uv.y < 0.63) {
          float rhAng = 0.036 * sin(u_time * 0.64 - 0.6) + 0.020 * gust;
          vec2 rhPivot = vec2(0.326, 0.498);
          vec2 rotUv = rotateAround(uv, rhPivot, -rhAng * limb, u_aspect);
          // Subtle fingertip living flexibility
          float tip = smoothstep(0.54, 0.60, v_uv.y) * limb;
          rotUv.x -= tip * (0.0022 * gust + 0.0011 * sin(u_time * 1.1 + v_uv.y * 20.0));
          uv = rotUv;
        }
        // 3. Left Hand + Handheld Pink Lotus 托蓮手 (viewer's right): gentle breathing lift
        else if (v_uv.x > 0.47 && v_uv.y > 0.26 && v_uv.y < 0.42) {
          float lhAng = -0.024 * sin(u_time * 0.64 + 0.35) + 0.012 * gust;
          vec2 lhPivot = vec2(0.614, 0.364);
          vec2 rotUv = rotateAround(uv, lhPivot, -lhAng * limb, u_aspect);
          uv = rotUv;
        }
      }

      // B. Traveling Left -> Right Silk Cloth Wave (Saffron Sleeves & Lower Robe Skirt)
      // Sampling uv.x - dx shifts the painted fabric smoothly TO THE RIGHT (+X)!
      float silkWave = sin(v_uv.y * 17.0 - u_time * 3.0 + v_uv.x * 5.0)
                     + 0.42 * sin(v_uv.y * 29.0 - u_time * 4.5 + v_uv.x * 8.0);
      float clothShiftX = cloth * (
        gust * (0.0155 + 0.0058 * silkWave)
        + 0.0014 * sin(v_uv.y * 11.0 - u_time * 1.1)
      );
      float clothShiftY = cloth * gust * 0.0024 * cos(v_uv.y * 20.0 - u_time * 3.2);

      // C. Traveling Left -> Right Painted Clouds + 6 Foot Lotuses + Handheld Lotus Breeze
      float cloudWave = sin(v_uv.x * 9.5 - u_time * 1.65 + v_uv.y * 7.5)
                      + 0.45 * cos(v_uv.y * 15.0 - u_time * 1.20);
      float cloudShiftX = cloudLotus * (
        gust * (0.0185 + 0.0045 * cloudWave)
        + 0.0018 * sin(u_time * 0.78 + v_uv.y * 10.0)
      );
      float cloudShiftY = cloudLotus * (
        gust * 0.0030 * sin(v_uv.x * 13.0 - u_time * 2.3)
        + 0.0016 * cos(u_time * 0.68 + v_uv.x * 11.0)
      );

      uv.x -= (clothShiftX + cloudShiftX);
      uv.y -= (clothShiftY + cloudShiftY);

      vec4 col = texture2D(u_img, clamp(uv, 0.001, 0.999));

      // D. Per-Pixel Specular Silk Fold Illumination (warm golden sheen gliding across billowing cloth folds)
      float foldSheen = cloth * gust * (0.5 + 0.5 * cos(v_uv.y * 17.0 - u_time * 2.9 + v_uv.x * 5.0));
      col.rgb += vec3(0.060, 0.044, 0.014) * foldSheen * col.a;

      // E. Per-Pixel Volumetric Golden Head Halo Shimmer (strictly on halo disc, never on face)
      if (halo > 0.005) {
        vec2 hc = vec2(0.4878, 0.1914);
        vec2 hd = (v_uv - hc) * u_aspect;
        float dist = length(hd);
        float ang = atan(hd.y, hd.x);
        float rays = 0.5 + 0.5 * cos(ang * 12.0 - u_time * 0.18);
        float rays2 = 0.5 + 0.5 * cos(ang * 7.0 + u_time * 0.11);
        float breathe = 0.55 + 0.45 * sin(u_time * 0.82);
        float rim = smoothstep(0.14, 0.23, dist) * smoothstep(0.27, 0.22, dist);
        float glow = halo * (0.055 * breathe * (0.55 + 0.45 * rays * rays2) + 0.095 * rim * breathe);
        col.rgb += vec3(1.0, 0.92, 0.66) * glow * col.a;
      }

      // Premultiply alpha for 100% fringe-free compositing on Chrome, Safari & iOS WebKit
      gl_FragColor = vec4(col.rgb * col.a, col.a);
    }
  `;

  // ---- 2. Section 02: Per-Pixel GPU Living Welcome Lotus Pond Shader ----
  // Reconstructs every pixel of welcome-lotus-v2de.jpg:
  // - Elastic pink-gold lotus blossom & stem sway + outer petal flutter
  // - Buoyant cupped jade lotus leaf sway (synced with rolling crystal dewdrop!)
  // - TRUE per-pixel optical pond water flow, reflection refraction, stem ripples & sunlit caustics!
  const WELCOME_FRAG_SRC = `
    precision highp float;
    uniform sampler2D u_img;
    uniform sampler2D u_rig;
    uniform float u_time;
    varying vec2 v_uv;

    void main() {
      vec4 rig = texture2D(u_rig, v_uv);
      float flower = rig.r;
      float leaf = rig.g;
      float water = rig.b;
      float mist = rig.a;

      vec2 uv = v_uv;

      // A. Organic Lotus Blossom & Stem Cantilever Sway + Delicate Petal-Tip Flutter
      float mainSway = sin(u_time * 0.68) + 0.30 * sin(u_time * 1.24 + 0.8);
      float petalFlutter = sin(u_time * 1.65 + v_uv.x * 18.0 + v_uv.y * 12.0);
      float flDx = flower * (0.0085 * mainSway + 0.0018 * petalFlutter);
      float flDy = flower * (0.0024 * cos(u_time * 0.68) + 0.0010 * petalFlutter);

      // B. Buoyant Cupped Jade Leaf Counter-Sway (exact period 11.5s synced with crystal dewdrop!)
      float leafPhase = u_time * (6.2831853 / 11.5);
      float leafTilt = sin(leafPhase);
      float lfDx = leaf * 0.0062 * leafTilt;
      float lfDy = leaf * 0.0038 * sin(leafPhase + 0.5) * (v_uv.x - 0.85) * 4.0;

      // C. Morning Background Mist Gentle Drift
      float mistDx = mist * 0.0032 * sin(u_time * 0.35 + v_uv.y * 8.0);

      // D. TRUE Per-Pixel Optical Pond Water Flow, Reflection Refraction & Stem Concentric Ripples!
      float wDx = 0.0;
      float wDy = 0.0;
      float caustic = 0.0;
      if (water > 0.003) {
        // Silky horizontally-elongated Left -> Right flowing pond currents (authentic ink-painting water ripples!)
        float horizWarp = sin(v_uv.y * 36.0 - u_time * 0.65) * 1.25;
        float flow1 = sin(v_uv.x * 10.5 - u_time * 1.55 + horizWarp + v_uv.y * 54.0);
        float flow2 = sin(v_uv.x * 17.0 - u_time * 2.10 - v_uv.y * 92.0);
        float fineRipple = sin(v_uv.y * 135.0 + v_uv.x * 6.0 - u_time * 1.85);

        // Expanding elliptical concentric ripples radiating around lotus stem water entry (0.785, 0.90)
        vec2 stemD = (v_uv - vec2(0.785, 0.895)) * vec2(1.0, 4.8);
        float stemR = length(stemD);
        float ring = sin(stemR * 44.0 - u_time * 2.5) * exp(-stemR * 4.0);

        wDx = water * (0.0046 * flow1 + 0.0020 * flow2 + 0.0032 * ring);
        wDy = water * (0.0024 * fineRipple + 0.0014 * flow2 + 0.0024 * ring);

        // Delicate silky horizontal sunlit water lines (zero polka-dot interference!)
        float streak = smoothstep(0.55, 0.98, 0.5 + 0.34 * fineRipple + 0.24 * flow1) * (0.45 + 0.55 * smoothstep(0.25, 0.85, v_uv.x));
        float ringGlint = smoothstep(0.55, 0.98, ring) * 0.55;
        caustic = water * (streak * 0.036 + ringGlint * 0.040);
      }

      uv.x -= (flDx + lfDx + mistDx + wDx);
      uv.y -= (flDy + lfDy + wDy);

      vec4 col = texture2D(u_img, clamp(uv, 0.001, 0.999));

      // Add warm luminous water surface specular caustics & faint lotus-petal sunlit glow
      col.rgb += vec3(0.96, 0.99, 0.96) * caustic;
      col.rgb += vec3(0.022, 0.015, 0.010) * flower * (0.5 + 0.5 * sin(u_time * 0.9));

      gl_FragColor = col;
    }
  `;

  function createWebGLStage(canvas, imgSrc, rigSrc, fragSrc, opts) {
    if (!canvas || REDUCED_MOTION) return null;
    const gl = canvas.getContext('webgl', {
      alpha: opts.alpha !== false,
      antialias: true,
      premultipliedAlpha: opts.premultiplied !== false,
      powerPreference: 'default',
    }) || canvas.getContext('experimental-webgl', { alpha: opts.alpha !== false });
    if (!gl) return null;

    const prog = createProgram(gl, fragSrc);
    if (!prog) return null;

    let visible = true;
    let running = false;
    let startTs = 0;

    Promise.all([loadImg(imgSrc), loadImg(rigSrc)])
      .then(([img, rig]) => {
        gl.useProgram(prog);
        uploadTexture(gl, 0, img);
        uploadTexture(gl, 1, rig);
        gl.uniform1i(gl.getUniformLocation(prog, 'u_img'), 0);
        gl.uniform1i(gl.getUniformLocation(prog, 'u_rig'), 1);

        const uTime = gl.getUniformLocation(prog, 'u_time');
        const uAspect = gl.getUniformLocation(prog, 'u_aspect');

        function resize() {
          const rect = canvas.getBoundingClientRect();
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const cw = Math.max(2, Math.round(rect.width * dpr));
          const ch = Math.max(2, Math.round(rect.height * dpr));
          if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
            gl.viewport(0, 0, cw, ch);
          }
          if (uAspect) {
            const asp = img.naturalWidth / Math.max(1, img.naturalHeight);
            gl.uniform2f(uAspect, asp, 1.0);
          }
        }

        resize();
        window.addEventListener('resize', resize, { passive: true });
        if (typeof ResizeObserver !== 'undefined') {
          new ResizeObserver(resize).observe(canvas);
        }

        // Mark stage active so fallback <img> steps smoothly behind canvas
        canvas.classList.add('r5-gl-ready');
        if (opts.onReady) opts.onReady();

        function render(ts) {
          requestAnimationFrame(render);
          if (!visible || document.hidden) return;
          if (!startTs) startTs = ts;
          const elapsed = (ts - startTs) * 0.001;
          gl.useProgram(prog);
          gl.uniform1f(uTime, elapsed);
          if (opts.alpha !== false) {
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
          }
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        running = true;
        requestAnimationFrame(render);
      })
      .catch((err) => {
        console.warn('R5 WebGL stage texture load fallback:', err);
      });

    return {
      setVisible(v) {
        visible = !!v;
      },
      isRunning() {
        return running;
      },
    };
  }

  // ---- 3. Section 01: Breeze-Synchronized Golden Buddha-Light Motes Canvas ----
  function initHeroMotes(canvas, heroEl) {
    if (!canvas || !heroEl || REDUCED_MOTION) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let cw = 0, ch = 0, dpr = 1, visible = true, startTs = 0;

    const motes = Array.from({ length: 28 }, (_, i) => ({
      x: 0.25 + Math.random() * 0.72,
      y: 0.06 + Math.random() * 0.88,
      r: 1.1 + Math.random() * 2.1,
      vy: -(0.000042 + Math.random() * 0.000058),
      vxBase: 0.000015 + Math.random() * 0.000025,
      phase: Math.random() * Math.PI * 2,
      speed: 0.0012 + Math.random() * 0.0015,
      warm: i % 3 === 0,
    }));

    function resize() {
      const rect = heroEl.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = Math.max(1, Math.round(rect.width));
      ch = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });

    function tick(ts) {
      requestAnimationFrame(tick);
      if (!visible || document.hidden) return;
      if (!startTs) startTs = ts;
      const tSec = (ts - startTs) * 0.001;
      const gust = computeBreeze(tSec);

      ctx.clearRect(0, 0, cw, ch);
      for (let i = 0; i < motes.length; i++) {
        const p = motes[i];
        // During Left->Right breeze gusts, golden motes drift gently rightward; during pauses, float calmly upward!
        p.y += p.vy * 16;
        p.x += (p.vxBase + gust * 0.00026) * 16 + Math.sin(ts * 0.00055 + p.phase) * 0.000022;
        if (p.y < -0.04) {
          p.y = 1.03;
          p.x = 0.20 + Math.random() * 0.72;
        }
        if (p.x > 1.04) {
          p.x = 0.16 + Math.random() * 0.18;
          p.y = 0.12 + Math.random() * 0.80;
        }
        const twinkle = 0.32 + 0.68 * (0.5 + 0.5 * Math.sin(ts * p.speed + p.phase));
        const edgeFade = Math.min(1, Math.min(p.y * 5, (1 - p.y) * 5, p.x * 5, (1 - p.x) * 5));
        const alpha = twinkle * edgeFade * (0.50 + 0.16 * gust);
        const px = p.x * cw;
        const py = p.y * ch;
        const grad = ctx.createRadialGradient(px, py, 0, px, py, p.r * 3.2);
        grad.addColorStop(0, p.warm ? `rgba(255, 246, 206, ${alpha})` : `rgba(255, 224, 152, ${alpha})`);
        grad.addColorStop(0.45, `rgba(246, 198, 108, ${alpha * 0.44})`);
        grad.addColorStop(1, 'rgba(246, 198, 108, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, p.r * 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    requestAnimationFrame(tick);
    return { setVisible(v) { visible = !!v; } };
  }

  // ---- 4. Section 05: Pure Land Graceful White Cranes / Birds (白鶴飛鳥掠空) ----
  // Articulated 2-segment Bezier wing kinematics gliding Left -> Right across upper sky strip
  function initPureLandBirds(canvas, sectionEl) {
    if (!canvas || !sectionEl || REDUCED_MOTION) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let cw = 0, ch = 0, dpr = 1, visible = true, startTs = 0;

    // 3 serene Pure Land white cranes in staggered V-formation (cycle 22s: graceful Left->Right glide + serene sky rest)
    const birds = [
      { offset: 0.00, yFrac: 0.46, scale: 1.38, flapFreq: 2.35, phase: 0.0, alpha: 0.58 },
      { offset: 0.055, yFrac: 0.66, scale: 1.12, flapFreq: 2.55, phase: 1.4, alpha: 0.48 },
      { offset: 0.105, yFrac: 0.32, scale: 0.96, flapFreq: 2.72, phase: 2.8, alpha: 0.40 },
    ];

    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = Math.max(1, Math.round(rect.width));
      ch = Math.max(1, Math.round(rect.height));
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });

    function drawCrane(x, y, s, flap, alpha) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(s, s);
      ctx.strokeStyle = `rgba(166, 124, 72, ${alpha})`;
      ctx.fillStyle = `rgba(182, 142, 88, ${alpha * 0.52})`;
      ctx.lineWidth = 1.55;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Graceful crane neck & trailing legs silhouette
      ctx.beginPath();
      ctx.moveTo(-14, 1.5);
      ctx.quadraticCurveTo(-2, -1.2, 13, -0.5);
      ctx.lineTo(18, -1.2);
      ctx.stroke();

      // Articulated near wing (inner shoulder + outer primary feathers lagging smoothly behind!)
      const innerY = -10.5 * flap - 2.0;
      const tipY = -18.5 * Math.sin(Math.asin(Math.max(-1, Math.min(1, flap))) - 0.38) - 1.5;
      ctx.beginPath();
      ctx.moveTo(2, -0.6);
      ctx.quadraticCurveTo(-3, innerY, -13, tipY);
      ctx.quadraticCurveTo(-5, innerY * 0.55 + 2.2, -3, 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Far wing (slightly elevated & softer behind body)
      const farInnerY = -8.5 * flap - 3.5;
      const farTipY = tipY * 0.82 - 2.5;
      ctx.globalAlpha = 0.65;
      ctx.beginPath();
      ctx.moveTo(4, -1.0);
      ctx.quadraticCurveTo(0, farInnerY, -9, farTipY);
      ctx.stroke();

      ctx.restore();
    }

    function tick(ts) {
      requestAnimationFrame(tick);
      if (!visible || document.hidden) return;
      if (!startTs) startTs = ts;
      const tSec = (ts - startTs) * 0.001;
      const cycle = 24.0;

      ctx.clearRect(0, 0, cw, ch);
      for (let i = 0; i < birds.length; i++) {
        const b = birds[i];
        // Active flight window occupies 72% of cycle, remaining 28% is peaceful sky pause
        const rawP = ((tSec / cycle - b.offset) % 1.0 + 1.0) % 1.0;
        if (rawP > 0.78) continue;
        const p = rawP / 0.78;
        const x = -40 + p * (cw + 80);
        const glideBob = Math.sin(tSec * 1.1 + b.phase) * 5.0 - Math.sin(p * Math.PI) * 8.0;
        const y = ch * b.yFrac + glideBob;
        // Alternate gentle wingbeats with brief serene soaring glide
        const glideMask = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(tSec * 0.65 + b.phase));
        const flap = Math.sin(tSec * b.flapFreq + b.phase) * glideMask;
        const edgeFade = Math.min(1.0, Math.min(p * 8.0, (1.0 - p) * 8.0));
        drawCrane(x, y, b.scale, flap, b.alpha * edgeFade);
      }
    }
    requestAnimationFrame(tick);
    return { setVisible(v) { visible = !!v; } };
  }

  // ---- Boot All Living Stages + Viewport IntersectionObserver Auto-Pause ----
  function boot() {
    const cacheTag = window.R5_ANIM_VER || '20261212h';
    const heroEl = document.querySelector('.hero-v2de');
    const welcomeEl = document.querySelector('.r5-welcome-band');
    const upcomingEl = document.getElementById('home-upcoming');
    const practiceEl = document.getElementById('home-practice');
    const highlightsEl = document.getElementById('home-highlights');
    const footerEl = document.querySelector('.site-footer');

    const buddhaCanvas = document.querySelector('.r5-buddha-gl');
    const welcomeCanvas = document.querySelector('.r5-welcome-gl');
    const motesCanvas = document.querySelector('.r5-golden-motes');
    const birdsCanvas = document.querySelector('.r5-birds-canvas');

    const buddhaStage = createWebGLStage(
      buddhaCanvas,
      '../assets/amitabha-seamless.webp',
      '../assets/r5-anim/buddha-rigmap.png?v=' + cacheTag,
      BUDDHA_FRAG_SRC,
      {
        alpha: true,
        premultiplied: true,
        onReady: () => {
          const fallback = document.querySelector('.r5-buddha-masked > .v2de-buddha-img');
          if (fallback) fallback.style.visibility = 'hidden';
        },
      }
    );

    const welcomeStage = createWebGLStage(
      welcomeCanvas,
      '../assets/welcome-lotus-v2de.jpg',
      '../assets/r5-anim/welcome-rigmap.png?v=' + cacheTag,
      WELCOME_FRAG_SRC,
      { alpha: false }
    );

    const heroMotes = initHeroMotes(motesCanvas, heroEl);
    const birdsEngine = initPureLandBirds(birdsCanvas, highlightsEl);

    // Offscreen & background-tab auto-pause (0% idle GPU/CPU!)
    const controlled = [
      { el: heroEl, engines: [buddhaStage, heroMotes] },
      { el: welcomeEl, engines: [welcomeStage] },
      { el: upcomingEl, engines: [] },
      { el: practiceEl, engines: [] },
      { el: highlightsEl, engines: [birdsEngine] },
      { el: footerEl, engines: [] },
    ].filter((c) => c.el);

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((ent) => {
            ent.target.classList.toggle('r5-paused', !ent.isIntersecting);
            const match = controlled.find((c) => c.el === ent.target);
            if (match) {
              match.engines.forEach((eng) => {
                if (eng && eng.setVisible) eng.setVisible(ent.isIntersecting);
              });
            }
          });
        },
        { rootMargin: '100px 0px' }
      );
      controlled.forEach((c) => io.observe(c.el));
    }

    document.addEventListener('visibilitychange', () => {
      const hidden = document.hidden;
      controlled.forEach((c) => {
        if (hidden) c.el.classList.add('r5-paused');
        c.engines.forEach((eng) => {
          if (eng && eng.setVisible) eng.setVisible(!hidden);
        });
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
