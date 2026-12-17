/**
 * Pick a rendering tier up front, then let the runtime monitor step it down
 * if the device cannot keep up. Every tier looks intentional, not broken.
 */
export const TIERS = {
  high: { name: 'high', maxDpr: 2, transmission: true, transmissionScale: 1, sphereSegments: 32, sparkles: 220, antialias: true, envRes: 256 },
  medium: { name: 'medium', maxDpr: 1.5, transmission: true, transmissionScale: 0.5, sphereSegments: 20, sparkles: 120, antialias: true, envRes: 128 },
  low: { name: 'low', maxDpr: 1, transmission: false, transmissionScale: 0.5, sphereSegments: 12, sparkles: 40, antialias: false, envRes: 64 },
};

export function webglAvailable() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export function detectTier() {
  const forced = new URLSearchParams(location.search).get('quality');
  if (forced && TIERS[forced]) return TIERS[forced];

  const mem = navigator.deviceMemory || 4;
  const cores = navigator.hardwareConcurrency || 4;
  const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 1100);
  const saveData = navigator.connection?.saveData;

  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  } catch { /* ignore */ }
  const weakGpu = /SwiftShader|llvmpipe|Software|Mali-4|Mali-T|Adreno \(TM\) [1-4]\d\d|PowerVR SGX|Intel\(R\) HD Graphics [2-4]/i.test(gpu);

  if (weakGpu || saveData || mem <= 2 || cores <= 2) return TIERS.low;
  if (mobile || mem <= 4 || cores <= 4) return TIERS.medium;
  return TIERS.high;
}

/** Rolling FPS monitor that calls onDowngrade once when sustained frame time is poor. */
export class FrameMonitor {
  constructor(onDowngrade) {
    this.onDowngrade = onDowngrade;
    this.samples = [];
    this.cooldown = 90; // ignore start-up frames (shader compile, texture upload)
  }

  sample(dtSeconds) {
    if (this.cooldown-- > 0) return;
    if (dtSeconds > 0.25) return; // tab switch or breakpoint, not a real frame
    this.samples.push(dtSeconds);
    if (this.samples.length < 120) return;
    const avg = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    this.samples.length = 0;
    if (avg > 1 / 40) {
      this.cooldown = 180;
      this.onDowngrade();
    }
  }
}
