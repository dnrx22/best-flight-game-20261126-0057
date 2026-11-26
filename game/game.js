// Skyline Courier — an original chase-view flight game.
// Plain canvas 2D, no libraries, no network. Everything (terrain, fields,
// clouds, rings, runway) is generated from a seed, so a given seed always
// renders the same world. Play with keyboard or mouse; see the title screen
// for the controls.
'use strict';

const W = 1280;
const H = 720;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// --------------------------------------------------------------- utilities
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iz, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 974634211)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function vnoise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

// Terrain height in metres at world (x, z). Gentle rolling hills.
function terrainH(x, z, seed) {
  return vnoise(x * 0.004, z * 0.004, seed) * 64
    + vnoise(x * 0.021 + 7.3, z * 0.021 + 3.1, seed + 5) * 11;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

function fmt(n, digits) {
  return n.toLocaleString('en-US', { maximumFractionDigits: digits ?? 0 });
}

// --------------------------------------------------------------- world data
// The course: 8 glowing rings along a gentle S-curve, then an arrival runway.
function buildCourse(seed) {
  const rng = mulberry32(seed ^ 0x5f3759df);
  const rings = [];
  for (let i = 0; i < 8; i++) {
    const z = 650 + i * 380;
    const x = Math.sin(i * 0.85) * 230 + (rng() - 0.5) * 60;
    const y = 150 + Math.sin(i * 1.3) * 45 + rng() * 30;
    rings.push({ x, y, z, r: 30, passed: false });
  }
  return rings;
}

function buildFields(seed) {
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const palette = ['#4a7a33', '#5d8a3c', '#6b8f3e', '#7a7a3a', '#8a6f3c', '#3f6e2f', '#557a35'];
  const fields = [];
  for (let i = 0; i < 150; i++) {
    const x = (rng() - 0.5) * 2600;
    const z = -300 + rng() * 5000;
    const w = 90 + rng() * 220;
    const d = 90 + rng() * 220;
    fields.push({ x, z, w, d, c: palette[Math.floor(rng() * palette.length)] });
  }
  return fields;
}

function buildTrees(seed) {
  const rng = mulberry32(seed ^ 0x51ed270b);
  const trees = [];
  for (let i = 0; i < 320; i++) {
    trees.push({ x: (rng() - 0.5) * 2400, z: -200 + rng() * 4800, s: 0.7 + rng() * 0.9 });
  }
  return trees;
}

function buildClouds(seed) {
  const rng = mulberry32(seed ^ 0xabcdef01);
  const clouds = [];
  for (let i = 0; i < 26; i++) {
    clouds.push({
      x: (rng() - 0.5) * 3200,
      y: 380 + rng() * 260,
      z: -400 + rng() * 5200,
      s: 0.8 + rng() * 1.6,
    });
  }
  return clouds;
}

// A winding road and a river, as world-space polylines.
function buildPaths(seed) {
  const road = [], river = [];
  for (let z = -300; z <= 4800; z += 120) {
    road.push({ x: 340 * Math.sin(z * 0.0009 + 0.6) + 120 * Math.sin(z * 0.0031), z });
    river.push({ x: -420 * Math.sin(z * 0.0007 + 2.2) - 90 * Math.sin(z * 0.0023 + 1.0), z });
  }
  return { road, river };
}

const RUNWAY_HOME = { x: 0, z0: -120, z1: 520, w: 42 };      // departure strip
const RUNWAY_DEST = { x: 0, z0: 3620, z1: 4080, w: 46 };     // arrival strip

// --------------------------------------------------------------- audio
// All sounds are synthesized with WebAudio; nothing is loaded.
const AudioSys = {
  ctx: null, master: null, engineOsc: null, engineOsc2: null, engineGain: null,
  windGain: null, muted: false,
  ensure() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      const o1 = this.ctx.createOscillator();
      o1.type = 'sawtooth'; o1.frequency.value = 52;
      const o2 = this.ctx.createOscillator();
      o2.type = 'triangle'; o2.frequency.value = 104;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 320;
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;
      o1.connect(lp); o2.connect(lp); lp.connect(this.engineGain);
      this.engineGain.connect(this.master);
      o1.start(); o2.start();
      this.engineOsc = o1; this.engineOsc2 = o2;
      // Wind: looped noise through a bandpass.
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const noise = this.ctx.createBufferSource();
      noise.buffer = buf; noise.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 480; bp.Q.value = 0.6;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0;
      noise.connect(bp); bp.connect(this.windGain); this.windGain.connect(this.master);
      noise.start();
    } catch (e) { /* audio is optional */ }
  },
  setEngine(throttle, speedKts, flying) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const on = flying ? 1 : 0;
    this.engineGain.gain.setTargetAtTime(on * (0.03 + throttle * 0.075), t, 0.15);
    this.engineOsc.frequency.setTargetAtTime(46 + throttle * 46, t, 0.2);
    this.engineOsc2.frequency.setTargetAtTime(92 + throttle * 92, t, 0.2);
    this.windGain.gain.setTargetAtTime(on * clamp((speedKts - 60) / 260, 0, 1) * 0.05, t, 0.2);
  },
  blip(freq, dur, vol, type) {
    if (!this.ctx || this.muted) return;
    try {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = type || 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(vol || 0.18, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
      o.connect(g); g.connect(this.master);
      o.start(); o.stop(this.ctx.currentTime + dur + 0.02);
    } catch (e) { /* ignore */ }
  },
  ring() { this.blip(880, 0.14, 0.22); setTimeout(() => this.blip(1318, 0.22, 0.2), 90); },
  crash() { this.blip(70, 0.5, 0.3, 'sawtooth'); },
  land() { this.blip(523, 0.12, 0.18); setTimeout(() => this.blip(784, 0.2, 0.18), 110); },
};

