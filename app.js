import * as THREE from './vendor/three/build/three.module.min.js';
import { OrbitControls } from './vendor/three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from './vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from './vendor/three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from './vendor/three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './vendor/three/examples/jsm/postprocessing/OutputPass.js';

// -----------------------------------------------------------------------------
// DOM Refs
// -----------------------------------------------------------------------------
const wrap = document.getElementById('canvas-wrap');
const loaderEl = document.getElementById('loader');
const loaderSub = document.getElementById('loader-sub');
const progressFill = document.getElementById('progress-fill');
const hintPill = document.getElementById('hint-pill');
const toastEl = document.getElementById('toast');
const modalEl = document.getElementById('wish-modal');
const btnWish = document.getElementById('btn-wish');
const btnCloseModal = document.getElementById('btn-close-modal');
const btnSpin = document.getElementById('btn-spin');
const btnMusic = document.getElementById('btn-music');
const wishInput = document.getElementById('wish-input');
const btnLaunchWish = document.getElementById('btn-launch-wish');
const viewBtns = Array.from(document.querySelectorAll('[data-view]'));

let toastTimer = null;
function showToast(msg, duration = 3600) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
}

// -----------------------------------------------------------------------------
// Soft Radial Glow Texture Generator (Zero External Assets!)
// -----------------------------------------------------------------------------
function makeGlowTexture(innerRgba, midRgba, outerRgba = 'rgba(0,0,0,0)', size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const half = size / 2;
  const g = ctx.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0.0, innerRgba);
  g.addColorStop(0.32, midRgba);
  g.addColorStop(1.0, outerRgba);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const snowTex = makeGlowTexture('rgba(255,255,255,1)', 'rgba(225,240,255,0.65)');
const bokehGoldTex = makeGlowTexture('rgba(255,244,205,0.95)', 'rgba(255,196,86,0.42)');
const bokehRoseTex = makeGlowTexture('rgba(255,220,210,0.9)', 'rgba(248,132,126,0.34)');
const bokehBlueTex = makeGlowTexture('rgba(220,242,255,0.9)', 'rgba(128,185,255,0.32)');
const sparkleTex = makeGlowTexture('rgba(255,252,226,1)', 'rgba(255,204,88,0.65)');
const moonHaloTex = makeGlowTexture('rgba(218,236,255,0.75)', 'rgba(130,175,245,0.22)');

// -----------------------------------------------------------------------------
// Renderer, Scene, Camera, Post-Processing
// -----------------------------------------------------------------------------
const isPortrait = () => window.innerHeight > window.innerWidth;

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  alpha: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
wrap.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x060f24, 0.036);

// Subtle PBR environment reflections for glass baubles, brass & gold ribbons
const pmrem = new THREE.PMREMGenerator(renderer);
const envTex = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
scene.environment = envTex;
if ('environmentIntensity' in scene) {
  scene.environmentIntensity = 0.42;
}
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.05, 80);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
controls.minDistance = 1.45;
controls.maxDistance = 10.5;
controls.minPolarAngle = 0.18;
controls.maxPolarAngle = Math.PI * 0.485;
controls.rotateSpeed = 0.72;
controls.zoomSpeed = 0.85;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.55;

// Camera presets (front of tree in Three.js Y-up will be synced after GLB load!)
let frontSignZ = 1; // Updated dynamically after inspecting wish_text z-coord
function getPresets() {
  const portrait = isPortrait();
  const s = frontSignZ;
  return {
    hero: {
      pos: new THREE.Vector3(portrait ? 0.65 : 0.85, portrait ? 1.55 : 1.45, s * (portrait ? 6.65 : 5.55)),
      target: new THREE.Vector3(0, portrait ? 1.24 : 1.28, 0),
    },
    plaque: {
      pos: new THREE.Vector3(0.38, 0.62, s * (portrait ? 2.55 : 2.15)),
      target: new THREE.Vector3(0, 0.34, s * 0.32),
    },
    star: {
      pos: new THREE.Vector3(0.45, 2.28, s * (portrait ? 2.65 : 2.15)),
      target: new THREE.Vector3(0, 2.40, 0),
    },
  };
}

// Smooth camera glide state
let camAnim = null;
function glideToView(key) {
  const p = getPresets()[key];
  if (!p) return;
  camAnim = {
    startPos: camera.position.clone(),
    endPos: p.pos.clone(),
    startTarget: controls.target.clone(),
    endTarget: p.target.clone(),
    t: 0,
    duration: 1.05,
  };
  viewBtns.forEach((b) => b.classList.toggle('active', b.dataset.view === key));
}

