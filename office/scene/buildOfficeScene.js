import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { createFestiveDecor, makeTartanRugTexture, makeCreamRugTexture } from './festiveDecor.js';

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
  toby: { pos: [3.2, 4.3, 6.2], target: [-2.1, 1.5, 1.9] },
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
    ctx.fillText(`LAUREN JOB FEED  •  ${jobsCount} NEW`, 18, 25);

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
  } else if (kind === 'toby') {
    ctx.fillStyle = '#064e3b';
    ctx.fillRect(10, 10, 236, 22);
    ctx.fillStyle = '#6ee7b7';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(`TOBY APPLY QUEUE  •  ${jobsCount} READY`, 16, 25);
    ['Resume PDF ✓', 'Cover Letter ✓', 'Profile Auto-Fill', 'Gmail Code Sync', 'Pause at Submit'].forEach((lbl, i) => {
      const y = 44 + i * 21;
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(14, y, 228, 15);
      ctx.fillStyle = i < 2 ? '#10b981' : i === 4 ? '#f59e0b' : '#34d399';
      ctx.fillRect(14, y, 160 + (i % 3) * 20, 15);
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText(lbl, 20, y + 11);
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
    ctx.fillText('1 PAGE ✓', 142, 140);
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
  }

  // Snowy winter hills, pine trees, and a tiny cabin (drifting clouds + falling snow are animated on top)
  ctx.fillStyle = isNight ? '#c7d2fe' : '#ffffff';
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(0, 200);
  ctx.quadraticCurveTo(70, 168, 140, 198);
  ctx.quadraticCurveTo(200, 176, 256, 192);
  ctx.lineTo(256, 256);
  ctx.fill();
  const pineCol = isNight ? '#1e3a5f' : '#2f855a';
  [[34, 200, 28], [62, 193, 36], [196, 188, 32], [226, 194, 24]].forEach(([px, py, ph]) => {
    ctx.fillStyle = pineCol;
    ctx.beginPath();
    ctx.moveTo(px, py - ph);
    ctx.lineTo(px - ph * 0.42, py);
    ctx.lineTo(px + ph * 0.42, py);
    ctx.fill();
    ctx.fillStyle = isNight ? '#e0e7ff' : '#ffffff';
    ctx.beginPath();
    ctx.moveTo(px, py - ph);
    ctx.lineTo(px - ph * 0.16, py - ph * 0.62);
    ctx.lineTo(px + ph * 0.16, py - ph * 0.62);
    ctx.fill();
  });
  // Little cabin with a warm window
  ctx.fillStyle = isNight ? '#7c4a2a' : '#a0623a';
  ctx.fillRect(122, 196, 30, 20);
  ctx.fillStyle = isNight ? '#dbe4ff' : '#ffffff';
  ctx.beginPath();
  ctx.moveTo(117, 198);
  ctx.lineTo(137, 182);
  ctx.lineTo(157, 198);
  ctx.fill();
  ctx.fillStyle = isNight ? '#fde047' : '#fde68a';
  ctx.fillRect(130, 202, 8, 7);
  ctx.fillStyle = isNight ? '#dbe4ff' : '#f8fbff';
  ctx.beginPath();
  ctx.moveTo(0, 256);
  ctx.lineTo(0, 226);
  ctx.quadraticCurveTo(128, 206, 256, 228);
  ctx.lineTo(256, 256);
  ctx.fill();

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

function lerpAngle(current, target, alpha) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

function makeFramedArtTexture(kind) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 160;
  const ctx = c.getContext('2d');
  if (kind === 'sunset') {
    const grad = ctx.createLinearGradient(0, 0, 0, 160);
    grad.addColorStop(0, '#fbcfe8');
    grad.addColorStop(0.55, '#fed7aa');
    grad.addColorStop(1, '#fef3c7');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 160);
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.arc(64, 68, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#a78bfa';
    ctx.beginPath();
    ctx.moveTo(0, 160);
    ctx.lineTo(42, 92);
    ctx.lineTo(94, 160);
    ctx.fill();
    ctx.fillStyle = '#7c3aed';
    ctx.beginPath();
    ctx.moveTo(46, 160);
    ctx.lineTo(96, 86);
    ctx.lineTo(128, 134);
    ctx.lineTo(128, 160);
    ctx.fill();
  } else {
    ctx.fillStyle = '#fefce8';
    ctx.fillRect(0, 0, 128, 160);
    ctx.strokeStyle = '#15803d';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(64, 142);
    ctx.quadraticCurveTo(58, 86, 66, 26);
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    [
      [48, 108, -0.6], [80, 96, 0.6], [46, 76, -0.5],
      [82, 64, 0.55], [50, 46, -0.4], [76, 40, 0.45],
    ].forEach(([lx, ly, rot]) => {
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, 16, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLaurenCharacter() {
  const root = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({ color: '#f2c6a0', roughness: 0.55 });
  const hairMat = new THREE.MeshStandardMaterial({ color: '#2e2230', roughness: 0.6 });
  const cardiganMat = new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.55 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: '#fffbeb', roughness: 0.6 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.65 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.45 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.4, roughness: 0.25 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#1e1b24', roughness: 0.2 });
  const blushMat = new THREE.MeshStandardMaterial({ color: '#fb7185', roughness: 0.7, transparent: true, opacity: 0.55 });

  // Lower body (articulated legs so Lauren can sit at her desk OR walk smoothly around the loft!)
  const hips = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.22, 16), pantsMat);
  hips.position.y = 0.58;
  hips.castShadow = true;
  root.add(hips);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.1, 0.52, 0);
  const llMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.24, 6, 10), pantsMat);
  llMesh.position.set(0, -0.19, 0);
  llMesh.castShadow = true;
  leftLeg.add(llMesh);
  const lShoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.19), shoeMat);
  lShoe.position.set(0, -0.37, 0.04);
  lShoe.castShadow = true;
  leftLeg.add(lShoe);
  root.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.1, 0.52, 0);
  const rlMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.24, 6, 10), pantsMat);
  rlMesh.position.set(0, -0.19, 0);
  rlMesh.castShadow = true;
  rightLeg.add(rlMesh);
  const rShoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.19), shoeMat);
  rShoe.position.set(0, -0.37, 0.04);
  rShoe.castShadow = true;
  rightLeg.add(rShoe);
  root.add(rightLeg);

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
    leftLeg,
    rightLeg,
    leftEye,
    rightEye,
    heldMug,
    bubbleAnchor,
  };
}

function makeTobyCharacter() {
  const root = new THREE.Group();
  const skinMat = new THREE.MeshStandardMaterial({ color: '#e5b38c', roughness: 0.55 });
  const hairMat = new THREE.MeshStandardMaterial({ color: '#2b1e16', roughness: 0.65 });
  const sweaterMat = new THREE.MeshStandardMaterial({ color: '#10b981', roughness: 0.6 });
  const collarMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.6 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.68 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.45 });
  const frameMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.3, roughness: 0.3 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#1e1b24', roughness: 0.2 });

  const hips = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.22, 16), pantsMat);
  hips.position.y = 0.58;
  hips.castShadow = true;
  root.add(hips);

  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.1, 0.52, 0);
  const llMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.24, 6, 10), pantsMat);
  llMesh.position.set(0, -0.19, 0);
  llMesh.castShadow = true;
  leftLeg.add(llMesh);
  const lShoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.19), shoeMat);
  lShoe.position.set(0, -0.37, 0.04);
  leftLeg.add(lShoe);
  root.add(leftLeg);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.1, 0.52, 0);
  const rlMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.24, 6, 10), pantsMat);
  rlMesh.position.set(0, -0.19, 0);
  rlMesh.castShadow = true;
  rightLeg.add(rlMesh);
  const rShoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.19), shoeMat);
  rShoe.position.set(0, -0.37, 0.04);
  rightLeg.add(rShoe);
  root.add(rightLeg);

  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.68, 0);
  root.add(torsoGroup);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.29, 8, 16), sweaterMat);
  torso.position.y = 0.26;
  torso.castShadow = true;
  torsoGroup.add(torso);

  // Crisp white shirt collar peeking out of emerald knit sweater
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.032, 8, 18), collarMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, 0.45, 0.03);
  torsoGroup.add(collar);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.67, 0.02);
  torsoGroup.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.285, 22, 22), skinMat);
  head.castShadow = true;
  headGroup.add(head);

  // Short wavy hair + festive holiday green-and-white knit beanie!
  const hairCap = new THREE.Mesh(new THREE.SphereGeometry(0.298, 20, 20, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
  hairCap.position.y = 0.02;
  hairCap.rotation.x = -0.12;
  headGroup.add(hairCap);
  const beanieDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
    new THREE.MeshStandardMaterial({ color: '#059669', roughness: 0.8 }),
  );
  beanieDome.position.set(0, 0.14, -0.02);
  beanieDome.rotation.x = -0.18;
  headGroup.add(beanieDome);
  const beanieCuff = new THREE.Mesh(
    new THREE.TorusGeometry(0.255, 0.045, 8, 22),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }),
  );
  beanieCuff.rotation.x = Math.PI / 2 - 0.18;
  beanieCuff.position.set(0, 0.16, -0.02);
  headGroup.add(beanieCuff);
  const beaniePom = new THREE.Mesh(
    new THREE.SphereGeometry(0.068, 10, 10),
    new THREE.MeshStandardMaterial({ color: '#fde047', roughness: 0.85 }),
  );
  beaniePom.position.set(0, 0.42, -0.08);
  headGroup.add(beaniePom);

  // Eyes + rectangular dark glasses + warm smile
  const leftEye = new THREE.Group();
  const rightEye = new THREE.Group();
  [[-0.092, leftEye], [0.092, rightEye]].forEach(([x, eg]) => {
    eg.position.set(x, 0.01, 0.252);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 12), eyeMat);
    eg.add(pupil);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 8), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    glint.position.set(0.011, 0.012, 0.026);
    eg.add(glint);
    headGroup.add(eg);
  });
  [-0.092, 0.092].forEach((x) => {
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.08, 0.014), frameMat);
    rim.position.set(x, 0.01, 0.275);
    const lens = new THREE.Mesh(
      new THREE.BoxGeometry(0.085, 0.056, 0.018),
      new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.28 }),
    );
    rim.add(lens);
    headGroup.add(rim);
  });
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.014, 0.014), frameMat);
  bridge.position.set(0, 0.018, 0.276);
  headGroup.add(bridge);

  const smile = new THREE.Mesh(
    new THREE.TorusGeometry(0.042, 0.009, 8, 16, Math.PI),
    new THREE.MeshStandardMaterial({ color: '#7c2d12' }),
  );
  smile.position.set(0, -0.068, 0.265);
  smile.rotation.z = Math.PI;
  headGroup.add(smile);

  const leftArm = new THREE.Group();
  leftArm.position.set(-0.26, 0.38, 0.03);
  const laMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.24, 6, 10), sweaterMat);
  laMesh.position.set(0, -0.13, 0.12);
  laMesh.rotation.x = Math.PI * 0.34;
  laMesh.castShadow = true;
  leftArm.add(laMesh);
  const lHand = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 10), skinMat);
  lHand.position.set(0, -0.22, 0.26);
  leftArm.add(lHand);
  torsoGroup.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.26, 0.38, 0.03);
  const raMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.24, 6, 10), sweaterMat);
  raMesh.position.set(0, -0.13, 0.12);
  raMesh.rotation.x = Math.PI * 0.34;
  raMesh.castShadow = true;
  rightArm.add(raMesh);
  const rHand = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 10), skinMat);
  rHand.position.set(0, -0.22, 0.26);
  rightArm.add(rHand);
  torsoGroup.add(rightArm);

  // Cute teal travel mug attached to right hand
  const heldMug = new THREE.Group();
  const mugBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.056, 0.048, 0.11, 14),
    new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.35 }),
  );
  heldMug.add(mugBody);
  heldMug.position.set(0, -0.18, 0.33);
  heldMug.visible = false;
  rightArm.add(heldMug);

  const bubbleAnchor = new THREE.Object3D();
  bubbleAnchor.position.set(0, 1.44, 0);
  torsoGroup.add(bubbleAnchor);

  return {
    root,
    torsoGroup,
    headGroup,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    leftEye,
    rightEye,
    heldMug,
    bubbleAnchor,
  };
}

