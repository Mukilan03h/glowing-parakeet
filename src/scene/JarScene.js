import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { JarPhysics } from './physics.js';
import { FrameMonitor, TIERS } from './quality.js';

/*
 * Spline-inspired look: pastel gradient sky, soft clay podium, thick glossy glass,
 * pearlescent orbs, floating sparkles and gentle spring-based motion.
 */

const JAR = {
  bodyR: 1.0,
  wall: 0.05,
  floorY: 0.12, // inner floor height
  bodyTop: 2.15,
  neckR: 0.72,
  neckY: 2.5,
  rimY: 2.68,
};

/** Outer profile of the jar (radius, height), bottom to top. */
function jarProfile(offset = 0) {
  const pts = [];
  const r = JAR.bodyR - offset;
  const bottom = offset;
  const corner = 0.22;
  pts.push(new THREE.Vector2(0, bottom));
  for (let i = 0; i <= 8; i++) {
    const a = -Math.PI / 2 + (i / 8) * (Math.PI / 2);
    pts.push(new THREE.Vector2(r - corner + Math.cos(a) * corner, bottom + corner + Math.sin(a) * corner));
  }
  pts.push(new THREE.Vector2(r, JAR.bodyTop));
  // shoulder curving into the neck
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    const e = t * t * (3 - 2 * t);
    pts.push(new THREE.Vector2(r + (JAR.neckR - offset - r) * e, JAR.bodyTop + (JAR.neckY - JAR.bodyTop) * t));
  }
  pts.push(new THREE.Vector2(JAR.neckR - offset, JAR.rimY - 0.08));
  return pts;
}

/** Closed lathe profile: up the outside, over the lip, down the inside. */
function glassShellProfile() {
  const outer = jarProfile(0);
  const inner = jarProfile(JAR.wall).reverse();
  const lipR = JAR.neckR + 0.04;
  const lip = [
    new THREE.Vector2(lipR, JAR.rimY - 0.06),
    new THREE.Vector2(lipR, JAR.rimY - 0.01),
    new THREE.Vector2(lipR - 0.03, JAR.rimY),
    new THREE.Vector2(JAR.neckR - JAR.wall + 0.01, JAR.rimY),
  ];
  return [...outer, ...lip, ...inner.map((p) => (p.y < JAR.wall ? new THREE.Vector2(p.x, JAR.wall + 0.0) : p))];
}

export function innerRadiusAt(y) {
  const pr = jarProfile(JAR.wall);
  if (y <= pr[1].y) return pr[1].x;
  for (let i = 1; i < pr.length; i++) {
    if (pr[i].y >= y) {
      const a = pr[i - 1];
      const b = pr[i];
      const t = (y - a.y) / Math.max(1e-6, b.y - a.y);
      return a.x + (b.x - a.x) * t;
    }
  }
  return pr[pr.length - 1].x;
}

