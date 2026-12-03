import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Festive Christmas decor + atmosphere for Nitin's Cozy Agent Loft
//   - Gradient sky dome with night stars, falling snow around the island
//   - Animated snowy window (drifting clouds, snowflakes, frosted corners)
//   - Window sunrays with floating dust motes, warm fairy light halos
//   - Christmas tree, presents, wreaths, stockings, garland, snow on beams
//   - Curtains, arched trim, baseboards, ivy shelf, NC State pennant, polaroids
//   - Floor lamp glow, hot cocoa, gingerbread, snowman, Santa hats, Mochi Zzz
// ---------------------------------------------------------------------------

const MOOD_FX = {
  morning: {
    domeTop: '#8fc8ff', domeMid: '#d8ecff', domeBot: '#fff3e3',
    stars: 0, rays: 0.11, rayColor: '#fff1c9', motes: 0.75, moteColor: '#fff7d6',
    lamp: 0.25, treeLight: 0.35, halo: 0.22, cloudRGB: '255,255,255', cloudAlpha: 0.85, snow: 0.85,
  },
  sunset: {
    domeTop: '#7b6fd0', domeMid: '#f5a7bf', domeBot: '#ffd4a3',
    stars: 0.25, rays: 0.15, rayColor: '#ffb27a', motes: 0.85, moteColor: '#ffd9a8',
    lamp: 1.1, treeLight: 1.0, halo: 0.55, cloudRGB: '255,212,196', cloudAlpha: 0.8, snow: 0.9,
  },
  night: {
    domeTop: '#060a24', domeMid: '#161d4a', domeBot: '#2f2756',
    stars: 0.95, rays: 0.03, rayColor: '#a5b4fc', motes: 0.45, moteColor: '#fde68a',
    lamp: 2.2, treeLight: 2.0, halo: 0.95, cloudRGB: '148,163,184', cloudAlpha: 0, snow: 0.95,
  },
};

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function makeGlowTexture() {
  return canvasTex(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
}

export function makeTartanRugTexture() {
  const tex = canvasTex(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#b8323f';
    ctx.fillRect(0, 0, w, h);
    [
      [0, 70, 'rgba(28,98,66,0.75)'],
      [170, 46, 'rgba(28,98,66,0.6)'],
      [300, 70, 'rgba(28,98,66,0.75)'],
      [430, 28, 'rgba(20,40,60,0.4)'],
    ].forEach(([pos, size, col]) => {
      ctx.fillStyle = col;
      ctx.fillRect(pos, 0, size, h);
      ctx.fillRect(0, pos, w, size);
    });
    ctx.fillStyle = 'rgba(253,224,71,0.75)';
    [118, 250, 392].forEach((p) => {
      ctx.fillRect(p, 0, 4, h);
      ctx.fillRect(0, p, w, 4);
    });
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    [34, 334].forEach((p) => {
      ctx.fillRect(p, 0, 2, h);
      ctx.fillRect(0, p, w, 2);
    });
    // Subtle twill weave
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = 1;
    for (let i = -h; i < w; i += 6) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + h, h);
      ctx.stroke();
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  return tex;
}

export function makeCreamRugTexture() {
  return canvasTex(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#fbf1e1';
    ctx.fillRect(0, 0, w, h);
    // Basket weave
    ctx.strokeStyle = 'rgba(160,120,80,0.09)';
    ctx.lineWidth = 2;
    for (let i = 0; i < w; i += 8) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(w, i);
      ctx.stroke();
    }
    const cx = w / 2;
    const cy = h / 2;
    // Festive rings
    ctx.setLineDash([14, 10]);
    ctx.strokeStyle = 'rgba(200,60,75,0.55)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(cx, cy, 228, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([3, 12]);
    ctx.strokeStyle = 'rgba(30,110,70,0.6)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, 206, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // Center snowflake motif
    function snowflake(x, y, r, col, lw) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      for (let a = 0; a < 6; a++) {
        const ang = (a / 6) * Math.PI * 2;
        const ex = x + Math.cos(ang) * r;
        const ey = y + Math.sin(ang) * r;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        [0.45, 0.72].forEach((f) => {
          const bx = x + Math.cos(ang) * r * f;
          const by = y + Math.sin(ang) * r * f;
          [-0.6, 0.6].forEach((off) => {
            ctx.beginPath();
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.cos(ang + off) * r * 0.24, by + Math.sin(ang + off) * r * 0.24);
            ctx.stroke();
          });
        });
      }
    }
    snowflake(cx, cy, 92, 'rgba(200,60,75,0.5)', 7);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.39;
      snowflake(cx + Math.cos(a) * 150, cy + Math.sin(a) * 150, 18, 'rgba(30,110,70,0.45)', 3);
    }
  });
}

function makeTextTexture(text, { w = 64, h = 64, font = 'bold 44px Fredoka, sans-serif', color = '#a78bfa', stroke = '#ffffff' } = {}) {
  return canvasTex(w, h, (ctx) => {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.strokeStyle = stroke;
    ctx.strokeText(text, w / 2, h / 2 + 2);
    ctx.fillStyle = color;
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
}

function makeSantaHat(r, h) {
  const g = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.6 });
  const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 18), red);
  cone.position.y = h / 2;
  cone.castShadow = true;
  g.add(cone);
  const brim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.98, r * 0.2, 10, 22), white);
  brim.rotation.x = Math.PI / 2;
  g.add(brim);
  const pom = new THREE.Mesh(new THREE.SphereGeometry(r * 0.26, 12, 12), white);
  pom.position.y = h;
  g.add(pom);
  return g;
}

function makeWreath(r = 0.3) {
  const g = new THREE.Group();
  const green = new THREE.MeshStandardMaterial({ color: '#1f7a4c', roughness: 0.8 });
  const darkGreen = new THREE.MeshStandardMaterial({ color: '#166340', roughness: 0.85 });
  const berry = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.35 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.28, 10, 24), green);
  g.add(ring);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(r * 0.2, 8, 6), i % 2 ? darkGreen : green);
    leaf.scale.set(1.3, 0.8, 0.7);
    leaf.position.set(Math.cos(a) * r, Math.sin(a) * r, r * 0.12);
    leaf.rotation.z = a;
    g.add(leaf);
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.3;
    const b = new THREE.Mesh(new THREE.SphereGeometry(r * 0.075, 8, 8), berry);
    b.position.set(Math.cos(a) * r * 1.05, Math.sin(a) * r * 1.05, r * 0.28);
    g.add(b);
  }
  // Red bow at the bottom
  const bowMat = new THREE.MeshStandardMaterial({ color: '#e11d48', roughness: 0.45 });
  [-1, 1].forEach((side) => {
    const loop = new THREE.Mesh(new THREE.SphereGeometry(r * 0.2, 10, 8), bowMat);
    loop.scale.set(1.3, 0.75, 0.5);
    loop.position.set(side * r * 0.22, -r * 0.98, r * 0.3);
    g.add(loop);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(r * 0.1, r * 0.45, r * 0.04), bowMat);
    tail.position.set(side * r * 0.12, -r * 1.25, r * 0.3);
    tail.rotation.z = side * 0.3;
    g.add(tail);
  });
  const knot = new THREE.Mesh(new THREE.SphereGeometry(r * 0.1, 8, 8), bowMat);
  knot.position.set(0, -r * 0.98, r * 0.36);
  g.add(knot);
  return g;
}

