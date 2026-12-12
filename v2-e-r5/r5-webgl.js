/* ==========================================================================
   Round 5 — iOS/Safari/Chrome-Hardened Real-Time GPU WebGL Per-Pixel Art Engine
   - Power-Of-Two (POT) Hardware Trilinear Mipmaps (zero mobile aliasing/speckle!)
   - 100% Opaque RGB Rig Maps (immune to iOS CoreGraphics alpha premultiply!)
   - Built-in GLSL radial feather (zero iOS CSS-mask + WebGL compositor bugs!)
   - Zero external dependencies | DPR up to 3x Retina | Offscreen Auto-Pause
   ========================================================================== */
(function () {
  'use strict';

  const REDUCED_MOTION =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Shared 12-second Intermittent Left -> Right Breeze Envelope:
  // Calm stillness -> Gust #1 (L->R) -> Calm pause -> Gust #2 (softer L->R) -> Calm rest
  function computeBreeze(timeSec) {
    const phase = (((timeSec % 12.0) + 12.0) % 12.0) / 12.0;
    const d1 = (phase - 0.245) / 0.075;
    const d2 = (phase - 0.685) / 0.070;
    const g1 = Math.exp(-(d1 * d1));
    const g2 = 0.74 * Math.exp(-(d2 * d2));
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
    return { prog, buf, loc };
  }

  function isPOT(n) {
    return (n & (n - 1)) === 0 && n > 0;
  }

  function uploadTexture(gl, unit, img, useMipmaps, premultiply) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!premultiply);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    const pot = isPOT(img.naturalWidth) && isPOT(img.naturalHeight);
    if (useMipmaps && pot) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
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
  // Uses Power-Of-Two 1024x1024 mipmapped painting + 100% Opaque RGB rig map!
  // Built-in soft radial edge feather eliminates CSS -webkit-mask-image on iOS WebKit!
  const BUDDHA_FRAG_SRC = `
    precision highp float;
    uniform sampler2D u_img;
    uniform sampler2D u_rig;
    uniform float u_time;
    uniform vec2 u_aspect;
    varying vec2 v_uv;

    float gustAt(float t, float xPos) {
      // Breeze sweeps physically Left (x=0) -> Right (x=1) with 1.15s travel lag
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

    vec2 applyLotusBloom(vec2 uv, vec2 baseUv, vec2 center, vec2 calyx, vec2 rad, float t, float delay, float dur, float phase, float gust, float mask) {
      vec2 rel = (baseUv - center) / rad;
      float r2 = dot(rel, rel);
      if (r2 >= 1.44 || mask < 0.005) return uv;
      float w = smoothstep(1.20, 0.22, sqrt(r2)) * mask;

      float raw = clamp((t - delay) / dur, 0.0, 1.0);
      float openP = 1.0 - pow(1.0 - raw, 3.0);
      float furl = 1.0 - openP;

      vec2 outUv = uv;
      // 1. Slow graceful petal-unfolding bloom when page first opens (bud -> full bloom over ~4.8s)
      if (furl > 0.001) {
        vec2 dc = outUv - calyx;
        // Horizontal furling inward toward calyx + vertical bud rise
        vec2 furled = calyx + vec2(dc.x * (1.0 + 0.62 * furl), dc.y * (1.0 + 0.16 * furl) - 0.011 * furl);
        // Outer left/right petals cup gently inward when furled, unfolding outward as furl -> 0
        float sideAmt = clamp(abs(dc.x) / max(0.01, rad.x), 0.0, 1.0);
        float curlAng = (dc.x < 0.0 ? 1.0 : -1.0) * 0.24 * furl * sideAmt;
        furled = rotateAround(furled, calyx, curlAng, u_aspect);
        outUv = mix(outUv, furled, w);
      }

      // 2. Continuous gentle sway atop the drifting auspicious clouds after opening
      float swayAng = (0.25 + 0.75 * openP) * (
        0.036 * sin(t * 0.86 + phase)
        + 0.022 * gust * sin(t * 1.65 + phase * 1.3)
      );
      vec2 swayed = rotateAround(outUv, calyx, -swayAng * w, u_aspect);
      return swayed;
    }

    void main() {
      vec3 rig = texture2D(u_rig, v_uv).rgb;
      float cloudLotus = rig.g;
      float handLotus = rig.b;

      float gust = gustAt(u_time + 1.4, v_uv.x);
      vec2 uv = v_uv;

      // Sacred Anatomy & Robe Invariant:
      // Head, face, body, BOTH hands, ALL fingers, AND entire saffron robe have ZERO animation (100% still!)

      // A. Auspicious Foot Clouds & Foot Lotuses Drift (pure painted cloud sea beneath Amitabha)
      float cloudWave = sin(v_uv.x * 9.0 - u_time * 1.35 + v_uv.y * 7.0)
                      + 0.45 * cos(v_uv.y * 14.0 - u_time * 1.05);
      float cloudShiftX = cloudLotus * (
        gust * (0.0135 + 0.0032 * cloudWave)
        + 0.0042 * sin(u_time * 0.72 + v_uv.y * 8.5)
      );
      float cloudShiftY = cloudLotus * (
        gust * 0.0022 * sin(v_uv.x * 12.0 - u_time * 1.9)
        + 0.0020 * cos(u_time * 0.64 + v_uv.x * 10.0)
      );
      uv.x -= cloudShiftX;
      uv.y -= cloudShiftY;

      // B. Slow Opening Bloom of Foot Lotuses on Page Open -> Continuous Sway with Auspicious Clouds
      if (v_uv.y > 0.74 && cloudLotus > 0.005) {
        // Crimson main lotus (left-front)
        uv = applyLotusBloom(uv, v_uv, vec2(0.340, 0.885), vec2(0.340, 0.918), vec2(0.128, 0.058), u_time, 0.25, 4.8, 0.0, gust, cloudLotus);
        // Violet main lotus (center-front)
        uv = applyLotusBloom(uv, v_uv, vec2(0.558, 0.954), vec2(0.560, 0.974), vec2(0.106, 0.052), u_time, 0.55, 5.0, 1.4, gust, cloudLotus);
        // Pink lotus (far-right)
        uv = applyLotusBloom(uv, v_uv, vec2(0.932, 0.942), vec2(0.932, 0.962), vec2(0.068, 0.052), u_time, 0.85, 4.8, 2.7, gust, cloudLotus);
        // White bud (upper-left cloud)
        uv = applyLotusBloom(uv, v_uv, vec2(0.236, 0.812), vec2(0.238, 0.830), vec2(0.042, 0.034), u_time, 0.45, 4.5, 0.9, gust, cloudLotus);
        // Golden bud (right-front)
        uv = applyLotusBloom(uv, v_uv, vec2(0.842, 0.905), vec2(0.842, 0.922), vec2(0.044, 0.038), u_time, 0.75, 4.6, 2.1, gust, cloudLotus);
        // Lavender bud (far-left)
        uv = applyLotusBloom(uv, v_uv, vec2(0.076, 0.934), vec2(0.078, 0.950), vec2(0.042, 0.034), u_time, 0.60, 4.6, 3.6, gust, cloudLotus);
        // Small lower buds (mid-left pale bud & mid-right blue lotus)
        uv = applyLotusBloom(uv, v_uv, vec2(0.422, 0.966), vec2(0.422, 0.985), vec2(0.034, 0.030), u_time, 0.70, 4.5, 4.3, gust, cloudLotus);
        uv = applyLotusBloom(uv, v_uv, vec2(0.706, 0.974), vec2(0.706, 0.992), vec2(0.052, 0.030), u_time, 0.80, 4.6, 5.1, gust, cloudLotus);
      }

      // C. Amitabha's Handheld Pink Lotus: Continuous Gentle Sway around its Calyx (zero finger/robe movement!)
      if (handLotus > 0.005) {
        vec2 hlCalyx = vec2(0.568, 0.313);
        float hlAng = 0.056 * sin(u_time * 0.92 + 0.35)
                    + 0.028 * gust * sin(u_time * 1.85 + 0.9);
        vec2 hlRot = rotateAround(uv, hlCalyx, -hlAng * handLotus, u_aspect);
        hlRot.y += handLotus * 0.0018 * sin(u_time * 1.35);
        uv = hlRot;
      }

      vec4 col = texture2D(u_img, clamp(uv, 0.001, 0.999));

      // D. Analytic Golden Head Halo Animation (圓光動畫: breathing aura + rotating 12-spoke Buddha-light rays + rim)
      vec2 hc = vec2(0.4878, 0.1914);
      vec2 hd = (v_uv - hc) * u_aspect;
      float hDist = length(hd);
      vec2 faceD = (v_uv - vec2(0.495, 0.212)) / vec2(0.088, 0.078);
      float outsideFace = smoothstep(0.88, 1.18, length(faceD));
      float inHalo = smoothstep(0.188, 0.170, hDist) * outsideFace * smoothstep(0.285, 0.235, v_uv.y);
      if (inHalo > 0.005) {
        float ang = atan(hd.y, hd.x);
        float rays = 0.5 + 0.5 * cos(ang * 12.0 - u_time * 0.34);
        float rays2 = 0.5 + 0.5 * cos(ang * 24.0 + u_time * 0.22);
        float breathe = 0.50 + 0.50 * sin(u_time * 0.90);
        float rim = smoothstep(0.118, 0.168, hDist);
        float glow = inHalo * (0.068 * breathe * (0.50 + 0.35 * rays + 0.15 * rays2) + 0.118 * rim * (0.45 + 0.55 * breathe));
        col.rgb += vec3(1.0, 0.93, 0.68) * glow * col.a;
      }

      // E. Generous Soft Edge Feather + strict premultiplied-alpha clamp (ZERO iOS Metal color wrap!)
      col.rgb = clamp(col.rgb, vec3(0.0), vec3(col.a));
      float sideFeather = smoothstep(0.0, 0.10, v_uv.x) * smoothstep(1.0, 0.89, v_uv.x);
      float topFeather  = smoothstep(0.0, 0.035, v_uv.y);
      float botFeather  = smoothstep(1.0, 0.88, v_uv.y);
      float edgeMask = sideFeather * topFeather * botFeather;

      gl_FragColor = vec4(col.rgb * edgeMask, col.a * edgeMask);
    }
  `;

  // ---- 2. Section 02: Per-Pixel GPU Living Welcome Lotus Pond Shader ----
  // Pure authentic real painting (no synthetic dewdrop!) with hardware mipmaps + silky pond water refraction!
  const WELCOME_FRAG_SRC = `
    precision highp float;
    uniform sampler2D u_img;
    uniform sampler2D u_rig;
    uniform float u_time;
    varying vec2 v_uv;

    void main() {
      vec3 rig = texture2D(u_rig, v_uv).rgb;
      float flower = rig.r;
      float leaf = rig.g;
      float water = rig.b;

      vec2 uv = v_uv;

      // A. Organic Lotus Blossom & Stem Cantilever Sway + Delicate Petal-Tip Flutter
      float mainSway = sin(u_time * 0.68) + 0.30 * sin(u_time * 1.24 + 0.8);
      float petalFlutter = sin(u_time * 1.65 + v_uv.x * 18.0 + v_uv.y * 12.0);
      float flDx = flower * (0.0085 * mainSway + 0.0018 * petalFlutter);
      float flDy = flower * (0.0024 * cos(u_time * 0.68) + 0.0010 * petalFlutter);

      // B. Buoyant Cupped Jade Leaf Counter-Sway
      float leafPhase = u_time * 0.55;
      float lfDx = leaf * 0.0062 * sin(leafPhase);
      float lfDy = leaf * 0.0036 * sin(leafPhase + 0.5) * (v_uv.x - 0.85) * 4.0;

      // C. TRUE Per-Pixel Optical Pond Water Flow, Reflection Refraction & Stem Concentric Ripples
      float wDx = 0.0;
      float wDy = 0.0;
      float caustic = 0.0;
      if (water > 0.003) {
        float horizWarp = sin(v_uv.y * 36.0 - u_time * 0.65) * 1.25;
        float flow1 = sin(v_uv.x * 10.5 - u_time * 1.55 + horizWarp + v_uv.y * 54.0);
        float flow2 = sin(v_uv.x * 17.0 - u_time * 2.10 - v_uv.y * 92.0);
        float fineRipple = sin(v_uv.y * 135.0 + v_uv.x * 6.0 - u_time * 1.85);

        vec2 stemD = (v_uv - vec2(0.785, 0.895)) * vec2(1.0, 4.8);
        float stemR = length(stemD);
        float ring = sin(stemR * 44.0 - u_time * 2.5) * exp(-stemR * 4.0);

        wDx = water * (0.0046 * flow1 + 0.0020 * flow2 + 0.0032 * ring);
        wDy = water * (0.0024 * fineRipple + 0.0014 * flow2 + 0.0024 * ring);

        float streak = smoothstep(0.55, 0.98, 0.5 + 0.34 * fineRipple + 0.24 * flow1) * (0.45 + 0.55 * smoothstep(0.25, 0.85, v_uv.x));
        float ringGlint = smoothstep(0.55, 0.98, ring) * 0.55;
        caustic = water * (streak * 0.036 + ringGlint * 0.040);
      }

      uv.x -= (flDx + lfDx + wDx);
      uv.y -= (flDy + lfDy + wDy);

      vec4 col = texture2D(u_img, clamp(uv, 0.001, 0.999));
      col.rgb += vec3(0.96, 0.99, 0.96) * caustic;
      col.rgb += vec3(0.020, 0.014, 0.009) * flower * (0.5 + 0.5 * sin(u_time * 0.9));

      gl_FragColor = vec4(col.rgb, 1.0);
    }
  `;

  function createWebGLStage(canvas, imgSrc, rigSrc, fragSrc, opts) {
    if (!canvas || REDUCED_MOTION) return null;
    const gl = canvas.getContext('webgl', {
      alpha: opts.alpha !== false,
      antialias: true,
      premultipliedAlpha: opts.premultiplied !== false,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
    }) || canvas.getContext('experimental-webgl', { alpha: opts.alpha !== false });
    if (!gl) return null;

    const pInfo = createProgram(gl, fragSrc);
    if (!pInfo) return null;

    let visible = true;
    let running = false;
    let startTs = 0;

    Promise.all([loadImg(imgSrc), loadImg(rigSrc)])
      .then(([img, rig]) => {
        gl.useProgram(pInfo.prog);
        const tex0 = uploadTexture(gl, 0, img, true, !!opts.premultiplyImg);
        const tex1 = uploadTexture(gl, 1, rig, false, false);
        gl.uniform1i(gl.getUniformLocation(pInfo.prog, 'u_img'), 0);
        gl.uniform1i(gl.getUniformLocation(pInfo.prog, 'u_rig'), 1);

        const uTime = gl.getUniformLocation(pInfo.prog, 'u_time');
        const uAspect = gl.getUniformLocation(pInfo.prog, 'u_aspect');

        function drawFrame(elapsed) {
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.useProgram(pInfo.prog);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, tex1);
          gl.bindBuffer(gl.ARRAY_BUFFER, pInfo.buf);
          gl.enableVertexAttribArray(pInfo.loc);
          gl.vertexAttribPointer(pInfo.loc, 2, gl.FLOAT, false, 0, 0);
          gl.uniform1f(uTime, elapsed);
          if (uAspect) {
            gl.uniform2f(uAspect, opts.aspect || (img.naturalWidth / Math.max(1, img.naturalHeight)), 1.0);
          }
          if (opts.alpha !== false) {
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
          }
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }

        function resize() {
          const rect = canvas.getBoundingClientRect();
          // Full native Retina up to 3x on iPhone Pro for silky zero-alias lines!
          const dpr = Math.min(window.devicePixelRatio || 1, 3);
          const cw = Math.max(2, Math.round(rect.width * dpr));
          const ch = Math.max(2, Math.round(rect.height * dpr));
          if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw;
            canvas.height = ch;
            drawFrame(startTs ? (performance.now() - startTs) * 0.001 : 0);
          }
        }

        resize();
        // Always draw Frame 0 BEFORE revealing canvas & hiding static fallback!
        drawFrame(0);
        canvas.classList.add('r5-gl-ready');
        if (opts.onReady) opts.onReady();
        canvas._r5DrawAt = drawFrame;

        window.addEventListener('resize', resize, { passive: true });
        if (typeof ResizeObserver !== 'undefined') {
          new ResizeObserver(resize).observe(canvas);
        }

        function render(ts) {
          requestAnimationFrame(render);
          if (!visible || document.hidden) return;
          if (!startTs) startTs = ts;
          drawFrame((ts - startTs) * 0.001);
        }

        running = true;
        requestAnimationFrame(render);
      })
      .catch((err) => {
        console.warn('R5 WebGL stage texture load fallback:', err);
      });

    return {
      setVisible(v) { visible = !!v; },
      isRunning() { return running; },
    };
  }

  // ---- 3. Section 01: Breeze-Synchronized Golden Buddha-Light Motes ----
  function initHeroMotes(canvas, heroEl) {
    if (!canvas || !heroEl || REDUCED_MOTION) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let cw = 0, ch = 0, dpr = 1, visible = true, startTs = 0;

    const motes = Array.from({ length: 28 }, (_, i) => ({
      x: 0.22 + Math.random() * 0.74,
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
      const gust = computeBreeze((ts - startTs) * 0.001);

      ctx.clearRect(0, 0, cw, ch);
      for (let i = 0; i < motes.length; i++) {
        const p = motes[i];
        p.y += p.vy * 16;
        p.x += (p.vxBase + gust * 0.00026) * 16 + Math.sin(ts * 0.00055 + p.phase) * 0.000022;
        if (p.y < -0.04) { p.y = 1.03; p.x = 0.20 + Math.random() * 0.72; }
        if (p.x > 1.04)  { p.x = 0.16 + Math.random() * 0.18; p.y = 0.12 + Math.random() * 0.80; }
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

  // ---- 4. Section 05: Poetic Song-Dynasty Ink-Wash Mist & Distant Soaring Cranes (遠嵐飛鴻 · 水墨留白) ----
  // Soft watercolor morning mist drifting gently + ultra-refined distant ink-wash crane pair (never cartoonish!)
  function initPureLandMistAndCranes(canvas, sectionEl) {
    if (!canvas || !sectionEl || REDUCED_MOTION) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let cw = 0, ch = 0, dpr = 1, visible = true, startTs = 0;

    // Distant serene crane trio in classical Song-Dynasty scroll proportion (graceful watercolor ink-wash)
    const cranes = [
      { offset: 0.00,  yFrac: 0.42, scale: 1.08, flapFreq: 1.48, phase: 0.0, alpha: 0.56 },
      { offset: 0.065, yFrac: 0.62, scale: 0.80, flapFreq: 1.64, phase: 1.9, alpha: 0.42 },
      { offset: 0.135, yFrac: 0.28, scale: 0.62, flapFreq: 1.80, phase: 3.5, alpha: 0.30 },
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

    function drawInkMist(tSec) {
      // Soft drifting pale-gold & warm-ink Song-Dynasty distant mist ribbons (宋畫遠嵐淡雲)
      const drift1 = Math.sin(tSec * 0.15) * cw * 0.06;
      const drift2 = Math.cos(tSec * 0.11 + 1.1) * cw * 0.05;

      const g1 = ctx.createRadialGradient(cw * 0.64 + drift1, ch * 0.52, 4, cw * 0.64 + drift1, ch * 0.52, cw * 0.34);
      g1.addColorStop(0, 'rgba(238, 206, 152, 0.26)');
      g1.addColorStop(0.55, 'rgba(244, 224, 186, 0.12)');
      g1.addColorStop(1, 'rgba(252, 248, 241, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, cw, ch);

      const g2 = ctx.createRadialGradient(cw * 0.32 + drift2, ch * 0.44, 4, cw * 0.32 + drift2, ch * 0.44, cw * 0.28);
      g2.addColorStop(0, 'rgba(222, 194, 154, 0.18)');
      g2.addColorStop(1, 'rgba(252, 248, 241, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, cw, ch);

      // Gossamer translucent scroll-cloud wisps gliding horizontally
      ctx.save();
      ctx.fillStyle = 'rgba(255, 251, 242, 0.34)';
      const wX = ((tSec * 7.5) % (cw + 220)) - 110;
      ctx.beginPath();
      ctx.ellipse(wX, ch * 0.68, 92, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function drawInkCrane(x, y, s, flap, alpha) {
      // Museum-grade Song-Dynasty dry-brush ink crane:
      // Graceful S-curved neck, delicate red-gold crown, tapered watercolor wings, trailing slender legs
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(s, s);
      ctx.shadowColor = `rgba(138, 102, 60, ${alpha * 0.55})`;
      ctx.shadowBlur = 3.2;

      const wingLift = -14.5 * flap;
      const tipLag = -20.5 * Math.sin(Math.asin(Math.max(-1, Math.min(1, flap))) - 0.48);

      // Far wing (pale ink wash receding into mist)
      ctx.fillStyle = `rgba(148, 114, 72, ${alpha * 0.48})`;
      ctx.beginPath();
      ctx.moveTo(4, -0.8);
      ctx.bezierCurveTo(1, wingLift * 0.66 - 4.2, -6, tipLag * 0.78 - 3.2, -16, tipLag * 0.76 - 1.2);
      ctx.bezierCurveTo(-8, wingLift * 0.28 - 1.0, -2, 0.5, 4, -0.8);
      ctx.fill();

      // Slender curved crane body + S-neck + delicate beak + trailing legs (長頸舒展 · 長足後曳)
      ctx.fillStyle = `rgba(118, 84, 48, ${alpha * 0.94})`;
      ctx.beginPath();
      ctx.moveTo(22.5, -2.0); // fine beak tip
      ctx.quadraticCurveTo(15.5, -2.6, 11.0, -1.8); // head -> S-neck crest
      ctx.quadraticCurveTo(6.5, -0.6, 2.5, -1.4);   // graceful neck curve into chest
      ctx.quadraticCurveTo(-4.0, -1.6, -11.5, 0.5); // torso -> tail plume
      ctx.lineTo(-22.0, 2.3);                       // trailing slender legs
      ctx.lineTo(-10.5, 1.7);
      ctx.quadraticCurveTo(-2.5, 1.5, 4.5, 0.3);
      ctx.quadraticCurveTo(11.5, -0.6, 22.5, -2.0);
      ctx.fill();

      // Subtle classical red-gold crown dot (丹頂微點)
      ctx.fillStyle = `rgba(186, 86, 56, ${alpha * 0.85})`;
      ctx.beginPath();
      ctx.arc(16.6, -2.1, 0.95, 0, Math.PI * 2);
      ctx.fill();

      // Near primary wing (ink-wash gradient from warm umber shoulder to translucent feathered primary tips)
      const wg = ctx.createLinearGradient(3, 0, -19, tipLag);
      wg.addColorStop(0, `rgba(116, 82, 46, ${alpha * 0.96})`);
      wg.addColorStop(0.58, `rgba(146, 112, 70, ${alpha * 0.72})`);
      wg.addColorStop(1, `rgba(176, 144, 102, ${alpha * 0.24})`);
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.moveTo(3.5, -0.5);
      ctx.bezierCurveTo(-1.0, wingLift * 0.96 - 2.6, -9.0, tipLag * 0.96 - 1.6, -19.5, tipLag * 0.90 + 0.8);
      ctx.bezierCurveTo(-11.5, wingLift * 0.44 + 1.9, -4.5, 1.3, -3.5, 0.9);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }

    function renderAt(tSec) {
      const cycle = 24.0;
      ctx.clearRect(0, 0, cw, ch);
      drawInkMist(tSec);

      for (let i = 0; i < cranes.length; i++) {
        const b = cranes[i];
        const rawP = (((tSec / cycle - b.offset) % 1.0) + 1.0) % 1.0;
        if (rawP > 0.78) continue;
        const p = rawP / 0.78;
        const x = -38 + p * (cw + 76);
        const y = ch * b.yFrac + Math.sin(tSec * 0.72 + b.phase) * 4.2 - Math.sin(p * Math.PI) * 9.0;
        // Long tranquil soaring glides punctuated by unhurried soft wingbeats
        const glideEnvelope = 0.26 + 0.74 * Math.pow(0.5 + 0.5 * Math.sin(tSec * 0.42 + b.phase), 1.45);
        const flap = Math.sin(tSec * b.flapFreq + b.phase) * glideEnvelope;
        const edgeFade = Math.min(1.0, Math.min(p * 6.0, (1.0 - p) * 6.0));
        drawInkCrane(x, y, b.scale, flap, b.alpha * edgeFade);
      }
    }

    // Draw initial serene frame immediately so cranes + morning mist are ready even before scroll
    renderAt(11.2);

    function tick(ts) {
      requestAnimationFrame(tick);
      if (!visible || document.hidden) return;
      if (!startTs) startTs = ts;
      renderAt((ts - startTs) * 0.001 + 11.2);
    }
    requestAnimationFrame(tick);
    return { setVisible(v) { visible = !!v; } };
  }

  // ---- Boot All Living Stages + Viewport IntersectionObserver Auto-Pause ----
  function boot() {
    const cacheTag = window.R5_ANIM_VER || '20261212q';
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
      '../assets/r5-anim/buddha-pot.webp?v=' + cacheTag,
      '../assets/r5-anim/buddha-rig-rgb.png?v=' + cacheTag,
      BUDDHA_FRAG_SRC,
      {
        alpha: true,
        premultiplied: true,
        premultiplyImg: true,
        aspect: 900 / 1204,
        onReady: () => {
          const masked = document.querySelector('.r5-buddha-masked');
          if (masked) masked.classList.add('r5-gl-active');
          const fallback = document.querySelector('.r5-buddha-masked > .v2de-buddha-img');
          if (fallback) fallback.style.visibility = 'hidden';
        },
      }
    );

    const welcomeStage = createWebGLStage(
      welcomeCanvas,
      '../assets/r5-anim/welcome-pot.jpg?v=' + cacheTag,
      '../assets/r5-anim/welcome-rig-rgb.png?v=' + cacheTag,
      WELCOME_FRAG_SRC,
      { alpha: false, aspect: 16 / 9 }
    );

    const heroMotes = initHeroMotes(motesCanvas, heroEl);
    const birdsEngine = initPureLandMistAndCranes(birdsCanvas, highlightsEl);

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