function makeMochiCat() {
  // Cozy pink cat bed stays in the lounge while Mochi freely roams the room!
  const bedGroup = new THREE.Group();
  const cushion = new THREE.Mesh(
    new THREE.CylinderGeometry(0.56, 0.62, 0.14, 24),
    new THREE.MeshStandardMaterial({ color: '#fbcfe8', roughness: 0.85 }),
  );
  cushion.position.y = 0.07;
  cushion.castShadow = true;
  cushion.receiveShadow = true;
  bedGroup.add(cushion);

  const bedRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.49, 0.075, 10, 24),
    new THREE.MeshStandardMaterial({ color: '#f9a8d4', roughness: 0.85 }),
  );
  bedRim.rotation.x = Math.PI / 2;
  bedRim.position.y = 0.14;
  bedGroup.add(bedRim);

  // Mochi's free-roaming body (oriented facing +Z so atan2(dx, dz) turns her smoothly!)
  const root = new THREE.Group();
  const catGroup = new THREE.Group();
  catGroup.position.y = 0.24;
  root.add(catGroup);

  const creamMat = new THREE.MeshStandardMaterial({ color: '#fff7ed', roughness: 0.7 });
  const gingerMat = new THREE.MeshStandardMaterial({ color: '#fb923c', roughness: 0.65 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#1f2937' });
  const pinkMat = new THREE.MeshStandardMaterial({ color: '#f472b6' });
  const collarMat = new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.4 });
  const bellMat = new THREE.MeshStandardMaterial({ color: '#fbbf24', metalness: 0.5, roughness: 0.25 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.27, 18, 18), creamMat);
  body.scale.set(0.92, 0.76, 1.18);
  body.castShadow = true;
  catGroup.add(body);

  // Cute ginger spot on back
  const spot = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 14), gingerMat);
  spot.position.set(0.05, 0.11, -0.09);
  catGroup.add(spot);

  // Articulated Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.14, 0.25);
  catGroup.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 18, 18), creamMat);
  head.castShadow = true;
  headGroup.add(head);

  // Cute sky-blue collar + tiny gold bell
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.022, 8, 18), collarMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.set(0, -0.09, -0.04);
  headGroup.add(collar);
  const bell = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), bellMat);
  bell.position.set(0, -0.11, 0.09);
  headGroup.add(bell);

  // Ears
  [[-0.1, 0.15, 0.02], [0.1, 0.15, 0.02]].forEach(([ex, ey, ez], idx) => {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.062, 0.13, 4), idx === 0 ? gingerMat : creamMat);
    ear.position.set(ex, ey, ez);
    ear.rotation.z = idx === 0 ? 0.22 : -0.22;
    headGroup.add(ear);
  });

  // Eyes & pink nose (facing +Z)
  [-0.068, 0.068].forEach((xOff) => {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), darkMat);
    e.position.set(xOff, 0.02, 0.168);
    headGroup.add(e);
    const glint = new THREE.Mesh(
      new THREE.SphereGeometry(0.008, 6, 6),
      new THREE.MeshBasicMaterial({ color: '#ffffff' }),
    );
    glint.position.set(xOff + 0.008, 0.028, 0.186);
    headGroup.add(glint);
  });
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), pinkMat);
  nose.position.set(0, -0.025, 0.185);
  headGroup.add(nose);

  // Four animated little walking paws!
  const paws = [];
  [
    [-0.11, -0.14, 0.15],
    [0.11, -0.14, 0.15],
    [-0.11, -0.14, -0.14],
    [0.11, -0.14, -0.14],
  ].forEach(([px, py, pz], idx) => {
    const pawPivot = new THREE.Group();
    pawPivot.position.set(px, py + 0.06, pz);
    const pawMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.042, 0.09, 6, 8),
      idx === 1 ? gingerMat : creamMat,
    );
    pawMesh.position.y = -0.06;
    pawMesh.castShadow = true;
    pawPivot.add(pawMesh);
    catGroup.add(pawPivot);
    paws.push(pawPivot);
  });

  // Swishing ginger tail (at -Z)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.04, -0.28);
  const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.28, 6, 8), gingerMat);
  tail.position.set(0, 0.13, -0.11);
  tail.rotation.x = -0.68;
  tailPivot.add(tail);
  catGroup.add(tailPivot);

  return { bedGroup, root, catGroup, headGroup, tailPivot, paws };
}

