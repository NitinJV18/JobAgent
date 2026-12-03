import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

const MOODS = {
  morning: {
    sky: '#dceeff',
    fog: '#dceeff',
    ambient: '#fff5eb',
    ambientIntensity: 0.95,
    sunColor: '#fff1d6',
    sunIntensity: 1.45,
    sunPos: [9, 13, 8],
    fillColor: '#c7d2fe',
    fillIntensity: 0.45,
    lampIntensity: 0.25,
    windowSkyTop: '#93c5fd',
    windowSkyBot: '#fde68a',
  },
  sunset: {
    sky: '#fbd5d5',
    fog: '#fbd5d5',
    ambient: '#ffd8be',
    ambientIntensity: 0.85,
    sunColor: '#ff9e64',
    sunIntensity: 1.65,
    sunPos: [11, 7, 5],
    fillColor: '#e9d5ff',
    fillIntensity: 0.55,
    lampIntensity: 1.15,
    windowSkyTop: '#a78bfa',
    windowSkyBot: '#fb923c',
  },
  night: {
    sky: '#181c36',
    fog: '#181c36',
    ambient: '#5c6bc0',
    ambientIntensity: 0.52,
    sunColor: '#a5b4fc',
    sunIntensity: 0.65,
    sunPos: [-8, 12, 6],
    fillColor: '#f472b6',
    fillIntensity: 0.35,
    lampIntensity: 2.35,
    windowSkyTop: '#0f172a',
    windowSkyBot: '#312e81',
  },
};

export const CAMERA_PRESETS = {
  overview: { pos: [11.2, 9.6, 11.4], target: [0.0, 1.3, 0.2] },
  lauren: { pos: [2.8, 4.3, 4.8], target: [-2.1, 1.85, -1.6] },
  lounge: { pos: [7.4, 5.1, 6.2], target: [2.5, 1.1, 1.9] },
  mail: { pos: [5.4, 5.2, 1.2], target: [2.9, 2.0, -2.9] },
};

function makeWoodFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e7c9a3';
  ctx.fillRect(0, 0, 512, 512);
  const plankH = 32;
  for (let y = 0; y < 512; y += plankH) {
    const shade = (Math.sin(y * 0.21) * 10) | 0;
    ctx.fillStyle = `rgb(${232 + shade}, ${198 + shade}, ${156 + shade})`;
    ctx.fillRect(0, y, 512, plankH - 1.5);
    ctx.fillStyle = 'rgba(130, 88, 52, 0.16)';
    ctx.fillRect(0, y + plankH - 1.5, 512, 1.5);
    const offset = ((y / plankH) % 2) * 140;
    for (let x = offset; x < 512; x += 256) {
      ctx.fillRect(x, y, 1.5, plankH);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMonitorTexture(kind, jobsCount = 15) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 256, 160);

  if (kind === 'radar') {
    // Live ATS job feed & radar graphic
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(10, 10, 236, 22);
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`LAUREN ATS RADAR  •  ${jobsCount} NEW`, 18, 25);

    const bars = [
      { lbl: 'DoorDash 9.5', col: '#34d399', w: 190 },
      { lbl: 'Datadog  9.3', col: '#60a5fa', w: 178 },
      { lbl: 'Dropbox  9.2', col: '#a78bfa', w: 172 },
      { lbl: 'OpenAI   9.0', col: '#f472b6', w: 165 },
      { lbl: 'Duolingo 8.8', col: '#fbbf24', w: 155 },
    ];
    bars.forEach((b, i) => {
      const y = 44 + i * 21;
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(14, y, 228, 15);
      ctx.fillStyle = b.col;
      ctx.fillRect(14, y, b.w, 15);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText(b.lbl, 20, y + 11);
    });
  } else {
    // Crisp 1-page resume preview
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(18, 12, 104, 136);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(26, 20, 62, 7);
    ctx.fillStyle = '#f472b6';
    ctx.fillRect(26, 31, 88, 2);
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 3 === 0 ? '#334155' : '#94a3b8';
      ctx.fillRect(26, 40 + i * 12, i % 3 === 0 ? 55 : 82, 4);
    }
    // Cover letter preview next to it
    ctx.fillStyle = '#fffbeb';
    ctx.fillRect(134, 12, 104, 136);
    ctx.fillStyle = '#059669';
    ctx.fillRect(142, 20, 56, 6);
    for (let i = 0; i < 7; i++) {
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(142, 36 + i * 13, 84 - (i % 2) * 14, 4);
    }
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText('0 DASHES ✓', 142, 140);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWindowSkyTexture(topHex, botHex, isNight = false) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, topHex);
  grad.addColorStop(1, botHex);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  if (isNight) {
    // Twinkling stars & crescent moon
    ctx.fillStyle = '#fef08a';
    for (let i = 0; i < 36; i++) {
      const sx = (i * 73) % 240 + 8;
      const sy = (i * 47) % 190 + 10;
      ctx.beginPath();
      ctx.arc(sx, sy, i % 4 === 0 ? 2.2 : 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.arc(195, 58, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = topHex;
    ctx.beginPath();
    ctx.arc(204, 52, 19, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Fluffy pastel clouds
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    [
      [60, 82, 22], [82, 76, 26], [105, 84, 20],
      [170, 128, 18], [190, 122, 24], [212, 129, 17],
    ].forEach(([cx, cy, r]) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePlant(scale = 1, potColor = '#e07a5f') {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28 * scale, 0.21 * scale, 0.42 * scale, 16),
    new THREE.MeshStandardMaterial({ color: potColor, roughness: 0.7 }),
  );
  pot.position.y = 0.21 * scale;
  pot.castShadow = true;
  pot.receiveShadow = true;
  g.add(pot);

  const soil = new THREE.Mesh(
    new THREE.CylinderGeometry(0.25 * scale, 0.25 * scale, 0.04 * scale, 16),
    new THREE.MeshStandardMaterial({ color: '#5c4033', roughness: 0.9 }),
  );
  soil.position.y = 0.41 * scale;
  g.add(soil);

  const leafMat = new THREE.MeshStandardMaterial({ color: '#4caf7d', roughness: 0.55 });
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.2 * scale, 12, 10), leafMat);
    leaf.scale.set(0.75, 1.5, 0.35);
    leaf.position.set(
      Math.cos(angle) * 0.2 * scale,
      (0.62 + (i % 2) * 0.14) * scale,
      Math.sin(angle) * 0.2 * scale,
    );
    leaf.rotation.set(Math.sin(angle) * 0.5, angle, -Math.cos(angle) * 0.45);
    leaf.castShadow = true;
    g.add(leaf);
  }
  return g;
}

function makeDeskBase(accentColor = '#f472b6') {
  const g = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: '#f3dcc0', roughness: 0.55 });
  const legMat = new THREE.MeshStandardMaterial({ color: '#d4a97d', roughness: 0.6 });
  const drawerMat = new THREE.MeshStandardMaterial({ color: '#fff7ed', roughness: 0.5 });
  const pullMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.35 });

  // Tabletop
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.12, 1.18), woodMat);
  top.position.y = 0.92;
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);

  // Legs (left side)
  [[-1.02, -0.45], [-1.02, 0.45]].forEach(([x, z]) => {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.9, 12), legMat);
    leg.position.set(x, 0.45, z);
    leg.castShadow = true;
    g.add(leg);
  });

  // Right drawer pedestal
  const ped = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.84, 1.02), drawerMat);
  ped.position.set(0.8, 0.44, 0);
  ped.castShadow = true;
  ped.receiveShadow = true;
  g.add(ped);

  // Cute drawer pulls
  [0.24, 0.46, 0.68].forEach((y) => {
    const pull = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.045, 0.05), pullMat);
    pull.position.set(0.8, y, 0.52);
    g.add(pull);
  });

  return g;
}