// Pause auto-rotate briefly while user drags manually
let userInteracting = false;
let idleResumeTimer = null;
controls.addEventListener('start', () => {
  userInteracting = true;
  camAnim = null;
  hintPill.classList.add('faded');
  clearTimeout(idleResumeTimer);
});
controls.addEventListener('end', () => {
  userInteracting = false;
  if (btnSpin.classList.contains('active')) {
    clearTimeout(idleResumeTimer);
    idleResumeTimer = setTimeout(() => {
      if (!userInteracting && !modalEl.classList.contains('open')) {
        controls.autoRotate = true;
      }
    }, 3500);
  }
});

// Post-processing with UnrealBloomPass (safe fallback if unsupported on exotic mobile GPUs)
let composer = null;
let bloomPass = null;
try {
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.52,
    0.42,
    0.84
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
} catch (err) {
  console.warn('Bloom fallback:', err);
  composer = null;
}

// -----------------------------------------------------------------------------
// 1. Starry Midnight Sky Dome + Twinkling Stars + Full Moon
// -----------------------------------------------------------------------------
const skyGeo = new THREE.SphereGeometry(42, 32, 24);
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    uTopColor: { value: new THREE.Color('#020612') },
    uMidColor: { value: new THREE.Color('#081736') },
    uHorizonColor: { value: new THREE.Color('#132850') },
  },
  vertexShader: `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 uTopColor;
    uniform vec3 uMidColor;
    uniform vec3 uHorizonColor;
    varying vec3 vWorldPos;
    void main() {
      float h = normalize(vWorldPos).y;
      float t1 = smoothstep(-0.08, 0.24, h);
      float t2 = smoothstep(0.18, 0.78, h);
      vec3 col = mix(uHorizonColor, uMidColor, t1);
      col = mix(col, uTopColor, t2);
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
scene.add(new THREE.Mesh(skyGeo, skyMat));

// Starfield in upper sky hemisphere
const STAR_COUNT = 460;
const starPositions = new Float32Array(STAR_COUNT * 3);
const starColors = new Float32Array(STAR_COUNT * 3);
for (let i = 0; i < STAR_COUNT; i++) {
  const theta = Math.random() * Math.PI * 2;
  const phi = Math.acos(0.12 + Math.random() * 0.88); // Upper sky dome
  const r = 34 + Math.random() * 5;
  starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
  starPositions[i * 3 + 1] = r * Math.cos(phi);
  starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

  const tint = Math.random();
  const c = tint < 0.6
    ? new THREE.Color(0xfff7e4)
    : tint < 0.85
      ? new THREE.Color(0xcce2ff)
      : new THREE.Color(0xffdfa0);
  const bright = 0.55 + Math.random() * 0.45;
  starColors[i * 3] = c.r * bright;
  starColors[i * 3 + 1] = c.g * bright;
  starColors[i * 3 + 2] = c.b * bright;
}
const starGeo = new THREE.BufferGeometry();
starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
const starMat = new THREE.PointsMaterial({
  size: 0.26,
  map: snowTex,
  vertexColors: true,
  transparent: true,
  opacity: 0.92,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});
const starField = new THREE.Points(starGeo, starMat);
scene.add(starField);

// Luminous Winter Full Moon (positioned in back-left sky; mirrored with frontSignZ later)
const moonGroup = new THREE.Group();
const moonMesh = new THREE.Mesh(
  new THREE.SphereGeometry(0.46, 28, 20),
  new THREE.MeshBasicMaterial({ color: 0xecf4ff })
);
moonGroup.add(moonMesh);
const moonHalo = new THREE.Sprite(
  new THREE.SpriteMaterial({
    map: moonHaloTex,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  })
);
moonHalo.scale.set(3.2, 3.2, 1);
moonGroup.add(moonHalo);
moonGroup.position.set(-4.6, 5.4, -15.0);
scene.add(moonGroup);

// -----------------------------------------------------------------------------
// 2. Sculpted Winter Snowfield (Y-Up, Flush Under Tree Base)
// -----------------------------------------------------------------------------
function snowY(x, z) {
  const r = Math.hypot(x, z);
  if (r < 0.88) return -0.004;
  const t = Math.min(1.0, (r - 0.88) / 1.6);
  const st = t * t * (3.0 - 2.0 * t);
  const drift =
    0.095 * Math.sin(x * 0.52 + 0.5) * Math.cos(z * 0.45 - 0.3) +
    0.045 * Math.sin(x * 1.35 + z * 1.1) +
    0.026 * Math.max(0, r - 3.5);
  const lip = 0.028 * Math.exp(-((r - 1.05) ** 2) / 0.14);
  return st * (drift + 0.02) + lip;
}

const snowGeo = new THREE.PlaneGeometry(36, 36, 90, 90);
snowGeo.rotateX(-Math.PI / 2);
const posAttr = snowGeo.attributes.position;
for (let i = 0; i < posAttr.count; i++) {
  const x = posAttr.getX(i);
  const z = posAttr.getZ(i);
  posAttr.setY(i, snowY(x, z));
}
snowGeo.computeVertexNormals();
const snowMat = new THREE.MeshStandardMaterial({
  color: 0x8eaad4,
  roughness: 0.62,
  metalness: 0.05,
});
const snowGround = new THREE.Mesh(snowGeo, snowMat);
snowGround.receiveShadow = true;
scene.add(snowGround);

// -----------------------------------------------------------------------------
// 3. Cozy Antique-Brass Snow Lanterns & Distant Pine Forest & Bokeh
// -----------------------------------------------------------------------------
const lanternMetalMat = new THREE.MeshStandardMaterial({
  color: 0x2c1d0f,
  metalness: 0.86,
  roughness: 0.32,
});
const lanternGlassMat = new THREE.MeshStandardMaterial({
  color: 0xffd288,
  emissive: 0xffa638,
  emissiveIntensity: 2.2,
  roughness: 0.2,
});

const lanternLights = [];
function createLantern(x, z, scale = 1.0) {
  const g = new THREE.Group();
  const y0 = snowY(x, z) - 0.005;
  g.position.set(x, y0, z);
  g.scale.setScalar(scale);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.05, 6), lanternMetalMat);
  base.position.y = 0.025;
  g.add(base);

  const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.22, 6), lanternGlassMat);
  glass.position.y = 0.16;
  g.add(glass);

  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3;
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.23, 6), lanternMetalMat);
    strut.position.set(0.104 * Math.cos(a), 0.16, 0.104 * Math.sin(a));
    g.add(strut);
  }

  const roof = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.11, 6), lanternMetalMat);
  roof.position.y = 0.325;
  g.add(roof);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.007, 8, 18), lanternMetalMat);
  ring.position.y = 0.395;
  g.add(ring);

  const pt = new THREE.PointLight(0xffa43c, 1.45, 5.5, 1.8);
  pt.position.set(0, 0.22, 0);
  g.add(pt);
  lanternLights.push(pt);

  scene.add(g);
  return g;
}

const lanternLeft = createLantern(-1.45, -0.25, 1.05);
const lanternRight = createLantern(1.48, -0.18, 0.96);

// Distant Winter Pine Forest Ring (Surrounding horizon so 360° orbit always feels enchanting!)
const bgPineMat = new THREE.MeshStandardMaterial({
  color: 0x061513,
  roughness: 0.92,
  metalness: 0.02,
});
function createDistantPine(x, z, height) {
  const g = new THREE.Group();
  const y0 = snowY(x, z) - 0.15;
  g.position.set(x, y0, z);
  const tiers = 5;
  for (let t = 0; t < tiers; t++) {
    const r = (0.35 - t * 0.052) * height * 0.44;
    const h = height * 0.28;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 10), bgPineMat);
    cone.position.y = 0.3 + t * (height * 0.165) + h * 0.5;
    cone.rotation.y = t * 0.5;
    g.add(cone);
  }
  scene.add(g);
}

const forestAngles = [
  [-6.8, -8.5, 5.2], [-4.5, -10.0, 5.8], [-2.9, -12.0, 4.9],
  [3.0, -11.5, 5.3], [4.9, -9.4, 5.7], [7.2, -8.0, 5.1],
  [-9.5, -3.2, 5.5], [9.4, -2.5, 5.4],
  [-8.5, 4.8, 5.0], [8.6, 5.2, 5.1],
  [-4.2, 9.8, 5.2], [4.5, 9.5, 5.3],
];
forestAngles.forEach(([x, z, h]) => createDistantPine(x, z, h));

// Floating Warm Golden Christmas Bokeh Orbs (360° Ring in Background)
const bokehSprites = [];
const bokehTextures = [bokehGoldTex, bokehGoldTex, bokehGoldTex, bokehRoseTex, bokehBlueTex];
for (let i = 0; i < 66; i++) {
  const angle = (i / 66) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
  const radius = 5.4 + Math.random() * 6.5;
  const bx = Math.cos(angle) * radius;
  const bz = Math.sin(angle) * radius;
  const by = 0.45 + Math.random() * 3.85;
  const tex = bokehTextures[Math.floor(Math.random() * bokehTextures.length)];
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    opacity: 0.42 + Math.random() * 0.44,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sp = new THREE.Sprite(mat);
  const sz = 0.28 + Math.random() * 0.48;
  sp.scale.set(sz, sz, 1);
  sp.position.set(bx, by, bz);
  sp.userData = { baseY: by, phase: Math.random() * Math.PI * 2, speed: 0.4 + Math.random() * 0.6, baseOp: mat.opacity };
  scene.add(sp);
  bokehSprites.push(sp);
}

// -----------------------------------------------------------------------------
// 4. Real-Time Gently Falling 3D Snowflakes
// -----------------------------------------------------------------------------
const SNOW_COUNT = 340;
const snowPos = new Float32Array(SNOW_COUNT * 3);
const snowSpeeds = new Float32Array(SNOW_COUNT);
const snowPhases = new Float32Array(SNOW_COUNT);
for (let i = 0; i < SNOW_COUNT; i++) {
  snowPos[i * 3] = (Math.random() - 0.5) * 14.0;
  snowPos[i * 3 + 1] = 0.1 + Math.random() * 5.2;
  snowPos[i * 3 + 2] = (Math.random() - 0.5) * 14.0;
  snowSpeeds[i] = 0.18 + Math.random() * 0.28;
  snowPhases[i] = Math.random() * Math.PI * 2;
}
const snowParticleGeo = new THREE.BufferGeometry();
snowParticleGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snowParticleMat = new THREE.PointsMaterial({
  size: 0.068,
  map: snowTex,
  color: 0xeaf4ff,
  transparent: true,
  opacity: 0.85,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});
const fallingSnow = new THREE.Points(snowParticleGeo, snowParticleMat);
scene.add(fallingSnow);

// -----------------------------------------------------------------------------
// 5. Cinema Lighting Rig (Warm Hearth Key + Cool Moon Rim + Tree Fairy Glow)
// -----------------------------------------------------------------------------
scene.add(new THREE.HemisphereLight(0x4b74b8, 0x162238, 0.52));

const keyLight = new THREE.DirectionalLight(0xffdcb0, 1.55);
keyLight.position.set(3.2, 4.2, 4.4);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 16;
const sd = 2.6;
keyLight.shadow.camera.left = -sd;
keyLight.shadow.camera.right = sd;
keyLight.shadow.camera.top = sd + 1.2;
keyLight.shadow.camera.bottom = -sd;
keyLight.shadow.bias = -0.0006;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x7cb2ff, 1.35);
rimLight.position.set(-4.0, 4.8, -3.6);
scene.add(rimLight);

// Tree practical warm interior glow lights
const treeLights = [];
[
  [0.0, 2.45, 0.12, 0xffd066, 2.2, 4.5],
  [0.32, 1.75, 0.35, 0xffb347, 1.2, 3.2],
  [-0.36, 1.45, -0.25, 0xffb347, 1.1, 3.2],
  [0.45, 0.95, -0.35, 0xffb042, 1.2, 3.4],
  [-0.45, 0.88, 0.42, 0xffb042, 1.3, 3.4],
  [0.0, 0.36, 0.95, 0xffd89c, 0.85, 2.6], // warm plaque & gift kiss light
].forEach(([x, y, z, col, intensity, dist]) => {
  const pl = new THREE.PointLight(col, intensity, dist, 1.7);
  pl.position.set(x, y, z);
  scene.add(pl);
  treeLights.push(pl);
});

// -----------------------------------------------------------------------------
// 6. Star Wish-Sparkle Burst + Shooting Wish Comet System
// -----------------------------------------------------------------------------
const burstParticles = [];
let wishComet = null;

function spawnStarBurst(origin, count = 88, upwardBias = 0.35) {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const velocities = [];
  for (let i = 0; i < count; i++) {
    positions[i * 3] = origin.x;
    positions[i * 3 + 1] = origin.y;
    positions[i * 3 + 2] = origin.z;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const spd = 0.45 + Math.random() * 1.45;
    velocities.push(
      new THREE.Vector3(
        Math.sin(phi) * Math.cos(theta) * spd,
        (Math.cos(phi) * 0.7 + upwardBias) * spd,
        Math.sin(phi) * Math.sin(theta) * spd
      )
    );
  }
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.13,
    map: sparkleTex,
    color: 0xffe49c,
    transparent: true,
    opacity: 1.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  scene.add(pts);
  burstParticles.push({ pts, velocities, age: 0, life: 2.3 });
}

function launchWishComet(starPos) {
  spawnStarBurst(starPos, 110, 0.55);
  const cometSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: sparkleTex,
      color: 0xfff0b0,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  cometSprite.scale.set(0.36, 0.36, 1);
  cometSprite.position.copy(starPos);
  scene.add(cometSprite);

  const cometLight = new THREE.PointLight(0xffd878, 3.0, 5.0, 1.5);
  cometSprite.add(cometLight);

  wishComet = {
    sprite: cometSprite,
    age: 0,
    life: 3.4,
    start: starPos.clone(),
    trailTimer: 0,
  };
}

// -----------------------------------------------------------------------------
// 7. Load Sculta Christmas Tree GLB (174 Meshes, Full PBR + Touch Raycast)
// -----------------------------------------------------------------------------
let starWorldPos = new THREE.Vector3(0, 2.43, 0);
let starHitMesh = null;
let starPulseRing = null;
const twinklingMats = [];
const starGlowMats = [];

const gltfLoader = new GLTFLoader();
gltfLoader.load(
  './christmas_tree.glb',
  (gltf) => {
    const root = gltf.scene;
    root.scale.setScalar(0.01);
    root.updateMatrixWorld(true);

    // Ground flush at Y = 0
    const box = new THREE.Box3().setFromObject(root);
    root.position.y -= box.min.y;
    root.updateMatrixWorld(true);

    // Detect front direction from wish_text position so camera faces "MAKE A WISH" straight on!
    const wishTextObj = root.getObjectByName('wish_text');
    if (wishTextObj) {
      const wp = new THREE.Vector3();
      wishTextObj.getWorldPosition(wp);
      frontSignZ = wp.z >= 0 ? 1 : -1;
    }

    // Align moon, lanterns, key light & plaque light to match frontSignZ cleanly
    const s = frontSignZ;
    moonGroup.position.set(-4.6, 5.4, -s * 14.5);
    lanternLeft.position.set(-1.45, snowY(-1.45, -s * 0.25) - 0.005, -s * 0.25);
    lanternRight.position.set(1.48, snowY(1.48, -s * 0.18) - 0.005, -s * 0.18);
    keyLight.position.set(3.2, 4.2, s * 4.4);
    rimLight.position.set(-4.0, 4.8, -s * 3.6);
    treeLights[5].position.set(0.0, 0.36, s * 0.95);

    // Upgrade PBR materials for jewel-like richness & real Bloom glow
    const upgraded = new Set();
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = true;
      obj.receiveShadow = true;

      if (obj.name === 'star_topper') {
        obj.getWorldPosition(starWorldPos);
      }

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (!m || upgraded.has(m)) return;
        upgraded.add(m);
        const n = m.name || '';

        if (n.startsWith('pine_')) {
          const idx = parseInt(n.split('_')[1] || '0', 10) || 0;
          m.color.setRGB(0.025 + idx * 0.008, 0.14 + idx * 0.028, 0.055 + idx * 0.01);
          m.roughness = 0.62;
          m.metalness = 0.04;
        } else if (n === 'warm_light' || n === 'halo_gem') {
          m.color.setHex(0xfff1c4);
          m.emissive = new THREE.Color(0xffb844);
          m.emissiveIntensity = 2.6;
          m.roughness = 0.15;
          twinklingMats.push(m);
        } else if (n === 'wish_star' || n === 'halo_gold' || n === 'star_gold') {
          m.color.setHex(0xffd76a);
          m.metalness = 0.92;
          m.roughness = 0.16;
          m.emissive = new THREE.Color(0xffbe3b);
          m.emissiveIntensity = n === 'wish_star' ? 1.85 : 1.15;
          starGlowMats.push(m);
        } else if (n === 'mini_star_gold') {
          m.color.setHex(0xffd76a);
          m.metalness = 0.92;
          m.roughness = 0.18;
          m.emissive = new THREE.Color(0xffb838);
          m.emissiveIntensity = 0.9;
        } else if (n === 'ruby_glass' || n === 'gold_glass' || n === 'silver_glass' || n === 'sapphire_glass') {
          m.metalness = n === 'gold_glass' || n === 'silver_glass' ? 0.94 : 0.78;
          m.roughness = 0.10;
          m.envMapIntensity = 1.75;
        } else if (n === 'plaque_letter_gold') {
          m.color.setHex(0xffe184);
          m.emissive = new THREE.Color(0xffc042);
          m.emissiveIntensity = 1.45;
          m.metalness = 0.9;
          m.roughness = 0.15;
        } else if (n === 'plaque_ruby') {
          m.color.setHex(0x690d19);
          m.roughness = 0.18;
          m.metalness = 0.2;
        } else if (n === 'velvet_red') {
          m.color.setHex(0x730e1b);
          m.roughness = 0.85;
        } else if (n === 'wrap_red') {
          m.color.setHex(0x9a1120);
          m.roughness = 0.36;
        } else if (n === 'walnut' || n === 'plaque_walnut') {
          m.color.setHex(0x3a1e10);
          m.roughness = 0.28;
          m.metalness = 0.08;
          m.envMapIntensity = 1.25;
        } else if (n === 'ivory_ceramic') {
          m.color.setHex(0xefe7da);
          m.roughness = 0.18;
          m.envMapIntensity = 1.3;
        } else if (n.includes('gold') || n === 'brass' || n === 'orn_cap' || n.startsWith('rib_')) {
          m.metalness = 0.90;
          m.roughness = 0.20;
          m.envMapIntensity = 1.5;
        }
      });
    });

    scene.add(root);

    // Generous invisible tap target around the Wish Star so mobile taps ALWAYS land!
    starHitMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.38, 16, 12),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    starHitMesh.position.copy(starWorldPos);
    scene.add(starHitMesh);

    // Subtle inviting golden halo pulse ring around the Wish Star
    starPulseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.275, 48),
      new THREE.MeshBasicMaterial({
        color: 0xffe08a,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    starPulseRing.position.copy(starWorldPos);
    scene.add(starPulseRing);

    // Initialize hero camera framing cleanly
    const hero = getPresets().hero;
    camera.position.copy(hero.pos);
    controls.target.copy(hero.target);
    controls.update();

    progressFill.style.width = '100%';
    loaderSub.textContent = '圣诞树已点亮 ✨';
    setTimeout(() => loaderEl.classList.add('hidden'), 320);
    setTimeout(() => hintPill.classList.add('faded'), 8500);
  },
  (xhr) => {
    if (xhr.total > 0) {
      const pct = Math.min(96, Math.max(12, Math.round((xhr.loaded / xhr.total) * 100)));
      progressFill.style.width = `${pct}%`;
      loaderSub.textContent = `正在布置彩灯与礼盒… ${pct}%`;
    }
  },
  (err) => {
    console.error('Failed to load GLB:', err);
    loaderSub.textContent = '模型加载遇到一点网络波动，请刷新重试 🎄';
  }
);

// -----------------------------------------------------------------------------
// 8. Raycasting Tap on the 3D Wish Star
// -----------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const pointerDownPos = new THREE.Vector2();

renderer.domElement.addEventListener('pointerdown', (e) => {
  pointerDownPos.set(e.clientX, e.clientY);
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (!starHitMesh) return;
  // Distinguish clean tap from drag/orbit
  const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
  if (dist > 12) return;

  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObject(starHitMesh, false);
  if (hits.length > 0) {
    openWishModal();
  }
});

// -----------------------------------------------------------------------------
// 9. Procedural Web Audio Christmas Music Box (Zero MP3 Download!)
// -----------------------------------------------------------------------------
let audioCtx = null;
let musicPlaying = false;
let musicTimer = null;
let noteIndex = 0;

// "We Wish You a Merry Christmas" gentle celesta music-box melody (Hz, duration beats)
const MELODY = [
  [392.00, 1], // G4
  [523.25, 1], [523.25, 0.5], [587.33, 0.5], [523.25, 0.5], [493.88, 0.5], // C5 C5 D5 C5 B4
  [440.00, 1], [440.00, 1], [440.00, 1], // A4 A4 A4
  [587.33, 1], [587.33, 0.5], [659.25, 0.5], [587.33, 0.5], [523.25, 0.5], // D5 D5 E5 D5 C5
  [493.88, 1], [392.00, 1], [392.00, 1], // B4 G4 G4
  [659.25, 1], [659.25, 0.5], [698.46, 0.5], [659.25, 0.5], [587.33, 0.5], // E5 E5 F5 E5 D5
  [523.25, 1], [440.00, 1], [392.00, 0.5], [392.00, 0.5], // C5 A4 G4 G4
  [440.00, 1], [587.33, 1], [493.88, 1], // A4 D5 B4
  [523.25, 2.2], [0, 0.8], // C5 rest
  // Gentle second phrase
  [392.00, 1], [523.25, 1], [523.25, 1], [523.25, 1], [493.88, 2],
  [493.88, 1], [523.25, 1], [493.88, 1], [440.00, 1], [392.00, 2],
  [587.33, 1], [659.25, 1], [587.33, 1], [523.25, 1], [783.99, 1], [392.00, 1],
  [392.00, 0.5], [392.00, 0.5], [440.00, 1], [587.33, 1], [493.88, 1], [523.25, 2.5], [0, 1.0],
];

function playBellNote(freq, durSec) {
  if (!audioCtx || freq <= 0) return;
  const now = audioCtx.currentTime;
  const osc1 = audioCtx.createOscillator();
  const osc2 = audioCtx.createOscillator();
  const gain = audioCtx.createGain();

  osc1.type = 'sine';
  osc2.type = 'triangle';
  osc1.frequency.setValueAtTime(freq, now);
  osc2.frequency.setValueAtTime(freq * 2, now); // bell overtone shimmer

  const g2 = audioCtx.createGain();
  g2.gain.setValueAtTime(0.14, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.11, now + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.75, durSec * 1.9));

  osc1.connect(gain);
  osc2.connect(g2);
  g2.connect(gain);
  gain.connect(audioCtx.destination);

  osc1.start(now);
  osc2.start(now);
  osc1.stop(now + Math.max(0.85, durSec * 2.0));
  osc2.stop(now + Math.max(0.85, durSec * 2.0));
}

function playWishChime() {
  if (!audioCtx) return;
  [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
    setTimeout(() => playBellNote(f, 1.1), idx * 95);
  });
}

function scheduleNextNote() {
  if (!musicPlaying) return;
  const [freq, beats] = MELODY[noteIndex % MELODY.length];
  noteIndex++;
  const beatMs = 430;
  playBellNote(freq, (beats * beatMs) / 1000);
  musicTimer = setTimeout(scheduleNextNote, beats * beatMs);
}

function toggleMusic() {
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    musicPlaying = !musicPlaying;
    btnMusic.classList.toggle('active', musicPlaying);
    if (musicPlaying) {
      noteIndex = 0;
      scheduleNextNote();
      showToast('🎵 圣诞八音盒已开启');
    } else {
      clearTimeout(musicTimer);
      showToast('已暂停八音盒音乐');
    }
  } catch (e) {
    showToast('当前浏览器不支持网页音频');
  }
}

// -----------------------------------------------------------------------------
// 10. UI Interactions
// -----------------------------------------------------------------------------
function openWishModal() {
  spawnStarBurst(starWorldPos, 95, 0.35);
  if (musicPlaying) playWishChime();
  modalEl.classList.add('open');
  controls.autoRotate = false;
  hintPill.classList.add('faded');
}

function closeWishModal() {
  modalEl.classList.remove('open');
  if (btnSpin.classList.contains('active')) {
    controls.autoRotate = true;
  }
}

btnWish.addEventListener('click', openWishModal);
btnCloseModal.addEventListener('click', closeWishModal);
modalEl.addEventListener('click', (e) => {
  if (e.target === modalEl) closeWishModal();
});

btnLaunchWish.addEventListener('click', () => {
  const txt = wishInput.value.trim();
  closeWishModal();
  glideToView('hero');
  launchWishComet(starWorldPos);
  if (musicPlaying) playWishChime();
  showToast(
    txt
      ? `✨ 愿望「${txt.slice(0, 18)}${txt.length > 18 ? '…' : ''}」已交给今夜星光`
      : '✨ 你的圣诞心愿已交给今夜星光，愿早日成真',
    4500
  );
  wishInput.value = '';
});

btnSpin.addEventListener('click', () => {
  const next = !btnSpin.classList.contains('active');
  btnSpin.classList.toggle('active', next);
  controls.autoRotate = next;
  showToast(next ? '已开启自动旋转' : '已暂停自动旋转', 1800);
});

btnMusic.addEventListener('click', toggleMusic);

viewBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    glideToView(btn.dataset.view);
    hintPill.classList.add('faded');
  });
});

// -----------------------------------------------------------------------------
// 11. Animation Loop
// -----------------------------------------------------------------------------
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  // Smooth camera glide
  if (camAnim) {
    camAnim.t += dt / camAnim.duration;
    const u = Math.min(1, camAnim.t);
    const ease = 1 - Math.pow(1 - u, 3);
    camera.position.lerpVectors(camAnim.startPos, camAnim.endPos, ease);
    controls.target.lerpVectors(camAnim.startTarget, camAnim.endTarget, ease);
    if (u >= 1) camAnim = null;
  }

  controls.update();

  // Gentle falling snow with soft breeze sway
  const sp = snowParticleGeo.attributes.position;
  for (let i = 0; i < SNOW_COUNT; i++) {
    let x = sp.getX(i) + Math.sin(t * 0.6 + snowPhases[i]) * 0.14 * dt;
    let y = sp.getY(i) - snowSpeeds[i] * dt;
    let z = sp.getZ(i) + Math.cos(t * 0.5 + snowPhases[i]) * 0.11 * dt;
    if (y < 0.04) {
      y = 4.8 + Math.random() * 0.8;
      x = (Math.random() - 0.5) * 14.0;
      z = (Math.random() - 0.5) * 14.0;
    }
    sp.setXYZ(i, x, y, z);
  }
  sp.needsUpdate = true;

  // Gentle twinkling on fairy lights, star topper, lanterns & bokeh
  const shimmer = 0.88 + 0.18 * Math.sin(t * 2.4);
  for (let i = 0; i < twinklingMats.length; i++) {
    twinklingMats[i].emissiveIntensity = 2.45 * shimmer;
  }
  for (let i = 0; i < starGlowMats.length; i++) {
    starGlowMats[i].emissiveIntensity = (i === 0 ? 1.85 : 1.25) * (0.9 + 0.16 * Math.sin(t * 1.9 + 0.8));
  }
  for (let i = 0; i < lanternLights.length; i++) {
    lanternLights[i].intensity = 1.42 + 0.16 * Math.sin(t * 5.2 + i * 2.1);
  }

  // Subtle inviting pulse ring around Wish Star (faces camera)
  if (starPulseRing) {
    starPulseRing.lookAt(camera.position);
    const p = (t * 0.55) % 1;
    const sc = 0.92 + p * 0.85;
    starPulseRing.scale.setScalar(sc);
    starPulseRing.material.opacity = (1 - p) * 0.42;
  }

  // Gently drifting bokeh orbs
  for (let i = 0; i < bokehSprites.length; i++) {
    const b = bokehSprites[i];
    const u = b.userData;
    b.position.y = u.baseY + Math.sin(t * u.speed + u.phase) * 0.14;
    b.material.opacity = u.baseOp * (0.78 + 0.26 * Math.sin(t * u.speed * 1.5 + u.phase));
  }

  // Update star sparkle bursts
  for (let i = burstParticles.length - 1; i >= 0; i--) {
    const b = burstParticles[i];
    b.age += dt;
    const attr = b.pts.geometry.attributes.position;
    for (let j = 0; j < b.velocities.length; j++) {
      const v = b.velocities[j];
      v.y -= 0.22 * dt; // soft fairy dust gravity
      v.multiplyScalar(0.985);
      attr.setXYZ(
        j,
        attr.getX(j) + v.x * dt,
        attr.getY(j) + v.y * dt,
        attr.getZ(j) + v.z * dt
      );
    }
    attr.needsUpdate = true;
    b.pts.material.opacity = Math.max(0, 1 - b.age / b.life);
    if (b.age >= b.life) {
      scene.remove(b.pts);
      b.pts.geometry.dispose();
      b.pts.material.dispose();
      burstParticles.splice(i, 1);
    }
  }

  // Update soaring Wish Comet
  if (wishComet) {
    wishComet.age += dt;
    const p = wishComet.age / wishComet.life;
    const spiral = p * Math.PI * 3.2;
    const rad = 0.25 + p * 1.1;
    wishComet.sprite.position.set(
      wishComet.start.x + Math.sin(spiral) * rad,
      wishComet.start.y + p * 4.4,
      wishComet.start.z - frontSignZ * p * 2.5 + Math.cos(spiral) * rad * 0.4
    );
    wishComet.sprite.material.opacity = Math.max(0, 1 - Math.max(0, (p - 0.65) / 0.35));
    wishComet.trailTimer += dt;
    if (wishComet.trailTimer > 0.16 && p < 0.82) {
      wishComet.trailTimer = 0;
      spawnStarBurst(wishComet.sprite.position.clone(), 12, -0.05);
    }
    if (p >= 1) {
      scene.remove(wishComet.sprite);
      wishComet.sprite.material.dispose();
      wishComet = null;
    }
  }

  // Subtle sky starfield slow drift
  starField.rotation.y = t * 0.004;

  if (composer) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

animate();

// Responsive resize
window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (composer) composer.setSize(w, h);
  if (bloomPass) bloomPass.setSize(w, h);
});
