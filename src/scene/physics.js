/**
 * Tiny position-based sphere physics specialised for "balls in a jar".
 * O(n) per step via a uniform spatial hash; sleeps when everything is at rest
 * so the render loop (and the battery) can stop.
 */
export class JarPhysics {
  /**
   * @param {(y:number)=>number} innerRadiusAt  inner jar radius at height y
   * @param {number} floorY  inside bottom of the jar
   * @param {number} topY  height of the opening (orbs above it are "falling in")
   */
  constructor(innerRadiusAt, floorY, topY) {
    this.innerRadiusAt = innerRadiusAt;
    this.floorY = floorY;
    this.topY = topY;
    this.radius = 0.15;
    this.n = 0;
    this.pos = new Float32Array(0);
    this.prev = new Float32Array(0);
    this.gravity = -9.8;
    this.restFrames = 0;
    this.awake = true;
  }

  setCount(n, radius) {
    const oldN = this.n;
    const pos = new Float32Array(n * 3);
    const prev = new Float32Array(n * 3);
    pos.set(this.pos.subarray(0, Math.min(oldN, n) * 3));
    prev.set(this.prev.subarray(0, Math.min(oldN, n) * 3));
    this.pos = pos;
    this.prev = prev;
    this.n = n;
    this.radius = radius;
    this.wake();
  }

  place(i, x, y, z, vx = 0, vy = 0, vz = 0, dt = 1 / 60) {
    const k = i * 3;
    this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
    this.prev[k] = x - vx * dt; this.prev[k + 1] = y - vy * dt; this.prev[k + 2] = z - vz * dt;
    this.wake();
  }

  /** Scatter orbs in a loose column so they settle into a natural pile. */
  scatter(from = 0) {
    const r = this.radius;
    for (let i = from; i < this.n; i++) {
      const y = this.floorY + r + (i / Math.max(1, this.n)) * (this.topY - this.floorY) * 1.6 + Math.random() * r;
      const maxR = Math.max(0, this.innerRadiusAt(Math.min(y, this.topY - 0.01)) - r);
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * maxR;
      this.place(i, Math.cos(a) * d, y, Math.sin(a) * d);
    }
  }

  impulse(strength = 1) {
    for (let i = 0; i < this.n; i++) {
      const k = i * 3;
      this.prev[k] -= (Math.random() - 0.5) * 0.06 * strength;
      this.prev[k + 1] -= (0.03 + Math.random() * 0.05) * strength;
      this.prev[k + 2] -= (Math.random() - 0.5) * 0.06 * strength;
    }
    this.wake();
  }

  wake() {
    this.awake = true;
    this.restFrames = 0;
  }

  step(dt = 1 / 60, substeps = 2) {
    if (!this.awake || this.n === 0) return false;
    const h = dt / substeps;
    let maxMove = 0;
    for (let s = 0; s < substeps; s++) {
      this.#integrate(h);
      for (let it = 0; it < 3; it++) {
        this.#collideSpheres();
        this.#collideJar();
      }
    }
    for (let i = 0; i < this.n * 3; i++) maxMove = Math.max(maxMove, Math.abs(this.pos[i] - this.prev[i]));
    this.restFrames = maxMove < 0.0006 ? this.restFrames + 1 : 0;
    if (this.restFrames > 45) this.awake = false;
    return true;
  }

  #integrate(h) {
    const { pos, prev } = this;
    const damping = 0.985;
    const g = this.gravity * h * h;
    for (let i = 0; i < this.n * 3; i += 3) {
      for (let a = 0; a < 3; a++) {
        const p = pos[i + a];
        let v = (p - prev[i + a]) * damping;
        if (a === 1) v += g;
        prev[i + a] = p;
        pos[i + a] = p + v;
      }
    }
  }

  #collideJar() {
    const { pos, prev, radius: r } = this;
    for (let i = 0; i < this.n * 3; i += 3) {
      const y = pos[i + 1];
      if (y < this.floorY + r) {
        const fall = Math.max(0, prev[i + 1] - y); // downward speed this step
        pos[i + 1] = this.floorY + r;
        prev[i + 1] = pos[i + 1] - Math.min(0.02, fall * 0.3); // soft bounce
        // friction on the floor
        prev[i] = pos[i] - (pos[i] - prev[i]) * 0.8;
        prev[i + 2] = pos[i + 2] - (pos[i + 2] - prev[i + 2]) * 0.8;
      }
      if (y > this.topY + 2) continue; // still falling from above
      const maxR = this.innerRadiusAt(Math.min(pos[i + 1], this.topY)) - r;
      const x = pos[i];
      const z = pos[i + 2];
      const d = Math.hypot(x, z);
      if (d > maxR && d > 1e-6) {
        const k = Math.max(0, maxR) / d;
        pos[i] = x * k;
        pos[i + 2] = z * k;
      }
    }
  }

  #collideSpheres() {
    const { pos, radius: r } = this;
    const cell = r * 2;
    const inv = 1 / cell;
    const grid = new Map();
    const key = (x, y, z) => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) | 0;
    for (let i = 0; i < this.n; i++) {
      const k = key(Math.floor(pos[i * 3] * inv), Math.floor(pos[i * 3 + 1] * inv), Math.floor(pos[i * 3 + 2] * inv));
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      list.push(i);
    }
    const minD = 2 * r;
    const minD2 = minD * minD;
    for (let i = 0; i < this.n; i++) {
      const ix = i * 3;
      const cx = Math.floor(pos[ix] * inv);
      const cy = Math.floor(pos[ix + 1] * inv);
      const cz = Math.floor(pos[ix + 2] * inv);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const list = grid.get(key(cx + dx, cy + dy, cz + dz));
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const jx = j * 3;
          const ddx = pos[jx] - pos[ix];
          const ddy = pos[jx + 1] - pos[ix + 1];
          const ddz = pos[jx + 2] - pos[ix + 2];
          const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
          if (d2 >= minD2 || d2 < 1e-12) continue;
          const d = Math.sqrt(d2);
          const push = ((minD - d) / d) * 0.5;
          pos[ix] -= ddx * push; pos[ix + 1] -= ddy * push; pos[ix + 2] -= ddz * push;
          pos[jx] += ddx * push; pos[jx + 1] += ddy * push; pos[jx + 2] += ddz * push;
        }
      }
    }
  }
}