function makeLaurenCharacter() {
  const root = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({ color: '#f2c6a0', roughness: 0.55 });
  const hairMat = new THREE.MeshStandardMaterial({ color: '#2e2230', roughness: 0.6 });
  const cardiganMat = new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.55 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: '#fffbeb', roughness: 0.6 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.65 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.4, roughness: 0.25 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#1e1b24', roughness: 0.2 });
  const blushMat = new THREE.MeshStandardMaterial({ color: '#fb7185', roughness: 0.7, transparent: true, opacity: 0.55 });

  // Lower body (seated/standing cute rounded legs)
  const hips = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.24, 16), pantsMat);
  hips.position.y = 0.58;
  hips.castShadow = true;
  root.add(hips);

  [-0.1, 0.1].forEach((x) => {
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.22, 6, 10), pantsMat);
    leg.position.set(x, 0.36, 0.12);
    leg.rotation.x = Math.PI * 0.24;
    leg.castShadow = true;
    root.add(leg);
  });

  // Upper body group (for breathing & leaning animations!)
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.68, 0);
  root.add(torsoGroup);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.23, 0.28, 8, 16), cardiganMat);
  torso.position.y = 0.26;
  torso.castShadow = true;
  torsoGroup.add(torso);

  // Cream inner top strip
  const inner = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.32, 0.08), shirtMat);
  inner.position.set(0, 0.28, 0.2);
  torsoGroup.add(inner);

  // Head group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.66, 0.02);
  torsoGroup.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.29, 24, 24), skinMat);
  head.castShadow = true;
  headGroup.add(head);

  // Hair cap + bangs + cute high bun with scrunchie!
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.305, 22, 22, 0, Math.PI * 2, 0, Math.PI * 0.6), hairMat);
  hairCap.position.y = 0.02;
  hairCap.rotation.x = -0.18;
  hairCap.castShadow = true;
  headGroup.add(hairCap);

  const hairBack = new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 18), hairMat);
  hairBack.position.set(0, 0.02, -0.09);
  headGroup.add(hairBack);

  const bun = new THREE.Mesh(new THREE.SphereGeometry(0.145, 16, 16), hairMat);
  bun.position.set(0, 0.31, -0.1);
  bun.castShadow = true;
  headGroup.add(bun);

  const scrunchie = new THREE.Mesh(
    new THREE.TorusGeometry(0.11, 0.032, 10, 20),
    new THREE.MeshStandardMaterial({ color: '#fb7185', roughness: 0.4 }),
  );
  scrunchie.position.set(0, 0.25, -0.08);
  scrunchie.rotation.x = Math.PI * 0.42;
  headGroup.add(scrunchie);

  // Eyes (with tiny white sparkle + blink scale)
  const leftEye = new THREE.Group();
  const rightEye = new THREE.Group();
  [[-0.095, leftEye], [0.095, rightEye]].forEach(([x, eg]) => {
    eg.position.set(x, 0.01, 0.255);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 12), eyeMat);
    eg.add(pupil);
    const glint = new THREE.Mesh(
      new THREE.SphereGeometry(0.013, 8, 8),
      new THREE.MeshBasicMaterial({ color: '#ffffff' }),
    );
    glint.position.set(0.012, 0.013, 0.028);
    eg.add(glint);
    headGroup.add(eg);
  });

  // Cute round gold glasses
  [-0.095, 0.095].forEach((x) => {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.01, 8, 20), glassMat);
    rim.position.set(x, 0.01, 0.28);
    headGroup.add(rim);
  });
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.012, 0.012), glassMat);
  bridge.position.set(0, 0.015, 0.28);
  headGroup.add(bridge);

  // Rosy cheeks + tiny smile
  [-0.16, 0.16].forEach((x) => {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 10), blushMat);
    cheek.scale.set(1.2, 0.7, 0.4);
    cheek.position.set(x, -0.055, 0.245);
    headGroup.add(cheek);
  });

  const smile = new THREE.Mesh(
    new THREE.TorusGeometry(0.04, 0.009, 8, 16, Math.PI),
    new THREE.MeshStandardMaterial({ color: '#9f1239' }),
  );
  smile.position.set(0, -0.068, 0.268);
  smile.rotation.z = Math.PI;
  headGroup.add(smile);

  // Articulated arms
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.25, 0.38, 0.03);
  const laMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.24, 6, 10), cardiganMat);
  laMesh.position.set(0, -0.13, 0.12);
  laMesh.rotation.x = Math.PI * 0.34;
  laMesh.castShadow = true;
  leftArm.add(laMesh);
  const lHand = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), skinMat);
  lHand.position.set(0, -0.22, 0.26);
  leftArm.add(lHand);
  torsoGroup.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.25, 0.38, 0.03);
  const raMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.24, 6, 10), cardiganMat);
  raMesh.position.set(0, -0.13, 0.12);
  raMesh.rotation.x = Math.PI * 0.34;
  raMesh.castShadow = true;
  rightArm.add(raMesh);
  const rHand = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), skinMat);
  rHand.position.set(0, -0.22, 0.26);
  rightArm.add(rHand);
  torsoGroup.add(rightArm);

  // Cute coffee mug attached to right hand (visible during idle!)
  const heldMug = new THREE.Group();
  const mugBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.06, 0.052, 0.1, 14),
    new THREE.MeshStandardMaterial({ color: '#fde047', roughness: 0.35 }),
  );
  heldMug.add(mugBody);
  heldMug.position.set(0, -0.18, 0.33);
  heldMug.visible = false;
  rightArm.add(heldMug);

  // Invisible anchor above head for 3D->2D thought bubble projection
  const bubbleAnchor = new THREE.Object3D();
  bubbleAnchor.position.set(0, 1.32, 0);
  torsoGroup.add(bubbleAnchor);

  return {
    root,
    torsoGroup,
    headGroup,
    leftArm,
    rightArm,
    leftEye,
    rightEye,
    heldMug,
    bubbleAnchor,
  };
}