function makePresent(size, boxCol, ribbonCol) {
  const g = new THREE.Group();
  const h = size * 0.82;
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(size, h, size),
    new THREE.MeshStandardMaterial({ color: boxCol, roughness: 0.55 }),
  );
  box.position.y = h / 2;
  box.castShadow = true;
  box.receiveShadow = true;
  g.add(box);
  const ribMat = new THREE.MeshStandardMaterial({ color: ribbonCol, roughness: 0.35, metalness: 0.15 });
  const r1 = new THREE.Mesh(new THREE.BoxGeometry(size * 1.02, h * 1.02, size * 0.17), ribMat);
  r1.position.y = h / 2;
  g.add(r1);
  const r2 = new THREE.Mesh(new THREE.BoxGeometry(size * 0.17, h * 1.02, size * 1.02), ribMat);
  r2.position.y = h / 2;
  g.add(r2);
  [-1, 1].forEach((side) => {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(size * 0.13, size * 0.045, 8, 14), ribMat);
    loop.position.set(side * size * 0.12, h + size * 0.1, 0);
    loop.rotation.set(0, Math.PI / 2, side * 0.6);
    g.add(loop);
  });
  return g;
}

function makeCandyCane(scale = 1) {
  const stripeTex = canvasTex(64, 16, (ctx) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 64, 16);
    ctx.fillStyle = '#dc2626';
    for (let x = -16; x < 64; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 16);
      ctx.lineTo(x + 8, 16);
      ctx.lineTo(x + 16, 0);
      ctx.lineTo(x + 8, 0);
      ctx.fill();
    }
  });
  stripeTex.wrapS = THREE.RepeatWrapping;
  stripeTex.repeat.set(6, 1);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.2, 0),
    new THREE.Vector3(0.015, 0.26, 0),
    new THREE.Vector3(0.055, 0.285, 0),
    new THREE.Vector3(0.095, 0.265, 0),
    new THREE.Vector3(0.105, 0.225, 0),
  ]);
  const mesh = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 40, 0.012, 8, false),
    new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.3 }),
  );
  mesh.scale.setScalar(scale);
  return mesh;
}

function makeStocking(color, letter) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
  const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95 });
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.3, 0.06), mat);
  leg.position.y = -0.2;
  g.add(leg);
  const foot = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.12, 6, 10), mat);
  foot.rotation.z = Math.PI / 2;
  foot.position.set(0.05, -0.36, 0);
  g.add(foot);
  const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.08, 0.075), white);
  cuff.position.y = -0.04;
  g.add(cuff);
  const label = new THREE.Mesh(
    new THREE.PlaneGeometry(0.11, 0.065),
    new THREE.MeshBasicMaterial({
      map: makeTextTexture(letter, { w: 64, h: 40, font: 'bold 30px Fredoka, sans-serif', color: '#dc2626', stroke: '#ffffff' }),
      transparent: true,
    }),
  );
  label.position.set(0, -0.04, 0.039);
  g.add(label);
  return g;
}