function gradientTexture(stops, size = 512) {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = size;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, size);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function radialTexture(inner, outer, size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const THEMES = {
  light: { sky: [[0, '#f6e9ff'], [0.55, '#ffe6ec'], [1, '#ffd9c2']], podium: '#f3e3ff', podiumTop: '#fff5fb', fog: '#fbe7f1', lid: '#ffb4a2', band: '#8c7bff' },
  dark: { sky: [[0, '#151233'], [0.6, '#2a1f4d'], [1, '#3d2350']], podium: '#2f2752', podiumTop: '#3b3166', fog: '#221a3f', lid: '#ff8f7a', band: '#b4a8ff' },
};

export class JarScene extends EventTarget {
  constructor(container, { tier = TIERS.high, reducedMotion = false, theme = 'light' } = {}) {
    super();
    this.container = container;
    this.tier = tier;
    this.reducedMotion = reducedMotion;
    this.themeName = theme;
    this.items = []; // [{ id, color }]
    this.indexById = new Map();
    this.hovered = -1;
    this.selected = -1;
    this.scales = new Float32Array(0);
    this.clock = new THREE.Timer();
    this.running = false;
    this.lastInteraction = performance.now();
    this.lidLift = 0;
    this.lidTarget = 0;
    this.pendingDrops = [];

    this.#initRenderer();
    this.#initScene();
    this.#initControls();
    this.#initInput();
    this.physics = new JarPhysics(innerRadiusAt, JAR.floorY, JAR.neckY);
    this.monitor = new FrameMonitor(() => this.#downgrade());

    this.resizeObserver = new ResizeObserver(() => this.#resize());
    this.resizeObserver.observe(container);
    this.#resize();
    document.addEventListener('visibilitychange', this.onVisibility = () => (document.hidden ? this.#stop() : this.wake()));
    this.wake();
  }

  // ---------------- setup ----------------

  #initRenderer() {
    const r = new THREE.WebGLRenderer({ antialias: this.tier.antialias, alpha: false, powerPreference: 'high-performance', stencil: false });
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    if ('transmissionResolutionScale' in r) r.transmissionResolutionScale = this.tier.transmissionScale;
    r.domElement.setAttribute('aria-hidden', 'true');
    r.domElement.style.touchAction = 'none';
    r.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.#stop();
      this.dispatchEvent(new CustomEvent('contextlost'));
    });
    r.domElement.addEventListener('webglcontextrestored', () => this.wake());
    this.container.appendChild(r.domElement);
    this.renderer = r;
  }

  #initScene() {
    const scene = new THREE.Scene();
    this.scene = scene;
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
    this.camera.position.set(0, 2.6, 8.2);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    scene.environment = this.envMap;
    scene.environmentIntensity = 0.9;

    const key = new THREE.DirectionalLight('#fff4ea', 2.2);
    key.position.set(3, 6, 4);
    const rim = new THREE.DirectionalLight('#c9b8ff', 1.6);
    rim.position.set(-4, 3, -3);
    scene.add(key, rim, new THREE.HemisphereLight('#ffffff', '#e8d5ff', 0.6));

    this.root = new THREE.Group();
    scene.add(this.root);

    // Podium (soft clay, Spline-style)
    this.podiumMat = new THREE.MeshPhysicalMaterial({ roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.6, sheen: 0.4, sheenRoughness: 0.8 });
    this.podiumTopMat = this.podiumMat.clone();
    const podium = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.85, 0.35, 96, 1), this.podiumMat);
    podium.position.y = -0.18;
    const podiumTop = new THREE.Mesh(new THREE.TorusGeometry(1.72, 0.045, 16, 128), this.podiumTopMat);
    podiumTop.rotation.x = Math.PI / 2;
    podiumTop.position.y = -0.005;
    this.root.add(podium, podiumTop);

    // Soft contact shadow, cheaper and smoother than shadow maps on every device.
    const shadowTex = radialTexture('rgba(60,30,90,0.45)', 'rgba(60,30,90,0)');
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 3.2), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.002;
    this.root.add(shadow);
    const floorShadow = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.35 }));
    floorShadow.rotation.x = -Math.PI / 2;
    floorShadow.position.y = -0.355;
    this.root.add(floorShadow);

    // Glass jar
    const glassGeo = new THREE.LatheGeometry(glassShellProfile(), 96);
    glassGeo.computeVertexNormals();
    this.glassMat = this.#makeGlassMaterial();
    this.glass = new THREE.Mesh(mergeVertices(glassGeo), this.glassMat);
    this.glass.renderOrder = 2;
    this.root.add(this.glass);

    // Lid: clay cap + ribbon band + little tag
    this.lid = new THREE.Group();
    this.lidMat = new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.25, sheen: 0.5 });
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(JAR.neckR + 0.09, JAR.neckR + 0.09, 0.26, 72), this.lidMat);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(JAR.neckR + 0.09, 72, 24, 0, Math.PI * 2, 0, Math.PI / 2), this.lidMat);
    dome.scale.y = 0.28;
    dome.position.y = 0.13;
    const edge = new THREE.Mesh(new THREE.TorusGeometry(JAR.neckR + 0.09, 0.05, 16, 96), this.lidMat);
    edge.rotation.x = Math.PI / 2;
    edge.position.y = -0.12;
    this.bandMat = new THREE.MeshPhysicalMaterial({ roughness: 0.3, clearcoat: 1, sheen: 1, sheenColor: new THREE.Color('#ffffff') });
    const band = new THREE.Mesh(new THREE.TorusGeometry(JAR.neckR + 0.1, 0.035, 12, 96), this.bandMat);
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.02;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.12, 32, 16), this.bandMat);
    knob.position.y = 0.26;
    this.lid.add(cap, dome, edge, band, knob);
    this.lid.position.y = JAR.rimY + 0.06;
    this.root.add(this.lid);

    // Memory orbs, one instanced draw call
    this.orbMat = new THREE.MeshPhysicalMaterial({
      roughness: 0.22,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
      sheen: 0.6,
      sheenRoughness: 0.35,
      sheenColor: new THREE.Color('#ffffff'),
      iridescence: this.tier.name === 'high' ? 0.35 : 0,
      emissiveIntensity: 0.18,
    });
    this.orbMat.emissive = new THREE.Color('#ffffff');
    this.orbs = null;

    // Floating sparkles
    this.#buildSparkles();
    this.setTheme(this.themeName);
  }

  #makeGlassMaterial() {
    if (this.tier.transmission) {
      return new THREE.MeshPhysicalMaterial({
        color: '#ffffff',
        transmission: 1,
        thickness: 0.12,
        roughness: 0.02,
        ior: 1.4,
        iridescence: 0.18,
        iridescenceIOR: 1.25,
        specularIntensity: 0.7,
        side: THREE.FrontSide,
        envMapIntensity: 0.55,
      });
    }
    return new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.16,
      roughness: 0.04,
      depthWrite: false,
      envMapIntensity: 0.9,
    });
  }

  #buildSparkles() {
    if (this.sparkles) {
      this.root.remove(this.sparkles);
      this.sparkles.geometry.dispose();
    }
    const n = this.tier.sparkles;
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = 1.6 + Math.random() * 2.6;
      pos[i * 3] = Math.cos(a) * d;
      pos[i * 3 + 1] = -0.2 + Math.random() * 4.2;
      pos[i * 3 + 2] = Math.sin(a) * d;
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.sparkleMat = this.sparkleMat || new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uPixel: { value: 1 }, uColor: { value: new THREE.Color('#ffffff') } },
      vertexShader: /* glsl */ `
        attribute float seed;
        uniform float uTime; uniform float uPixel;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          p.y += sin(uTime * 0.4 + seed * 40.0) * 0.15;
          p.x += cos(uTime * 0.3 + seed * 20.0) * 0.08;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (6.0 + seed * 10.0) * uPixel / -mv.z;
          vAlpha = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 1.3 + seed * 60.0));
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d);
          gl_FragColor = vec4(uColor, a * a * vAlpha * 0.8);
        }`,
    });
    this.sparkles = new THREE.Points(geo, this.sparkleMat);
    this.sparkles.frustumCulled = false;
    this.root.add(this.sparkles);
  }

  #initControls() {
    const c = new OrbitControls(this.camera, this.renderer.domElement);
    c.target.set(0, 1.25, 0);
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.enablePan = false;
    c.minDistance = 4.2;
    c.maxDistance = 13;
    c.minPolarAngle = Math.PI * 0.18;
    c.maxPolarAngle = Math.PI * 0.53;
    c.rotateSpeed = 0.7;
    c.autoRotate = !this.reducedMotion;
    c.autoRotateSpeed = 0.6;
    c.addEventListener('start', () => {
      this.lastInteraction = performance.now();
      c.autoRotate = false;
      this.wake();
    });
    c.addEventListener('change', () => this.wake());
    c.update();
    this.controls = c;
  }

  #initInput() {
    const el = this.renderer.domElement;
    this.pointer = new THREE.Vector2();
    this.raycaster = new THREE.Raycaster();
    let down = null;
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
      this.lastInteraction = down.t;
      this.wake();
    });
    el.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 500;
      down = null;
      if (moved < 8 && quick) {
        const idx = this.#pick(e.clientX, e.clientY);
        if (idx >= 0) this.dispatchEvent(new CustomEvent('select', { detail: { id: this.items[idx].id } }));
        else if (this.#hitsJar(e.clientX, e.clientY)) this.shake(0.6);
      }
    });
    el.addEventListener('pointermove', (e) => {
      this.lastInteraction = performance.now();
      if (!this.running) this.wake();
      if (e.pointerType !== 'mouse') return;
      const idx = this.#pick(e.clientX, e.clientY);
      if (idx !== this.hovered) {
        this.hovered = idx;
        el.style.cursor = idx >= 0 ? 'pointer' : 'grab';
        this.wake();
      }
      if (idx >= 0) {
        this.dispatchEvent(new CustomEvent('hover', { detail: { id: this.items[idx].id, x: e.clientX, y: e.clientY } }));
      } else this.dispatchEvent(new CustomEvent('hover', { detail: null }));
    });
    el.addEventListener('pointerleave', () => {
      this.hovered = -1;
      this.dispatchEvent(new CustomEvent('hover', { detail: null }));
      this.wake();
    });
  }

  #setPointer(x, y) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  #pick(x, y) {
    if (!this.orbs || !this.items.length) return -1;
    this.#setPointer(x, y);
    const hit = this.raycaster.intersectObject(this.orbs, false)[0];
    return hit ? hit.instanceId : -1;
  }

  #hitsJar(x, y) {
    this.#setPointer(x, y);
    return this.raycaster.intersectObject(this.glass, false).length > 0;
  }

  // ---------------- public API ----------------

  /**
   * @param {{id:string,color:string}[]} items
   * @param {{dropIds?: Set<string>}} opts  ids to animate falling in through the lid
   */
  setMemories(items, { dropIds = new Set(), fresh = false } = {}) {
    const oldIndex = this.indexById;
    const oldPos = this.physics.pos.slice();
    const oldPrev = this.physics.prev.slice();
    const n = items.length;
    const radius = Math.min(0.2, Math.max(0.055, Math.cbrt(2.4 / (Math.max(n, 1) * 4.19))));
    const radiusChanged = Math.abs(radius - this.physics.radius) > 1e-4;

    this.items = items;
    this.indexById = new Map(items.map((m, i) => [m.id, i]));
    this.physics.setCount(n, radius);

    const toDrop = [];
    const toScatter = [];
    items.forEach((m, i) => {
      const old = oldIndex.get(m.id);
      if (!fresh && old !== undefined && !dropIds.has(m.id)) {
        for (let a = 0; a < 3; a++) {
          this.physics.pos[i * 3 + a] = oldPos[old * 3 + a];
          this.physics.prev[i * 3 + a] = oldPrev[old * 3 + a];
        }
      } else if (dropIds.has(m.id)) toDrop.push(i);
      else toScatter.push(i);
    });

    // Initial fill: scatter then pre-settle off-screen so the jar appears already resting.
    for (const i of toScatter) {
      const y = JAR.floorY + radius + Math.random() * (JAR.bodyTop - JAR.floorY) * Math.min(1.5, 0.3 + n / 120);
      const maxR = Math.max(0, innerRadiusAt(Math.min(y, JAR.neckY)) - radius);
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * maxR;
      this.physics.place(i, Math.cos(a) * d, y, Math.sin(a) * d);
    }
    if (toScatter.length) for (let s = 0; s < (fresh ? 160 : 60); s++) this.physics.step(1 / 60, 2);
    if (radiusChanged) this.physics.wake();

    this.scales = new Float32Array(n).fill(1);
    for (const i of toDrop) {
      this.scales[i] = 0;
      this.pendingDrops.push({ i, at: performance.now() + 380 });
      // park it above the jar until the lid opens
      this.physics.place(i, 0, JAR.rimY + 3, 0);
    }
    if (toDrop.length) this.lidTarget = 1;

    this.#rebuildOrbs();
    this.selected = -1;
    this.hovered = -1;
    this.wake();
  }

  shake(strength = 1) {
    this.lastInteraction = performance.now();
    if (this.reducedMotion) strength *= 0.4;
    this.physics.impulse(strength);
    this.jiggle = 1;
    this.wake();
  }

  focus(id) {
    this.selected = this.indexById.get(id) ?? -1;
    this.wake();
  }

  /** Shift the jar on screen by a fraction of the viewport: x>0 moves it right, y>0 moves it down. */
  setFraming(framing) {
    this.framing = framing;
    this.#resize();
  }

  setTheme(name) {
    this.themeName = name;
    const t = THEMES[name] || THEMES.light;
    if (this.scene.background?.dispose) this.scene.background.dispose();
    this.scene.background = gradientTexture(t.sky);
    this.scene.fog = new THREE.Fog(t.fog, 14, 30);
    this.podiumMat.color.set(t.podium);
    this.podiumTopMat.color.set(t.podiumTop);
    this.lidMat.color.set(t.lid);
    this.bandMat.color.set(t.band);
    this.sparkleMat.uniforms.uColor.value.set(name === 'dark' ? '#d9ccff' : '#ffffff');
    this.scene.environmentIntensity = name === 'dark' ? 0.6 : 0.9;
    // In the dark theme a faint inner glow keeps the empty glass reading as glass, not a dark bottle.
    this.glassMat.emissive?.set(name === 'dark' ? '#3a2d6e' : '#000000');
    if (this.glassMat.emissive) this.glassMat.emissiveIntensity = name === 'dark' ? 0.35 : 0;
    this.wake();
  }

  /** Project an orb's position to screen coordinates (for labels). */
  screenPosition(id) {
    const i = this.indexById.get(id);
    if (i === undefined) return null;
    const v = new THREE.Vector3(this.physics.pos[i * 3], this.physics.pos[i * 3 + 1], this.physics.pos[i * 3 + 2]).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  wake() {
    if (this.running || document.hidden) return;
    this.running = true;
    this.clock.update(); // discard the time spent asleep
    this.renderer.setAnimationLoop(() => this.#frame());
  }

  dispose() {
    this.#stop();
    this.resizeObserver.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.controls.dispose();
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      if (o.material) [].concat(o.material).forEach((m) => m.dispose());
    });
    this.envMap.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---------------- internals ----------------

  #rebuildOrbs() {
    if (this.orbs) {
      this.root.remove(this.orbs);
      this.orbs.dispose();
    }
    const n = this.items.length;
    if (!n) {
      this.orbs = null;
      return;
    }
    const seg = this.tier.sphereSegments;
    if (!this.orbGeo || this.orbGeoSeg !== seg) {
      this.orbGeo?.dispose();
      this.orbGeo = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75));
      this.orbGeoSeg = seg;
    }
    const mesh = new THREE.InstancedMesh(this.orbGeo, this.orbMat, n);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.Color();
    this.items.forEach((m, i) => mesh.setColorAt(i, color.set(m.color)));
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    this.orbs = mesh;
    this.root.add(mesh);
    this.#writeInstances(0);
  }

  #writeInstances(time) {
    if (!this.orbs) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const e = new THREE.Euler();
    const r = this.physics.radius;
    for (let i = 0; i < this.items.length; i++) {
      const target = i === this.selected ? 1.35 : i === this.hovered ? 1.18 : 1;
      this.scales[i] += (target * (this.scales[i] > 0 || this.#dropped(i) ? 1 : 0) - this.scales[i]) * 0.2;
      const breathe = this.reducedMotion ? 1 : 1 + Math.sin(time * 1.6 + i * 1.7) * 0.015;
      p.set(this.physics.pos[i * 3], this.physics.pos[i * 3 + 1], this.physics.pos[i * 3 + 2]);
      e.set(i * 0.7, i * 1.3, 0);
      q.setFromEuler(e);
      s.setScalar(r * this.scales[i] * breathe);
      m.compose(p, q, s);
      this.orbs.setMatrixAt(i, m);
    }
    this.orbs.instanceMatrix.needsUpdate = true;
  }

  #dropped(i) {
    return !this.pendingDrops.some((d) => d.i === i);
  }

  #frame() {
    this.clock.update();
    const dt = Math.min(this.clock.getDelta(), 1 / 20);
    const time = this.clock.getElapsed();
    this.monitor.sample(dt);

    // release pending drops once the lid has opened
    const now = performance.now();
    if (this.pendingDrops.length && this.lidLift > 0.85) {
      this.pendingDrops = this.pendingDrops.filter((d) => {
        if (now < d.at) return true;
        const a = Math.random() * Math.PI * 2;
        const rr = Math.random() * 0.25;
        this.physics.place(d.i, Math.cos(a) * rr, JAR.rimY + 0.6, Math.sin(a) * rr, 0, -1.5, 0);
        this.scales[d.i] = 0.2;
        return false;
      });
      if (!this.pendingDrops.length) setTimeout(() => (this.lidTarget = 0), 900);
    }

    const simulating = this.physics.step(dt, 2);

    // lid spring
    this.lidLift += (this.lidTarget - this.lidLift) * (this.reducedMotion ? 0.3 : 0.08);
    this.lid.position.y = JAR.rimY + 0.06 + this.lidLift * 0.9;
    this.lid.position.x = this.lidLift * 0.55;
    this.lid.rotation.z = -this.lidLift * 0.5;

    // jiggle after shake
    if (this.jiggle > 0.001) {
      this.jiggle *= 0.9;
      this.root.rotation.z = Math.sin(time * 28) * 0.03 * this.jiggle;
    } else this.root.rotation.z = 0;

    // Idle auto-rotate resumes after a while; after a minute untouched everything rests to save battery.
    const idle = now - this.lastInteraction;
    const dormant = idle > 60000;
    if (dormant) this.controls.autoRotate = false;
    else if (!this.reducedMotion && !this.controls.autoRotate && idle > 12000) this.controls.autoRotate = true;
    const moving = this.controls.update(dt);

    this.sparkleMat.uniforms.uTime.value = time;
    this.#writeInstances(time);
    this.renderer.render(this.scene, this.camera);

    const animating = !this.reducedMotion && !dormant; // gentle breathing/sparkles
    const busy = simulating || moving || this.controls.autoRotate || this.pendingDrops.length
      || Math.abs(this.lidTarget - this.lidLift) > 0.002 || this.jiggle > 0.001 || this.#scalesSettling();
    if (!busy && !animating) this.#stop();
    if (!busy && animating && this.tier.name === 'low') this.#stop(); // save battery on weak devices
  }

  #scalesSettling() {
    for (let i = 0; i < this.items.length; i++) {
      const target = i === this.selected ? 1.35 : i === this.hovered ? 1.18 : 1;
      if (this.#dropped(i) && Math.abs(this.scales[i] - target) > 0.01) return true;
    }
    return false;
  }

  #stop() {
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }

  #resize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, this.tier.maxDpr));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep the jar framed on tall phones
    const portrait = h / w;
    this.camera.fov = portrait > 1.2 ? Math.min(58, 35 * Math.min(1.65, portrait * 0.82)) : 35;
    // Framing shifts the jar on screen (e.g. right of a headline) without moving the orbit pivot.
    const { x = 0, y = 0 } = this.framing || {};
    if (x || y) this.camera.setViewOffset(w, h, -x * w, -y * h, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.sparkleMat.uniforms.uPixel.value = h * this.renderer.getPixelRatio() * 0.0045;
    this.wake();
  }

  #downgrade() {
    const next = this.tier.name === 'high' ? TIERS.medium : this.tier.name === 'medium' ? TIERS.low : null;
    if (!next) return;
    this.tier = next;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, next.maxDpr));
    if ('transmissionResolutionScale' in this.renderer) this.renderer.transmissionResolutionScale = next.transmissionScale;
    if (!next.transmission) {
      this.glassMat.dispose();
      this.glassMat = this.#makeGlassMaterial();
      this.glass.material = this.glassMat;
    }
    this.orbMat.iridescence = 0;
    this.#buildSparkles();
    this.#rebuildOrbs();
    this.#resize();
    this.dispatchEvent(new CustomEvent('quality', { detail: next.name }));
  }
}