// --------------------------------------------------------------- game state
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');           // start | play | end | null
const SEED = (parseInt(params.get('seed') || '1', 10) || 1) >>> 0;

const state = {
  mode: SHOT || 'start',                    // start | play | end
  seed: SEED,
  x: 0, y: 122, z: 0,                       // position (metres); y = altitude
  heading: 0,                               // radians, 0 = +z
  pitch: 0,                                 // radians, + = nose up
  roll: 0,                                  // radians, + = bank right
  speed: 0,                                 // knots
  throttle: 0.55,
  timeLeft: 180,
  score: 0,
  ringsPassed: 0,
  rings: buildCourse(SEED),
  fields: buildFields(SEED),
  trees: buildTrees(SEED),
  clouds: buildClouds(SEED),
  paths: buildPaths(SEED),
  keys: {},
  mouse: { active: false, dx: 0, dy: 0 },
  message: '', messageT: 0,
  endReason: '',                            // crashed | landed | time
  paused: false,
  elapsed: 0,                               // seconds of flight, for flicker
  best: 0,
};

function resetFlight() {
  state.x = 0; state.y = 122; state.z = 0;
  state.heading = 0; state.pitch = 0; state.roll = 0;
  state.speed = 0; state.throttle = 0.55;
  state.timeLeft = 180; state.score = 0; state.ringsPassed = 0;
  state.rings = buildCourse(state.seed);
  state.message = ''; state.messageT = 0; state.endReason = '';
  state.elapsed = 0; state.paused = false;
}

function startGame() {
  AudioSys.ensure();
  if (AudioSys.ctx && AudioSys.ctx.state === 'suspended') AudioSys.ctx.resume();
  resetFlight();
  state.mode = 'play';
}

function endGame(reason) {
  state.mode = 'end';
  state.endReason = reason;
  if (reason === 'landed') {
    state.score += 500;
    AudioSys.land();
  } else if (reason === 'crashed') {
    AudioSys.crash();
  }
  state.best = Math.max(state.best, state.score);
}

// Fixed, deterministic states for the screenshot modes.
function applyShot() {
  if (SHOT === 'start') {
    state.mode = 'start';
    state.x = 0; state.z = -100; // above the departure runway: the strip runs under the plane
    state.y = terrainH(state.x, state.z, state.seed) + 30;
    state.heading = 0; state.pitch = 0.02; state.roll = 0;
    state.speed = 0; state.throttle = 0;
  } else if (SHOT === 'play') {
    state.mode = 'play';
    state.x = -38; state.y = 168; state.z = 1480;
    state.heading = 0.10; state.pitch = 0.03; state.roll = -0.14;
    state.speed = 186; state.throttle = 0.72;
    state.timeLeft = 132; state.score = 300; state.ringsPassed = 3;
    state.rings[0].passed = true; state.rings[1].passed = true; state.rings[2].passed = true;
    state.elapsed = 48;
  } else if (SHOT === 'end') {
    state.mode = 'end';
    state.endReason = 'landed';
    state.x = 0; state.z = 3860; // on the arrival runway
    state.y = terrainH(state.x, state.z, state.seed) + 4;
    state.heading = 0; state.pitch = 0; state.roll = 0;
    state.speed = 0; state.throttle = 0;
    state.score = 1300; state.ringsPassed = 8; state.timeLeft = 61;
    state.rings.forEach((r) => { r.passed = true; });
    state.elapsed = 119;
  }
}

// --------------------------------------------------------------- input
const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ShiftLeft: 'boost', ShiftRight: 'boost', ControlLeft: 'slow', ControlRight: 'slow',
};

addEventListener('keydown', (e) => {
  if (e.code === 'Enter' && state.mode === 'start') { startGame(); e.preventDefault(); return; }
  if ((e.code === 'KeyR') && state.mode === 'end') { startGame(); e.preventDefault(); return; }
  if (e.code === 'KeyP' && state.mode === 'play') { state.paused = !state.paused; return; }
  if (e.code === 'KeyM') { AudioSys.muted = !AudioSys.muted; return; }
  const k = KEYMAP[e.code];
  if (k) { state.keys[k] = true; e.preventDefault(); }
});
addEventListener('keyup', (e) => {
  const k = KEYMAP[e.code];
  if (k) state.keys[k] = false;
});

canvas.addEventListener('mousedown', (e) => {
  AudioSys.ensure();
  if (state.mode === 'start') { startGame(); return; }
  if (state.mode === 'end') { startGame(); return; }
  state.mouse.active = true;
  state.mouse.dx = 0; state.mouse.dy = 0;
});
addEventListener('mouseup', () => { state.mouse.active = false; });
addEventListener('mousemove', (e) => {
  if (!state.mouse.active || state.mode !== 'play') return;
  state.mouse.dx = clamp(state.mouse.dx + e.movementX * 0.0016, -1, 1);
  state.mouse.dy = clamp(state.mouse.dy + e.movementY * 0.0016, -1, 1);
});
canvas.addEventListener('wheel', (e) => {
  if (state.mode !== 'play') return;
  state.throttle = clamp(state.throttle - Math.sign(e.deltaY) * 0.06, 0, 1);
  e.preventDefault();
}, { passive: false });

