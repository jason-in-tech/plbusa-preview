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
    uniform sampler2D u_buds;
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

    vec2 cloudDriftAt(vec2 pos, float t) {
      // Calm, slow, low-frequency coherent cloud swell (zero high-frequency petal shear/tearing!)
      float swellX = 0.0042 * sin(t * 0.42 - pos.x * 2.1 + pos.y * 1.4)
                   + 0.0018 * sin(t * 0.68 + pos.y * 2.8);
      float swellY = 0.0015 * cos(t * 0.36 + pos.x * 2.4)
                   + 0.0007 * sin(t * 0.58 - pos.x * 1.8);
      return vec2(swellX, swellY);
    }

    vec2 applyLotusSway(vec2 uv, vec2 baseUv, vec2 localCloud, vec2 center, vec2 calyx, vec2 rad, float t, float delay, float dur, float phase, float gust, float mask) {
      vec2 rel = (baseUv - center) / rad;
      float r2 = dot(rel, rel);
      if (r2 >= 1.64 || mask < 0.005) return uv;
      // Wide flat plateau across all petals -> outer & inner petals sway coherently together (ZERO petal tearing!)
      float w = smoothstep(1.28, 0.56, sqrt(r2)) * mask;

      // Replace local pixel-shearing cloud offset with coherent calyx cloud offset across the lotus petals
      vec2 calyxCloud = cloudDriftAt(calyx, t) * mask;
      vec2 outUv = uv + (localCloud - calyxCloud) * w;

      float raw = clamp((t - delay) / dur, 0.0, 1.0);
      float openP = 1.0 - pow(1.0 - raw, 3.0);
      float swayScale = 0.25 + 0.75 * openP;

      // Clearly perceptible, graceful pendulum sway (~5.2 deg + gentle breeze swell) + buoyant stem float around calyx
      float wave = sin(t * 0.96 + phase);
      float swayAng = swayScale * (
        0.088 * wave
        + 0.036 * gust * sin(t * 1.62 + phase * 1.3)
      );
      vec2 rotated = rotateAround(outUv, calyx, -swayAng * w, u_aspect);
      rotated.x -= w * swayScale * (0.0044 * wave);
      rotated.y -= w * swayScale * (0.0026 * cos(t * 0.96 + phase));
      return rotated;
    }

    // Real-Painting 3-Keyframe Optical Bud-to-Bloom Unfurling:
    // Row 0 of u_buds = 0% Tight Closed Gongbi Bud -> Row 1 of u_buds = 48% Half-Open Graceful Cup -> u_img = 100% Original Full Bloom!
    vec4 sampleAtlasStage(vec2 fullUv, float rowIdx) {
      float localY = clamp((fullUv.y - 0.73421927) / (1.0 - 0.73421927), 0.004, 0.996);
      float atlasY = (rowIdx + localY) * 0.5;
      return texture2D(u_buds, vec2(clamp(fullUv.x, 0.002, 0.998), atlasY));
    }

    vec4 morphRealBudToBloom(vec4 baseCol, vec2 uvSwayed, vec2 center, vec2 calyx, vec2 rad, float t, float delay, float dur, float mask) {
      float raw = clamp((t - delay) / dur, 0.0, 1.0);
      // Smooth meditative ease-in-out bloom progression (0.0 = closed bud -> 0.5 = half-open cup -> 1.0 = full original bloom)
      float p = raw * raw * (3.0 - 2.0 * raw);
      if (p >= 0.998 || mask < 0.005) return baseCol;

      vec2 rel = (uvSwayed - center) / rad;
      float rOpen = length(rel);
      if (rOpen >= 1.24) return baseCol;
      float regionW = smoothstep(1.22, 0.78, rOpen) * mask;

      vec2 dc = uvSwayed - calyx;
      float sideRatio = clamp(abs(dc.x) / max(0.01, rad.x), 0.0, 1.0);
      float distNorm = clamp(rOpen, 0.0, 1.15);

      vec4 morphed;
      if (p < 0.50) {
        // Phase A (0.00 -> 0.50): Tight Closed Bud (Row 0) swells & parts petals into Half-Open Cup (Row 1)
        float q = p * 2.0;
        vec2 uv0 = calyx + vec2(dc.x / (1.0 + 0.22 * q), dc.y * (1.0 + 0.04 * q));
        uv0 = rotateAround(uv0, calyx, (dc.x < 0.0 ? -1.0 : 1.0) * 0.08 * q * sideRatio, u_aspect);
        vec4 col0 = sampleAtlasStage(uv0, 0.0);

        float qInv = 1.0 - q;
        vec2 uv1 = calyx + vec2(dc.x * (1.0 + 0.20 * qInv), dc.y * (1.0 - 0.04 * qInv));
        uv1 = rotateAround(uv1, calyx, (dc.x < 0.0 ? 1.0 : -1.0) * 0.10 * qInv * sideRatio, u_aspect);
        vec4 col1 = sampleAtlasStage(uv1, 1.0);

        float revA = smoothstep(distNorm * 0.30 - 0.16, distNorm * 0.30 + 0.32, q * 1.24);
        revA = mix(revA, 0.0, smoothstep(0.08, 0.0, q));
        revA = mix(revA, 1.0, smoothstep(0.92, 1.0, q));
        morphed = mix(col0, col1, revA);
      } else {
        // Phase B (0.50 -> 1.00): Half-Open Cup (Row 1) unfurls gracefully outward into 100% Original Full Bloom (u_img)
        float q = (p - 0.50) * 2.0;
        vec2 uv1 = calyx + vec2(dc.x / (1.0 + 0.20 * q), dc.y * (1.0 + 0.04 * q));
        uv1 = rotateAround(uv1, calyx, (dc.x < 0.0 ? -1.0 : 1.0) * 0.09 * q * sideRatio, u_aspect);
        vec4 col1 = sampleAtlasStage(uv1, 1.0);

        float qInv = 1.0 - q;
        vec2 uv2 = calyx + vec2(dc.x * (1.0 + 0.18 * qInv), dc.y * (1.0 - 0.04 * qInv));
        uv2 = rotateAround(uv2, calyx, (dc.x < 0.0 ? 1.0 : -1.0) * 0.10 * qInv * sideRatio, u_aspect);
        vec4 col2 = texture2D(u_img, clamp(uv2, 0.001, 0.999));

        float revB = smoothstep(distNorm * 0.32 - 0.16, distNorm * 0.32 + 0.32, q * 1.26);
        revB = mix(revB, 0.0, smoothstep(0.08, 0.0, q));
        revB = mix(revB, 1.0, smoothstep(0.92, 1.0, q));
        morphed = mix(col1, col2, revB);
      }

      return mix(baseCol, morphed, regionW);
    }

    void main() {
      vec3 rig = texture2D(u_rig, v_uv).rgb;
      float haloAllowed = rig.r;
      float cloudLotus = rig.g;
      float handLotus = rig.b;

      float gust = gustAt(u_time + 1.4, v_uv.x);
      vec2 uv = v_uv;

      // Sacred Anatomy & Robe Invariant:
      // Head, face, body, BOTH hands, ALL fingers, AND entire saffron robe have ZERO animation (100% still!)

      // A. Calm, Slow, Coherent Auspicious Cloud Drift beneath Amitabha (weakened & slowed for zero tearing!)
      vec2 localCloud = cloudDriftAt(v_uv, u_time) * cloudLotus;
      uv -= localCloud;

      // B. Tear-Free Coherent Calyx Sway for Foot Lotuses
      if (v_uv.y > 0.74 && cloudLotus > 0.005) {
        // Crimson main lotus (left-front)
        uv = applyLotusSway(uv, v_uv, localCloud, vec2(0.340, 0.885), vec2(0.340, 0.916), vec2(0.128, 0.058), u_time, 0.55, 4.8, 0.0, gust, cloudLotus);
        // Violet main lotus (center-front)
        uv = applyLotusSway(uv, v_uv, localCloud, vec2(0.558, 0.954), vec2(0.560, 0.974), vec2(0.106, 0.052), u_time, 0.85, 5.0, 1.4, gust, cloudLotus);
        // Pink lotus (far-right)
        uv = applyLotusSway(uv, v_uv, localCloud, vec2(0.932, 0.942), vec2(0.932, 0.962), vec2(0.068, 0.052), u_time, 1.05, 4.8, 2.7, gust, cloudLotus);
        // White bud (upper-left cloud)
        uv = applyLotusSway(uv, v_uv, localCloud, vec2(0.236, 0.812), vec2(0.238, 0.830), vec2(0.042, 0.034), u_time, 0.70, 4.5, 0.9, gust, cloudLotus);
        // Golden bud (right-front)
        uv = applyLotusSway(uv, v_uv, localCloud, vec2(0.842, 0.905), vec2(0.842, 0.922), vec2(0.044, 0.038), u_time, 0.95, 4.6, 2.1, gust, cloudLotus);
        // Lavender bud (far-left)
        uv = applyLotusSway(uv, v_uv, localCloud, vec2(0.076, 0.934), vec2(0.078, 0.950), vec2(0.042, 0.034), u_time, 0.80, 4.6, 3.6, gust, cloudLotus);
        // Small lower buds
        uv = applyLotusSway(uv, v_uv, localCloud, vec2(0.422, 0.966), vec2(0.422, 0.985), vec2(0.034, 0.030), u_time, 0.90, 4.5, 4.3, gust, cloudLotus);
        uv = applyLotusSway(uv, v_uv, localCloud, vec2(0.706, 0.974), vec2(0.706, 0.992), vec2(0.052, 0.030), u_time, 1.00, 4.6, 5.1, gust, cloudLotus);
      }

      // C. Amitabha's Handheld Pink Lotus: Continuous Clearly Visible Gentle Sway around its Calyx (zero finger/robe movement!)
      if (handLotus > 0.005) {
        vec2 hlCalyx = vec2(0.568, 0.313);
        float hlAng = 0.088 * sin(u_time * 1.02 + 0.35)
                    + 0.038 * gust * sin(u_time * 1.85 + 0.9);
        vec2 hlRot = rotateAround(uv, hlCalyx, -hlAng * handLotus, u_aspect);
        hlRot.y += handLotus * 0.0024 * sin(u_time * 1.35);
        uv = hlRot;
      }

      vec4 col = texture2D(u_img, clamp(uv, 0.001, 0.999));

      // B2. Real Hand-Painted Closed Gongbi Buds -> Full Radiant Open Bloom (0.55s -> 6.0s, then 100% pure original painting!)
      if (u_time < 6.4 && v_uv.y > 0.74 && cloudLotus > 0.005) {
        // Crimson main lotus (left-front)
        col = morphRealBudToBloom(col, uv, vec2(0.342, 0.885), vec2(0.342, 0.916), vec2(0.132, 0.062), u_time, 0.55, 4.6, cloudLotus);
        // Violet main lotus (center-front)
        col = morphRealBudToBloom(col, uv, vec2(0.562, 0.950), vec2(0.562, 0.974), vec2(0.110, 0.056), u_time, 0.90, 4.8, cloudLotus);
        // Soft pink lotus (far-right)
        col = morphRealBudToBloom(col, uv, vec2(0.938, 0.946), vec2(0.938, 0.968), vec2(0.072, 0.058), u_time, 1.20, 4.5, cloudLotus);
      }

      // D. Pixel-Exact Golden Head Halo Animation (圓光動畫: hugs Amitabha's exact hair/face/ear/neck/shoulder contour via rig.r!)
      // Zero gap around Amitabha's head, zero bleed onto hair/face/ear/neck/shoulders, full 360-degree halo radiance!
      vec2 hc = vec2(0.4878, 0.1914);
      vec2 hd = (v_uv - hc) * u_aspect;
      float hDist = length(hd);

      if (hDist < 0.34 && haloAllowed > 0.005) {
        float ang = atan(hd.y, hd.x);
        float breathe = 0.50 + 0.50 * sin(u_time * 1.45);
        // 12 gently gliding golden rays (clearly perceptible rotation within 1 second)
        float rays12 = 0.50 + 0.50 * cos(ang * 12.0 - u_time * 0.65);
        float rays24 = 0.50 + 0.50 * cos(ang * 24.0 + u_time * 0.36);
        float beamShape = 0.72 * pow(max(0.0, rays12), 1.35) + 0.28 * rays24;
        // Soft concentric golden light wave continuously radiating outward from Amitabha's head silhouette
        float ripplePhase = 0.50 + 0.50 * sin(hDist * 34.0 - u_time * 2.25);
        float lightRipple = pow(max(0.0, ripplePhase), 2.1);
        // Twin luminous golden shimmer arcs gliding smoothly around the circular halo rim
        float rimOrb = pow(max(0.0, 0.50 + 0.50 * cos(ang * 2.0 - u_time * 1.25)), 2.4);

        // 1. Inner Halo Disk: radiates pure sacred Buddha-gold RIGHT from Amitabha's exact pixel silhouette!
        float innerMask = smoothstep(0.184, 0.156, hDist) * haloAllowed;
        if (innerMask > 0.005) {
          float innerIntensity = innerMask * (0.36 + 0.64 * beamShape) * (0.45 + 0.55 * breathe);
          float rippleGlow = innerMask * lightRipple * (0.55 + 0.45 * breathe);
          vec3 rayGold = vec3(1.00, 0.90, 0.34) * col.a;
          vec3 crestLight = vec3(1.00, 0.96, 0.70) * col.a;
          col.rgb = mix(col.rgb, rayGold, innerIntensity * 0.32);
          col.rgb = mix(col.rgb, crestLight, rippleGlow * 0.36);
          col.rgb += vec3(0.24, 0.21, 0.04) * (innerIntensity * 0.65 + rippleGlow * 0.85) * col.a;
        }

        // 2. Orbiting Twin Shimmer Arcs along the Sacred Halo Perimeter (純淨金光金環流光)
        float dRim = (hDist - 0.172) / 0.019;
        float rimBand = exp(-(dRim * dRim)) * haloAllowed;
        if (rimBand > 0.005) {
          float rimBase = rimBand * (0.28 + 0.72 * breathe);
          float rimSpark = rimBand * rimOrb * (0.65 + 0.35 * breathe);
          vec3 richRimGold = vec3(1.00, 0.88, 0.28) * col.a;
          vec3 brightRimSpark = vec3(1.00, 0.96, 0.72) * col.a;
          col.rgb = mix(col.rgb, richRimGold, rimBase * 0.48);
          col.rgb = mix(col.rgb, brightRimSpark, rimSpark * 0.62);
          col.rgb += vec3(0.26, 0.23, 0.04) * (rimBase * 0.55 + rimSpark * 0.95) * col.a;
        }

        // 3. Expanding Outer Dharma-Light Corona & Radiating Beams (PURE luminous Buddha-gold even across transparent sky col.a==0!)
        float outerMask = smoothstep(0.162, 0.184, hDist) * smoothstep(0.325, 0.184, hDist) * haloAllowed;
        if (outerMask > 0.005) {
          float outerBeams = outerMask * (0.34 + 0.66 * beamShape) * (0.42 + 0.58 * breathe);
          float outerRipple = outerMask * lightRipple * (0.48 + 0.52 * breathe);
          float glowA = clamp(outerBeams * 0.46 + outerRipple * 0.28, 0.0, 0.68);
          vec3 pureGold = vec3(1.00, 0.91, 0.34);
          // Premultiplied alpha compositing of pure luminous Buddha-gold rays into transparent outer sky
          col.rgb = col.rgb * (1.0 - glowA) + pureGold * glowA;
          col.a = col.a + glowA * (1.0 - col.a);
        }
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

    const loaders = [loadImg(imgSrc), loadImg(rigSrc)];
    if (opts.extraSrc) loaders.push(loadImg(opts.extraSrc));

    Promise.all(loaders)
      .then(([img, rig, extra]) => {
        gl.useProgram(pInfo.prog);
        const tex0 = uploadTexture(gl, 0, img, true, !!opts.premultiplyImg);
        const tex1 = uploadTexture(gl, 1, rig, false, false);
        const tex2 = extra ? uploadTexture(gl, 2, extra, true, !!opts.premultiplyImg) : null;
        gl.uniform1i(gl.getUniformLocation(pInfo.prog, 'u_img'), 0);
        gl.uniform1i(gl.getUniformLocation(pInfo.prog, 'u_rig'), 1);
        if (tex2 && opts.extraUniform) {
          gl.uniform1i(gl.getUniformLocation(pInfo.prog, opts.extraUniform), 2);
        }

        const uTime = gl.getUniformLocation(pInfo.prog, 'u_time');
        const uAspect = gl.getUniformLocation(pInfo.prog, 'u_aspect');

        function drawFrame(elapsed) {
          gl.viewport(0, 0, canvas.width, canvas.height);
          gl.useProgram(pInfo.prog);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, tex1);
          if (tex2) {
            gl.activeTexture(gl.TEXTURE2);
            gl.bindTexture(gl.TEXTURE_2D, tex2);
          }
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

  // ---- 4. Section 03: Seven-Jewel Pavilion · Curling Sandalwood Incense & Breathing Sanctuary Windows ----
  function initPavilionAtmosphere(canvas, sectionEl) {
    if (!canvas || !sectionEl || REDUCED_MOTION) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let cw = 0, ch = 0, dpr = 1, visible = true, startTs = 0;

    // Warm sanctuary windows in sec3-pavilion.webp (normalized coordinates)
    const windows = [
      { x: 0.706, y: 0.602, r: 0.055, phase: 0.0 },
      { x: 0.790, y: 0.614, r: 0.068, phase: 1.4 },
      { x: 0.785, y: 0.402, r: 0.052, phase: 2.6 },
      { x: 0.896, y: 0.406, r: 0.044, phase: 3.8 },
    ];

    const sparks = Array.from({ length: 12 }, (_, i) => ({
      x: 0.56 + Math.random() * 0.36,
      y: 0.18 + Math.random() * 0.68,
      r: 1.2 + Math.random() * 1.8,
      vy: 0.00018 + Math.random() * 0.00020,
      phase: i * 1.15,
    }));

    let lastT = 1.8;
    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = Math.max(1, Math.round(rect.width));
      ch = Math.max(1, Math.round(rect.height));
      const nw = Math.round(cw * dpr);
      const nh = Math.round(ch * dpr);
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderAt(lastT);
      }
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas);

    function renderAt(tSec) {
      lastT = tSec;
      ctx.clearRect(0, 0, cw, ch);

      // A. Breathing warm golden sanctuary lantern light inside the pavilion windows
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < windows.length; i++) {
        const w = windows[i];
        const pulse = 0.55 + 0.45 * Math.sin(tSec * 1.15 + w.phase);
        const px = w.x * cw;
        const py = w.y * ch;
        const rad = w.r * Math.max(cw, ch) * (0.94 + 0.12 * pulse);
        const grad = ctx.createRadialGradient(px, py, 0, px, py, rad);
        grad.addColorStop(0, `rgba(255, 232, 162, ${0.26 * pulse})`);
        grad.addColorStop(0.50, `rgba(255, 200, 112, ${0.12 * pulse})`);
        grad.addColorStop(1, 'rgba(255, 196, 108, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // B. Sinuous curling sandalwood incense smoke rising from the courtyard tripod (0.723, 0.678)
      const baseX = cw * 0.723;
      const baseY = ch * 0.678;
      for (let strand = 0; strand < 3; strand++) {
        const phase = strand * 2.1;
        const steps = 22;
        ctx.save();
        ctx.beginPath();
        for (let k = 0; k <= steps; k++) {
          const p = k / steps;
          const rise = p * ch * 0.30;
          const sway = Math.sin(p * 6.8 - tSec * 1.35 + phase) * (4.5 + p * 16.0)
                     + p * p * (14.0 + 7.0 * Math.sin(tSec * 0.45 + strand));
          const sx = baseX + sway;
          const sy = baseY - rise;
          if (k === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        const sg = ctx.createLinearGradient(baseX, baseY, baseX + 18, baseY - ch * 0.30);
        sg.addColorStop(0, 'rgba(255, 246, 228, 0.04)');
        sg.addColorStop(0.18, 'rgba(255, 248, 232, 0.34)');
        sg.addColorStop(0.62, 'rgba(248, 234, 210, 0.18)');
        sg.addColorStop(1, 'rgba(248, 234, 210, 0)');
        ctx.strokeStyle = sg;
        ctx.lineWidth = 2.6 + strand * 1.1;
        ctx.lineCap = 'round';
        ctx.shadowColor = 'rgba(255, 244, 222, 0.55)';
        ctx.shadowBlur = 6;
        ctx.stroke();
        ctx.restore();
      }

      // C. Soft golden morning sunbeam motes drifting around the pavilion
      for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        const py = (((sp.y - tSec * sp.vy * 60) % 0.85) + 0.85) % 0.85 + 0.06;
        const px = sp.x + Math.sin(tSec * 0.6 + sp.phase) * 0.025;
        const a = (0.30 + 0.55 * (0.5 + 0.5 * Math.sin(tSec * 1.5 + sp.phase))) * Math.sin(py * Math.PI);
        const gx = px * cw;
        const gy = py * ch;
        const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, sp.r * 3.4);
        g.addColorStop(0, `rgba(255, 240, 186, ${a})`);
        g.addColorStop(0.5, `rgba(242, 194, 108, ${a * 0.4})`);
        g.addColorStop(1, 'rgba(242, 194, 108, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(gx, gy, sp.r * 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    renderAt(1.8);
    function tick(ts) {
      requestAnimationFrame(tick);
      if (!visible || document.hidden) return;
      if (!startTs) startTs = ts;
      renderAt((ts - startTs) * 0.001 + 1.8);
    }
    requestAnimationFrame(tick);
    return { setVisible(v) { visible = !!v; } };
  }

  // ---- 5. Section 04: Sevenfold Jewel Trees · Painted Mandarava Lotus Petal Rain & Wind-Chime Shimmer ----
  function initJewelTreePetals(canvas, sectionEl) {
    if (!canvas || !sectionEl || REDUCED_MOTION) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let cw = 0, ch = 0, dpr = 1, visible = true, startTs = 0;

    // 10 serene, slow-drifting gongbi blush-pink & ivory-gold lotus petals detaching from the jewel-tree boughs
    const petals = Array.from({ length: 10 }, (_, i) => ({
      x0: i < 7 ? (0.58 + ((i * 0.13) % 0.40)) : (0.04 + ((i * 0.11) % 0.28)),
      y0: i / 10,
      size: 6.2 + (i % 4) * 1.6,
      vy: 0.014 + (i % 4) * 0.0024,      // ~48-70s full tranquil descent (zero hurried fall!)
      driftX: -0.14 - (i % 3) * 0.055,   // gentle steady diagonal glide from upper-right bough
      rotSpeed: (i % 2 === 0 ? 1 : -1) * (0.20 + (i % 3) * 0.07),
      flipSpeed: 0.52 + (i % 4) * 0.12,
      swayAmp: 12 + (i % 3) * 5,
      phase: i * 1.47,
      rosy: i % 3 !== 0,
    }));

    let lastT = 3.4;
    function resize() {
      const rect = sectionEl.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = Math.max(1, Math.round(rect.width));
      ch = Math.max(1, Math.round(rect.height));
      const nw = Math.round(cw * dpr);
      const nh = Math.round(ch * dpr);
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderAt(lastT);
      }
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(sectionEl);

    function drawPetal(x, y, sz, rot, flip, alpha, rosy) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(1.0, 0.42 + 0.58 * Math.abs(Math.cos(flip)));

      const grad = ctx.createLinearGradient(0, -sz, 0, sz);
      if (rosy) {
        grad.addColorStop(0, `rgba(232, 146, 152, ${alpha * 0.92})`);
        grad.addColorStop(0.55, `rgba(252, 224, 218, ${alpha * 0.88})`);
        grad.addColorStop(1, `rgba(250, 232, 190, ${alpha * 0.80})`);
      } else {
        grad.addColorStop(0, `rgba(244, 186, 158, ${alpha * 0.86})`);
        grad.addColorStop(0.6, `rgba(255, 244, 228, ${alpha * 0.88})`);
        grad.addColorStop(1, `rgba(244, 214, 154, ${alpha * 0.78})`);
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, -sz);
      ctx.bezierCurveTo(sz * 0.72, -sz * 0.45, sz * 0.65, sz * 0.55, 0, sz);
      ctx.bezierCurveTo(-sz * 0.65, sz * 0.55, -sz * 0.72, -sz * 0.45, 0, -sz);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = `rgba(210, 140, 128, ${alpha * 0.32})`;
      ctx.lineWidth = 0.6;
      ctx.stroke();
      ctx.restore();
    }

    function renderAt(tSec) {
      lastT = tSec;
      ctx.clearRect(0, 0, cw, ch);

      for (let i = 0; i < petals.length; i++) {
        const p = petals[i];
        const prog = (((p.y0 + tSec * p.vy) % 1.0) + 1.0) % 1.0;
        const py = -16 + prog * (ch + 32);
        // Smooth monotonic diagonal path + soft sinusoidal flutter (zero tSec*gust jumping!)
        const px = (p.x0 + prog * p.driftX) * cw + Math.sin(prog * Math.PI * 3.0 + p.phase) * p.swayAmp;
        const edgeFade = Math.min(1.0, Math.min(prog * 7.0, (1.0 - prog) * 6.0));
        const alpha = 0.56 * edgeFade;
        drawPetal(px, py, p.size, tSec * p.rotSpeed + p.phase, tSec * p.flipSpeed + p.phase, alpha, p.rosy);
      }
    }

    renderAt(3.4);
    function tick(ts) {
      requestAnimationFrame(tick);
      if (!visible || document.hidden) return;
      if (!startTs) startTs = ts;
      renderAt((ts - startTs) * 0.001 + 3.4);
    }
    requestAnimationFrame(tick);
    return { setVisible(v) { visible = !!v; } };
  }

  // ---- 6. Section 05: Song-Dynasty Distant Hills & Whisper-Slow Drifting Cloud Mist (遠山雲海 · 流雲微動) ----
  // Zero mechanical canvas birds: real Song-Dynasty painted hills & distant cranes sit underneath,
  // while two serene translucent morning mist layers glide softly across the mountain waist.
  function initPureLandCloudMist(canvas, sectionEl) {
    if (!canvas || !sectionEl || REDUCED_MOTION) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let cw = 0, ch = 0, dpr = 1, visible = true, startTs = 0;

    // Two calm parallax layers of soft Song-Dynasty mist clouds gliding horizontally
    const mistPuffs = [
      // Back slower warm-ivory veil
      { x0: 0.10, yFrac: 0.62, rx: 0.24, ry: 0.16, speed: 0.0055, alpha: 0.44, warm: true },
      { x0: 0.48, yFrac: 0.56, rx: 0.28, ry: 0.18, speed: 0.0048, alpha: 0.40, warm: false },
      { x0: 0.84, yFrac: 0.66, rx: 0.26, ry: 0.17, speed: 0.0052, alpha: 0.42, warm: true },
      // Front slightly livelier translucent mountain-waist wisps
      { x0: 0.24, yFrac: 0.72, rx: 0.22, ry: 0.13, speed: 0.0085, alpha: 0.52, warm: false },
      { x0: 0.66, yFrac: 0.68, rx: 0.24, ry: 0.14, speed: 0.0078, alpha: 0.48, warm: true },
      { x0: 0.96, yFrac: 0.52, rx: 0.20, ry: 0.12, speed: 0.0072, alpha: 0.36, warm: false },
    ];

    let lastT = 4.2;
    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = Math.max(1, Math.round(rect.width));
      ch = Math.max(1, Math.round(rect.height));
      const nw = Math.round(cw * dpr);
      const nh = Math.round(ch * dpr);
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderAt(lastT);
      }
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas);

    function renderAt(tSec) {
      lastT = tSec;
      ctx.clearRect(0, 0, cw, ch);

      // Gentle morning sun-haze breathing over the distant horizon
      const breathe = 0.55 + 0.45 * Math.sin(tSec * 0.32);
      const sunGrad = ctx.createRadialGradient(cw * 0.54, ch * 0.36, 10, cw * 0.54, ch * 0.36, cw * 0.42);
      sunGrad.addColorStop(0, `rgba(255, 244, 214, ${0.24 * breathe})`);
      sunGrad.addColorStop(0.55, `rgba(252, 242, 222, ${0.10 * breathe})`);
      sunGrad.addColorStop(1, 'rgba(252, 248, 241, 0)');
      ctx.fillStyle = sunGrad;
      ctx.fillRect(0, 0, cw, ch);

      // Smoothly wrapping translucent mist ribbons gliding across the mountain waist
      for (let i = 0; i < mistPuffs.length; i++) {
        const m = mistPuffs[i];
        const span = 1.0 + m.rx * 2.2;
        const pxFrac = (((m.x0 + tSec * m.speed) % span) + span) % span - m.rx * 1.1;
        const px = pxFrac * cw;
        const py = m.yFrac * ch + Math.sin(tSec * 0.24 + i * 1.7) * 4.5;
        const rx = m.rx * cw;
        const ry = m.ry * ch;

        ctx.save();
        ctx.translate(px, py);
        ctx.scale(1.0, ry / Math.max(1, rx));
        const g = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
        if (m.warm) {
          g.addColorStop(0, `rgba(255, 250, 238, ${m.alpha})`);
          g.addColorStop(0.55, `rgba(252, 244, 228, ${m.alpha * 0.52})`);
          g.addColorStop(1, 'rgba(252, 248, 241, 0)');
        } else {
          g.addColorStop(0, `rgba(253, 251, 246, ${m.alpha})`);
          g.addColorStop(0.55, `rgba(248, 246, 238, ${m.alpha * 0.50})`);
          g.addColorStop(1, 'rgba(252, 248, 241, 0)');
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    renderAt(4.2);
    function tick(ts) {
      requestAnimationFrame(tick);
      if (!visible || document.hidden) return;
      if (!startTs) startTs = ts;
      renderAt((ts - startTs) * 0.001 + 4.2);
    }
    requestAnimationFrame(tick);
    return { setVisible(v) { visible = !!v; } };
  }

  // ---- 7. Section 06: Pure Land Waterside Cloister · Breathing Window Lights & Floating Lotus Lanterns ----
  function initCloisterLanterns(canvas, footerEl) {
    if (!canvas || !footerEl || REDUCED_MOTION) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    let cw = 0, ch = 0, dpr = 1, visible = true, startTs = 0;

    // Cloister warm temple windows (sec6-cloister.webp)
    const windows = [
      { x: 0.858, y: 0.590, r: 0.068, phase: 0.0 },
      { x: 0.902, y: 0.590, r: 0.072, phase: 1.5 },
      { x: 0.948, y: 0.590, r: 0.064, phase: 2.9 },
    ];

    // Two floating lotus water-lanterns on the glassy pond
    const lanterns = [
      { x: 0.672, y: 0.760, r: 0.056, phase: 0.6 },
      { x: 0.806, y: 0.855, r: 0.074, phase: 2.2 },
    ];

    let lastT = 1.5;
    function resize() {
      const rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cw = Math.max(1, Math.round(rect.width));
      ch = Math.max(1, Math.round(rect.height));
      const nw = Math.round(cw * dpr);
      const nh = Math.round(ch * dpr);
      if (canvas.width !== nw || canvas.height !== nh) {
        canvas.width = nw;
        canvas.height = nh;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderAt(lastT);
      }
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas);

    function renderAt(tSec) {
      lastT = tSec;
      ctx.clearRect(0, 0, cw, ch);

      // A. Warm breathing golden lantern glow in the cloister windows + shimmering pond water reflection
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < windows.length; i++) {
        const w = windows[i];
        const pulse = 0.58 + 0.42 * Math.sin(tSec * 1.1 + w.phase);
        const px = w.x * cw;
        const py = w.y * ch;
        const rad = w.r * cw * (0.95 + 0.10 * pulse);
        const grad = ctx.createRadialGradient(px, py, 0, px, py, rad);
        grad.addColorStop(0, `rgba(255, 230, 152, ${0.46 * pulse})`);
        grad.addColorStop(0.55, `rgba(255, 194, 98, ${0.22 * pulse})`);
        grad.addColorStop(1, 'rgba(255, 190, 92, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();

        // Shimmering horizontal golden reflection streaks on the water below the veranda
        for (let s = 0; s < 5; s++) {
          const ry = ch * (0.78 + s * 0.042);
          const rx = px + Math.sin(tSec * 1.9 + s * 1.4 + w.phase) * 5.0;
          const rw = (16 - s * 1.8) * (0.75 + 0.25 * pulse);
          ctx.fillStyle = `rgba(255, 224, 148, ${(0.24 - s * 0.035) * pulse})`;
          ctx.beginPath();
          ctx.ellipse(rx, ry, rw, 1.6, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // B. Luminous warm aura + expanding glassy water ripples around the two lotus water-lanterns
      for (let i = 0; i < lanterns.length; i++) {
        const lt = lanterns[i];
        const pulse = 0.56 + 0.44 * Math.sin(tSec * 1.35 + lt.phase);
        const bobY = Math.sin(tSec * 1.1 + lt.phase) * 1.5;
        const lx = lt.x * cw;
        const ly = lt.y * ch + bobY;
        const rad = lt.r * cw * (0.94 + 0.14 * pulse);

        const g = ctx.createRadialGradient(lx, ly - 2, 0, lx, ly - 2, rad);
        g.addColorStop(0, `rgba(255, 238, 178, ${0.52 * pulse})`);
        g.addColorStop(0.50, `rgba(255, 204, 128, ${0.22 * pulse})`);
        g.addColorStop(1, 'rgba(255, 196, 118, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(lx, ly - 2, rad, 0, Math.PI * 2);
        ctx.fill();

        // Two staggered expanding concentric water ripples beneath each floating lotus lantern
        for (let rIdx = 0; rIdx < 2; rIdx++) {
          const rp = ((tSec * 0.22 + lt.phase * 0.2 + rIdx * 0.5) % 1.0);
          const rx = (10 + rp * 38) * (i === 1 ? 1.15 : 0.85);
          const ry = rx * 0.22;
          const rAlpha = Math.sin(rp * Math.PI) * 0.38;
          ctx.strokeStyle = `rgba(255, 244, 212, ${rAlpha})`;
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.ellipse(lx, ly + 8, rx, ry, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    renderAt(1.5);
    function tick(ts) {
      requestAnimationFrame(tick);
      if (!visible || document.hidden) return;
      if (!startTs) startTs = ts;
      renderAt((ts - startTs) * 0.001 + 1.5);
    }
    requestAnimationFrame(tick);
    return { setVisible(v) { visible = !!v; } };
  }

  // ---- Boot All Living Stages + Viewport IntersectionObserver Auto-Pause ----
  function boot() {
    const cacheTag = window.R5_ANIM_VER || '20261213e';
    const heroEl = document.querySelector('.hero-v2de');
    const welcomeEl = document.querySelector('.r5-welcome-band');
    const upcomingEl = document.getElementById('home-upcoming');
    const practiceEl = document.getElementById('home-practice');
    const highlightsEl = document.getElementById('home-highlights');
    const footerEl = document.querySelector('.site-footer');

    const buddhaCanvas = document.querySelector('.r5-buddha-gl');
    const welcomeCanvas = document.querySelector('.r5-welcome-gl');
    const motesCanvas = document.querySelector('.r5-golden-motes');
    const pavilionCanvas = document.querySelector('.r5-pavilion-canvas');
    const treesCanvas = document.querySelector('.r5-trees-canvas');
    const birdsCanvas = document.querySelector('.r5-birds-canvas');
    const footerCanvas = document.querySelector('.r5-footer-canvas');

    const buddhaStage = createWebGLStage(
      buddhaCanvas,
      '../assets/r5-anim/buddha-pot.webp?v=' + cacheTag,
      '../assets/r5-anim/buddha-rig-rgb.png?v=' + cacheTag,
      BUDDHA_FRAG_SRC,
      {
        alpha: true,
        premultiplied: true,
        premultiplyImg: true,
        extraSrc: '../assets/r5-anim/buddha-bloom-atlas.webp?v=' + cacheTag,
        extraUniform: 'u_buds',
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
    const pavilionEngine = initPavilionAtmosphere(pavilionCanvas, upcomingEl);
    const treesEngine = initJewelTreePetals(treesCanvas, practiceEl);
    const birdsEngine = initPureLandCloudMist(birdsCanvas, highlightsEl);
    const footerEngine = initCloisterLanterns(footerCanvas, footerEl);

    const controlled = [
      { el: heroEl, engines: [buddhaStage, heroMotes] },
      { el: welcomeEl, engines: [welcomeStage] },
      { el: upcomingEl, engines: [pavilionEngine] },
      { el: practiceEl, engines: [treesEngine] },
      { el: highlightsEl, engines: [birdsEngine] },
      { el: footerEl, engines: [footerEngine] },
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