function makeMochiCat() {
  const g = new THREE.Group();
  const cushion = new THREE.Mesh(
    new THREE.CylinderGeometry(0.56, 0.62, 0.16, 24),
    new THREE.MeshStandardMaterial({ color: '#fbcfe8', roughness: 0.85 }),
  );
  cushion.position.y = 0.08;
  cushion.castShadow = true;
  cushion.receiveShadow = true;
  g.add(cushion);

  const catGroup = new THREE.Group();
  catGroup.position.y = 0.26;
  g.add(catGroup);

  const creamMat = new THREE.MeshStandardMaterial({ color: '#fff7ed', roughness: 0.7 });
  const gingerMat = new THREE.MeshStandardMaterial({ color: '#fb923c', roughness: 0.65 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#1f2937' });
  const pinkMat = new THREE.MeshStandardMaterial({ color: '#f472b6' });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.29, 18, 18), creamMat);
  body.scale.set(1.18, 0.78, 0.95);
  body.castShadow = true;
  catGroup.add(body);

  // Cute ginger spot on back
  const spot = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 14), gingerMat);
  spot.position.set(-0.1, 0.11, -0.05);
  catGroup.add(spot);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 18), creamMat);
  head.position.set(0.24, 0.13, 0.08);
  head.castShadow = true;
  catGroup.add(head);

  // Ears
  [[-0.08, 0.16, 0.05], [0.08, 0.16, -0.06]].forEach(([ex, ey, ez], idx) => {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.13, 4), idx === 0 ? gingerMat : creamMat);
    ear.position.set(0.24 + ex, 0.13 + ey, 0.08 + ez);
    ear.rotation.z = idx === 0 ? 0.2 : -0.2;
    catGroup.add(ear);
  });

  // Eyes & pink nose
  [0.04, 0.14].forEach((zOff) => {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), darkMat);
    e.position.set(0.41, 0.15, zOff);
    catGroup.add(e);
  });
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), pinkMat);
  nose.position.set(0.43, 0.11, 0.09);
  catGroup.add(nose);

  // Wagging tail
  const tailPivot = new THREE.Group();
  tailPivot.position.set(-0.28, 0.02, -0.02);
  const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.28, 6, 8), gingerMat);
  tail.position.set(-0.12, 0.12, 0);
  tail.rotation.z = 0.7;
  tailPivot.add(tail);
  catGroup.add(tailPivot);

  return { group: g, catGroup, tailPivot };
}