// --------------------------------------------------------------- simulation
const DT = 1 / 60;

function step() {
  if (state.mode !== 'play' || state.paused) return;
  const k = state.keys;
  const m = state.mouse;
  state.elapsed += DT;
  state.timeLeft -= DT;
  if (state.timeLeft <= 0) { endGame('time'); return; }

  // Throttle: Shift = faster, Ctrl = slower.
  if (k.boost) state.throttle = clamp(state.throttle + 0.5 * DT, 0, 1);
  if (k.slow) state.throttle = clamp(state.throttle - 0.5 * DT, 0, 1);

  // Target speed from throttle (knots), with a stall floor.
  const targetSpeed = 55 + state.throttle * 185;
  state.speed += (targetSpeed - state.speed) * Math.min(1, 0.55 * DT);

  // Pitch / roll targets from keys and mouse drag.
  let pitchT = 0, rollT = 0;
  if (k.up) pitchT += 0.24;
  if (k.down) pitchT -= 0.20;
  if (k.left) rollT -= 0.95;
  if (k.right) rollT += 0.95;
  if (m.active) { pitchT -= m.dy * 0.30; rollT += m.dx * 0.95; }
  state.pitch += (pitchT - state.pitch) * Math.min(1, 2.6 * DT);
  state.roll += (rollT - state.roll) * Math.min(1, 2.6 * DT);

  // Stall: too slow and the nose drops.
  if (state.speed < 78) state.pitch += (-0.22 - state.pitch) * Math.min(1, 1.4 * DT);

  // Turn follows the bank; climb follows the pitch.
  state.heading += -state.roll * 0.55 * DT * clamp(state.speed / 120, 0.25, 1);
  const speedMs = state.speed * 0.514444;
  const vs = Math.sin(state.pitch) * speedMs;
  state.y += vs * DT;
  const fwd = Math.cos(state.pitch) * speedMs;
  state.x += Math.sin(state.heading) * fwd * DT;
  state.z += Math.cos(state.heading) * fwd * DT;

  // Keep the plane inside the valley.
  state.x = clamp(state.x, -1300, 1300);

  // Rings: crossing a ring's z-plane within its radius scores it.
  const prevZ = state.z - fwd * DT;
  for (const ring of state.rings) {
    if (ring.passed) continue;
    if (prevZ < ring.z && state.z >= ring.z) {
      const dx = state.x - ring.x, dy = state.y - ring.y;
      if (Math.hypot(dx, dy) < ring.r) {
        ring.passed = true;
        state.ringsPassed++;
        state.score += 100;
        state.message = 'RING +100'; state.messageT = 1.6;
        AudioSys.ring();
      } else {
        state.message = 'RING MISSED'; state.messageT = 1.4;
      }
    }
  }

  // Terrain collision.
  const ground = terrainH(state.x, state.z, state.seed);
  if (state.y <= ground + 3) {
    state.y = ground + 3;
    endGame('crashed');
    return;
  }

  // Landing on the arrival runway: low, slow, level, over the strip.
  const r = RUNWAY_DEST;
  if (state.z > r.z0 && state.z < r.z1 && Math.abs(state.x - r.x) < r.w / 2
    && state.y <= ground + 6 && state.speed < 130 && Math.abs(state.pitch) < 0.12) {
    endGame('landed');
    return;
  }

  if (state.messageT > 0) state.messageT -= DT;
  AudioSys.setEngine(state.throttle, state.speed, true);
}

// --------------------------------------------------------------- projection
// Project a world point to screen space. Returns null when behind the camera.
function project(x, y, z) {
  const dx = x - state.x, dz = z - state.z, dy = y - state.y;
  const sh = Math.sin(state.heading), ch = Math.cos(state.heading);
  const fwd = dx * sh + dz * ch;
  if (fwd < 2) return null;
  const right = dx * ch - dz * sh;
  const sp = Math.sin(state.pitch), cp = Math.cos(state.pitch);
  const up = dy * cp - fwd * sp;
  const focal = 620;
  const scale = focal / fwd;
  const horizonY = H * 0.52 - Math.tan(state.pitch) * focal * 0.9;
  return {
    x: W / 2 + right * scale,
    y: horizonY - up * scale,
    s: scale,
    fwd,
  };
}

function horizonY() {
  return H * 0.52 - Math.tan(state.pitch) * 620 * 0.9;
}

// --------------------------------------------------------------- drawing
function drawSky() {
  const hy = horizonY();
  const g = ctx.createLinearGradient(0, 0, 0, Math.max(hy, 1));
  g.addColorStop(0, '#16294f');
  g.addColorStop(0.45, '#3f6ea8');
  g.addColorStop(0.8, '#8fb8dd');
  g.addColorStop(1, '#ffd9a0');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, Math.max(hy, 1));
  // Low golden-hour sun, drifting with heading.
  const sunX = W * 0.72 - state.heading * 420;
  const sunY = Math.max(60, hy - 150);
  const sg = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 90);
  sg.addColorStop(0, 'rgba(255, 236, 180, 0.95)');
  sg.addColorStop(0.25, 'rgba(255, 200, 110, 0.75)');
  sg.addColorStop(1, 'rgba(255, 190, 90, 0)');
  ctx.fillStyle = sg;
  ctx.fillRect(sunX - 100, sunY - 100, 200, 200);
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath(); ctx.arc(sunX, sunY, 26, 0, TAU); ctx.fill();
}