export function createCozyOfficeScene({
  container,
  onSelectObject,
  onBubbleProject,
  onTobyBubbleProject,
  onIdleActivity,
  onTobyIdleActivity,
  initialJobsCount = 15,
  initialTobyQueueCount = 15,
}) {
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

  // Soft Woven Holiday Rug (tartan border + cream snowflake center)
  const rug = new THREE.Mesh(
    new THREE.CylinderGeometry(2.25, 2.25, 0.035, 48),
    new THREE.MeshStandardMaterial({ map: makeTartanRugTexture(), roughness: 0.95 }),
  );
  rug.scale.set(1.25, 1, 0.9);
  rug.position.set(0.3, 0.02, 0.7);
  rug.receiveShadow = true;
  loft.add(rug);

  const rugInner = new THREE.Mesh(
    new THREE.CylinderGeometry(1.75, 1.75, 0.04, 48),
    new THREE.MeshStandardMaterial({ map: makeCreamRugTexture(), roughness: 0.95 }),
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

  // ---------------- DESK #2: TOBY'S APPLICATION COPILOT WORKSTATION ----------------
  const desk2Group = new THREE.Group();
  desk2Group.position.set(-2.5, 0, 1.9);
  desk2Group.rotation.y = Math.PI / 2;
  desk2Group.add(makeDeskBase('#10b981'));

  const tobyScreenMat = new THREE.MeshBasicMaterial({ map: makeMonitorTexture('toby', initialTobyQueueCount) });
  const tobyMonStand = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.22, 0.14),
    new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.4 }),
  );
  tobyMonStand.position.set(-0.1, 1.08, -0.28);
  desk2Group.add(tobyMonStand);
  const tobyMonFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.54, 0.05),
    new THREE.MeshStandardMaterial({ color: '#1e293b' }),
  );
  tobyMonFrame.position.set(-0.1, 1.38, -0.24);
  tobyMonFrame.castShadow = true;
  desk2Group.add(tobyMonFrame);
  const tobyScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.48), tobyScreenMat);
  tobyScreen.position.set(-0.1, 1.38, -0.212);
  desk2Group.add(tobyScreen);

  const tobyKb = new THREE.Mesh(
    new THREE.BoxGeometry(0.58, 0.03, 0.2),
    new THREE.MeshStandardMaterial({ color: '#d1fae5', roughness: 0.4 }),
  );
  tobyKb.position.set(-0.1, 0.99, 0.14);
  desk2Group.add(tobyKb);

  // Toby's Mint Swivel Chair
  const tobyChair = new THREE.Group();
  tobyChair.position.set(-0.1, 0, 0.82);
  const tcSeat = new THREE.Mesh(
    new THREE.CylinderGeometry(0.32, 0.3, 0.1, 18),
    new THREE.MeshStandardMaterial({ color: '#6ee7b7', roughness: 0.65 }),
  );
  tcSeat.position.y = 0.52;
  tcSeat.castShadow = true;
  tobyChair.add(tcSeat);
  const tcBack = new THREE.Mesh(
    new THREE.BoxGeometry(0.54, 0.48, 0.1),
    new THREE.MeshStandardMaterial({ color: '#10b981', roughness: 0.65 }),
  );
  tcBack.position.set(0, 0.8, 0.26);
  tcBack.castShadow = true;
  tobyChair.add(tcBack);
  const tcPole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.48, 10), new THREE.MeshStandardMaterial({ color: '#475569' }));
  tcPole.position.y = 0.24;
  tobyChair.add(tcPole);
  const tcFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.05, 12), new THREE.MeshStandardMaterial({ color: '#475569' }));
  tcFoot.position.y = 0.03;
  tobyChair.add(tcFoot);
  desk2Group.add(tobyChair);

  // Floating amber help beacon above Toby's desk when waiting_user!
  const tobyBeacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.14, 0),
    new THREE.MeshStandardMaterial({ color: '#fbbf24', emissive: '#f59e0b', emissiveIntensity: 0.9 }),
  );
  tobyBeacon.position.set(-0.1, 1.98, -0.2);
  tobyBeacon.visible = false;
  desk2Group.add(tobyBeacon);

  loft.add(desk2Group);
  markClickable(desk2Group, 'toby');

  // Toby 3D Character (placed in loft space so he can roam & pet Mochi when idle!)
  const toby = makeTobyCharacter();
  const TOBY_DESK_POS = new THREE.Vector3(-1.68, 0.04, 2.0);
  toby.root.position.copy(TOBY_DESK_POS);
  toby.root.rotation.y = -Math.PI / 2; // Facing Desk #2 monitor at X = -2.5
  loft.add(toby.root);
  markClickable(toby.root, 'toby');

  // Floating green form cards when Toby is filling applications!
  const tobyFormsGroup = new THREE.Group();
  const tobyForms = [];
  for (let i = 0; i < 4; i++) {
    const fc = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.012, 0.22),
      new THREE.MeshStandardMaterial({ color: i % 2 === 0 ? '#ecfdf5' : '#a7f3d0', emissive: '#10b981', emissiveIntensity: 0.25 }),
    );
    fc.userData = { phase: i * 1.4 };
    tobyFormsGroup.add(fc);
    tobyForms.push(fc);
  }
  tobyFormsGroup.visible = false;
  loft.add(tobyFormsGroup);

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

  // Espresso bar cute extras: glass pastry dome + pink frosted donut + stacked mugs!
  const pastryPlate = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.16, 0.03, 18),
    new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35 }),
  );
  pastryPlate.position.set(3.45, 0.94, 0.52);
  loft.add(pastryPlate);
  const donut = new THREE.Mesh(
    new THREE.TorusGeometry(0.075, 0.032, 10, 18),
    new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.45 }),
  );
  donut.rotation.x = Math.PI / 2;
  donut.position.set(3.45, 0.985, 0.52);
  loft.add(donut);
  const pastryDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
    new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.32, roughness: 0.08 }),
  );
  pastryDome.position.set(3.45, 0.955, 0.52);
  loft.add(pastryDome);
  [
    [3.42, 0.98, 0.22, '#fef08a'],
    [3.56, 0.98, 0.18, '#bfdbfe'],
  ].forEach(([mx, my, mz, col]) => {
    const mug = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.048, 0.1, 14),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.35 }),
    );
    mug.position.set(mx, my, mz);
    mug.castShadow = true;
    loft.add(mug);
  });

  // Cozy Pastel Beanbag Chair + Soft Throw Pillow
  const beanbag = new THREE.Mesh(
    new THREE.SphereGeometry(0.76, 20, 18),
    new THREE.MeshStandardMaterial({ color: '#fdba74', roughness: 0.88 }),
  );
  beanbag.scale.set(1.08, 0.72, 1.05);
  beanbag.position.set(2.95, 0.44, 2.95);
  beanbag.castShadow = true;
  beanbag.receiveShadow = true;
  loft.add(beanbag);

  const floorPillow = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.16, 0.48),
    new THREE.MeshStandardMaterial({ color: '#c4b5fd', roughness: 0.88 }),
  );
  floorPillow.position.set(2.15, 0.09, 3.65);
  floorPillow.rotation.y = 0.42;
  floorPillow.castShadow = true;
  floorPillow.receiveShadow = true;
  loft.add(floorPillow);

  // ---------------- CUTE ROOM DECORATIONS ----------------
  // 1. Warm Twinkling Fairy String Lights draped along Back & Left Top Beams
  const fairyBulbs = [];
  const fairyColors = ['#ef4444', '#22c55e', '#facc15', '#fde68a', '#60a5fa'];
  const wireMat = new THREE.MeshBasicMaterial({ color: '#8b6f5c' });
  for (let i = 0; i < 11; i++) {
    const tNorm = i / 10;
    const x = -4.0 + tNorm * 8.0;
    const sag = Math.sin(tNorm * Math.PI * 2) * 0.16;
    const y = 4.22 - Math.abs(sag);
    const mat = new THREE.MeshStandardMaterial({
      color: fairyColors[i % fairyColors.length],
      emissive: fairyColors[i % fairyColors.length],
      emissiveIntensity: 0.55,
      roughness: 0.2,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), mat);
    bulb.position.set(x, y, -4.32);
    bulb.userData = { phase: i * 0.7 };
    loft.add(bulb);
    fairyBulbs.push(bulb);
  }
  for (let i = 0; i < 10; i++) {
    const tNorm = i / 9;
    const z = -3.8 + tNorm * 7.6;
    const sag = Math.sin(tNorm * Math.PI * 2) * 0.16;
    const y = 4.22 - Math.abs(sag);
    const mat = new THREE.MeshStandardMaterial({
      color: fairyColors[(i + 1) % fairyColors.length],
      emissive: fairyColors[(i + 1) % fairyColors.length],
      emissiveIntensity: 0.55,
      roughness: 0.2,
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), mat);
    bulb.position.set(-4.32, y, z);
    bulb.userData = { phase: i * 0.8 + 1.5 };
    loft.add(bulb);
    fairyBulbs.push(bulb);
  }
  const backWire = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.015, 0.015), wireMat);
  backWire.position.set(0, 4.25, -4.33);
  loft.add(backWire);
  const leftWire = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.015, 7.8), wireMat);
  leftWire.position.set(-4.33, 4.25, 0);
  loft.add(leftWire);

  // 2. Cozy Mini Bookshelf on Back Wall (between Clock & Mail Chute)
  const shelfGroup = new THREE.Group();
  shelfGroup.position.set(1.92, 0, -4.16);
  const shelfWood = new THREE.MeshStandardMaterial({ color: '#e6c39c', roughness: 0.6 });
  [-0.5, 0.5].forEach((sx) => {
    const side = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.55, 0.42), shelfWood);
    side.position.set(sx, 0.775, 0);
    side.castShadow = true;
    shelfGroup.add(side);
  });
  [0.12, 0.62, 1.12, 1.55].forEach((sy) => {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.06, 0.44), shelfWood);
    plank.position.set(0, sy, 0);
    plank.castShadow = true;
    plank.receiveShadow = true;
    shelfGroup.add(plank);
  });
  // Colorful miniature books
  const bookPalette = ['#f472b6', '#60a5fa', '#34d399', '#fbbf24', '#c084fc', '#fb923c'];
  for (let b = 0; b < 6; b++) {
    const bh = 0.24 + (b % 3) * 0.05;
    const book = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, bh, 0.26),
      new THREE.MeshStandardMaterial({ color: bookPalette[b], roughness: 0.55 }),
    );
    book.position.set(-0.34 + b * 0.11, 0.65 + bh / 2, 0.02);
    shelfGroup.add(book);
  }
  for (let b = 0; b < 4; b++) {
    const bh = 0.22 + (b % 2) * 0.06;
    const book = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, bh, 0.24),
      new THREE.MeshStandardMaterial({ color: bookPalette[(b + 3) % bookPalette.length], roughness: 0.55 }),
    );
    book.position.set(-0.32 + b * 0.11, 1.15 + bh / 2, 0.02);
    shelfGroup.add(book);
  }
  // Tiny cute teddy bear plushie on top shelf!
  const bearMat = new THREE.MeshStandardMaterial({ color: '#c88a55', roughness: 0.85 });
  const bearBody = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 12), bearMat);
  bearBody.position.set(0.24, 1.69, 0.02);
  shelfGroup.add(bearBody);
  const bearHead = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 12), bearMat);
  bearHead.position.set(0.24, 1.84, 0.03);
  shelfGroup.add(bearHead);
  [-0.06, 0.06].forEach((ex) => {
    const bEar = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), bearMat);
    bEar.position.set(0.24 + ex, 1.91, 0.02);
    shelfGroup.add(bEar);
  });
  // Cute mini succulent on top shelf left
  const shelfPlant = makePlant(0.42, '#f9a8d4');
  shelfPlant.position.set(-0.26, 1.58, 0.02);
  shelfGroup.add(shelfPlant);
  loft.add(shelfGroup);

  // 3. Cute Framed Pastel Wall Art on Left Wall (on both sides of the window)
  [
    [-4.34, 2.65, -2.75, 'sunset'],
    [-4.34, 2.65, 2.35, 'botanical'],
  ].forEach(([ax, ay, az, kind]) => {
    const artGroup = new THREE.Group();
    artGroup.position.set(ax, ay, az);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.04, 0.82), trimMat);
    artGroup.add(frame);
    const canvasMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.7, 0.92),
      new THREE.MeshBasicMaterial({ map: makeFramedArtTexture(kind) }),
    );
    canvasMesh.rotation.y = Math.PI / 2;
    canvasMesh.position.x = 0.04;
    artGroup.add(canvasMesh);
    loft.add(artGroup);
  });

  // 4. Window Sill Goodies (tiny succulents, pastel book stack & ceramic figurine)
  const sillPlant1 = makePlant(0.36, '#fb923c');
  sillPlant1.position.set(-4.22, 1.53, -1.32);
  loft.add(sillPlant1);
  const sillPlant2 = makePlant(0.32, '#93c5fd');
  sillPlant2.position.set(-4.22, 1.53, 0.82);
  loft.add(sillPlant2);
  ['#fbcfe8', '#fde68a', '#a7f3d0'].forEach((col, i) => {
    const sb = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.05, 0.3),
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.6 }),
    );
    sb.position.set(-4.22, 1.555 + i * 0.052, -0.78);
    sb.rotation.y = (i - 1) * 0.08;
    loft.add(sb);
  });

  // 5. Cozy Vinyl Record Player on Side Table (under Arched Window)
  const vinylGroup = new THREE.Group();
  vinylGroup.position.set(-3.82, 0, -0.3);
  const sideTable = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.72, 0.88),
    new THREE.MeshStandardMaterial({ color: '#f3dcc0', roughness: 0.58 }),
  );
  sideTable.position.y = 0.36;
  sideTable.castShadow = true;
  sideTable.receiveShadow = true;
  vinylGroup.add(sideTable);
  const ttBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.1, 0.56),
    new THREE.MeshStandardMaterial({ color: '#fce7f3', roughness: 0.4 }),
  );
  ttBody.position.set(0, 0.77, 0);
  ttBody.castShadow = true;
  vinylGroup.add(ttBody);
  const vinylDisc = new THREE.Group();
  vinylDisc.position.set(0, 0.83, -0.02);
  const discMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.21, 0.21, 0.015, 24),
    new THREE.MeshStandardMaterial({ color: '#1e1b24', roughness: 0.25 }),
  );
  vinylDisc.add(discMesh);
  const discLabel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.07, 0.018, 16),
    new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.4 }),
  );
  vinylDisc.add(discLabel);
  const discStripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.02, 0.014),
    new THREE.MeshStandardMaterial({ color: '#fde047' }),
  );
  discStripe.position.x = 0.09;
  vinylDisc.add(discStripe);
  vinylGroup.add(vinylDisc);
  const toneArm = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 0.025, 0.24),
    new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.6, roughness: 0.25 }),
  );
  toneArm.position.set(0.16, 0.86, 0.08);
  toneArm.rotation.y = -0.35;
  vinylGroup.add(toneArm);
  loft.add(vinylGroup);
  markClickable(vinylGroup, 'vinyl');

  // Floating pastel music notes above Vinyl Record Player
  const musicNotes = [];
  const noteColors = ['#f472b6', '#a78bfa', '#38bdf8'];
  for (let i = 0; i < 3; i++) {
    const ng = new THREE.Group();
    const nMat = new THREE.MeshBasicMaterial({ color: noteColors[i], transparent: true, opacity: 0.75 });
    const nHead = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), nMat);
    const nStem = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.14, 0.016), nMat);
    nStem.position.set(0.036, 0.06, 0);
    ng.add(nHead, nStem);
    ng.position.set(-3.82, 1.05 + i * 0.28, -0.3);
    ng.userData = { phase: i * 0.33, mat: nMat };
    loft.add(ng);
    musicNotes.push(ng);
  }

  // 6. Warm Sunbeam Patch near Window (where Mochi loves to nap!)
  const sunbeamMat = new THREE.MeshBasicMaterial({
    color: '#fef3c7',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const sunbeamPatch = new THREE.Mesh(new THREE.CircleGeometry(0.85, 28), sunbeamMat);
  sunbeamPatch.rotation.x = -Math.PI / 2;
  sunbeamPatch.scale.set(1.25, 0.85, 1);
  sunbeamPatch.position.set(-1.05, 0.045, 0.2);
  loft.add(sunbeamPatch);

  // 7. Cute Cat Tree & Scratching Post for Mochi (between Espresso Bar & Beanbag, zero overlap!)
  const catTree = new THREE.Group();
  catTree.position.set(3.68, 0, 1.42);
  const ctBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.45, 0.1, 20),
    new THREE.MeshStandardMaterial({ color: '#f3dcc0', roughness: 0.65 }),
  );
  ctBase.position.y = 0.05;
  ctBase.castShadow = true;
  ctBase.receiveShadow = true;
  catTree.add(ctBase);
  const ctPost = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.11, 0.92, 14),
    new THREE.MeshStandardMaterial({ color: '#d6b48c', roughness: 0.92 }),
  );
  ctPost.position.y = 0.54;
  ctPost.castShadow = true;
  catTree.add(ctPost);
  const ctPerch = new THREE.Mesh(
    new THREE.CylinderGeometry(0.36, 0.34, 0.1, 20),
    new THREE.MeshStandardMaterial({ color: '#fed7aa', roughness: 0.85 }),
  );
  ctPerch.position.y = 1.02;
  ctPerch.castShadow = true;
  catTree.add(ctPerch);
  const ctArch = new THREE.Mesh(
    new THREE.TorusGeometry(0.16, 0.02, 8, 16, Math.PI),
    new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.5 }),
  );
  ctArch.position.set(-0.24, 1.02, 0);
  catTree.add(ctArch);
  // Swinging pink pom-pom toy!
  const pomPivot = new THREE.Group();
  pomPivot.position.set(-0.32, 0.96, 0);
  const pomString = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 0.34, 6),
    new THREE.MeshStandardMaterial({ color: '#f9a8d4' }),
  );
  pomString.position.y = -0.17;
  pomPivot.add(pomString);
  const pomBall = new THREE.Mesh(
    new THREE.SphereGeometry(0.075, 12, 12),
    new THREE.MeshStandardMaterial({ color: '#ec4899', roughness: 0.75 }),
  );
  pomBall.position.y = -0.35;
  pomBall.castShadow = true;
  pomPivot.add(pomBall);
  catTree.add(pomPivot);
  loft.add(catTree);
  markClickable(catTree, 'mochi');

  // 8. Mochi's Food & Water Bowls on a Cute Mint Mat (front lounge, clearly visible!)
  const bowlsGroup = new THREE.Group();
  bowlsGroup.position.set(0.32, 0, 3.22);
  bowlsGroup.rotation.y = Math.PI / 2;
  const matMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.02, 0.72),
    new THREE.MeshStandardMaterial({ color: '#a7f3d0', roughness: 0.85 }),
  );
  matMesh.position.y = 0.01;
  matMesh.receiveShadow = true;
  bowlsGroup.add(matMesh);
  const foodBowl = new THREE.Mesh(
    new THREE.CylinderGeometry(0.13, 0.15, 0.09, 16),
    new THREE.MeshStandardMaterial({ color: '#f9a8d4', roughness: 0.35 }),
  );
  foodBowl.position.set(0, 0.055, -0.16);
  foodBowl.castShadow = true;
  bowlsGroup.add(foodBowl);
  const kibble = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.1, 0.03, 14),
    new THREE.MeshStandardMaterial({ color: '#92400e', roughness: 0.9 }),
  );
  kibble.position.set(0, 0.09, -0.16);
  bowlsGroup.add(kibble);
  const waterBowl = new THREE.Mesh(
    new THREE.CylinderGeometry(0.13, 0.15, 0.09, 16),
    new THREE.MeshStandardMaterial({ color: '#93c5fd', roughness: 0.35 }),
  );
  waterBowl.position.set(0, 0.055, 0.16);
  waterBowl.castShadow = true;
  bowlsGroup.add(waterBowl);
  const waterFill = new THREE.Mesh(
    new THREE.CylinderGeometry(0.105, 0.105, 0.02, 14),
    new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.1 }),
  );
  waterFill.position.set(0, 0.092, 0.16);
  bowlsGroup.add(waterFill);
  loft.add(bowlsGroup);

  // 9. Interactive Rolling Pastel Yarn Ball on Center Rug!
  const yarnBall = new THREE.Group();
  const yarnCore = new THREE.Mesh(
    new THREE.SphereGeometry(0.145, 16, 16),
    new THREE.MeshStandardMaterial({ color: '#c084fc', roughness: 0.85 }),
  );
  yarnCore.castShadow = true;
  yarnBall.add(yarnCore);
  [0, 0.9, 1.8].forEach((rot) => {
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.146, 0.018, 6, 20),
      new THREE.MeshStandardMaterial({ color: '#f472b6', roughness: 0.85 }),
    );
    band.rotation.set(rot, rot * 0.7, 0);
    yarnBall.add(band);
  });
  yarnBall.position.set(0.55, 0.165, 1.38);
  loft.add(yarnBall);
  const yarnVel = new THREE.Vector2(0, 0);

  // Mochi the Office Cat! (Bed stays at lounge; Mochi roams freely!)
  const mochi = makeMochiCat();
  const MOCHI_BED_POS = new THREE.Vector3(1.55, 0, 2.55);
  mochi.bedGroup.position.copy(MOCHI_BED_POS);
  loft.add(mochi.bedGroup);
  mochi.root.position.set(1.55, 0.12, 2.55);
  mochi.root.rotation.y = -0.6;
  loft.add(mochi.root);
  markClickable(mochi.root, 'mochi');
  markClickable(mochi.bedGroup, 'mochi');

  // Floating hearts when you or Lauren pets Mochi!
  const heartParticles = [];
  for (let i = 0; i < 6; i++) {
    const h = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.085, 0),
      new THREE.MeshBasicMaterial({ color: '#fb7185', transparent: true, opacity: 0 }),
    );
    h.position.set(1.55, 0.8, 2.55);
    h.userData = { life: 0, dx: (i - 2.5) * 0.13 };
    loft.add(h);
    heartParticles.push(h);
  }

  // Corner Potted Plants (front-left corner now holds the Christmas tree!)
  const p1 = makePlant(1.35, '#e07a5f');
  p1.position.set(-3.9, 0, -3.9);
  loft.add(p1);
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

  // ---------------- Christmas Decor, Sky Dome, Snow & Atmosphere ----------------
  const festive = createFestiveDecor({
    scene,
    loft,
    lauren,
    mochi,
    fairyBulbs,
    markClickable,
    trimMat,
    skyPlaneMat,
  });

  // Soft pulsing hover ring under clickable characters & objects
  const hoverRingMat = new THREE.MeshBasicMaterial({
    color: '#f472b6',
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.82, 1.0, 40), hoverRingMat);
  hoverRing.rotation.x = -Math.PI / 2;
  hoverRing.position.y = 0.05;
  loft.add(hoverRing);

  // Live 3D Desk Status Halos (soft glowing rings under Lauren, Toby & Celebration Desk #3)
  function makeDeskHalo(x, z, innerR, outerR, colorHex) {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(innerR, outerR, 48), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 0.044, z);
    loft.add(mesh);
    return { mesh, mat };
  }
  const laurenHalo = makeDeskHalo(-2.1, -2.4, 1.28, 1.48, '#ec4899');
  const tobyHalo = makeDeskHalo(-2.5, 1.9, 1.28, 1.48, '#10b981');
  const celebHalo = makeDeskHalo(0.95, -2.55, 1.22, 1.42, '#fbbf24');
  celebHalo.mat.opacity = 0;

  let currentTobyQueueCount = initialTobyQueueCount || 0;
  let celebrationGlowActive = false;

  let hoveredId = null;
  const HOVER_TARGETS = {
    lauren: { obj: () => lauren.root, r: 0.55 },
    toby: { obj: () => toby.root, r: 0.55 },
    mochi: { obj: () => mochi.root, r: 0.42 },
    vinyl: { obj: () => vinylGroup, r: 0.62 },
    tree: { obj: () => festive.treeGroup, r: 0.95 },
    mail: { obj: () => mailStation, r: 0.85 },
    'slot-3': { obj: () => desk3Group, r: 1.3 },
  };

  // ---------------- Interactive State, Autonomous Life & Camera Lerp ----------------
  let currentLaurenState = 'idle';
  let currentTobyState = 'idle';
  let desiredCamPos = null;
  let desiredCamTarget = null;
  let mochiBounce = 0;
  let vinylPlaying = true;
  let currentMoodKey = 'morning';
  let pomSwingEnergy = 0;

  function spawnHeartsAt(x, z, baseY = 0.72) {
    heartParticles.forEach((h, i) => {
      h.userData.life = 1.0;
      h.position.set(x + (i - 2.5) * 0.14, baseY + (i % 2) * 0.12, z + ((i % 3) - 1) * 0.08);
      h.material.opacity = 1.0;
    });
  }

  // ---- Mochi Autonomous Cat Life State Machine ----
  const MOCHI_SPOTS = {
    nap_bed: { pos: new THREE.Vector3(1.55, 0.12, 2.55), lookAt: new THREE.Vector3(0.3, 0, 1.0) },
    scratch_tree: { pos: new THREE.Vector3(2.98, 0, 1.42), lookAt: new THREE.Vector3(3.68, 0.6, 1.42) },
    snack_bowl: { pos: new THREE.Vector3(0.32, 0, 2.72), lookAt: new THREE.Vector3(0.32, 0.1, 3.22) },
    sunbeam_nap: { pos: new THREE.Vector3(-1.0, 0.02, 0.25), lookAt: new THREE.Vector3(-2.5, 0, 0.2) },
    visit_lauren: { pos: new THREE.Vector3(-1.18, 0, -0.95), lookAt: new THREE.Vector3(-2.2, 0.8, -1.58) },
    lounge_stretch: { pos: new THREE.Vector3(0.85, 0.03, 0.45), lookAt: new THREE.Vector3(0.1, 0, 1.5) },
  };
  const MOCHI_CYCLE = ['bat_yarn', 'scratch_tree', 'sunbeam_nap', 'snack_bowl', 'visit_lauren', 'nap_bed', 'lounge_stretch'];
  let mochiTask = 'nap_bed';
  let mochiTarget = MOCHI_SPOTS.nap_bed.pos.clone();
  let mochiLookAt = MOCHI_SPOTS.nap_bed.lookAt.clone();
  let mochiPhase = 'acting'; // 'walking' | 'acting'
  let mochiTimer = 3.2; // Starts roaming shortly after load!
  let mochiYarnCooldown = 0;

  function pickNextMochiTask() {
    const choices = MOCHI_CYCLE.filter((k) => k !== mochiTask);
    const next = choices[Math.floor(Math.random() * choices.length)];
    mochiTask = next;
    mochiPhase = 'walking';
    mochiTimer = 6.5 + Math.random() * 5.5;
    if (next === 'bat_yarn') {
      const toYarn = new THREE.Vector2(yarnBall.position.x - mochi.root.position.x, yarnBall.position.z - mochi.root.position.z);
      if (toYarn.length() > 0.01) toYarn.normalize();
      mochiTarget.set(
        THREE.MathUtils.clamp(yarnBall.position.x - toYarn.x * 0.42, -1.4, 2.2),
        0.02,
        THREE.MathUtils.clamp(yarnBall.position.z - toYarn.y * 0.42, -0.5, 2.3),
      );
      mochiLookAt.copy(yarnBall.position);
    } else {
      const spot = MOCHI_SPOTS[next] || MOCHI_SPOTS.nap_bed;
      mochiTarget.copy(spot.pos);
      mochiLookAt.copy(spot.lookAt);
    }
  }

  // ---- Lauren Autonomous Idle Roaming State Machine ----
  const LAUREN_ACTIVITIES = {
    desk_coffee: {
      pos: LAUREN_DESK_POS.clone(),
      faceRot: Math.PI,
      seated: true,
      mug: true,
      label: 'at desk',
      bubble: 'All caught up for now. Ready whenever you want a fresh scan.',
    },
    espresso_refill: {
      pos: new THREE.Vector3(2.58, 0.04, 0.15),
      faceRot: Math.PI * 0.5,
      seated: false,
      mug: true,
      label: 'coffee break',
      bubble: 'Grabbing a fresh cup of coffee from the espresso bar.',
    },
    pet_mochi: {
      pos: new THREE.Vector3(0.85, 0.04, 2.0), // Dynamically recalculated toward Mochi's live position!
      faceRot: 0,
      seated: false,
      mug: false,
      label: 'with Mochi',
      bubble: 'Taking a quick break to hang out with Mochi.',
    },
    play_vinyl: {
      pos: new THREE.Vector3(-2.95, 0.04, -0.3),
      faceRot: -Math.PI * 0.5,
      seated: false,
      mug: false,
      label: 'music break',
      bubble: 'Putting on a record while waiting for new postings.',
    },
    check_books: {
      pos: new THREE.Vector3(1.92, 0.04, -3.45),
      faceRot: Math.PI,
      seated: false,
      mug: true,
      label: 'browsing',
      bubble: 'Browsing the bookshelf while things are quiet.',
    },
    window_view: {
      pos: new THREE.Vector3(-3.05, 0.04, -0.85),
      faceRot: -Math.PI * 0.5,
      seated: false,
      mug: true,
      label: 'relaxing',
      bubble: 'Nice view out the window today. Let me know when you want a scan.',
    },
    stretch_rug: {
      pos: new THREE.Vector3(0.25, 0.04, 0.45),
      faceRot: 0.35,
      seated: false,
      mug: false,
      label: 'stretching',
      bubble: 'Stretching my legs for a minute before the next batch.',
    },
  };
  const LAUREN_IDLE_CYCLE = ['pet_mochi', 'espresso_refill', 'play_vinyl', 'window_view', 'desk_coffee', 'check_books', 'stretch_rug'];
  const CENTER_HUB = new THREE.Vector3(-0.15, 0.04, 0.15);
  const DESK_EXIT_HUB = new THREE.Vector3(-0.85, 0.04, -0.75);

  let laurenIdleActivity = 'desk_coffee';
  let laurenWaypoints = [];
  let laurenIdlePhase = 'acting'; // 'walking' | 'acting'
  let laurenIdleTimer = 3.8; // Starts wandering shortly after page load!
  let laurenPetHeartTimer = 0;

  function buildSafePath(fromPos, toPos) {
    const pts = [];
    const dist = Math.hypot(toPos.x - fromPos.x, toPos.z - fromPos.z);
    if (dist > 2.2) {
      // Route via open floor hubs so Lauren walks neatly around Desks #1, #2, and #3
      if (fromPos.z < -1.1 || toPos.z < -1.1) {
        pts.push(DESK_EXIT_HUB.clone());
      }
      if (dist > 3.2) {
        pts.push(CENTER_HUB.clone());
      }
    }
    pts.push(toPos.clone());
    return pts;
  }

  function emitIdleBubbleFor(actKey) {
    if (currentLaurenState !== 'idle' || !onIdleActivity) return;
    const cfg = LAUREN_ACTIVITIES[actKey] || LAUREN_ACTIVITIES.desk_coffee;
    onIdleActivity({ activity: actKey, label: cfg.label, bubble: cfg.bubble });
  }

  function pickNextLaurenIdleActivity() {
    const pool = LAUREN_IDLE_CYCLE.filter((k) => k !== laurenIdleActivity);
    // Slight preference to go say hi to Mochi so it happens regularly!
    const next = Math.random() < 0.32 && laurenIdleActivity !== 'pet_mochi'
      ? 'pet_mochi'
      : pool[Math.floor(Math.random() * pool.length)];

    laurenIdleActivity = next;
    laurenIdlePhase = 'walking';
    laurenIdleTimer = 7.5 + Math.random() * 5.0;
    laurenPetHeartTimer = 0;

    let dest = LAUREN_ACTIVITIES[next].pos.clone();
    if (next === 'pet_mochi') {
      // Walk to a cozy spot right beside Mochi's live location!
      const dx = lauren.root.position.x - mochi.root.position.x;
      const dz = lauren.root.position.z - mochi.root.position.z;
      const len = Math.hypot(dx, dz) || 1;
      dest.set(
        THREE.MathUtils.clamp(mochi.root.position.x + (dx / len) * 0.78, -1.6, 2.4),
        0.04,
        THREE.MathUtils.clamp(mochi.root.position.z + (dz / len) * 0.78, -0.8, 2.55),
      );
      LAUREN_ACTIVITIES.pet_mochi.pos.copy(dest);
    }
    laurenWaypoints = buildSafePath(lauren.root.position, dest);
    emitIdleBubbleFor(next);
  }

  // ---- Toby Autonomous Idle Roaming State Machine ----
  const TOBY_ACTIVITIES = {
    desk_ready: {
      pos: TOBY_DESK_POS.clone(),
      faceRot: -Math.PI / 2,
      seated: true,
      mug: true,
      label: 'at desk',
      bubble: 'Ready whenever you want me to fill out roles from Lauren\'s sheet.',
    },
    pet_mochi: {
      pos: new THREE.Vector3(0.45, 0.04, 1.85),
      faceRot: 0,
      seated: false,
      mug: false,
      label: 'with Mochi',
      bubble: 'Giving Mochi a quick scratch behind the ears.',
    },
    admire_tree: {
      pos: new THREE.Vector3(-2.35, 0.04, 3.25),
      faceRot: -Math.PI * 0.65,
      seated: false,
      mug: true,
      label: 'by the tree',
      bubble: 'Checking out the Christmas tree while waiting for your signal.',
    },
    espresso_bar: {
      pos: new THREE.Vector3(2.55, 0.04, -0.35),
      faceRot: Math.PI * 0.5,
      seated: false,
      mug: true,
      label: 'coffee break',
      bubble: 'Grabbing a quick espresso before the next application.',
    },
    chat_lauren: {
      pos: new THREE.Vector3(-1.15, 0.04, -1.05),
      faceRot: -Math.PI * 0.72,
      seated: false,
      mug: false,
      label: 'syncing up',
      bubble: 'Checking in with Lauren on today\'s top matches.',
    },
  };
  const TOBY_IDLE_CYCLE = ['desk_ready', 'pet_mochi', 'admire_tree', 'espresso_bar', 'chat_lauren'];
  let tobyIdleActivity = 'desk_ready';
  let tobyWaypoints = [];
  let tobyIdlePhase = 'acting';
  let tobyIdleTimer = 5.6;
  let tobyPetHeartTimer = 0;

  function emitTobyIdleBubbleFor(actKey) {
    if (currentTobyState !== 'idle' || !onTobyIdleActivity) return;
    const cfg = TOBY_ACTIVITIES[actKey] || TOBY_ACTIVITIES.desk_ready;
    onTobyIdleActivity({ activity: actKey, label: cfg.label, bubble: cfg.bubble });
  }

  function pickNextTobyIdleActivity() {
    const pool = TOBY_IDLE_CYCLE.filter((k) => k !== tobyIdleActivity);
    const next = pool[Math.floor(Math.random() * pool.length)];
    tobyIdleActivity = next;
    tobyIdlePhase = 'walking';
    tobyIdleTimer = 8.0 + Math.random() * 5.0;
    tobyPetHeartTimer = 0;

    const dest = TOBY_ACTIVITIES[next].pos.clone();
    if (next === 'pet_mochi') {
      const dx = toby.root.position.x - mochi.root.position.x;
      const dz = toby.root.position.z - mochi.root.position.z;
      const len = Math.hypot(dx, dz) || 1;
      dest.set(
        THREE.MathUtils.clamp(mochi.root.position.x + (dx / len) * 0.82, -1.2, 2.2),
        0.04,
        THREE.MathUtils.clamp(mochi.root.position.z + (dz / len) * 0.82, -0.5, 2.55),
      );
      TOBY_ACTIVITIES.pet_mochi.pos.copy(dest);
    }
    tobyWaypoints = buildSafePath(toby.root.position, dest);
    emitTobyIdleBubbleFor(next);
  }

  function setTobyState(stateKey) {
    const next = stateKey || 'idle';
    if (next !== currentTobyState) {
      currentTobyState = next;
      if (next !== 'idle') {
        tobyWaypoints = buildSafePath(toby.root.position, TOBY_DESK_POS);
      } else {
        tobyIdleTimer = 5.0;
        emitTobyIdleBubbleFor(tobyIdleActivity);
      }
    }
  }

  function updateTobyQueueCount(count) {
    currentTobyQueueCount = Number(count) || 0;
    tobyScreenMat.map = makeMonitorTexture('toby', count);
    tobyScreenMat.needsUpdate = true;
  }

  function setCelebrationGlow(active) {
    celebrationGlowActive = Boolean(active);
  }

  function setMood(moodKey) {
    currentMoodKey = moodKey || 'morning';
    const m = MOODS[currentMoodKey] || MOODS.morning;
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
    sunbeamMat.opacity = currentMoodKey === 'night' ? 0.0 : currentMoodKey === 'sunset' ? 0.22 : 0.28;
    skyPlaneMat.map = makeWindowSkyTexture(m.windowSkyTop, m.windowSkyBot, currentMoodKey === 'night');
    skyPlaneMat.needsUpdate = true;
    festive.setMood(currentMoodKey);
  }

  function setCameraPreset(presetKey) {
    if (presetKey === 'lauren') {
      const lp = lauren.root.position;
      desiredCamTarget = new THREE.Vector3(lp.x, 1.5, lp.z);
      desiredCamPos = new THREE.Vector3(lp.x + 4.4, 4.3, lp.z + 5.2);
      return;
    }
    if (presetKey === 'toby') {
      const tp = toby.root.position;
      desiredCamTarget = new THREE.Vector3(tp.x, 1.5, tp.z);
      desiredCamPos = new THREE.Vector3(tp.x + 4.8, 4.3, tp.z + 4.6);
      return;
    }
    const p = CAMERA_PRESETS[presetKey] || CAMERA_PRESETS.overview;
    desiredCamPos = new THREE.Vector3(...p.pos);
    desiredCamTarget = new THREE.Vector3(...p.target);
  }

  function setLaurenState(stateKey) {
    const next = stateKey || 'idle';
    if (next !== currentLaurenState) {
      currentLaurenState = next;
      if (next !== 'idle') {
        // Immediately route back to Desk #1 (or Mail Chute during delivering) to work!
        const workDest = next === 'delivering' ? LAUREN_MAIL_POS : LAUREN_DESK_POS;
        laurenWaypoints = buildSafePath(lauren.root.position, workDest);
      } else {
        laurenIdleTimer = 4.0;
        emitIdleBubbleFor(laurenIdleActivity);
      }
    }
  }

  function updateJobsCount(count) {
    radarScreenMat.map = makeMonitorTexture('radar', count);
    radarScreenMat.needsUpdate = true;
  }

  function triggerPetMochi() {
    mochiBounce = 1.0;
    mochiPhase = 'acting';
    mochiTimer = Math.max(mochiTimer, 3.5);
    spawnHeartsAt(mochi.root.position.x, mochi.root.position.z, 0.76);
  }

  function toggleVinyl() {
    vinylPlaying = !vinylPlaying;
    return vinylPlaying;
  }

  function setVinylPlaying(playing) {
    vinylPlaying = Boolean(playing);
  }

  // Pointer raycasting for clicking desks, Lauren, Mail Chute, Vinyl Player, or Mochi
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let pointerDownPos = { x: 0, y: 0 };

  function onPointerDown(e) {
    pointerDownPos = { x: e.clientX, y: e.clientY };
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
    hoveredId = hits.length > 0 ? hits[0].object.userData.interactId : null;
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
      let info = null;
      if (id === 'mochi') {
        triggerPetMochi();
      } else if (id === 'tree') {
        info = { mode: festive.onTreeClick() };
      }
      if (onSelectObject) onSelectObject(id, info);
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
    const dt = Math.min(clock.getDelta(), 0.08);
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

    // Warm fairy lights twinkle (cozier in Sunset & Night!)
    const fairyBase = currentMoodKey === 'night' ? 1.55 : currentMoodKey === 'sunset' ? 1.0 : 0.45;
    fairyBulbs.forEach((b) => {
      b.material.emissiveIntensity = fairyBase + Math.sin(t * 2.4 + b.userData.phase) * 0.28;
    });

    // Vinyl Record Player spin & floating pastel music notes
    if (vinylPlaying) {
      vinylDisc.rotation.y -= dt * 1.9;
    }
    musicNotes.forEach((n) => {
      n.visible = vinylPlaying;
      if (vinylPlaying) {
        const cyc = (t * 0.38 + n.userData.phase) % 1;
        n.position.set(
          -3.82 + Math.sin(t * 2.2 + n.userData.phase * 6) * 0.14,
          1.02 + cyc * 0.95,
          -0.3 + Math.cos(t * 1.8 + n.userData.phase * 6) * 0.12,
        );
        n.rotation.y = t * 1.2;
        n.userData.mat.opacity = Math.sin(cyc * Math.PI) * 0.82;
      }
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

    // Rolling Yarn Ball physics (clamped gently to the center rug area)
    if (yarnVel.lengthSq() > 0.0001) {
      yarnBall.position.x += yarnVel.x * dt;
      yarnBall.position.z += yarnVel.y * dt;
      yarnBall.rotation.z -= yarnVel.x * dt * 4.5;
      yarnBall.rotation.x += yarnVel.y * dt * 4.5;
      // Bounce softly inside rug bounds
      if (yarnBall.position.x < -1.1 || yarnBall.position.x > 2.0) {
        yarnVel.x *= -0.7;
        yarnBall.position.x = THREE.MathUtils.clamp(yarnBall.position.x, -1.1, 2.0);
      }
      if (yarnBall.position.z < -0.3 || yarnBall.position.z > 2.15) {
        yarnVel.y *= -0.7;
        yarnBall.position.z = THREE.MathUtils.clamp(yarnBall.position.z, -0.3, 2.15);
      }
      yarnVel.multiplyScalar(Math.pow(0.24, dt));
    }

    // Cat Tree dangling pom-pom sway
    pomSwingEnergy = Math.max(0, pomSwingEnergy - dt * 0.55);
    pomPivot.rotation.z = Math.sin(t * 5.2) * (0.06 + pomSwingEnergy * 0.45);
    pomPivot.rotation.x = Math.cos(t * 4.1) * (0.03 + pomSwingEnergy * 0.25);

    // ---------------- MOCHI AUTONOMOUS CAT AI ----------------
    const laurenPettingMochiNow =
      currentLaurenState === 'idle' && laurenIdleActivity === 'pet_mochi' && laurenIdlePhase === 'acting';

    let mochiWalking = false;
    if (laurenPettingMochiNow) {
      // Pause happily and turn toward Lauren while she pets Mochi!
      const dx = lauren.root.position.x - mochi.root.position.x;
      const dz = lauren.root.position.z - mochi.root.position.z;
      mochi.root.rotation.y = lerpAngle(mochi.root.rotation.y, Math.atan2(dx, dz), 0.1);
      mochi.headGroup.rotation.x = -0.22;
      mochi.headGroup.rotation.y = Math.sin(t * 3.2) * 0.14;
      mochi.tailPivot.rotation.y = Math.sin(t * 6.5) * 0.48;
      mochi.paws.forEach((p) => { p.rotation.x *= 0.85; });
    } else if (mochiPhase === 'walking') {
      const dx = mochiTarget.x - mochi.root.position.x;
      const dz = mochiTarget.z - mochi.root.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.08) {
        mochiWalking = true;
        const speed = 1.05;
        const step = Math.min(dist, speed * dt);
        mochi.root.position.x += (dx / dist) * step;
        mochi.root.position.z += (dz / dist) * step;
        const desiredY = mochiTask === 'nap_bed' && dist < 0.45 ? 0.12 : 0.02;
        mochi.root.position.y += (desiredY - mochi.root.position.y) * 0.14;
        mochi.root.rotation.y = lerpAngle(mochi.root.rotation.y, Math.atan2(dx, dz), 0.14);
        // Cute trotting paw gait!
        mochi.paws[0].rotation.x = Math.sin(t * 14) * 0.55;
        mochi.paws[3].rotation.x = Math.sin(t * 14) * 0.55;
        mochi.paws[1].rotation.x = -Math.sin(t * 14) * 0.55;
        mochi.paws[2].rotation.x = -Math.sin(t * 14) * 0.55;
        mochi.tailPivot.rotation.y = Math.sin(t * 5.2) * 0.35;
        mochi.headGroup.rotation.x = 0;
        mochi.headGroup.rotation.y = 0;
      } else {
        mochiPhase = 'acting';
        mochi.paws.forEach((p) => { p.rotation.x = 0; });
      }
    } else {
      // Performing cute cat activity at destination!
      mochiTimer -= dt;
      mochiYarnCooldown = Math.max(0, mochiYarnCooldown - dt);
      const lx = mochiLookAt.x - mochi.root.position.x;
      const lz = mochiLookAt.z - mochi.root.position.z;
      mochi.root.rotation.y = lerpAngle(mochi.root.rotation.y, Math.atan2(lx, lz), 0.08);
      mochi.paws.forEach((p) => { p.rotation.x *= 0.85; });

      if (mochiTask === 'scratch_tree') {
        // Playfully paw at the cat tree pom-pom!
        mochi.paws[1].rotation.x = -0.85 + Math.sin(t * 10) * 0.4;
        mochi.headGroup.rotation.x = -0.25;
        mochi.tailPivot.rotation.y = Math.sin(t * 6) * 0.42;
        pomSwingEnergy = 1.0;
      } else if (mochiTask === 'bat_yarn') {
        // Bat the yarn ball so it rolls across the rug!
        mochi.paws[0].rotation.x = -0.75 + Math.sin(t * 9) * 0.38;
        mochi.headGroup.rotation.x = 0.22;
        mochi.tailPivot.rotation.y = Math.sin(t * 6.5) * 0.45;
        if (mochiYarnCooldown <= 0 && mochi.root.position.distanceTo(yarnBall.position) < 0.72) {
          const angle = Math.random() * Math.PI * 2;
          yarnVel.set(Math.cos(angle) * 1.25, Math.sin(angle) * 1.25);
          mochiBounce = 0.55;
          mochiYarnCooldown = 2.4;
        }
      } else if (mochiTask === 'snack_bowl') {
        // Happy little nibbling bob!
        mochi.headGroup.rotation.x = 0.45 + Math.sin(t * 8) * 0.14;
        mochi.tailPivot.rotation.y = Math.sin(t * 4) * 0.28;
      } else if (mochiTask === 'visit_lauren') {
        // Look up curiously toward Lauren!
        const tx = lauren.root.position.x - mochi.root.position.x;
        const tz = lauren.root.position.z - mochi.root.position.z;
        mochi.root.rotation.y = lerpAngle(mochi.root.rotation.y, Math.atan2(tx, tz), 0.1);
        mochi.headGroup.rotation.x = -0.32;
        mochi.headGroup.rotation.y = Math.sin(t * 1.8) * 0.18;
        mochi.tailPivot.rotation.y = Math.sin(t * 4.5) * 0.35;
      } else {
        // Cozy nap on bed or sunbeam stretch!
        mochi.headGroup.rotation.x = 0.12;
        mochi.headGroup.rotation.y = Math.sin(t * 0.9) * 0.15;
        mochi.tailPivot.rotation.y = Math.sin(t * 2.2) * 0.2;
      }

      if (mochiTimer <= 0) {
        pickNextMochiTask();
      }
    }

    // Mochi bounce & breathing
    if (mochiBounce > 0.01) {
      mochi.catGroup.position.y = 0.24 + Math.sin(mochiBounce * Math.PI) * 0.3;
      mochi.catGroup.scale.set(1 + mochiBounce * 0.07, 1 + mochiBounce * 0.09, 1 + mochiBounce * 0.07);
      mochiBounce = Math.max(0, mochiBounce - 0.032);
    } else if (mochiWalking) {
      mochi.catGroup.position.y = 0.24 + Math.abs(Math.sin(t * 14)) * 0.04;
      mochi.catGroup.scale.set(1, 1, 1);
    } else {
      const napSquish = (mochiTask === 'nap_bed' || mochiTask === 'sunbeam_nap') && !laurenPettingMochiNow ? 0.92 : 1.0;
      mochi.catGroup.position.y = 0.22 + Math.sin(t * 2.2) * 0.016;
      mochi.catGroup.scale.set(1, napSquish, 1);
    }

    // Floating hearts particle update
    heartParticles.forEach((h) => {
      if (h.userData.life > 0) {
        h.userData.life = Math.max(0, h.userData.life - 0.016);
        h.position.y += 0.022;
        h.rotation.y += 0.08;
        h.material.opacity = h.userData.life;
      }
    });

    // ---------------- LAUREN CHARACTER ANIMATION & AUTONOMOUS IDLE ROAMING ----------------
    const blinkCycle = t % 4.2;
    const eyeScaleY = blinkCycle > 4.02 ? 0.12 : 1.0;
    lauren.leftEye.scale.y = eyeScaleY;
    lauren.rightEye.scale.y = eyeScaleY;

    radarGroup.visible = currentLaurenState === 'searching';
    papersGroup.visible = currentLaurenState === 'tailoring';
    confettiGroup.visible = currentLaurenState === 'celebrating';

    // Helper to walk Lauren cleanly along her waypoint queue
    function advanceLaurenWalk(speed = 1.35) {
      if (laurenWaypoints.length === 0) return false;
      const wp = laurenWaypoints[0];
      const dx = wp.x - lauren.root.position.x;
      const dz = wp.z - lauren.root.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.07) {
        const step = Math.min(dist, speed * dt);
        lauren.root.position.x += (dx / dist) * step;
        lauren.root.position.z += (dz / dist) * step;
        lauren.root.rotation.y = lerpAngle(lauren.root.rotation.y, Math.atan2(dx, dz), 0.15);
        // Natural walking legs, arms & gentle bounce!
        lauren.leftLeg.rotation.x = Math.sin(t * 9.5) * 0.52;
        lauren.rightLeg.rotation.x = -Math.sin(t * 9.5) * 0.52;
        lauren.leftArm.rotation.x = -Math.sin(t * 9.5) * 0.35;
        lauren.rightArm.rotation.x = lauren.heldMug.visible ? -0.35 : Math.sin(t * 9.5) * 0.35;
        lauren.torsoGroup.rotation.x = 0.06;
        lauren.headGroup.rotation.x = 0;
        lauren.headGroup.rotation.y = Math.sin(t * 2.5) * 0.1;
        lauren.root.position.y = 0.04 + Math.abs(Math.sin(t * 9.5)) * 0.055;
        return true;
      }
      lauren.root.position.x = wp.x;
      lauren.root.position.z = wp.z;
      laurenWaypoints.shift();
      return laurenWaypoints.length > 0;
    }

    if (currentLaurenState !== 'idle') {
      // Active Working Mode! (searching, tailoring, delivering, celebrating)
      lauren.heldMug.visible = false;
      const walkingToStation = advanceLaurenWalk(1.95);
      if (!walkingToStation) {
        const targetPos = currentLaurenState === 'delivering' ? LAUREN_MAIL_POS : LAUREN_DESK_POS;
        const targetRotY = currentLaurenState === 'delivering' ? Math.PI * 0.68 : Math.PI;
        lauren.root.position.x += (targetPos.x - lauren.root.position.x) * 0.12;
        lauren.root.position.z += (targetPos.z - lauren.root.position.z) * 0.12;
        lauren.root.rotation.y = lerpAngle(lauren.root.rotation.y, targetRotY, 0.12);
        const seatedLegRot = currentLaurenState === 'delivering' ? 0 : -Math.PI * 0.34;
        lauren.leftLeg.rotation.x += (seatedLegRot - lauren.leftLeg.rotation.x) * 0.15;
        lauren.rightLeg.rotation.x += (seatedLegRot - lauren.rightLeg.rotation.x) * 0.15;
        lauren.headGroup.rotation.x = 0;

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
        }
      }
    } else {
      // Autonomous Cozy Idle Roaming!
      const act = LAUREN_ACTIVITIES[laurenIdleActivity] || LAUREN_ACTIVITIES.desk_coffee;
      lauren.heldMug.visible = Boolean(act.mug);

      if (laurenIdlePhase === 'walking') {
        const stillWalking = advanceLaurenWalk(1.3);
        if (!stillWalking) {
          laurenIdlePhase = 'acting';
          if (laurenIdleActivity === 'play_vinyl' && !vinylPlaying) {
            vinylPlaying = true;
          }
          if (laurenIdleActivity === 'pet_mochi') {
            mochiBounce = 0.95;
            spawnHeartsAt(mochi.root.position.x, mochi.root.position.z, 0.78);
            laurenPetHeartTimer = 2.6;
          }
        }
      } else {
        laurenIdleTimer -= dt;
        const seatedLegRot = act.seated ? -Math.PI * 0.34 : 0;
        lauren.leftLeg.rotation.x += (seatedLegRot - lauren.leftLeg.rotation.x) * 0.14;
        lauren.rightLeg.rotation.x += (seatedLegRot - lauren.rightLeg.rotation.x) * 0.14;
        lauren.root.position.y = 0.04;

        if (laurenIdleActivity === 'pet_mochi') {
          // Face Mochi, lean down gently, and pet her while hearts float up!
          const mx = mochi.root.position.x - lauren.root.position.x;
          const mz = mochi.root.position.z - lauren.root.position.z;
          lauren.root.rotation.y = lerpAngle(lauren.root.rotation.y, Math.atan2(mx, mz), 0.12);
          lauren.torsoGroup.rotation.x = 0.34;
          lauren.headGroup.rotation.x = 0.25;
          lauren.headGroup.rotation.y = Math.sin(t * 2.2) * 0.12;
          lauren.leftArm.rotation.x = 0.15;
          lauren.rightArm.rotation.x = -0.58 + Math.sin(t * 6.5) * 0.18;
          laurenPetHeartTimer -= dt;
          if (laurenPetHeartTimer <= 0) {
            mochiBounce = 0.75;
            spawnHeartsAt(mochi.root.position.x, mochi.root.position.z, 0.78);
            laurenPetHeartTimer = 2.8;
          }
        } else if (laurenIdleActivity === 'play_vinyl') {
          lauren.root.rotation.y = lerpAngle(lauren.root.rotation.y, act.faceRot, 0.1);
          lauren.torsoGroup.rotation.x = Math.sin(t * 3.0) * 0.05;
          lauren.headGroup.rotation.x = Math.sin(t * 6.0) * 0.08;
          lauren.headGroup.rotation.y = Math.sin(t * 1.5) * 0.16;
          lauren.leftArm.rotation.x = -0.15 + Math.sin(t * 3.0) * 0.08;
          lauren.rightArm.rotation.x = -0.15 - Math.sin(t * 3.0) * 0.08;
        } else if (laurenIdleActivity === 'stretch_rug') {
          lauren.root.rotation.y = lerpAngle(lauren.root.rotation.y, act.faceRot, 0.1);
          const stretch = (Math.sin(t * 1.4) + 1) * 0.5;
          lauren.torsoGroup.rotation.x = -0.06 * stretch;
          lauren.headGroup.rotation.x = 0;
          lauren.headGroup.rotation.y = Math.sin(t * 1.1) * 0.25;
          lauren.leftArm.rotation.x = -0.1 - stretch * 0.95;
          lauren.rightArm.rotation.x = -0.1 - stretch * 0.95;
        } else {
          // Desk coffee, espresso refill, browsing bookshelf, or admiring window view
          lauren.root.rotation.y = lerpAngle(lauren.root.rotation.y, act.faceRot, 0.1);
          lauren.torsoGroup.rotation.x = Math.sin(t * 1.6) * 0.04;
          lauren.headGroup.rotation.x = 0;
          lauren.headGroup.rotation.y = Math.sin(t * 0.95) * 0.22;
          lauren.leftArm.rotation.x = 0.05;
          const sip = Math.max(0, Math.sin(t * 1.1));
          lauren.rightArm.rotation.x = -0.25 - sip * 0.52;
        }

        if (laurenIdleTimer <= 0) {
          pickNextLaurenIdleActivity();
        }
      }
    }

    // ---------------- TOBY CHARACTER ANIMATION & AUTONOMOUS IDLE ROAMING ----------------
    const tobyBlink = (t + 1.9) % 4.6;
    const tobyEyeY = tobyBlink > 4.44 ? 0.12 : 1.0;
    toby.leftEye.scale.y = tobyEyeY;
    toby.rightEye.scale.y = tobyEyeY;

    tobyFormsGroup.visible = currentTobyState === 'filling';
    tobyBeacon.visible = currentTobyState === 'waiting_user';
    if (tobyBeacon.visible) {
      tobyBeacon.rotation.y = t * 2.6;
      tobyBeacon.position.y = 1.98 + Math.sin(t * 4.5) * 0.1;
    }

    function advanceTobyWalk(speed = 1.25) {
      if (tobyWaypoints.length === 0) return false;
      const wp = tobyWaypoints[0];
      const dx = wp.x - toby.root.position.x;
      const dz = wp.z - toby.root.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.07) {
        const step = Math.min(dist, speed * dt);
        toby.root.position.x += (dx / dist) * step;
        toby.root.position.z += (dz / dist) * step;
        toby.root.rotation.y = lerpAngle(toby.root.rotation.y, Math.atan2(dx, dz), 0.15);
        toby.leftLeg.rotation.x = Math.sin(t * 9.0) * 0.5;
        toby.rightLeg.rotation.x = -Math.sin(t * 9.0) * 0.5;
        toby.leftArm.rotation.x = -Math.sin(t * 9.0) * 0.34;
        toby.rightArm.rotation.x = toby.heldMug.visible ? -0.35 : Math.sin(t * 9.0) * 0.34;
        toby.torsoGroup.rotation.x = 0.05;
        toby.headGroup.rotation.x = 0;
        toby.headGroup.rotation.y = Math.sin(t * 2.2) * 0.1;
        toby.root.position.y = 0.04 + Math.abs(Math.sin(t * 9.0)) * 0.05;
        return true;
      }
      toby.root.position.x = wp.x;
      toby.root.position.z = wp.z;
      tobyWaypoints.shift();
      return tobyWaypoints.length > 0;
    }

    if (currentTobyState !== 'idle') {
      toby.heldMug.visible = false;
      const walkingToDesk = advanceTobyWalk(1.85);
      if (!walkingToDesk) {
        toby.root.position.x += (TOBY_DESK_POS.x - toby.root.position.x) * 0.14;
        toby.root.position.z += (TOBY_DESK_POS.z - toby.root.position.z) * 0.14;
        toby.root.rotation.y = lerpAngle(toby.root.rotation.y, -Math.PI / 2, 0.14);
        toby.leftLeg.rotation.x += (-Math.PI * 0.34 - toby.leftLeg.rotation.x) * 0.15;
        toby.rightLeg.rotation.x += (-Math.PI * 0.34 - toby.rightLeg.rotation.x) * 0.15;
        toby.headGroup.rotation.x = 0;

        if (currentTobyState === 'filling') {
          toby.torsoGroup.rotation.x = 0.12;
          toby.headGroup.rotation.y = Math.sin(t * 3.2) * 0.14;
          toby.leftArm.rotation.x = -0.3 + Math.sin(t * 15) * 0.15;
          toby.rightArm.rotation.x = -0.3 + Math.cos(t * 15) * 0.15;
          toby.root.position.y = 0.04 + Math.abs(Math.sin(t * 7)) * 0.02;
          tobyForms.forEach((fc) => {
            const cyc = (t * 0.65 + fc.userData.phase) % 1;
            fc.position.set(
              -2.35 + Math.cos(t * 2 + fc.userData.phase) * 0.22,
              1.15 + cyc * 1.25,
              1.85 + Math.sin(t * 2 + fc.userData.phase) * 0.25,
            );
            fc.rotation.set(cyc * 1.1, t * 2 + fc.userData.phase, cyc * 0.5);
          });
        } else if (currentTobyState === 'waiting_user') {
          // Raising hand & waving gently for Nitin to review/click Submit!
          toby.torsoGroup.rotation.x = -0.02;
          toby.headGroup.rotation.y = Math.sin(t * 2.5) * 0.22;
          toby.leftArm.rotation.x = -0.15;
          toby.rightArm.rotation.x = -1.25 + Math.sin(t * 7.5) * 0.28;
          toby.root.position.y = 0.04;
        } else {
          // Celebrating submitted application!
          toby.torsoGroup.rotation.x = -0.05;
          toby.headGroup.rotation.y = Math.sin(t * 3.5) * 0.22;
          toby.leftArm.rotation.x = -1.1 + Math.sin(t * 8.5) * 0.24;
          toby.rightArm.rotation.x = -1.1 + Math.cos(t * 8.5) * 0.24;
          toby.root.position.y = 0.04 + Math.abs(Math.sin(t * 5.0)) * 0.18;
        }
      }
    } else {
      const act = TOBY_ACTIVITIES[tobyIdleActivity] || TOBY_ACTIVITIES.desk_ready;
      toby.heldMug.visible = Boolean(act.mug);

      if (tobyIdlePhase === 'walking') {
        const stillWalking = advanceTobyWalk(1.2);
        if (!stillWalking) {
          tobyIdlePhase = 'acting';
          if (tobyIdleActivity === 'pet_mochi') {
            mochiBounce = 0.9;
            spawnHeartsAt(mochi.root.position.x, mochi.root.position.z, 0.78);
            tobyPetHeartTimer = 2.8;
          }
        }
      } else {
        tobyIdleTimer -= dt;
        const seatedLegRot = act.seated ? -Math.PI * 0.34 : 0;
        toby.leftLeg.rotation.x += (seatedLegRot - toby.leftLeg.rotation.x) * 0.14;
        toby.rightLeg.rotation.x += (seatedLegRot - toby.rightLeg.rotation.x) * 0.14;
        toby.root.position.y = 0.04;

        if (tobyIdleActivity === 'pet_mochi') {
          const mx = mochi.root.position.x - toby.root.position.x;
          const mz = mochi.root.position.z - toby.root.position.z;
          toby.root.rotation.y = lerpAngle(toby.root.rotation.y, Math.atan2(mx, mz), 0.12);
          toby.torsoGroup.rotation.x = 0.32;
          toby.headGroup.rotation.x = 0.24;
          toby.headGroup.rotation.y = Math.sin(t * 2.0) * 0.12;
          toby.leftArm.rotation.x = 0.15;
          toby.rightArm.rotation.x = -0.56 + Math.sin(t * 6.0) * 0.16;
          tobyPetHeartTimer -= dt;
          if (tobyPetHeartTimer <= 0) {
            mochiBounce = 0.7;
            spawnHeartsAt(mochi.root.position.x, mochi.root.position.z, 0.78);
            tobyPetHeartTimer = 2.9;
          }
        } else {
          toby.root.rotation.y = lerpAngle(toby.root.rotation.y, act.faceRot, 0.1);
          toby.torsoGroup.rotation.x = Math.sin(t * 1.4 + 1) * 0.04;
          toby.headGroup.rotation.x = 0;
          toby.headGroup.rotation.y = Math.sin(t * 0.85 + 1.2) * 0.22;
          toby.leftArm.rotation.x = 0.04;
          const sip = Math.max(0, Math.sin(t * 1.0 + 1.4));
          toby.rightArm.rotation.x = act.mug ? -0.25 - sip * 0.48 : 0.06;
        }

        if (tobyIdleTimer <= 0) {
          pickNextTobyIdleActivity();
        }
      }
    }

    // Update festive Christmas decor, sky dome, snowfall, sunrays, tree lights & Mochi nap Zzz
    const mochiNappingNow =
      !laurenPettingMochiNow &&
      mochiPhase === 'acting' &&
      (mochiTask === 'nap_bed' || mochiTask === 'sunbeam_nap');
    festive.update({
      t,
      dt,
      mochiNapping: mochiNappingNow,
      mochiPos: mochi.root.position,
    });

    // Subtle pulsing ground highlight ring when hovering interactive objects
    const hoverCfg = hoveredId ? HOVER_TARGETS[hoveredId] : null;
    if (hoverCfg) {
      const obj = hoverCfg.obj();
      hoverRing.position.x += (obj.position.x - hoverRing.position.x) * 0.25;
      hoverRing.position.z += (obj.position.z - hoverRing.position.z) * 0.25;
      const pulse = hoverCfg.r * (1 + Math.sin(t * 4.5) * 0.05);
      hoverRing.scale.set(pulse, pulse, 1);
      hoverRingMat.opacity += (0.55 - hoverRingMat.opacity) * 0.2;
    } else {
      hoverRingMat.opacity += (0 - hoverRingMat.opacity) * 0.2;
    }

    // Live 3D Desk Status Halos
    const nightBoost = currentMoodKey === 'night' ? 1.35 : 1.0;
    const laurenActive = currentLaurenState !== 'idle';
    const laurenTargetColor = currentLaurenState === 'celebrating' || celebrationGlowActive ? '#fbbf24' : '#ec4899';
    laurenHalo.mat.color.set(laurenTargetColor);
    const laurenTargetOp = (laurenActive ? 0.34 + Math.sin(t * 3.8) * 0.14 : 0.09 + Math.sin(t * 1.4) * 0.03) * nightBoost;
    laurenHalo.mat.opacity += (Math.min(0.65, laurenTargetOp) - laurenHalo.mat.opacity) * 0.12;
    const lScale = laurenActive ? 1 + Math.sin(t * 3.8) * 0.035 : 1;
    laurenHalo.mesh.scale.set(lScale, lScale, 1);

    const tobyHasWork = currentTobyQueueCount > 0 || currentTobyState !== 'idle';
    const tobyTargetColor = celebrationGlowActive ? '#fbbf24' : currentTobyState === 'waiting_user' ? '#f59e0b' : '#10b981';
    tobyHalo.mat.color.set(tobyTargetColor);
    const tobyTargetOp = (tobyHasWork ? 0.24 + Math.sin(t * 2.6 + 1.1) * 0.10 : 0.06) * nightBoost;
    tobyHalo.mat.opacity += (Math.min(0.58, tobyTargetOp) - tobyHalo.mat.opacity) * 0.12;
    const tScale = tobyHasWork ? 1 + Math.sin(t * 2.6 + 1.1) * 0.025 : 1;
    tobyHalo.mesh.scale.set(tScale, tScale, 1);

    const celebTargetOp = celebrationGlowActive ? (0.35 + Math.sin(t * 4.2) * 0.16) * nightBoost : 0;
    celebHalo.mat.opacity += (Math.min(0.68, celebTargetOp) - celebHalo.mat.opacity) * 0.1;
    const cScale = celebrationGlowActive ? 1 + Math.sin(t * 4.2) * 0.04 : 1;
    celebHalo.mesh.scale.set(cScale, cScale, 1);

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

    // Project Lauren's & Toby's thought bubbles to screen coordinates
    if (onBubbleProject) {
      lauren.bubbleAnchor.getWorldPosition(projVec);
      projVec.project(camera);
      const sx = (projVec.x * 0.5 + 0.5) * renderer.domElement.clientWidth;
      const sy = (-projVec.y * 0.5 + 0.5) * renderer.domElement.clientHeight;
      const visible = projVec.z < 1 && sx > -80 && sx < renderer.domElement.clientWidth + 80;
      onBubbleProject({ x: sx, y: sy, visible });
    }
    if (onTobyBubbleProject) {
      toby.bubbleAnchor.getWorldPosition(projVec);
      projVec.project(camera);
      const sx = (projVec.x * 0.5 + 0.5) * renderer.domElement.clientWidth;
      const sy = (-projVec.y * 0.5 + 0.5) * renderer.domElement.clientHeight;
      const visible = projVec.z < 1 && sx > -80 && sx < renderer.domElement.clientWidth + 80;
      onTobyBubbleProject({ x: sx, y: sy, visible });
    }
  }

  animate();

  return {
    setMood,
    setCameraPreset,
    setLaurenState,
    setTobyState,
    updateJobsCount,
    updateTobyQueueCount,
    setCelebrationGlow,
    triggerPetMochi,
    toggleVinyl,
    setVinylPlaying,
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