export function createFestiveDecor({ scene, loft, lauren, mochi, fairyBulbs = [], markClickable, trimMat, skyPlaneMat }) {
  const glowTex = makeGlowTexture();
  let fx = MOOD_FX.morning;
  let treeLightMode = 0;
  let starSpin = 0;

  // ---------------- 1. Gradient Sky Dome + Night Stars ----------------
  const domeUniforms = {
    uTop: { value: new THREE.Color(fx.domeTop) },
    uMid: { value: new THREE.Color(fx.domeMid) },
    uBot: { value: new THREE.Color(fx.domeBot) },
  };
  const domeTargets = {
    top: new THREE.Color(fx.domeTop),
    mid: new THREE.Color(fx.domeMid),
    bot: new THREE.Color(fx.domeBot),
  };
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(70, 32, 20),
    new THREE.ShaderMaterial({
      uniforms: domeUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uBot;
        varying vec3 vDir;
        void main() {
          float h = vDir.y;
          vec3 col = h > 0.0
            ? mix(uMid, uTop, smoothstep(0.0, 0.7, h))
            : mix(uMid, uBot, smoothstep(0.0, 0.55, -h));
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  dome.renderOrder = -10;
  scene.add(dome);

  const starCount = 260;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const u = Math.random() * Math.PI * 2;
    const v = 0.08 + Math.random() * 0.9;
    const r = 64;
    starPos[i * 3] = Math.cos(u) * Math.sqrt(1 - v * v) * r;
    starPos[i * 3 + 1] = v * r;
    starPos[i * 3 + 2] = Math.sin(u) * Math.sqrt(1 - v * v) * r;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    size: 0.9,
    map: glowTex,
    color: '#fff7d6',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
  });
  const stars = new THREE.Points(starGeo, starMat);
  scene.add(stars);

  // ---------------- 2. Gentle Snowfall Around the Floating Loft ----------------
  const snowCount = 650;
  const snowPos = new Float32Array(snowCount * 3);
  const snowSpeed = new Float32Array(snowCount);
  const snowPhase = new Float32Array(snowCount);
  function respawnFlake(i, randomY) {
    let x;
    let z;
    do {
      x = (Math.random() - 0.5) * 32;
      z = (Math.random() - 0.5) * 32;
    } while (Math.abs(x) < 5.3 && Math.abs(z) < 5.3);
    snowPos[i * 3] = x;
    snowPos[i * 3 + 1] = randomY ? -8 + Math.random() * 22 : 14;
    snowPos[i * 3 + 2] = z;
    snowSpeed[i] = 0.45 + Math.random() * 0.6;
    snowPhase[i] = Math.random() * Math.PI * 2;
  }
  for (let i = 0; i < snowCount; i++) respawnFlake(i, true);
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snowMat = new THREE.PointsMaterial({
    size: 0.17,
    map: glowTex,
    color: '#ffffff',
    transparent: true,
    opacity: fx.snow,
    depthWrite: false,
  });
  const snow = new THREE.Points(snowGeo, snowMat);
  scene.add(snow);

  // Snow drifts resting on top of the wall beams
  const snowCapMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95 });
  const capBack = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 9.1, 6, 14), snowCapMat);
  capBack.rotation.z = Math.PI / 2;
  capBack.scale.set(0.5, 1, 1.25);
  capBack.position.set(0, 4.6, -4.52);
  loft.add(capBack);
  const capLeft = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 9.1, 6, 14), snowCapMat);
  capLeft.rotation.x = Math.PI / 2;
  capLeft.scale.set(1.25, 1, 0.5);
  capLeft.position.set(-4.52, 4.6, 0);
  loft.add(capLeft);

  // ---------------- 3. Animated Snowy Window (Weather) ----------------
  const winCanvas = document.createElement('canvas');
  winCanvas.width = 256;
  winCanvas.height = 192;
  const winCtx = winCanvas.getContext('2d');
  const winTex = new THREE.CanvasTexture(winCanvas);
  winTex.colorSpace = THREE.SRGBColorSpace;
  const winFlakes = Array.from({ length: 70 }, () => ({
    x: Math.random() * 256,
    y: Math.random() * 192,
    r: 0.8 + Math.random() * 2.2,
    s: 10 + Math.random() * 22,
    ph: Math.random() * 6.28,
  }));
  const winClouds = [
    { x: 20, y: 38, s: 1.0 },
    { x: 150, y: 70, s: 0.8 },
    { x: 250, y: 26, s: 1.15 },
  ];
  const winOverlay = new THREE.Mesh(
    new THREE.PlaneGeometry(2.8, 2.1),
    new THREE.MeshBasicMaterial({ map: winTex, transparent: true, depthWrite: false }),
  );
  winOverlay.rotation.y = Math.PI / 2;
  winOverlay.position.set(-4.333, 2.55, -0.3);
  loft.add(winOverlay);
  let winFrame = 0;

  function drawWindowOverlay(t, dt) {
    winCtx.clearRect(0, 0, 256, 192);
    if (fx.cloudAlpha > 0) {
      winCtx.fillStyle = `rgba(${fx.cloudRGB},${fx.cloudAlpha})`;
      winClouds.forEach((c) => {
        c.x += dt * 5 * c.s;
        if (c.x > 300) c.x = -70;
        [[0, 0, 16], [15, -6, 20], [32, 0, 15], [15, 5, 15]].forEach(([dx, dy, r]) => {
          winCtx.beginPath();
          winCtx.arc(c.x + dx * c.s, c.y + dy * c.s, r * c.s, 0, Math.PI * 2);
          winCtx.fill();
        });
      });
    }
    winCtx.fillStyle = 'rgba(255,255,255,0.92)';
    winFlakes.forEach((f) => {
      f.y += f.s * dt;
      f.x += Math.sin(t * 1.2 + f.ph) * 8 * dt;
      if (f.y > 194) {
        f.y = -4;
        f.x = Math.random() * 256;
      }
      winCtx.beginPath();
      winCtx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      winCtx.fill();
    });
    [[0, 0], [256, 0], [0, 192], [256, 192]].forEach(([cx, cy]) => {
      const g = winCtx.createRadialGradient(cx, cy, 0, cx, cy, 56);
      g.addColorStop(0, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      winCtx.fillStyle = g;
      winCtx.fillRect(0, 0, 256, 192);
    });
    winTex.needsUpdate = true;
  }

  // ---------------- 4. Window Casing, Arched Transom & Linen Curtains ----------------
  const casingMat = trimMat || new THREE.MeshStandardMaterial({ color: '#d4a97d', roughness: 0.6 });
  const casingTop = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 3.02), casingMat);
  casingTop.position.set(-4.3, 3.66, -0.3);
  loft.add(casingTop);
  [-1.76, 1.16].forEach((z) => {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.24, 0.12), casingMat);
    side.position.set(-4.3, 2.55, z);
    loft.add(side);
  });
  if (skyPlaneMat) {
    const transom = new THREE.Mesh(new THREE.CircleGeometry(1.4, 32, 0, Math.PI), skyPlaneMat);
    transom.rotation.y = Math.PI / 2;
    transom.scale.set(1, 0.3, 1);
    transom.position.set(-4.34, 3.72, -0.3);
    loft.add(transom);
  }
  const archTrim = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.05, 8, 36, Math.PI), casingMat);
  archTrim.rotation.y = Math.PI / 2;
  archTrim.scale.set(1, 0.3, 1);
  archTrim.position.set(-4.3, 3.7, -0.3);
  loft.add(archTrim);

  const rod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.022, 0.022, 3.9, 10),
    new THREE.MeshStandardMaterial({ color: '#c08b4a', metalness: 0.55, roughness: 0.3 }),
  );
  rod.rotation.x = Math.PI / 2;
  rod.position.set(-4.2, 3.84, -0.3);
  loft.add(rod);

  const curtainMat = new THREE.MeshStandardMaterial({ color: '#fdf3e3', roughness: 0.92, side: THREE.DoubleSide });
  const tieMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.5 });
  const curtainPivots = [];
  [-1.95, 1.35].forEach((z, idx) => {
    const geo = new THREE.PlaneGeometry(0.62, 2.6, 16, 6);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const gather = 1 - Math.max(0, Math.min(1, (0.65 - Math.abs(y + 0.35)) / 0.65)) * 0.35;
      pos.setX(i, x * gather);
      pos.setZ(i, Math.sin((x + 0.31) * Math.PI * 7) * 0.035);
    }
    geo.translate(0, -1.3, 0);
    geo.computeVertexNormals();
    const pivot = new THREE.Group();
    pivot.position.set(-4.18, 3.82, z);
    const curtain = new THREE.Mesh(geo, curtainMat);
    curtain.rotation.y = Math.PI / 2;
    curtain.castShadow = true;
    pivot.add(curtain);
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.025, 8, 18), tieMat);
    tie.rotation.x = Math.PI / 2;
    tie.scale.set(1, 0.45, 1);
    tie.position.set(0, -1.72, 0);
    pivot.add(tie);
    pivot.userData = { phase: idx * 1.7 };
    loft.add(pivot);
    curtainPivots.push(pivot);
  });

  // Window wreath hung right on the mullion cross
  const windowWreath = makeWreath(0.3);
  windowWreath.rotation.y = Math.PI / 2;
  windowWreath.position.set(-4.24, 2.68, -0.3);
  loft.add(windowWreath);

  // ---------------- 5. Sunrays + Floating Dust Motes ----------------
  const A = [
    new THREE.Vector3(-4.3, 3.5, -1.55),
    new THREE.Vector3(-4.3, 3.5, 0.95),
    new THREE.Vector3(-4.3, 1.6, 0.95),
    new THREE.Vector3(-4.3, 1.6, -1.55),
  ];
  const B = [
    new THREE.Vector3(-0.1, 0.05, -0.6),
    new THREE.Vector3(-0.1, 0.05, 1.0),
    new THREE.Vector3(-2.2, 0.05, 1.0),
    new THREE.Vector3(-2.2, 0.05, -0.6),
  ];
  const rayVerts = [];
  const rayAlpha = [];
  [[0, 1], [3, 2], [0, 3], [1, 2]].forEach(([i, j]) => {
    [A[i], A[j], B[j], A[i], B[j], B[i]].forEach((v, k) => {
      rayVerts.push(v.x, v.y, v.z);
      rayAlpha.push(k === 2 || k === 4 || k === 5 ? 0.02 : 1.0);
    });
  });
  const rayGeo = new THREE.BufferGeometry();
  rayGeo.setAttribute('position', new THREE.Float32BufferAttribute(rayVerts, 3));
  rayGeo.setAttribute('aAlpha', new THREE.Float32BufferAttribute(rayAlpha, 1));
  const rayUniforms = { uColor: { value: new THREE.Color(fx.rayColor) }, uOpacity: { value: fx.rays } };
  const rays = new THREE.Mesh(
    rayGeo,
    new THREE.ShaderMaterial({
      uniforms: rayUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute float aAlpha;
        varying float vA;
        void main() {
          vA = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vA;
        void main() {
          gl_FragColor = vec4(uColor, vA * uOpacity);
          #include <colorspace_fragment>
        }
      `,
    }),
  );
  loft.add(rays);

  const moteCount = 80;
  const moteBase = [];
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const s = 0.12 + Math.random() * 0.8;
    const u = Math.random();
    const v = Math.random();
    const top = new THREE.Vector3().lerpVectors(
      new THREE.Vector3().lerpVectors(A[0], A[1], u),
      new THREE.Vector3().lerpVectors(A[3], A[2], u),
      v,
    );
    const bot = new THREE.Vector3().lerpVectors(
      new THREE.Vector3().lerpVectors(B[0], B[1], u),
      new THREE.Vector3().lerpVectors(B[3], B[2], u),
      v,
    );
    const p = new THREE.Vector3().lerpVectors(top, bot, s);
    moteBase.push({ p, ph: Math.random() * Math.PI * 2 });
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    size: 0.06,
    map: glowTex,
    color: fx.moteColor,
    transparent: true,
    opacity: fx.motes,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  loft.add(motes);

  // ---------------- 6. Warm Halos on Fairy Lights ----------------
  const haloSprites = [];
  fairyBulbs.forEach((bulb) => {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: bulb.material.color.clone(),
        transparent: true,
        opacity: fx.halo,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    sp.scale.setScalar(0.42);
    bulb.add(sp);
    haloSprites.push({ sp, phase: bulb.userData.phase || 0 });
  });

  // ---------------- 7. Pine Garland Along Both Beams ----------------
  const garlandPts = [];
  for (let i = 0; i <= 66; i++) {
    const tn = i / 66;
    const sag = Math.abs(Math.sin(tn * Math.PI * 2)) * 0.12;
    garlandPts.push(new THREE.Vector3(-4.2 + tn * 8.5, 4.3 - sag, -4.27));
    garlandPts.push(new THREE.Vector3(-4.27, 4.3 - sag, -4.2 + tn * 8.5));
  }
  const garland = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.085, 8, 6),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 }),
    garlandPts.length * 2,
  );
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  let gi = 0;
  garlandPts.forEach((p) => {
    for (let k = 0; k < 2; k++) {
      dummy.position.set(
        p.x + (Math.random() - 0.5) * 0.06,
        p.y + (Math.random() - 0.5) * 0.06 - k * 0.05,
        p.z + (Math.random() - 0.5) * 0.06,
      );
      dummy.scale.setScalar(0.8 + Math.random() * 0.45);
      dummy.updateMatrix();
      garland.setMatrixAt(gi, dummy.matrix);
      tmpColor.set(Math.random() > 0.5 ? '#2f7d4a' : '#22663c');
      garland.setColorAt(gi, tmpColor);
      gi++;
    }
  });
  garland.instanceMatrix.needsUpdate = true;
  loft.add(garland);

  const bowMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.45 });
  [-3.2, -1.1, 1.0, 3.1].forEach((v) => {
    [
      [v, 4.3, -4.2, 0],
      [-4.2, 4.3, v, Math.PI / 2],
    ].forEach(([x, y, z, ry]) => {
      const bow = new THREE.Group();
      [-1, 1].forEach((side) => {
        const loop = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), bowMat);
        loop.scale.set(1.4, 0.8, 0.5);
        loop.position.set(side * 0.07, 0, 0);
        bow.add(loop);
        const tail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.012), bowMat);
        tail.position.set(side * 0.04, -0.09, 0);
        tail.rotation.z = side * 0.3;
        bow.add(tail);
      });
      bow.position.set(x, y, z);
      bow.rotation.y = ry;
      loft.add(bow);
    });
  });

  // ---------------- 8. Christmas Tree (front-left corner) ----------------
  const treeGroup = new THREE.Group();
  treeGroup.position.set(-3.55, 0, 3.6);
  loft.add(treeGroup);

  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.26, 0.36, 18),
    new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.55 }),
  );
  pot.position.y = 0.18;
  pot.castShadow = true;
  treeGroup.add(pot);
  const potRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.31, 0.03, 8, 22),
    new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.5, roughness: 0.3 }),
  );
  potRim.rotation.x = Math.PI / 2;
  potRim.position.y = 0.36;
  treeGroup.add(potRim);
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.1, 0.2, 10),
    new THREE.MeshStandardMaterial({ color: '#7c4a2a', roughness: 0.8 }),
  );
  trunk.position.y = 0.44;
  treeGroup.add(trunk);

  const tiers = [
    { r: 0.72, h: 1.0, y: 0.45, col: '#1f7a4c' },
    { r: 0.56, h: 0.85, y: 1.0, col: '#23875a' },
    { r: 0.4, h: 0.75, y: 1.52, col: '#2a9466' },
  ];
  tiers.forEach((tr) => {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(tr.r, tr.h, 12),
      new THREE.MeshStandardMaterial({ color: tr.col, roughness: 0.75, flatShading: true }),
    );
    cone.position.y = tr.y + tr.h / 2;
    cone.castShadow = true;
    treeGroup.add(cone);
  });

  function surfacePoint(tierIdx, f, ang, push = 0.03) {
    const tr = tiers[tierIdx];
    const r = tr.r * (1 - f) + push;
    return new THREE.Vector3(Math.cos(ang) * r, tr.y + f * tr.h, Math.sin(ang) * r);
  }

  // Ornaments
  const ornPalette = ['#ef4444', '#facc15', '#e5e7eb', '#3b82f6', '#f472b6', '#a855f7'];
  const ornCount = 28;
  const ornaments = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.055, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#ffffff', metalness: 0.45, roughness: 0.25 }),
    ornCount,
  );
  for (let i = 0; i < ornCount; i++) {
    const tierIdx = i % 3;
    const p = surfacePoint(tierIdx, 0.12 + Math.random() * 0.62, Math.random() * Math.PI * 2, 0.035);
    dummy.position.copy(p);
    dummy.scale.setScalar(0.8 + Math.random() * 0.5);
    dummy.updateMatrix();
    ornaments.setMatrixAt(i, dummy.matrix);
    ornaments.setColorAt(i, tmpColor.set(ornPalette[i % ornPalette.length]));
  }
  ornaments.instanceMatrix.needsUpdate = true;
  ornaments.castShadow = true;
  treeGroup.add(ornaments);

  // Gold bead garland spiral
  function envelope(y) {
    let r = 0.05;
    tiers.forEach((tr) => {
      if (y >= tr.y && y <= tr.y + tr.h) r = Math.max(r, tr.r * (1 - (y - tr.y) / tr.h));
    });
    return r;
  }
  const beadCount = 120;
  const beads = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.02, 6, 6),
    new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.7, roughness: 0.25, emissive: '#b45309', emissiveIntensity: 0.25 }),
    beadCount,
  );
  for (let i = 0; i < beadCount; i++) {
    const s = i / beadCount;
    const y = 0.55 + s * 1.6;
    const ang = s * Math.PI * 2 * 3.5;
    const r = envelope(y) + 0.02;
    dummy.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    beads.setMatrixAt(i, dummy.matrix);
  }
  beads.instanceMatrix.needsUpdate = true;
  treeGroup.add(beads);

  // Twinkling tree lights
  const lightPalette = ['#ef4444', '#facc15', '#22c55e', '#3b82f6', '#f472b6', '#fde68a'];
  const treeLightCount = 40;
  const treeLights = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.03, 8, 8),
    new THREE.MeshBasicMaterial({ color: '#ffffff' }),
    treeLightCount,
  );
  for (let i = 0; i < treeLightCount; i++) {
    const s = i / treeLightCount;
    const y = 0.6 + s * 1.55;
    const ang = s * Math.PI * 2 * 4.2 + 1.3;
    const r = envelope(y) + 0.025;
    dummy.position.set(Math.cos(ang) * r, y, Math.sin(ang) * r);
    dummy.updateMatrix();
    treeLights.setMatrixAt(i, dummy.matrix);
    treeLights.setColorAt(i, tmpColor.set(lightPalette[i % lightPalette.length]));
  }
  treeLights.instanceMatrix.needsUpdate = true;
  treeGroup.add(treeLights);

  // Gold star topper
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 0.17 : 0.075;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    if (i === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  starShape.closePath();
  const starGeoTop = new THREE.ExtrudeGeometry(starShape, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2 });
  starGeoTop.center();
  const topStar = new THREE.Mesh(
    starGeoTop,
    new THREE.MeshStandardMaterial({ color: '#facc15', emissive: '#f59e0b', emissiveIntensity: 0.8, metalness: 0.4, roughness: 0.3 }),
  );
  topStar.position.y = 2.42;
  treeGroup.add(topStar);
  const starGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: '#fde68a', transparent: true, opacity: 0.6, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  starGlow.scale.setScalar(0.9);
  starGlow.position.y = 2.42;
  treeGroup.add(starGlow);

  const treeLight = new THREE.PointLight('#ffd59a', fx.treeLight, 3.6, 1.6);
  treeLight.position.set(0.25, 1.2, -0.25);
  treeGroup.add(treeLight);

  // Presents under the tree
  const presents = [
    [-2.72, 4.08, 0.34, '#dc2626', '#fde047', 0.3],
    [-3.12, 4.36, 0.26, '#16a34a', '#ffffff', -0.4],
    [-4.02, 2.86, 0.3, '#2563eb', '#fca5a5', 0.2],
    [-3.95, 4.25, 0.22, '#f9a8d4', '#dc2626', 0.7],
  ].map(([x, z, size, box, rib, ry]) => {
    const p = makePresent(size, box, rib);
    p.position.set(x, 0, z);
    p.rotation.y = ry;
    loft.add(p);
    return p;
  });

  // Candy canes hanging on the tree
  [[0, 0.35, 0.5], [1, 0.3, 2.6], [2, 0.25, 4.4]].forEach(([tierIdx, f, ang]) => {
    const cane = makeCandyCane(0.8);
    const p = surfacePoint(tierIdx, f, ang, 0.04);
    cane.position.copy(p).add(new THREE.Vector3(0, -0.18, 0));
    cane.rotation.y = -ang;
    treeGroup.add(cane);
  });

  if (markClickable) {
    markClickable(treeGroup, 'tree');
    presents.forEach((p) => markClickable(p, 'tree'));
  }

  // ---------------- 9. Wreath, Stockings Mantel & Wall Details ----------------
  const backWreath = makeWreath(0.32);
  backWreath.position.set(-3.45, 2.95, -4.3);
  loft.add(backWreath);

  const mantel = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 0.2), casingMat);
  mantel.position.set(0.42, 2.36, -4.27);
  mantel.castShadow = true;
  loft.add(mantel);
  for (let i = 0; i < 14; i++) {
    const leaf = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 8, 6),
      new THREE.MeshStandardMaterial({ color: i % 2 ? '#2f7d4a' : '#22663c', roughness: 0.85 }),
    );
    leaf.scale.set(1.3, 0.75, 1);
    leaf.position.set(-0.3 + i * 0.11, 2.41, -4.22 + (i % 2) * 0.03);
    loft.add(leaf);
  }
  [[-0.06, '#dc2626', 'N'], [0.42, '#16a34a', 'L'], [0.9, '#ec4899', 'M']].forEach(([x, col, letter], idx) => {
    const st = makeStocking(col, letter);
    st.position.set(x, 2.32, -4.22);
    st.rotation.z = (idx - 1) * 0.04;
    loft.add(st);
  });

  // Little red candles on the mantel ends
  const candleFlames = [];
  [-0.27, 1.11].forEach((x) => {
    const candle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.14, 10),
      new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.6 }),
    );
    candle.position.set(x, 2.46, -4.24);
    loft.add(candle);
    const flame = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTex, color: '#fdba74', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    flame.position.set(x, 2.57, -4.24);
    flame.scale.set(0.09, 0.14, 1);
    loft.add(flame);
    candleFlames.push(flame);
  });

  // NC State Wolfpack pennant above Lauren's corkboard
  const pennantTex = canvasTex(256, 96, (ctx) => {
    ctx.fillStyle = '#cc0000';
    ctx.beginPath();
    ctx.moveTo(14, 6);
    ctx.lineTo(250, 48);
    ctx.lineTo(14, 90);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(14, 6, 10, 84);
    ctx.font = 'bold 26px Fredoka, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('NC STATE', 36, 50);
  });
  const pennant = new THREE.Mesh(
    new THREE.PlaneGeometry(1.15, 0.43),
    new THREE.MeshBasicMaterial({ map: pennantTex, transparent: true }),
  );
  pennant.position.set(-1.6, 3.78, -4.31);
  pennant.rotation.z = -0.04;
  loft.add(pennant);
  const pennantStick = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.5, 8), casingMat);
  pennantStick.position.set(-2.17, 3.78, -4.3);
  loft.add(pennantStick);

  // Polaroids + index card pinned on the corkboard
  const pinMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.35 });
  function makePolaroid(painter) {
    const g = new THREE.Group();
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.3, 0.012),
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 }),
    );
    g.add(frame);
    const photo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.22, 0.2),
      new THREE.MeshBasicMaterial({ map: canvasTex(88, 80, painter) }),
    );
    photo.position.set(0, 0.03, 0.007);
    g.add(photo);
    const pin = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8), pinMat);
    pin.position.set(0, 0.13, 0.02);
    g.add(pin);
    return g;
  }
  const pol1 = makePolaroid((ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 80);
    g.addColorStop(0, '#93c5fd');
    g.addColorStop(1, '#e0f2fe');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 88, 80);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, 80);
    ctx.lineTo(30, 38);
    ctx.lineTo(55, 80);
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(35, 80);
    ctx.lineTo(64, 30);
    ctx.lineTo(88, 70);
    ctx.lineTo(88, 80);
    ctx.fill();
  });
  pol1.position.set(-0.76, 2.98, -4.28);
  pol1.rotation.z = 0.08;
  loft.add(pol1);
  const pol2 = makePolaroid((ctx) => {
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(0, 0, 88, 80);
    ctx.fillStyle = '#f472b6';
    ctx.beginPath();
    ctx.moveTo(44, 66);
    ctx.bezierCurveTo(10, 44, 18, 14, 44, 30);
    ctx.bezierCurveTo(70, 14, 78, 44, 44, 66);
    ctx.fill();
  });
  pol2.position.set(-0.98, 2.42, -4.28);
  pol2.rotation.z = -0.1;
  loft.add(pol2);
  const indexCard = new THREE.Mesh(
    new THREE.PlaneGeometry(0.3, 0.18),
    new THREE.MeshBasicMaterial({
      map: canvasTex(120, 72, (ctx) => {
        ctx.fillStyle = '#fffbeb';
        ctx.fillRect(0, 0, 120, 72);
        ctx.fillStyle = '#fca5a5';
        ctx.fillRect(0, 14, 120, 2);
        ctx.fillStyle = '#bfdbfe';
        [28, 40, 52, 64].forEach((y) => ctx.fillRect(0, y, 120, 1.5));
        ctx.fillStyle = '#475569';
        ctx.font = 'bold 11px Nunito, sans-serif';
        ctx.fillText('Apply • Follow up', 8, 11);
      }),
    }),
  );
  indexCard.position.set(-1.32, 2.28, -4.285);
  indexCard.rotation.z = 0.05;
  loft.add(indexCard);

  // ---------------- 10. Baseboards + Chair Rail ----------------
  const baseMat = new THREE.MeshStandardMaterial({ color: '#c99a6b', roughness: 0.6 });
  const bbBack = new THREE.Mesh(new THREE.BoxGeometry(9.1, 0.16, 0.06), baseMat);
  bbBack.position.set(0, 0.08, -4.31);
  loft.add(bbBack);
  const bbLeft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 9.1), baseMat);
  bbLeft.position.set(-4.31, 0.08, 0);
  loft.add(bbLeft);
  const railBack = new THREE.Mesh(new THREE.BoxGeometry(9.15, 0.06, 0.08), baseMat);
  railBack.position.set(0, 1.31, -4.31);
  loft.add(railBack);
  const railLeft = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 9.15), baseMat);
  railLeft.position.set(-4.31, 1.31, 0);
  loft.add(railLeft);

  // ---------------- 11. Floating Ivy Shelf (left wall, above Desk #2) ----------------
  const ivyShelf = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, 1.1), casingMat);
  ivyShelf.position.set(-4.24, 1.84, 2.35);
  ivyShelf.castShadow = true;
  loft.add(ivyShelf);
  const ivyPot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.065, 0.12, 12),
    new THREE.MeshStandardMaterial({ color: '#f5f5f4', roughness: 0.5 }),
  );
  ivyPot.position.set(-4.22, 1.925, 2.05);
  loft.add(ivyPot);
  const ivyLeafCount = 3 * 9 + 6;
  const ivy = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.035, 8, 6),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 }),
    ivyLeafCount,
  );
  let li = 0;
  [1.96, 2.06, 2.16].forEach((z, strand) => {
    for (let k = 0; k < 9; k++) {
      const drop = k * 0.075 + strand * 0.02;
      dummy.position.set(-4.14 + Math.sin(k * 0.9 + strand) * 0.025, 1.86 - drop, z + Math.sin(k * 1.3 + strand) * 0.03);
      dummy.scale.set(1.2, 0.6, 1);
      dummy.rotation.set(0, 0, k * 0.4);
      dummy.updateMatrix();
      ivy.setMatrixAt(li, dummy.matrix);
      ivy.setColorAt(li, tmpColor.set(k % 2 ? '#4caf7d' : '#3f9a6b'));
      li++;
    }
  });
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    dummy.position.set(-4.22 + Math.cos(a) * 0.07, 2.0, 2.05 + Math.sin(a) * 0.07);
    dummy.scale.set(1.1, 0.7, 1.1);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    ivy.setMatrixAt(li, dummy.matrix);
    ivy.setColorAt(li, tmpColor.set('#4caf7d'));
    li++;
  }
  ivy.instanceMatrix.needsUpdate = true;
  loft.add(ivy);
  const shelfOrn = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#dc2626', metalness: 0.45, roughness: 0.25 }),
  );
  shelfOrn.position.set(-4.22, 1.925, 2.6);
  loft.add(shelfOrn);
  const shelfGift = makePresent(0.13, '#facc15', '#16a34a');
  shelfGift.position.set(-4.22, 1.865, 2.78);
  loft.add(shelfGift);

  // ---------------- 12. Woven Rug Fringe ----------------
  const fringeCount = 64;
  const fringe = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.035, 0.012, 0.14),
    new THREE.MeshStandardMaterial({ color: '#f5e6cc', roughness: 0.95 }),
    fringeCount,
  );
  const RA = 2.81;
  const RB = 2.03;
  for (let i = 0; i < fringeCount; i++) {
    const a = (i / fringeCount) * Math.PI * 2;
    let nx = Math.cos(a) / RA;
    let nz = Math.sin(a) / RB;
    const nl = Math.hypot(nx, nz);
    nx /= nl;
    nz /= nl;
    dummy.position.set(0.3 + Math.cos(a) * RA + nx * 0.06, 0.026, 0.7 + Math.sin(a) * RB + nz * 0.06);
    dummy.rotation.set(0, Math.atan2(nx, nz), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    fringe.setMatrixAt(i, dummy.matrix);
  }
  fringe.instanceMatrix.needsUpdate = true;
  fringe.receiveShadow = true;
  loft.add(fringe);

  // ---------------- 13. Cozy Floor Lamp (lounge corner) ----------------
  const lampGroup = new THREE.Group();
  lampGroup.position.set(4.15, 0, 2.25);
  const lampBaseMat = new THREE.MeshStandardMaterial({ color: '#c08b4a', metalness: 0.5, roughness: 0.35 });
  const fBase = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.05, 18), lampBaseMat);
  fBase.position.y = 0.025;
  lampGroup.add(fBase);
  const fPole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.65, 10), lampBaseMat);
  fPole.position.y = 0.85;
  lampGroup.add(fPole);
  const fShadeMat = new THREE.MeshStandardMaterial({
    color: '#fff1d6',
    emissive: '#ffcf87',
    emissiveIntensity: 0.4,
    roughness: 0.8,
    side: THREE.DoubleSide,
  });
  const fShade = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.27, 0.32, 18, 1, true), fShadeMat);
  fShade.position.y = 1.78;
  lampGroup.add(fShade);
  const floorLampLight = new THREE.PointLight('#ffcf87', fx.lamp, 6, 1.5);
  floorLampLight.position.y = 1.62;
  lampGroup.add(floorLampLight);
  const lampGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: '#ffd9a0', transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  lampGlow.scale.setScalar(1.1);
  lampGlow.position.y = 1.7;
  lampGroup.add(lampGlow);
  loft.add(lampGroup);

  // ---------------- 14. Holiday Treats & Figurines ----------------
  // Hot cocoa with marshmallows + candy cane on Lauren's desk
  const cocoa = new THREE.Group();
  cocoa.position.set(-1.6, 0.98, -2.1);
  const mugMat = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.4 });
  const mugBody = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.05, 0.11, 16), mugMat);
  mugBody.position.y = 0.055;
  cocoa.add(mugBody);
  const mugBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.059, 0.059, 0.022, 16),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 }),
  );
  mugBand.position.y = 0.06;
  cocoa.add(mugBand);
  const cocoaTop = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 0.01, 14),
    new THREE.MeshStandardMaterial({ color: '#6b3a1f', roughness: 0.4 }),
  );
  cocoaTop.position.y = 0.1;
  cocoa.add(cocoaTop);
  [[0.015, 0.012], [-0.02, -0.008], [0.004, -0.024]].forEach(([mx, mz]) => {
    const mm = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, 0.02, 0.02),
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }),
    );
    mm.position.set(mx, 0.112, mz);
    mm.rotation.y = mx * 30;
    cocoa.add(mm);
  });
  const deskCane = makeCandyCane(0.75);
  deskCane.position.set(0.02, 0.03, 0.02);
  deskCane.rotation.z = -0.25;
  cocoa.add(deskCane);
  loft.add(cocoa);

  // Gingerbread friends on the espresso counter
  const gingerMat = new THREE.MeshStandardMaterial({ color: '#b45f2a', roughness: 0.7 });
  const icingMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5 });
  [[3.62, 0.74, 0.4], [3.3, 0.8, -0.5]].forEach(([x, z, ry]) => {
    const gb = new THREE.Group();
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.012, 14), gingerMat);
    head.position.set(0, 0, -0.06);
    gb.add(head);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.012, 14), gingerMat);
    body.scale.set(1, 1, 1.2);
    gb.add(body);
    [[-0.045, -0.01, 1], [0.045, -0.01, -1]].forEach(([ax, az, s]) => {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.03, 4, 6), gingerMat);
      arm.rotation.set(Math.PI / 2, 0, s * 0.9);
      arm.position.set(ax, 0, az);
      gb.add(arm);
    });
    [[-0.02, 0.055], [0.02, 0.055]].forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.03, 4, 6), gingerMat);
      leg.rotation.set(Math.PI / 2, 0, lx * 8);
      leg.position.set(lx, 0, lz);
      gb.add(leg);
    });
    [-0.012, 0.012].forEach((bz) => {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 6), icingMat);
      dot.position.set(0, 0.008, bz);
      gb.add(dot);
    });
    gb.position.set(x, 0.932, z);
    gb.rotation.y = ry;
    loft.add(gb);
  });

  // Tiny snowman on the window sill
  const snowman = new THREE.Group();
  snowman.position.set(-4.22, 1.53, 0.3);
  const smMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 });
  const smBottom = new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 12), smMat);
  smBottom.position.y = 0.07;
  snowman.add(smBottom);
  const smTop = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 12), smMat);
  smTop.position.y = 0.17;
  snowman.add(smTop);
  const smNose = new THREE.Mesh(
    new THREE.ConeGeometry(0.012, 0.05, 8),
    new THREE.MeshStandardMaterial({ color: '#f97316' }),
  );
  smNose.rotation.z = -Math.PI / 2;
  smNose.position.set(0.06, 0.17, 0);
  snowman.add(smNose);
  const smHat = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, 0.05, 12),
    new THREE.MeshStandardMaterial({ color: '#1f2937' }),
  );
  smHat.position.y = 0.235;
  snowman.add(smHat);
  const smScarf = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 8, 16), tieMat);
  smScarf.rotation.x = Math.PI / 2;
  smScarf.position.y = 0.125;
  snowman.add(smScarf);
  loft.add(snowman);

  // ---------------- 15. Santa Hats for Lauren & Mochi ----------------
  if (lauren && lauren.headGroup) {
    const laurenHat = makeSantaHat(0.27, 0.46);
    laurenHat.position.set(0, 0.19, -0.03);
    laurenHat.rotation.set(-0.32, 0, 0.12);
    lauren.headGroup.add(laurenHat);
    if (lauren.bubbleAnchor) lauren.bubbleAnchor.position.y = 1.5;
  }
  if (mochi && mochi.headGroup) {
    const mochiHat = makeSantaHat(0.085, 0.17);
    mochiHat.position.set(0, 0.16, -0.01);
    mochiHat.rotation.set(-0.2, 0, -0.35);
    mochi.headGroup.add(mochiHat);
  }

  // ---------------- 16. Mochi Nap Zzz ----------------
  const zTex = makeTextTexture('z');
  const zSprites = [0, 1, 2].map(() => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: zTex, transparent: true, opacity: 0, depthWrite: false }));
    sp.scale.setScalar(0.14);
    loft.add(sp);
    return sp;
  });
  let zFade = 0;

  // ---------------- Mood + Update ----------------
  function setMood(moodKey) {
    fx = MOOD_FX[moodKey] || MOOD_FX.morning;
    domeTargets.top.set(fx.domeTop);
    domeTargets.mid.set(fx.domeMid);
    domeTargets.bot.set(fx.domeBot);
    rayUniforms.uColor.value.set(fx.rayColor);
    moteMat.color.set(fx.moteColor);
  }

  function onTreeClick() {
    treeLightMode = (treeLightMode + 1) % 3;
    starSpin = 1.0;
    return ['twinkle', 'chase', 'rainbow'][treeLightMode];
  }

  function update({ t, dt, mochiNapping = false, mochiPos = null }) {
    // Smooth sky transitions
    domeUniforms.uTop.value.lerp(domeTargets.top, 0.05);
    domeUniforms.uMid.value.lerp(domeTargets.mid, 0.05);
    domeUniforms.uBot.value.lerp(domeTargets.bot, 0.05);
    starMat.opacity += (fx.stars - starMat.opacity) * 0.05;
    stars.rotation.y = t * 0.005;
    rayUniforms.uOpacity.value += (fx.rays - rayUniforms.uOpacity.value) * 0.05;
    moteMat.opacity += (fx.motes - moteMat.opacity) * 0.05;
    floorLampLight.intensity += (fx.lamp - floorLampLight.intensity) * 0.05;
    fShadeMat.emissiveIntensity = 0.3 + (floorLampLight.intensity / 2.2) * 0.7;
    lampGlow.material.opacity = 0.15 + (floorLampLight.intensity / 2.2) * 0.45;
    treeLight.intensity = fx.treeLight * (0.85 + Math.sin(t * 3.1) * 0.15);
    snowMat.opacity += (fx.snow - snowMat.opacity) * 0.05;

    // Falling snow
    for (let i = 0; i < snowCount; i++) {
      snowPos[i * 3 + 1] -= snowSpeed[i] * dt;
      snowPos[i * 3] += Math.sin(t * 0.7 + snowPhase[i]) * 0.18 * dt;
      if (snowPos[i * 3 + 1] < -8) respawnFlake(i, false);
    }
    snowGeo.attributes.position.needsUpdate = true;

    // Window weather (throttled to every other frame)
    winFrame++;
    if (winFrame % 2 === 0) drawWindowOverlay(t, dt * 2);

    // Dust motes drifting in the sunrays
    moteBase.forEach((m, i) => {
      motePos[i * 3] = m.p.x + Math.sin(t * 0.35 + m.ph) * 0.12;
      motePos[i * 3 + 1] = m.p.y + Math.sin(t * 0.25 + m.ph * 1.3) * 0.15;
      motePos[i * 3 + 2] = m.p.z + Math.cos(t * 0.3 + m.ph) * 0.12;
    });
    moteGeo.attributes.position.needsUpdate = true;

    // Fairy light halos
    haloSprites.forEach(({ sp, phase }) => {
      sp.material.opacity = fx.halo * (0.72 + Math.sin(t * 2.4 + phase) * 0.28);
    });

    // Curtain breeze sway
    curtainPivots.forEach((p) => {
      p.rotation.z = Math.sin(t * 0.8 + p.userData.phase) * 0.025;
    });

    // Candle flicker
    candleFlames.forEach((f, i) => {
      const fl = 0.85 + Math.sin(t * 13 + i * 2) * 0.08 + Math.sin(t * 7.3 + i) * 0.07;
      f.scale.set(0.09 * fl, 0.14 * fl, 1);
    });

    // Tree lights
    for (let i = 0; i < treeLightCount; i++) {
      let b;
      if (treeLightMode === 0) {
        b = 0.5 + 0.5 * Math.max(0, Math.sin(t * 3 + i * 1.7));
        tmpColor.set(lightPalette[i % lightPalette.length]).multiplyScalar(0.35 + b * 0.65);
      } else if (treeLightMode === 1) {
        const pos = (((i - t * 9) % treeLightCount) + treeLightCount) % treeLightCount;
        b = pos < 5 ? 1 : 0.25;
        tmpColor.set(lightPalette[i % lightPalette.length]).multiplyScalar(b);
      } else {
        tmpColor.setHSL((i / treeLightCount + t * 0.12) % 1, 0.85, 0.6);
      }
      treeLights.setColorAt(i, tmpColor);
    }
    treeLights.instanceColor.needsUpdate = true;

    // Star topper
    starSpin = Math.max(0, starSpin - dt * 0.6);
    topStar.rotation.y += dt * (0.6 + starSpin * 9);
    starGlow.material.opacity = 0.45 + Math.sin(t * 2.2) * 0.15 + starSpin * 0.4;

    // Mochi nap Zzz
    zFade += ((mochiNapping ? 1 : 0) - zFade) * 0.06;
    zSprites.forEach((sp, i) => {
      const cyc = (t * 0.32 + i / 3) % 1;
      if (mochiPos) {
        sp.position.set(mochiPos.x + 0.12 + cyc * 0.22, mochiPos.y + 0.5 + cyc * 0.6, mochiPos.z + Math.sin(cyc * 6) * 0.05);
      }
      sp.material.opacity = Math.sin(cyc * Math.PI) * 0.9 * zFade;
      sp.scale.setScalar(0.1 + cyc * 0.12);
    });
  }

  setMood('morning');

  return { setMood, update, onTreeClick, treeGroup };
}