function ridgeLayer(parallax, amp, base, color, seedOff) {
  const hy = horizonY();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-20, hy + 2);
  for (let sx = -20; sx <= W + 20; sx += 8) {
    const n = vnoise((sx + state.heading * parallax) * 0.012, seedOff, state.seed);
    const n2 = vnoise((sx + state.heading * parallax) * 0.045 + 9, seedOff + 3, state.seed);
    ctx.lineTo(sx, hy - base - n * amp - n2 * amp * 0.35);
  }
  ctx.lineTo(W + 20, hy + 2);
  ctx.closePath();
  ctx.fill();
}

function drawGround() {
  const hy = horizonY();
  const g = ctx.createLinearGradient(0, hy, 0, H);
  g.addColorStop(0, '#5d8a3c');
  g.addColorStop(0.5, '#466e2e');
  g.addColorStop(1, '#2c4f1f');
  ctx.fillStyle = g;
  ctx.fillRect(0, hy, W, H - hy);
}

function drawFields() {
  // Far fields first so near ones overlap them.
  const list = [];
  for (const f of state.fields) {
    const corners = [
      project(f.x - f.w / 2, terrainH(f.x - f.w / 2, f.z - f.d / 2, state.seed) + 1, f.z - f.d / 2),
      project(f.x + f.w / 2, terrainH(f.x + f.w / 2, f.z - f.d / 2, state.seed) + 1, f.z - f.d / 2),
      project(f.x + f.w / 2, terrainH(f.x + f.w / 2, f.z + f.d / 2, state.seed) + 1, f.z + f.d / 2),
      project(f.x - f.w / 2, terrainH(f.x - f.w / 2, f.z + f.d / 2, state.seed) + 1, f.z + f.d / 2),
    ];
    if (corners.some((c) => c === null)) continue;
    const fwd = corners[0].fwd;
    if (fwd < 40 || fwd > 2600) continue; // too close: would paint over the sky
    list.push({ corners, fwd, c: f.c });
  }
  list.sort((a, b) => b.fwd - a.fwd);
  for (const f of list) {
    ctx.fillStyle = f.c;
    ctx.beginPath();
    ctx.moveTo(f.corners[0].x, f.corners[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(f.corners[i].x, f.corners[i].y);
    ctx.closePath();
    ctx.fill();
  }
}

function drawPathLine(points, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  let started = false;
  for (const p of points) {
    const q = project(p.x, terrainH(p.x, p.z, state.seed) + 1.5, p.z);
    if (!q || q.fwd < 20 || q.fwd > 2600) { started = false; continue; }
    if (!started) { ctx.moveTo(q.x, q.y); started = true; }
    else ctx.lineTo(q.x, q.y);
  }
  ctx.stroke();
}

function drawTrees() {
  const list = [];
  for (const t of state.trees) {
    const q = project(t.x, terrainH(t.x, t.z, state.seed) + 2, t.z);
    if (!q || q.fwd < 60 || q.fwd > 1100 || q.x < -20 || q.x > W + 20) continue;
    list.push({ q, s: t.s });
  }
  list.sort((a, b) => b.q.fwd - a.q.fwd);
  for (const t of list) {
    const h = Math.min(90, Math.max(2, 14 * t.q.s * t.q.s));
    ctx.fillStyle = '#1e4d1a';
    ctx.beginPath();
    ctx.moveTo(t.q.x, t.q.y - h);
    ctx.lineTo(t.q.x - h * 0.42, t.q.y);
    ctx.lineTo(t.q.x + h * 0.42, t.q.y);
    ctx.closePath();
    ctx.fill();
  }
}

function drawClouds() {
  for (const c of state.clouds) {
    const q = project(c.x, c.y, c.z);
    if (!q || q.fwd < 200 || q.fwd > 4200) continue;
    const s = Math.min(240, q.s * 90 * c.s);
    if (s < 4) continue;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    ctx.ellipse(q.x, q.y, s, s * 0.34, 0, 0, TAU);
    ctx.ellipse(q.x - s * 0.55, q.y + s * 0.08, s * 0.6, s * 0.26, 0, 0, TAU);
    ctx.ellipse(q.x + s * 0.55, q.y + s * 0.08, s * 0.6, s * 0.26, 0, 0, TAU);
    ctx.fill();
  }
}

function drawRunway(r, label) {
  const hw = r.w / 2;
  const ground = (x, z) => terrainH(x, z, state.seed);
  // Draw the strip in segments along its length, so it stays visible when
  // the camera is over it (a segment whose near end is behind the camera is
  // skipped instead of dropping the whole runway).
  const SEGMENTS = 8;
  for (let s = 0; s < SEGMENTS; s++) {
    const za = r.z0 + ((r.z1 - r.z0) * s) / SEGMENTS;
    const zb = r.z0 + ((r.z1 - r.z0) * (s + 1)) / SEGMENTS;
    const c = [
      project(r.x - hw, ground(r.x - hw, za) + 0.6, za),
      project(r.x + hw, ground(r.x + hw, za) + 0.6, za),
      project(r.x + hw, ground(r.x + hw, zb) + 0.6, zb),
      project(r.x - hw, ground(r.x - hw, zb) + 0.6, zb),
    ];
    if (c.some((p) => p === null)) continue;
    ctx.fillStyle = '#3a3f46';
    ctx.beginPath();
    ctx.moveTo(c[0].x, c[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(c[i].x, c[i].y);
    ctx.closePath();
    ctx.fill();
  }
  // Edge lines and centreline dashes, from the strip's ends.
  const e = [
    project(r.x - hw, ground(r.x - hw, r.z0) + 0.6, r.z0),
    project(r.x + hw, ground(r.x + hw, r.z0) + 0.6, r.z0),
    project(r.x + hw, ground(r.x + hw, r.z1) + 0.6, r.z1),
    project(r.x - hw, ground(r.x - hw, r.z1) + 0.6, r.z1),
  ];
  if (!e.some((p) => p === null)) {
    // Edge lines and centreline dashes.
    ctx.strokeStyle = '#f2f2f2';
    ctx.lineWidth = Math.max(1, e[0].s * 0.9);
    ctx.beginPath();
    ctx.moveTo(e[0].x, e[0].y); ctx.lineTo(e[3].x, e[3].y);
    ctx.moveTo(e[1].x, e[1].y); ctx.lineTo(e[2].x, e[2].y);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, e[0].s * 1.4);
    ctx.setLineDash([18, 22]);
    ctx.beginPath();
    ctx.moveTo((e[0].x + e[1].x) / 2, (e[0].y + e[1].y) / 2);
    ctx.lineTo((e[2].x + e[3].x) / 2, (e[2].y + e[3].y) / 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  // Threshold bars at the near end.
  ctx.fillStyle = '#ffffff';
  for (let i = -3; i <= 3; i++) {
    if (i === 0) continue;
    const bx = r.x + i * (r.w / 9);
    const b0 = project(bx - r.w / 22, ground(bx, r.z0 + 14) + 0.7, r.z0 + 14);
    const b1 = project(bx + r.w / 22, ground(bx, r.z0 + 14) + 0.7, r.z0 + 14);
    const b2 = project(bx + r.w / 22, ground(bx, r.z0 + 34) + 0.7, r.z0 + 34);
    const b3 = project(bx - r.w / 22, ground(bx, r.z0 + 34) + 0.7, r.z0 + 34);
    if (!b0 || !b1 || !b2 || !b3) continue;
    ctx.beginPath();
    ctx.moveTo(b0.x, b0.y); ctx.lineTo(b1.x, b1.y); ctx.lineTo(b2.x, b2.y); ctx.lineTo(b3.x, b3.y);
    ctx.closePath(); ctx.fill();
  }
  // Runway number near the far end, when close enough to read.
  const num = project(r.x, ground(r.x, r.z1 - 40) + 0.8, r.z1 - 40);
  if (num && num.fwd < 900) {
    ctx.fillStyle = '#ffffff';
    ctx.font = `bold ${Math.max(10, num.s * 22)}px monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, num.x, num.y);
  }
}

function drawRings() {
  const sorted = [...state.rings].sort((a, b) => b.z - a.z);
  for (const ring of sorted) {
    const q = project(ring.x, ring.y, ring.z);
    if (!q || q.fwd > 3200) continue;
    const rx = ring.r * q.s;
    const ry = rx * 0.94;
    if (rx < 1.5) continue;
    const isNext = !ring.passed && ring === state.rings.find((r) => !r.passed);
    const col = ring.passed ? '#39d353' : isNext ? '#ffb020' : '#29c7ff';
    ctx.save();
    ctx.shadowColor = col;
    ctx.shadowBlur = isNext ? 22 : 10;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(2, rx * 0.10);
    ctx.beginPath(); ctx.arc(q.x, q.y, rx, 0, TAU); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = Math.max(1, rx * 0.03);
    ctx.beginPath(); ctx.arc(q.x, q.y, rx * 0.86, 0, TAU); ctx.stroke();
    ctx.restore();
    if (isNext && state.mode === 'play') {
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 15px monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(`RING ${state.ringsPassed + 1} · ${Math.round(q.fwd)} m`, q.x, q.y + ry + 10);
    }
  }
}

// --------------------------------------------------------------- the aircraft
function drawPlane() {
  const px = W / 2, py = H * 0.74;
  const flick = SHOT ? 0.5 : (Math.sin(state.elapsed * 31) * 0.5 + 0.5);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(state.roll * 0.9);
  const S = 1; // plane drawn at fixed screen size (chase cam)
  // Engine glow follows the throttle: a parked plane shows no running glow.
  const glow = 0.15 + state.throttle * 0.85;
  ctx.save();
  ctx.shadowColor = '#ff9a2a'; ctx.shadowBlur = 26 * glow;
  ctx.fillStyle = `rgba(255, ${140 + Math.floor(flick * 60)}, 40, ${0.75 * glow + 0.15})`;
  ctx.beginPath(); ctx.ellipse(-17, 34, 9, 12 + flick * 6, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(17, 34, 9, 12 + flick * 6, 0, 0, TAU); ctx.fill();
  ctx.restore();
  // Main wings (swept, seen from behind).
  ctx.fillStyle = '#c8ccd4';
  ctx.beginPath();
  ctx.moveTo(-14, -6); ctx.lineTo(-118, 26); ctx.lineTo(-112, 40); ctx.lineTo(-10, 18);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(14, -6); ctx.lineTo(118, 26); ctx.lineTo(112, 40); ctx.lineTo(10, 18);
  ctx.closePath(); ctx.fill();
  // Wing tips: navigation lights.
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath(); ctx.arc(-116, 33, 4, 0, TAU); ctx.fill();
  ctx.fillStyle = '#34c759';
  ctx.beginPath(); ctx.arc(116, 33, 4, 0, TAU); ctx.fill();
  // Tailplane.
  ctx.fillStyle = '#aab0bc';
  ctx.beginPath();
  ctx.moveTo(-10, -52); ctx.lineTo(-52, -38); ctx.lineTo(-48, -30); ctx.lineTo(-8, -40);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(10, -52); ctx.lineTo(52, -38); ctx.lineTo(48, -30); ctx.lineTo(8, -40);
  ctx.closePath(); ctx.fill();
  // Vertical stabilizer with livery stripe.
  ctx.fillStyle = '#1f6f8b';
  ctx.beginPath();
  ctx.moveTo(-9, -46); ctx.lineTo(0, -86); ctx.lineTo(9, -46);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffb020';
  ctx.beginPath();
  ctx.moveTo(-9, -46); ctx.lineTo(0, -86); ctx.lineTo(4, -62); ctx.lineTo(-4, -62);
  ctx.closePath(); ctx.fill();
  // Fuselage.
  const fg = ctx.createLinearGradient(-18, 0, 18, 0);
  fg.addColorStop(0, '#8f97a5'); fg.addColorStop(0.5, '#e8ebef'); fg.addColorStop(1, '#8f97a5');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.moveTo(0, -64);
  ctx.quadraticCurveTo(20, -30, 17, 12);
  ctx.quadraticCurveTo(15, 34, 0, 40);
  ctx.quadraticCurveTo(-15, 34, -17, 12);
  ctx.quadraticCurveTo(-20, -30, 0, -64);
  ctx.fill();
  // Canopy glint.
  ctx.fillStyle = 'rgba(120, 200, 235, 0.9)';
  ctx.beginPath(); ctx.ellipse(0, -44, 7, 13, 0, 0, TAU); ctx.fill();
  // Registration.
  ctx.fillStyle = '#33404f';
  ctx.font = 'bold 10px monospace';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('SKY-01', 0, 6);
  // Engine nozzles.
  ctx.fillStyle = '#2b2f36';
  ctx.beginPath(); ctx.arc(-17, 36, 8, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(17, 36, 8, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ff7a1a';
  ctx.beginPath(); ctx.arc(-17, 36, 4.5, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(17, 36, 4.5, 0, TAU); ctx.fill();
  ctx.restore();
}

// --------------------------------------------------------------- HUD & panel
function textBlock(x, y, lines, align) {
  ctx.textAlign = align || 'left';
  ctx.textBaseline = 'top';
  ctx.font = 'bold 15px monospace';
  lines.forEach((ln, i) => {
    ctx.fillStyle = 'rgba(255, 176, 32, 0.9)';
    ctx.fillText(ln[0], x, y + i * 22);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(ln[1], x + 64, y + i * 22);
  });
}

function drawCompass() {
  const cx = W / 2, cy = 26;
  ctx.save();
  ctx.beginPath(); ctx.rect(cx - 170, 8, 340, 34); ctx.clip();
  ctx.fillStyle = 'rgba(8, 14, 26, 0.55)';
  ctx.fillRect(cx - 170, 8, 340, 34);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.strokeRect(cx - 170, 8, 340, 34);
  const hdgDeg = ((state.heading * 180 / Math.PI) % 360 + 360) % 360;
  ctx.font = 'bold 13px monospace';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let d = -180; d <= 180; d += 15) {
    const deg = Math.round(((hdgDeg + d) % 360 + 360) % 360);
    const sx = cx + d * 2.4;
    if (sx < cx - 170 || sx > cx + 170) continue;
    const major = deg % 45 === 0;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath(); ctx.moveTo(sx, 36); ctx.lineTo(sx, major ? 24 : 30); ctx.stroke();
    if (major) {
      const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
      ctx.fillStyle = '#ffffff';
      ctx.fillText(names[deg] || String(deg).padStart(3, '0'), sx, 18);
    }
  }
  // Centre caret.
  ctx.fillStyle = '#ffb020';
  ctx.beginPath(); ctx.moveTo(cx - 7, 8); ctx.lineTo(cx + 7, 8); ctx.lineTo(cx, 18); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawGauge(cx, cy, r, label, valueText, frac, color) {
  ctx.save();
  ctx.translate(cx, cy);
  // Lit dial face.
  const g = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 2, 0, 0, r);
  g.addColorStop(0, '#1c2a3a'); g.addColorStop(1, '#0a121e');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1;
  for (let i = 0; i < 8; i++) {
    const a = -Math.PI * 0.75 + i * (Math.PI * 1.5 / 7);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
    ctx.lineTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95);
    ctx.stroke();
  }
  // Needle.
  const a = -Math.PI * 0.75 + clamp(frac, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = '#ffb020'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(0, 0);
  ctx.lineTo(Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.8); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(0, 0, 3, 0, TAU); ctx.fill();
  // Value + label.
  ctx.font = 'bold 12px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(valueText, 0, r * 0.42);
  ctx.fillStyle = color;
  ctx.font = 'bold 10px monospace';
  ctx.fillText(label, 0, -r * 0.55);
  ctx.restore();
}

function drawPanel() {
  const ph = 96;
  ctx.fillStyle = 'rgba(6, 10, 18, 0.82)';
  ctx.fillRect(0, H - ph, W, ph);
  ctx.fillStyle = 'rgba(255, 176, 32, 0.35)';
  ctx.fillRect(0, H - ph, W, 2);
  const cy = H - ph / 2;
  const hdgDeg = ((state.heading * 180 / Math.PI) % 360 + 360) % 360;
  drawGauge(120, cy, 34, 'AIRSPEED', `${Math.round(state.speed)} kt`, state.speed / 260, '#39d353');
  drawGauge(230, cy, 34, 'ALTITUDE', `${fmt(Math.round(state.y * 3.28))} ft`, clamp(state.y / 400, 0, 1), '#29c7ff');
  drawGauge(340, cy, 34, 'HEADING', `${String(Math.round(hdgDeg)).padStart(3, '0')}°`, hdgDeg / 360, '#ffb020');
  const vs = Math.sin(state.pitch) * state.speed * 0.514444 * 196.85; // ft/min
  drawGauge(450, cy, 34, 'VERT SPD', `${vs >= 0 ? '+' : ''}${fmt(Math.round(vs))}`, clamp((vs + 2000) / 4000, 0, 1), '#e879f9');
  // Throttle lever.
  const tx = 560, ty = H - ph + 12, th = ph - 24;
  ctx.fillStyle = '#0a121e';
  ctx.fillRect(tx, ty, 14, th);
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.strokeRect(tx, ty, 14, th);
  ctx.fillStyle = '#39d353';
  ctx.fillRect(tx, ty + th * (1 - state.throttle), 14, th * state.throttle);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 10px monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('THR', tx + 20, ty + 8);
  ctx.fillText(`${Math.round(state.throttle * 100)}%`, tx + 20, ty + 24);
  // Status lights.
  const lights = [
    ['GEAR', state.y < 12 ? '#39d353' : '#5a6a7a'],
    ['RINGS', state.ringsPassed === 8 ? '#39d353' : '#ffb020'],
    ['LAND', state.endReason === 'landed' ? '#39d353' : '#5a6a7a'],
  ];
  lights.forEach((L, i) => {
    const lx = 680 + i * 92;
    ctx.fillStyle = L[1];
    ctx.beginPath(); ctx.arc(lx, cy - 8, 7, 0, TAU); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px monospace'; ctx.textAlign = 'center';
    ctx.fillText(L[0], lx, cy + 16);
  });
  // Right side: score summary on the panel.
  ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffb020';
  ctx.font = 'bold 20px monospace';
  ctx.fillText(`SCORE ${fmt(state.score)}`, W - 24, cy - 14);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(`RINGS ${state.ringsPassed}/8`, W - 24, cy + 14);
}

function drawHUD() {
  const hdgDeg = ((state.heading * 180 / Math.PI) % 360 + 360) % 360;
  const ground = terrainH(state.x, state.z, state.seed);
  const clearance = state.y - ground;
  // Top-left flight data.
  ctx.fillStyle = 'rgba(8, 14, 26, 0.55)';
  ctx.fillRect(16, 12, 250, 74);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.strokeRect(16, 12, 250, 74);
  textBlock(28, 20, [
    ['ALT', `${fmt(Math.round(state.y * 3.28))} FT`],
    ['SPD', `${Math.round(state.speed)} KT`],
    ['HDG', `${String(Math.round(hdgDeg)).padStart(3, '0')}°`],
  ]);
  // Top-right mission data.
  ctx.fillStyle = 'rgba(8, 14, 26, 0.55)';
  ctx.fillRect(W - 266, 12, 250, 74);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.strokeRect(W - 266, 12, 250, 74);
  const mm = Math.floor(Math.max(0, state.timeLeft) / 60);
  const ss = Math.floor(Math.max(0, state.timeLeft) % 60);
  textBlock(W - 254, 20, [
    ['TIME', `${mm}:${String(ss).padStart(2, '0')}`],
    ['SCORE', fmt(state.score)],
    ['RINGS', `${state.ringsPassed}/8`],
  ]);
  drawCompass();
  // Centre reticle.
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(W / 2, H * 0.42, 14, 0, TAU); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(W / 2 - 22, H * 0.42); ctx.lineTo(W / 2 - 16, H * 0.42);
  ctx.moveTo(W / 2 + 16, H * 0.42); ctx.lineTo(W / 2 + 22, H * 0.42);
  ctx.moveTo(W / 2, H * 0.42 - 22); ctx.lineTo(W / 2, H * 0.42 - 16);
  ctx.moveTo(W / 2, H * 0.42 + 16); ctx.lineTo(W / 2, H * 0.42 + 22);
  ctx.stroke();
  // Low-altitude warning.
  if (state.mode === 'play' && clearance < 55 && state.speed > 40) {
    const blink = SHOT ? true : Math.sin(state.elapsed * 10) > 0;
    if (blink) {
      ctx.fillStyle = '#ff3b30';
      ctx.font = 'bold 30px monospace';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText('⚠ PULL UP ⚠', W / 2, 120);
    }
  }
  // Transient message.
  if (state.messageT > 0 && state.message) {
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillText(state.message, W / 2, 160);
  }
  // Paused overlay.
  if (state.paused) {
    ctx.fillStyle = 'rgba(6, 10, 18, 0.6)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('PAUSED — press P to resume', W / 2, H / 2);
  }
  drawPanel();
}

// --------------------------------------------------------------- screens
function overlayPanel(x, y, w, h) {
  ctx.fillStyle = 'rgba(6, 12, 22, 0.78)';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#ffb020';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

function drawStart() {
  overlayPanel(W / 2 - 380, 92, 760, 340);
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffb020';
  ctx.font = 'bold 54px monospace';
  ctx.fillText('SKYLINE COURIER', W / 2, 116);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 17px monospace';
  ctx.fillText('Fly the valley. Thread all 8 rings. Land on the far runway.', W / 2, 182);
  ctx.font = '15px monospace';
  ctx.fillStyle = '#cfe3f5';
  const lines = [
    '↑ / W — climb      ↓ / S — descend',
    '← → / A D — bank and turn',
    'SHIFT — throttle up      CTRL — throttle down',
    'Mouse drag — steer      Wheel — throttle',
    'P — pause      M — mute sound',
  ];
  lines.forEach((ln, i) => ctx.fillText(ln, W / 2, 222 + i * 24));
  const blink = SHOT ? true : Math.sin(state.elapsed * 4) > -0.2;
  if (blink) {
    ctx.fillStyle = '#39d353';
    ctx.font = 'bold 22px monospace';
    ctx.fillText('PRESS ENTER OR CLICK TO FLY', W / 2, 384);
  }
  ctx.fillStyle = '#8fa8c0';
  ctx.font = '13px monospace';
  ctx.fillText('A deterministic flight game · seed ' + state.seed, W / 2, 452);
}

function drawEnd() {
  const titles = {
    landed: 'MISSION COMPLETE',
    crashed: 'CRASHED',
    time: 'OUT OF TIME',
  };
  const subs = {
    landed: 'You threaded the rings and put her down on the runway.',
    crashed: 'The valley wins this round. Check your altitude.',
    time: 'The clock ran out before the landing.',
  };
  overlayPanel(W / 2 - 330, 120, 660, 320);
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  ctx.fillStyle = state.endReason === 'landed' ? '#39d353' : '#ff3b30';
  ctx.font = 'bold 44px monospace';
  ctx.fillText(titles[state.endReason] || 'FLIGHT OVER', W / 2, 146);
  ctx.fillStyle = '#ffffff';
  ctx.font = '16px monospace';
  ctx.fillText(subs[state.endReason] || '', W / 2, 208);
  ctx.font = 'bold 22px monospace';
  ctx.fillStyle = '#ffb020';
  ctx.fillText(`SCORE  ${fmt(state.score)}`, W / 2, 252);
  ctx.fillStyle = '#ffffff';
  ctx.font = '18px monospace';
  ctx.fillText(`Rings threaded: ${state.ringsPassed} / 8`, W / 2, 292);
  ctx.fillText(`Flight time: ${Math.round(state.elapsed)} s`, W / 2, 320);
  if (state.best > 0) ctx.fillText(`Best score: ${fmt(state.best)}`, W / 2, 348);
  const blink = SHOT ? true : Math.sin(state.elapsed * 4) > -0.2;
  if (blink) {
    ctx.fillStyle = '#39d353';
    ctx.font = 'bold 20px monospace';
    ctx.fillText('PRESS R TO FLY AGAIN', W / 2, 396);
  }
}

// --------------------------------------------------------------- render
function render() {
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  // Bank the world slightly with the roll; the aircraft stays level-ish.
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-state.roll * 0.35);
  ctx.translate(-W / 2, -H / 2);
  drawSky();
  ridgeLayer(520, 150, 26, '#7d9cc4', 11);
  ridgeLayer(900, 110, 8, '#5d7ea6', 23);
  drawGround();
  drawFields();
  drawPathLine(state.paths.river, '#3f7fb8', 7);
  drawPathLine(state.paths.road, '#8a7a5a', 4);
  drawTrees();
  drawRunway(RUNWAY_HOME, '09');
  drawRunway(RUNWAY_DEST, '27');
  drawClouds();
  drawRings();
  ridgeLayer(1500, 70, 0, '#47663a', 37);
  ctx.restore();
  if (state.mode !== 'end' || state.endReason === 'landed') drawPlane();
  if (state.mode === 'start') drawStart();
  if (state.mode === 'end') drawEnd();
  if (state.mode === 'play') drawHUD();
  if (state.mode === 'start' || state.mode === 'end') {
    // Keep the instruments visible on the title/results screens too.
    drawPanel();
  }
}

// --------------------------------------------------------------- boot
applyShot();

if (SHOT) {
  render();
  window.__gameReady = true;
} else {
  let last = performance.now();
  let acc = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    acc += dt;
    let n = 0;
    while (acc >= DT && n < 5) { step(); acc -= DT; n++; }
    render();
    requestAnimationFrame(frame);
  }
  render();
  window.__gameReady = true;
  requestAnimationFrame(frame);
}