export function createCozyOfficeScene({ container, onSelectObject, onBubbleProject, initialJobsCount = 15 }) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(MOODS.morning.sky);
  scene.fog = new THREE.Fog(MOODS.morning.fog, 22, 42);

  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;

  const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 100);
  camera.position.set(...CAMERA_PRESETS.overview.pos);

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 5.5;
  controls.maxDistance = 22;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minPolarAngle = Math.PI * 0.14;
  controls.target.set(...CAMERA_PRESETS.overview.target);

  // Lighting rig
  const ambientLight = new THREE.AmbientLight(MOODS.morning.ambient, MOODS.morning.ambientIntensity);
  scene.add(ambientLight);

  const sunLight = new THREE.DirectionalLight(MOODS.morning.sunColor, MOODS.morning.sunIntensity);
  sunLight.position.set(...MOODS.morning.sunPos);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 36;
  const d = 9.5;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0008;
  scene.add(sunLight);

  const fillLight = new THREE.DirectionalLight(MOODS.morning.fillColor, MOODS.morning.fillIntensity);
  fillLight.position.set(-8, 6, -6);
  scene.add(fillLight);

  // ---------------- Floating Cozy Loft Architecture ----------------
  const loft = new THREE.Group();
  scene.add(loft);

  const floorTex = makeWoodFloorTexture();
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(9.2, 0.36, 9.2),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.65 }),
  );
  floor.position.y = -0.18;
  floor.receiveShadow = true;
  loft.add(floor);

  // Cozy cream island underside slab
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(9.5, 0.42, 9.5),
    new THREE.MeshStandardMaterial({ color: '#f5ebe0', roughness: 0.8 }),
  );
  slab.position.y = -0.56;
  slab.receiveShadow = true;
  loft.add(slab);

  const wallMat = new THREE.MeshStandardMaterial({ color: '#fff8f0', roughness: 0.85 });
  const wainscotMat = new THREE.MeshStandardMaterial({ color: '#dbe7dc', roughness: 0.75 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#d4a97d', roughness: 0.6 });

  // Back-left wall (along Z = -4.5)
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(9.2, 4.4, 0.28), wallMat);
  backWall.position.set(0, 2.2, -4.52);
  backWall.receiveShadow = true;
  loft.add(backWall);

  const backWainscot = new THREE.Mesh(new THREE.BoxGeometry(9.18, 1.3, 0.32), wainscotMat);
  backWainscot.position.set(0, 0.65, -4.5);
  loft.add(backWainscot);

  // Back-right wall (along X = -4.5)
  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.28, 4.4, 9.2), wallMat);
  leftWall.position.set(-4.52, 2.2, 0);
  leftWall.receiveShadow = true;
  loft.add(leftWall);

  const leftWainscot = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.3, 9.18), wainscotMat);
  leftWainscot.position.set(-4.5, 0.65, 0);
  loft.add(leftWainscot);

  // Top wood beams
  const beamBack = new THREE.Mesh(new THREE.BoxGeometry(9.45, 0.2, 0.36), trimMat);
  beamBack.position.set(0, 4.45, -4.52);
  loft.add(beamBack);
  const beamLeft = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 9.45), trimMat);
  beamLeft.position.set(-4.52, 4.45, 0);
  loft.add(beamLeft);

  // Giant Cozy Arched Window on Left Wall
  const windowFrame = new THREE.Group();
  windowFrame.position.set(-4.34, 2.55, -0.3);
  const skyPlaneMat = new THREE.MeshBasicMaterial({
    map: makeWindowSkyTexture(MOODS.morning.windowSkyTop, MOODS.morning.windowSkyBot, false),
  });
  const winPane = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 2.1), skyPlaneMat);
  winPane.rotation.y = Math.PI / 2;
  windowFrame.add(winPane);
  // Mullions & oak sill
  const sill = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 3.1), trimMat);
  sill.position.set(0.08, -1.08, 0);
  windowFrame.add(sill);
  const barV = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.15, 0.08), wallMat);
  barV.position.set(0.03, 0, 0);
  windowFrame.add(barV);
  const barH = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 2.85), wallMat);
  barH.position.set(0.03, 0.1, 0);
  windowFrame.add(barH);
  loft.add(windowFrame);

  // NC State Red & White Wall Pennant + Sticky-Note Corkboard on Back Wall
  const corkBoard = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 1.25, 0.08),
    new THREE.MeshStandardMaterial({ color: '#c89b6e', roughness: 0.9 }),
  );
  corkBoard.position.set(-1.6, 2.75, -4.34);
  loft.add(corkBoard);
  const corkFrame = new THREE.Mesh(new THREE.BoxGeometry(2.22, 1.36, 0.05), trimMat);
  corkFrame.position.set(-1.6, 2.75, -4.36);
  loft.add(corkFrame);
  ['#fde047', '#f9a8d4', '#93c5fd', '#86efac', '#fdba74'].forEach((col, i) => {
    const note = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.28, 0.02),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.7 }),
    );
    note.position.set(-2.2 + (i % 3) * 0.56, 3.0 - Math.floor(i / 3) * 0.45, -4.29);
    note.rotation.z = (i - 2) * 0.06;
    loft.add(note);
  });

  // Live Working Analog Wall Clock (Back Wall)
  const clockGroup = new THREE.Group();
  clockGroup.position.set(0.45, 3.15, -4.34);
  const clockFace = new THREE.Mesh(
    new THREE.CylinderGeometry(0.46, 0.46, 0.08, 28),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 }),
  );
  clockFace.rotation.x = Math.PI / 2;
  clockGroup.add(clockFace);
  const clockRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.46, 0.045, 10, 28),
    new THREE.MeshStandardMaterial({ color: '#ec4899', roughness: 0.35 }),
  );
  clockRim.position.z = 0.03;
  clockGroup.add(clockRim);

  const hourHandPivot = new THREE.Group();
  hourHandPivot.position.z = 0.06;
  const hourHand = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.02), new THREE.MeshStandardMaterial({ color: '#1e293b' }));
  hourHand.position.y = 0.09;
  hourHandPivot.add(hourHand);
  clockGroup.add(hourHandPivot);

  const minHandPivot = new THREE.Group();
  minHandPivot.position.z = 0.07;
  const minHand = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.32, 0.02), new THREE.MeshStandardMaterial({ color: '#ec4899' }));
  minHand.position.y = 0.14;
  minHandPivot.add(minHand);
  clockGroup.add(minHandPivot);
  loft.add(clockGroup);

  // Soft Woven Center Rug
  const rug = new THREE.Mesh(
    new THREE.CylinderGeometry(2.25, 2.25, 0.035, 36),
    new THREE.MeshStandardMaterial({ color: '#d8e2dc', roughness: 0.95 }),
  );
  rug.scale.set(1.25, 1, 0.9);
  rug.position.set(0.3, 0.02, 0.7);
  rug.receiveShadow = true;
  loft.add(rug);

  const rugInner = new THREE.Mesh(
    new THREE.CylinderGeometry(1.75, 1.75, 0.04, 36),
    new THREE.MeshStandardMaterial({ color: '#ffe5d9', roughness: 0.95 }),
  );
  rugInner.scale.set(1.25, 1, 0.9);
  rugInner.position.set(0.3, 0.022, 0.7);
  rugInner.receiveShadow = true;
  loft.add(rugInner);

  // ---------------- Interactive Clickables Registry ----------------
  const clickables = [];
  function markClickable(obj, id) {
    obj.traverse((child) => {
      if (child.isMesh) {
        child.userData.interactId = id;
        clickables.push(child);
      }
    });
  }

  // ---------------- DESK #1: LAUREN'S WORKSTATION ----------------
  const laurenDeskGroup = new THREE.Group();
  laurenDeskGroup.position.set(-2.1, 0, -2.4);
  loft.add(laurenDeskGroup);

  const desk1 = makeDeskBase('#f472b6');
  laurenDeskGroup.add(desk1);

  // Dual Glowing Monitors
  const monStand = new THREE.Mesh(
    new THREE.BoxGeometry(0.45, 0.24, 0.14),
    new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.4 }),
  );
  monStand.position.set(-0.12, 1.08, -0.32);
  laurenDeskGroup.add(monStand);

  const radarScreenMat = new THREE.MeshBasicMaterial({ map: makeMonitorTexture('radar', initialJobsCount) });
  const resumeScreenMat = new THREE.MeshBasicMaterial({ map: makeMonitorTexture('resume', initialJobsCount) });

  const monLeft = new THREE.Group();
  monLeft.position.set(-0.46, 1.36, -0.26);
  monLeft.rotation.y = 0.22;
  const monFrameL = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.48, 0.05), new THREE.MeshStandardMaterial({ color: '#1e293b' }));
  monFrameL.castShadow = true;
  monLeft.add(monFrameL);
  const scrL = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.42), radarScreenMat);
  scrL.position.z = 0.028;
  monLeft.add(scrL);
  laurenDeskGroup.add(monLeft);

  const monRight = new THREE.Group();
  monRight.position.set(0.3, 1.36, -0.26);
  monRight.rotation.y = -0.22;
  const monFrameR = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.48, 0.05), new THREE.MeshStandardMaterial({ color: '#1e293b' }));
  monFrameR.castShadow = true;
  monRight.add(monFrameR);
  const scrR = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.42), resumeScreenMat);
  scrR.position.z = 0.028;
  monRight.add(scrR);
  laurenDeskGroup.add(monRight);

  // Keyboard & mouse
  const kb = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.03, 0.22),
    new THREE.MeshStandardMaterial({ color: '#fce7f3', roughness: 0.4 }),
  );
  kb.position.set(-0.1, 0.99, 0.16);
  laurenDeskGroup.add(kb);

  // Cute Desk Lamp with live PointLight
  const lampBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.13, 0.05, 14),
    new THREE.MeshStandardMaterial({ color: '#fbbf24', roughness: 0.35 }),
  );
  lampBase.position.set(-0.92, 1.0, -0.25);
  laurenDeskGroup.add(lampBase);
  const lampNeck = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.02, 0.48, 8),
    new THREE.MeshStandardMaterial({ color: '#fbbf24' }),
  );
  lampNeck.position.set(-0.92, 1.24, -0.25);
  lampNeck.rotation.z = -0.22;
  laurenDeskGroup.add(lampNeck);
  const lampShade = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.18, 16),
    new THREE.MeshStandardMaterial({ color: '#f472b6', emissive: '#f472b6', emissiveIntensity: 0.25 }),
  );
  lampShade.position.set(-0.82, 1.44, -0.22);
  lampShade.rotation.z = -0.5;
  laurenDeskGroup.add(lampShade);

  const deskLampLight = new THREE.PointLight('#ffcf70', MOODS.morning.lampIntensity, 6.5, 1.5);
  deskLampLight.position.set(-0.72, 1.35, -0.1);
  laurenDeskGroup.add(deskLampLight);

  // Stack of Tailored PDFs on Lauren's Desk
  const pdfStack = new THREE.Group();
  pdfStack.position.set(0.86, 1.0, 0.18);
  for (let i = 0; i < 6; i++) {
    const sheet = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.022, 0.31),
      new THREE.MeshStandardMaterial({ color: i % 2 === 0 ? '#ffffff' : '#fef3c7', roughness: 0.6 }),
    );
    sheet.position.y = i * 0.025;
    sheet.rotation.y = (i - 2) * 0.06;
    sheet.castShadow = true;
    pdfStack.add(sheet);
  }
  laurenDeskGroup.add(pdfStack);

  // Lauren's Swivel Chair
  const chair = new THREE.Group();
  chair.position.set(-0.1, 0, 0.85);
  const seat = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.3, 0.1, 18),
    new THREE.MeshStandardMaterial({ color: '#f9a8d4', roughness: 0.65 }),
  );
  seat.position.y = 0.52;
  seat.castShadow = true;
  chair.add(seat);
  const backrest = new THREE.Mesh(
    new THREE.BoxGeometry(0.54, 0.48, 0.1),
    new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.65 }),
  );
  backrest.position.set(0, 0.8, 0.26);
  backrest.castShadow = true;
  chair.add(backrest);
  const chairPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.04, 0.48, 10),
    new THREE.MeshStandardMaterial({ color: '#475569' }),
  );
  chairPole.position.y = 0.24;
  chair.add(chairPole);
  const chairFoot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.3, 0.05, 12),
    new THREE.MeshStandardMaterial({ color: '#475569' }),
  );
  chairFoot.position.y = 0.03;
  chair.add(chairFoot);
  laurenDeskGroup.add(chair);

  // Lauren 3D Character (placed in loft space so she can walk to the mail chute!)
  const lauren = makeLaurenCharacter();
  const LAUREN_DESK_POS = new THREE.Vector3(-2.2, 0.04, -1.58);
  const LAUREN_MAIL_POS = new THREE.Vector3(2.3, 0.04, -2.55);
  lauren.root.position.copy(LAUREN_DESK_POS);
  lauren.root.rotation.y = Math.PI; // Facing her monitors at Z = -2.4
  loft.add(lauren.root);

  markClickable(laurenDeskGroup, 'lauren');
  markClickable(lauren.root, 'lauren');

  // ---------------- SPECIAL FX FOR LAUREN'S STATES ----------------
  // 1. Holographic Search Radar Rings (visible during 'searching')
  const radarGroup = new THREE.Group();
  radarGroup.position.set(-2.2, 1.75, -2.55);
  const radarRings = [];
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.35 + i * 0.22, 0.018, 8, 32),
      new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.75 }),
    );
    ring.rotation.x = Math.PI / 2;
    radarGroup.add(ring);
    radarRings.push(ring);
  }
  radarGroup.visible = false;
  loft.add(radarGroup);

  // 2. Floating Magic PDF Pages (visible during 'tailoring')
  const flyingPapers = [];
  const papersGroup = new THREE.Group();
  for (let i = 0; i < 6; i++) {
    const p = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.012, 0.24),
      new THREE.MeshStandardMaterial({ color: i % 2 === 0 ? '#ffffff' : '#fce7f3', emissive: '#f472b6', emissiveIntensity: 0.25 }),
    );
    p.userData = { phase: i * 1.1 };
    papersGroup.add(p);
    flyingPapers.push(p);
  }
  papersGroup.visible = false;
  loft.add(papersGroup);

  // 3. Celebratory Pastel Confetti (visible during 'celebrating')
  const confettiColors = ['#f472b6', '#34d399', '#fbbf24', '#60a5fa', '#c084fc'];
  const confettiGroup = new THREE.Group();
  const confettiBits = [];
  for (let i = 0; i < 24; i++) {
    const bit = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.08, 0.02),
      new THREE.MeshBasicMaterial({ color: confettiColors[i % confettiColors.length] }),
    );
    bit.userData = {
      angle: (i / 24) * Math.PI * 2,
      radius: 0.45 + (i % 5) * 0.24,
      speed: 1.4 + (i % 4) * 0.35,
      phase: i * 0.5,
    };
    confettiGroup.add(bit);
    confettiBits.push(bit);
  }
  confettiGroup.visible = false;
  loft.add(confettiGroup);

  // ---------------- PNEUMATIC MAIL & CLOUD CHUTE (Back-Right Corner) ----------------
  const mailStation = new THREE.Group();
  mailStation.position.set(3.25, 0, -3.25);
  const mailBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.6, 0.68, 0.9, 20),
    new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.4 }),
  );
  mailBase.position.y = 0.45;
  mailBase.castShadow = true;
  mailStation.add(mailBase);

  const mailBrass = new THREE.Mesh(
    new THREE.TorusGeometry(0.56, 0.06, 10, 24),
    new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.5, roughness: 0.3 }),
  );
  mailBrass.rotation.x = Math.PI / 2;
  mailBrass.position.y = 0.92;
  mailStation.add(mailBrass);

  const glassTube = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.42, 2.9, 20, 1, true),
    new THREE.MeshPhysicalMaterial({
      color: '#bae6fd',
      transparent: true,
      opacity: 0.36,
      roughness: 0.1,
      side: THREE.DoubleSide,
    }),
  );
  glassTube.position.y = 2.38;
  mailStation.add(glassTube);

  const tubeCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.48, 0.48, 0.16, 20),
    new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.4, roughness: 0.3 }),
  );
  tubeCap.position.y = 3.85;
  mailStation.add(tubeCap);

  // Floating Golden Mail Envelopes inside pneumatic tube!
  const mailEnvelopes = [];
  for (let i = 0; i < 3; i++) {
    const env = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.2, 0.04),
      new THREE.MeshStandardMaterial({ color: '#fef08a', emissive: '#f59e0b', emissiveIntensity: 0.35 }),
    );
    env.position.y = 1.2 + i * 0.9;
    env.userData = { offset: i * 0.9 };
    mailStation.add(env);
    mailEnvelopes.push(env);
  }
  loft.add(mailStation);
  markClickable(mailStation, 'mail');

  // ---------------- FUTURE AGENT EXPANSION DESKS (#2 & #3) ----------------
  const desk2Group = new THREE.Group();
  desk2Group.position.set(-2.5, 0, 1.9);
  desk2Group.rotation.y = Math.PI / 2;
  desk2Group.add(makeDeskBase('#86efac'));
  const closedLaptop = new THREE.Mesh(
    new THREE.BoxGeometry(0.56, 0.04, 0.38),
    new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.3, roughness: 0.4 }),
  );
  closedLaptop.position.set(-0.15, 1.0, 0);
  desk2Group.add(closedLaptop);
  const nameTent2 = new THREE.Mesh(
    new THREE.ConeGeometry(0.16, 0.22, 3),
    new THREE.MeshStandardMaterial({ color: '#a7f3d0', roughness: 0.5 }),
  );
  nameTent2.position.set(0.65, 1.09, 0.15);
  desk2Group.add(nameTent2);
  loft.add(desk2Group);
  markClickable(desk2Group, 'slot-2');

  const desk3Group = new THREE.Group();
  desk3Group.position.set(0.95, 0, -2.55);
  desk3Group.add(makeDeskBase('#c4b5fd'));
  const miniBonsai = makePlant(0.55, '#c4b5fd');
  miniBonsai.position.set(0.65, 0.98, -0.15);
  desk3Group.add(miniBonsai);
  loft.add(desk3Group);
  markClickable(desk3Group, 'slot-3');

  // ---------------- COZY LOUNGE, ESPRESSO BAR & MOCHI THE OFFICE CAT ----------------
  // Espresso Bar
  const coffeeCounter = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.92, 0.72),
    new THREE.MeshStandardMaterial({ color: '#fef3c7', roughness: 0.65 }),
  );
  coffeeCounter.position.set(3.45, 0.46, 0.15);
  coffeeCounter.rotation.y = -Math.PI / 2;
  coffeeCounter.castShadow = true;
  coffeeCounter.receiveShadow = true;
  loft.add(coffeeCounter);

  const espressoMachine = new THREE.Mesh(
    new THREE.BoxGeometry(0.45, 0.42, 0.38),
    new THREE.MeshStandardMaterial({ color: '#6ee7b7', roughness: 0.35 }),
  );
  espressoMachine.position.set(3.45, 1.13, -0.15);
  espressoMachine.castShadow = true;
  loft.add(espressoMachine);

  // Steam puffs rising from espresso bar
  const steamPuffs = [];
  for (let i = 0; i < 4; i++) {
    const puff = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 10, 10),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55 }),
    );
    puff.position.set(3.45, 1.42 + i * 0.18, -0.15);
    puff.userData = { idx: i };
    loft.add(puff);
    steamPuffs.push(puff);
  }

  // Cozy Pastel Beanbag Chair
  const beanbag = new THREE.Mesh(
    new THREE.SphereGeometry(0.76, 20, 18),
    new THREE.MeshStandardMaterial({ color: '#fdba74', roughness: 0.88 }),
  );
  beanbag.scale.set(1.08, 0.72, 1.05);
  beanbag.position.set(2.95, 0.44, 2.55);
  beanbag.castShadow = true;
  beanbag.receiveShadow = true;
  loft.add(beanbag);

  // Mochi the Office Cat!
  const mochi = makeMochiCat();
  mochi.group.position.set(1.55, 0, 2.55);
  loft.add(mochi.group);
  markClickable(mochi.group, 'mochi');

  // Floating hearts when you pet Mochi!
  const heartParticles = [];
  for (let i = 0; i < 5; i++) {
    const h = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.09, 0),
      new THREE.MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0 }),
    );
    h.position.set(1.55, 0.8, 2.55);
    h.userData = { life: 0, dx: (i - 2) * 0.14 };
    loft.add(h);
    heartParticles.push(h);
  }

  // Corner Potted Plants
  const p1 = makePlant(1.35, '#e07a5f');
  p1.position.set(-3.9, 0, -3.9);
  loft.add(p1);
  const p2 = makePlant(1.1, '#81b29a');
  p2.position.set(-3.8, 0, 3.7);
  loft.add(p2);
  const p3 = makePlant(0.95, '#f2cc8f');
  p3.position.set(3.8, 0, 3.6);
  loft.add(p3);

  // Floating Pastel Clouds outside the diorama!
  const clouds = [];
  const cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, transparent: true, opacity: 0.86 });
  [
    [-8.5, 2.8, -5.5, 1.2],
    [8.2, 4.1, -6.0, 1.0],
    [-6.5, -1.8, 7.2, 0.95],
    [7.8, 0.8, 6.4, 1.15],
  ].forEach(([x, y, z, s], idx) => {
    const cg = new THREE.Group();
    [[0, 0, 0, 0.75], [0.65, -0.1, 0.1, 0.55], [-0.62, -0.12, -0.05, 0.52], [0.18, 0.35, 0, 0.5]].forEach(([px, py, pz, r]) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 14), cloudMat);
      b.position.set(px, py, pz);
      cg.add(b);
    });
    cg.position.set(x, y, z);
    cg.scale.setScalar(s);
    cg.userData = { baseY: y, phase: idx * 1.6 };
    scene.add(cg);
    clouds.push(cg);
  });

  // ---------------- Interactive State & Camera Lerp ----------------
  let currentLaurenState = 'celebrating';
  let desiredCamPos = null;
  let desiredCamTarget = null;
  let mochiBounce = 0;

  function setMood(moodKey) {
    const m = MOODS[moodKey] || MOODS.morning;
    scene.background = new THREE.Color(m.sky);
    scene.fog.color.set(m.fog);
    ambientLight.color.set(m.ambient);
    ambientLight.intensity = m.ambientIntensity;
    sunLight.color.set(m.sunColor);
    sunLight.intensity = m.sunIntensity;
    sunLight.position.set(...m.sunPos);
    fillLight.color.set(m.fillColor);
    fillLight.intensity = m.fillIntensity;
    deskLampLight.intensity = m.lampIntensity;
    skyPlaneMat.map = makeWindowSkyTexture(m.windowSkyTop, m.windowSkyBot, moodKey === 'night');
    skyPlaneMat.needsUpdate = true;
  }

  function setCameraPreset(presetKey) {
    const p = CAMERA_PRESETS[presetKey] || CAMERA_PRESETS.overview;
    desiredCamPos = new THREE.Vector3(...p.pos);
    desiredCamTarget = new THREE.Vector3(...p.target);
  }

  function setLaurenState(stateKey) {
    currentLaurenState = stateKey || 'idle';
  }

  function updateJobsCount(count) {
    radarScreenMat.map = makeMonitorTexture('radar', count);
    radarScreenMat.needsUpdate = true;
  }

  function triggerPetMochi() {
    mochiBounce = 1.0;
    heartParticles.forEach((h, i) => {
      h.userData.life = 1.0;
      h.position.set(1.55 + (i - 2) * 0.14, 0.72 + (i % 2) * 0.12, 2.55);
      h.material.opacity = 1.0;
    });
  }

  // Pointer raycasting for clicking desks, Lauren, Mail Chute, or Mochi
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pointerDownPos = { x: 0, y: 0 };

  function onPointerDown(e) {
    pointerDownPos = { x: e.clientX, y: e.clientY };
    // User manually dragging cancels camera glide
    desiredCamPos = null;
    desiredCamTarget = null;
  }

  function onPointerMove(e) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(clickables, false);
    renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'grab';
  }

  function onPointerUp(e) {
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (dist > 6) return;
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(clickables, false);
    if (hits.length > 0) {
      const id = hits[0].object.userData.interactId;
      if (id === 'mochi') {
        triggerPetMochi();
      }
      if (onSelectObject) onSelectObject(id);
    }
  }

  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerup', onPointerUp);

  function onResize() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  window.addEventListener('resize', onResize);

  // ---------------- Animation Loop ----------------
  const clock = new THREE.Clock();
  const projVec = new THREE.Vector3();
  let animFrameId = 0;

  function animate() {
    animFrameId = requestAnimationFrame(animate);
    const t = clock.getElapsedTime();

    // Update live wall clock hands
    const now = new Date();
    const mins = now.getMinutes() + now.getSeconds() / 60;
    const hrs = (now.getHours() % 12) + mins / 60;
    minHandPivot.rotation.z = -(mins / 60) * Math.PI * 2;
    hourHandPivot.rotation.z = -(hrs / 12) * Math.PI * 2;

    // Gentle cloud drift
    clouds.forEach((c) => {
      c.position.y = c.userData.baseY + Math.sin(t * 0.6 + c.userData.phase) * 0.25;
      c.rotation.y = Math.sin(t * 0.2 + c.userData.phase) * 0.08;
    });

    // Espresso bar steam
    steamPuffs.forEach((p) => {
      const cyc = (t * 0.55 + p.userData.idx * 0.25) % 1;
      p.position.y = 1.4 + cyc * 0.72;
      p.position.x = 3.45 + Math.sin(t * 2 + p.userData.idx) * 0.06;
      p.scale.setScalar(0.6 + cyc * 0.9);
      p.material.opacity = (1 - cyc) * 0.55;
    });

    // Pneumatic Mail Chute Envelopes
    const mailSpeed = currentLaurenState === 'delivering' ? 2.4 : 0.45;
    mailEnvelopes.forEach((env) => {
      const cyc = (t * mailSpeed + env.userData.offset) % 2.6;
      env.position.y = 1.05 + cyc;
      env.rotation.y = t * 1.4 + env.userData.offset;
    });

    // Mochi Cat idle tail wag + pet bounce + heart particles
    mochi.tailPivot.rotation.z = Math.sin(t * 3.1) * 0.28;
    if (mochiBounce > 0.01) {
      mochi.catGroup.position.y = 0.26 + Math.sin(mochiBounce * Math.PI) * 0.34;
      mochi.catGroup.scale.set(1 + mochiBounce * 0.08, 1 + mochiBounce * 0.1, 1 + mochiBounce * 0.08);
      mochiBounce = Math.max(0, mochiBounce - 0.03);
    } else {
      mochi.catGroup.position.y = 0.26 + Math.sin(t * 2.2) * 0.018;
      mochi.catGroup.scale.set(1, 1, 1);
    }
    heartParticles.forEach((h) => {
      if (h.userData.life > 0) {
        h.userData.life = Math.max(0, h.userData.life - 0.018);
        h.position.y += 0.022;
        h.rotation.y += 0.08;
        h.material.opacity = h.userData.life;
      }
    });

    // ---------------- LAUREN CHARACTER ANIMATION STATE MACHINE ----------------
    // Natural cute eye blink every ~4s
    const blinkCycle = t % 4.2;
    const eyeScaleY = blinkCycle > 4.02 ? 0.12 : 1.0;
    lauren.leftEye.scale.y = eyeScaleY;
    lauren.rightEye.scale.y = eyeScaleY;

    const targetPos = currentLaurenState === 'delivering' ? LAUREN_MAIL_POS : LAUREN_DESK_POS;
    const targetRotY = currentLaurenState === 'delivering' ? Math.PI * 0.68 : Math.PI;
    lauren.root.position.lerp(targetPos, 0.06);
    lauren.root.rotation.y += (targetRotY - lauren.root.rotation.y) * 0.08;

    // Reset FX visibility
    radarGroup.visible = currentLaurenState === 'searching';
    papersGroup.visible = currentLaurenState === 'tailoring';
    confettiGroup.visible = currentLaurenState === 'celebrating';
    lauren.heldMug.visible = currentLaurenState === 'idle';

    if (currentLaurenState === 'searching') {
      lauren.torsoGroup.rotation.x = 0.14;
      lauren.headGroup.rotation.y = Math.sin(t * 2.4) * 0.25;
      lauren.leftArm.rotation.x = -0.22 + Math.sin(t * 8) * 0.08;
      lauren.rightArm.rotation.x = -0.22 + Math.cos(t * 8) * 0.08;
      lauren.root.position.y = 0.04;
      radarRings.forEach((ring, i) => {
        const s = 0.65 + ((t * 0.9 + i * 0.33) % 1) * 1.1;
        ring.scale.setScalar(s);
        ring.material.opacity = (1 - ((t * 0.9 + i * 0.33) % 1)) * 0.85;
      });
    } else if (currentLaurenState === 'tailoring') {
      lauren.torsoGroup.rotation.x = 0.12;
      lauren.headGroup.rotation.y = Math.sin(t * 3.8) * 0.12;
      lauren.leftArm.rotation.x = -0.3 + Math.sin(t * 16) * 0.16;
      lauren.rightArm.rotation.x = -0.3 + Math.cos(t * 16) * 0.16;
      lauren.root.position.y = 0.04 + Math.abs(Math.sin(t * 8)) * 0.025;
      flyingPapers.forEach((p) => {
        const cyc = (t * 0.7 + p.userData.phase) % 1;
        p.position.set(
          -1.25 + Math.sin(t * 2 + p.userData.phase) * 0.3,
          1.15 + cyc * 1.45,
          -2.2 + Math.cos(t * 2 + p.userData.phase) * 0.25,
        );
        p.rotation.set(cyc * 1.2, t * 2 + p.userData.phase, cyc * 0.6);
      });
    } else if (currentLaurenState === 'delivering') {
      lauren.torsoGroup.rotation.x = 0.04;
      lauren.headGroup.rotation.y = Math.sin(t * 2.2) * 0.18;
      lauren.leftArm.rotation.x = Math.sin(t * 7) * 0.3;
      lauren.rightArm.rotation.x = -0.75 + Math.sin(t * 7) * 0.22;
      lauren.root.position.y = 0.04 + Math.abs(Math.sin(t * 7)) * 0.08;
    } else if (currentLaurenState === 'celebrating') {
      lauren.torsoGroup.rotation.x = -0.05;
      lauren.headGroup.rotation.y = Math.sin(t * 3.5) * 0.22;
      lauren.leftArm.rotation.x = -1.15 + Math.sin(t * 9) * 0.25;
      lauren.rightArm.rotation.x = -1.15 + Math.cos(t * 9) * 0.25;
      lauren.root.position.y = 0.04 + Math.abs(Math.sin(t * 5.2)) * 0.22;
      confettiBits.forEach((b) => {
        const cyc = (t * b.userData.speed * 0.45 + b.userData.phase) % 1;
        const a = b.userData.angle + t * 0.9;
        b.position.set(
          lauren.root.position.x + Math.cos(a) * b.userData.radius,
          2.6 - cyc * 1.85,
          lauren.root.position.z + Math.sin(a) * b.userData.radius,
        );
        b.rotation.set(t * 4, t * 3, b.userData.phase);
      });
    } else {
      // Cozy idle coffee break
      lauren.torsoGroup.rotation.x = Math.sin(t * 1.6) * 0.04;
      lauren.headGroup.rotation.y = Math.sin(t * 0.9) * 0.2;
      lauren.leftArm.rotation.x = 0.05;
      const sip = Math.max(0, Math.sin(t * 1.1));
      lauren.rightArm.rotation.x = -0.25 - sip * 0.55;
      lauren.root.position.y = 0.04;
    }

    // Smooth camera preset glide
    if (desiredCamPos && desiredCamTarget) {
      camera.position.lerp(desiredCamPos, 0.07);
      controls.target.lerp(desiredCamTarget, 0.07);
      if (camera.position.distanceTo(desiredCamPos) < 0.05) {
        desiredCamPos = null;
        desiredCamTarget = null;
      }
    }

    controls.update();
    renderer.render(scene, camera);

    // Project Lauren's thought bubble to screen coordinates
    if (onBubbleProject) {
      lauren.bubbleAnchor.getWorldPosition(projVec);
      projVec.project(camera);
      const sx = (projVec.x * 0.5 + 0.5) * renderer.domElement.clientWidth;
      const sy = (-projVec.y * 0.5 + 0.5) * renderer.domElement.clientHeight;
      const visible = projVec.z < 1 && sx > -80 && sx < renderer.domElement.clientWidth + 80;
      onBubbleProject({ x: sx, y: sy, visible });
    }
  }

  animate();

  return {
    setMood,
    setCameraPreset,
    setLaurenState,
    updateJobsCount,
    triggerPetMochi,
    dispose() {
      cancelAnimationFrame(animFrameId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
