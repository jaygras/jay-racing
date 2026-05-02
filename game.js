// ─────────────────────────────────────────────
//  RACE CARS  –  game.js
// ─────────────────────────────────────────────

// ── Car variants ─────────────────────────────
// One base image (car_base.png) is tinted into 8 colour variants at load time.
// The base car is green; we shift its hue to produce each variant.
const CAR_VARIANTS = [
  { name: 'Red Rocket',      hue:   0 },
  { name: 'Blue Blaze',      hue: 210 },
  { name: 'Green Ghost',     hue: 120 },  // original colour
  { name: 'Yellow Flash',    hue:  55 },
  { name: 'Purple Storm',    hue: 270 },
  { name: 'Orange Fury',     hue:  30 },
  { name: 'Cyan Comet',      hue: 185 },
  { name: 'White Lightning', hue:  -1 },  // -1 = desaturate to white/silver
];

const CAR_NAMES = CAR_VARIANTS.map(v => v.name);

// ── Track definition ─────────────────────────
// Waypoints as fractions of canvas size (set at runtime)
// The track is an oval with chicanes
const TRACK_WAYPOINTS_NORM = [
  [0.50, 0.12],
  [0.72, 0.13],
  [0.85, 0.18],
  [0.90, 0.28],
  [0.90, 0.50],
  [0.88, 0.68],
  [0.82, 0.78],
  [0.70, 0.84],
  [0.50, 0.86],
  [0.30, 0.84],
  [0.18, 0.78],
  [0.12, 0.68],
  [0.10, 0.50],
  [0.10, 0.28],
  [0.15, 0.18],
  [0.28, 0.13],
];

const TRACK_WIDTH = 90;   // pixels
const FINISH_LINE_WP = 0; // waypoint index for finish line

// ── Difficulty settings ───────────────────────
const DIFFICULTY = {
  easy:   { aiSpeed: 0.55, aiSteer: 0.06 },
  medium: { aiSpeed: 0.72, aiSteer: 0.09 },
  hard:   { aiSpeed: 0.88, aiSteer: 0.13 },
};

// ── Collision constants ───────────────────────
const CAR_RADIUS        = 14;   // px – collision circle radius
const TRACK_HALF        = TRACK_WIDTH / 2 - 4;  // inner limit before bounce
const GRASS_FRICTION    = 0.80; // speed multiplier when on grass
const WALL_BOUNCE       = 0.35; // speed retained after hitting wall
const CAR_BOUNCE        = 0.55; // speed retained after car-car hit

// ── Physics constants ─────────────────────────
const MAX_SPEED      = 7.5;   // px/frame
const ACCEL          = 0.18;
const BRAKE          = 0.28;
const FRICTION       = 0.96;
const STEER_SPEED    = 0.055; // rad/frame
const CAR_DRAW_W     = 28;
const CAR_DRAW_H     = 52;

// ─────────────────────────────────────────────
//  State
// ─────────────────────────────────────────────
let carCanvases = [];   // 8 pre-tinted offscreen canvases
let selectedCar = 0;
let totalLaps   = 5;
let difficulty  = 'medium';

let canvas, ctx;
let gameRunning  = false;
let gamePaused   = false;
let animFrameId  = null;

let trackPoints  = [];   // resolved pixel waypoints
let cars         = [];
let playerCar    = null;
let keys         = {};
let startTime    = 0;
let elapsedMs    = 0;
let countdownVal = 0;
let countdownTimer = null;
let countdownPhase = 'idle'; // 'lights' | 'go' | 'idle'
let lightsOn = 0;            // how many red lights are lit (0-5)

// ─────────────────────────────────────────────
//  Utility
// ─────────────────────────────────────────────
function lerp(a, b, t) { return a + (b - a) * t; }
function dist(ax, ay, bx, by) { return Math.hypot(bx - ax, by - ay); }
function angleTo(ax, ay, bx, by) { return Math.atan2(by - ay, bx - ax); }
function angleDiff(a, b) {
  let d = b - a;
  while (d >  Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

// ─────────────────────────────────────────────
//  Top-down F1 car sprites – drawn with Canvas
//  Each car is pre-rendered into an offscreen canvas
//  at SPRITE_SIZE × SPRITE_SIZE, facing UP (north).
//  angle=0 in game means "facing right" (east), so
//  we rotate by (angle - PI/2) when drawing.
// ─────────────────────────────────────────────

const SPRITE_SIZE = 128; // offscreen canvas resolution

// Colour palette per car variant
const CAR_COLOURS = [
  { body: '#cc1111', dark: '#7a0a0a', accent: '#ff4444', cockpit: '#1a0000' }, // Red
  { body: '#1155cc', dark: '#0a2a7a', accent: '#4488ff', cockpit: '#00001a' }, // Blue
  { body: '#11aa22', dark: '#0a5a14', accent: '#44ee55', cockpit: '#001a00' }, // Green
  { body: '#ccaa00', dark: '#7a6200', accent: '#ffdd33', cockpit: '#1a1400' }, // Yellow
  { body: '#7711cc', dark: '#3d0a7a', accent: '#aa44ff', cockpit: '#0d001a' }, // Purple
  { body: '#cc5500', dark: '#7a2e00', accent: '#ff8833', cockpit: '#1a0800' }, // Orange
  { body: '#00aacc', dark: '#006a7a', accent: '#33ddff', cockpit: '#001a1a' }, // Cyan
  { body: '#cccccc', dark: '#888888', accent: '#ffffff', cockpit: '#1a1a1a' }, // White
];

/**
 * Draws a top-down F1 car onto an offscreen canvas.
 * The car faces UP (negative Y). Origin is the car centre.
 * Uses layered shapes + gradients to give a 3-D look.
 */
function buildCarCanvas(colourIndex) {
  const S   = SPRITE_SIZE;
  const oc  = document.createElement('canvas');
  oc.width  = S;
  oc.height = S;
  const c   = oc.getContext('2d');
  const col = CAR_COLOURS[colourIndex % CAR_COLOURS.length];

  const cx = S / 2;
  const cy = S / 2;

  // ── helpers ──────────────────────────────────────────────────────
  // All coordinates are expressed as fractions of S, centred on cx/cy
  const px = (fx) => cx + fx * S;
  const py = (fy) => cy + fy * S;

  // ── drop shadow ──────────────────────────────────────────────────
  c.save();
  c.shadowColor   = 'rgba(0,0,0,0.55)';
  c.shadowBlur    = S * 0.08;
  c.shadowOffsetX = S * 0.03;
  c.shadowOffsetY = S * 0.04;
  c.fillStyle = 'rgba(0,0,0,0.01)'; // trigger shadow without visible fill
  c.fillRect(cx - S*0.18, cy - S*0.42, S*0.36, S*0.84);
  c.restore();

  // ── rear diffuser / undertray ────────────────────────────────────
  c.fillStyle = col.dark;
  c.beginPath();
  c.moveTo(px(-0.14), py( 0.36));
  c.lineTo(px( 0.14), py( 0.36));
  c.lineTo(px( 0.10), py( 0.44));
  c.lineTo(px(-0.10), py( 0.44));
  c.closePath();
  c.fill();

  // ── rear wing endplates ──────────────────────────────────────────
  c.fillStyle = '#111';
  [[-0.20, 0.30], [0.20, 0.30]].forEach(([fx, fy]) => {
    c.fillRect(px(fx) - S*0.025, py(fy), S*0.05, S*0.10);
  });

  // ── rear wing main plane ─────────────────────────────────────────
  const rwGrad = c.createLinearGradient(0, py(0.28), 0, py(0.36));
  rwGrad.addColorStop(0, col.accent);
  rwGrad.addColorStop(1, col.body);
  c.fillStyle = rwGrad;
  c.beginPath();
  c.moveTo(px(-0.22), py(0.30));
  c.lineTo(px( 0.22), py(0.30));
  c.lineTo(px( 0.20), py(0.36));
  c.lineTo(px(-0.20), py(0.36));
  c.closePath();
  c.fill();

  // ── sidepods ─────────────────────────────────────────────────────
  const spGrad = c.createLinearGradient(px(-0.22), 0, px(0.22), 0);
  spGrad.addColorStop(0,   col.dark);
  spGrad.addColorStop(0.3, col.body);
  spGrad.addColorStop(0.7, col.body);
  spGrad.addColorStop(1,   col.dark);
  c.fillStyle = spGrad;
  // left sidepod
  c.beginPath();
  c.moveTo(px(-0.12), py(-0.18));
  c.lineTo(px(-0.22), py(-0.05));
  c.lineTo(px(-0.22), py( 0.22));
  c.lineTo(px(-0.12), py( 0.28));
  c.lineTo(px(-0.08), py( 0.10));
  c.lineTo(px(-0.08), py(-0.18));
  c.closePath();
  c.fill();
  // right sidepod
  c.beginPath();
  c.moveTo(px( 0.12), py(-0.18));
  c.lineTo(px( 0.22), py(-0.05));
  c.lineTo(px( 0.22), py( 0.22));
  c.lineTo(px( 0.12), py( 0.28));
  c.lineTo(px( 0.08), py( 0.10));
  c.lineTo(px( 0.08), py(-0.18));
  c.closePath();
  c.fill();

  // ── main body / monocoque ────────────────────────────────────────
  const bodyGrad = c.createLinearGradient(px(-0.10), 0, px(0.10), 0);
  bodyGrad.addColorStop(0,    col.dark);
  bodyGrad.addColorStop(0.25, col.body);
  bodyGrad.addColorStop(0.5,  col.accent);
  bodyGrad.addColorStop(0.75, col.body);
  bodyGrad.addColorStop(1,    col.dark);
  c.fillStyle = bodyGrad;
  c.beginPath();
  c.moveTo(px( 0.00), py(-0.44));  // nose tip
  c.lineTo(px( 0.06), py(-0.36));
  c.lineTo(px( 0.08), py(-0.18));
  c.lineTo(px( 0.08), py( 0.28));
  c.lineTo(px( 0.05), py( 0.38));
  c.lineTo(px(-0.05), py( 0.38));
  c.lineTo(px(-0.08), py( 0.28));
  c.lineTo(px(-0.08), py(-0.18));
  c.lineTo(px(-0.06), py(-0.36));
  c.closePath();
  c.fill();

  // ── nose cone highlight ──────────────────────────────────────────
  const noseGrad = c.createLinearGradient(px(-0.06), py(-0.44), px(0.06), py(-0.30));
  noseGrad.addColorStop(0, 'rgba(255,255,255,0.35)');
  noseGrad.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = noseGrad;
  c.beginPath();
  c.moveTo(px( 0.00), py(-0.44));
  c.lineTo(px( 0.06), py(-0.36));
  c.lineTo(px( 0.00), py(-0.30));
  c.lineTo(px(-0.06), py(-0.36));
  c.closePath();
  c.fill();

  // ── cockpit / halo ───────────────────────────────────────────────
  // Cockpit opening
  c.fillStyle = col.cockpit;
  c.beginPath();
  c.ellipse(cx, py(-0.06), S*0.055, S*0.12, 0, 0, Math.PI*2);
  c.fill();
  // Halo bar (the safety arch)
  c.strokeStyle = '#333';
  c.lineWidth   = S * 0.025;
  c.beginPath();
  c.arc(cx, py(-0.06), S*0.065, Math.PI, 0);
  c.stroke();
  // Halo centre pillar
  c.strokeStyle = '#444';
  c.lineWidth   = S * 0.018;
  c.beginPath();
  c.moveTo(cx, py(-0.14));
  c.lineTo(cx, py( 0.02));
  c.stroke();
  // Helmet
  c.fillStyle = '#222';
  c.beginPath();
  c.ellipse(cx, py(-0.04), S*0.038, S*0.048, 0, 0, Math.PI*2);
  c.fill();
  c.fillStyle = 'rgba(100,180,255,0.6)';
  c.beginPath();
  c.ellipse(cx, py(-0.06), S*0.022, S*0.018, 0, 0, Math.PI*2);
  c.fill();

  // ── front wing ───────────────────────────────────────────────────
  const fwGrad = c.createLinearGradient(0, py(-0.40), 0, py(-0.30));
  fwGrad.addColorStop(0, col.accent);
  fwGrad.addColorStop(1, col.body);
  c.fillStyle = fwGrad;
  // main plane
  c.beginPath();
  c.moveTo(px(-0.20), py(-0.38));
  c.lineTo(px( 0.20), py(-0.38));
  c.lineTo(px( 0.16), py(-0.32));
  c.lineTo(px(-0.16), py(-0.32));
  c.closePath();
  c.fill();
  // endplates
  c.fillStyle = '#111';
  [[-0.20, -0.40], [0.20, -0.40]].forEach(([fx, fy]) => {
    c.fillRect(px(fx) - S*0.02, py(fy), S*0.04, S*0.10);
  });
  // nose box connecting wing to body
  c.fillStyle = col.dark;
  c.beginPath();
  c.moveTo(px(-0.04), py(-0.38));
  c.lineTo(px( 0.04), py(-0.38));
  c.lineTo(px( 0.03), py(-0.44));
  c.lineTo(px(-0.03), py(-0.44));
  c.closePath();
  c.fill();

  // ── tyres ────────────────────────────────────────────────────────
  const tyrePositions = [
    { fx: -0.20, fy: -0.26, front: true  },  // front-left
    { fx:  0.20, fy: -0.26, front: true  },  // front-right
    { fx: -0.20, fy:  0.16, front: false },  // rear-left
    { fx:  0.20, fy:  0.16, front: false },  // rear-right
  ];

  tyrePositions.forEach(({ fx, fy, front }) => {
    const tx = px(fx);
    const ty = py(fy);
    const rw = front ? S * 0.055 : S * 0.065; // half-width
    const rh = front ? S * 0.095 : S * 0.105; // half-height

    // Tyre rubber
    const tyreGrad = c.createRadialGradient(tx - rw*0.3, ty - rh*0.3, 0, tx, ty, rw*1.2);
    tyreGrad.addColorStop(0, '#555');
    tyreGrad.addColorStop(1, '#111');
    c.fillStyle = tyreGrad;
    c.beginPath();
    c.ellipse(tx, ty, rw, rh, 0, 0, Math.PI*2);
    c.fill();

    // Rim
    const rimGrad = c.createRadialGradient(tx - rw*0.2, ty - rh*0.2, 0, tx, ty, rw*0.65);
    rimGrad.addColorStop(0, '#ccc');
    rimGrad.addColorStop(0.5, '#888');
    rimGrad.addColorStop(1, '#444');
    c.fillStyle = rimGrad;
    c.beginPath();
    c.ellipse(tx, ty, rw*0.6, rh*0.6, 0, 0, Math.PI*2);
    c.fill();

    // Rim spokes
    c.strokeStyle = '#aaa';
    c.lineWidth   = S * 0.008;
    for (let spoke = 0; spoke < 5; spoke++) {
      const a = (spoke / 5) * Math.PI * 2;
      c.beginPath();
      c.moveTo(tx, ty);
      c.lineTo(tx + Math.cos(a) * rw * 0.55, ty + Math.sin(a) * rh * 0.55);
      c.stroke();
    }

    // Tyre sidewall highlight
    c.strokeStyle = 'rgba(255,255,255,0.12)';
    c.lineWidth   = S * 0.012;
    c.beginPath();
    c.ellipse(tx, ty, rw*0.88, rh*0.88, 0, Math.PI*1.1, Math.PI*1.9);
    c.stroke();
  });

  // ── suspension arms ──────────────────────────────────────────────
  c.strokeStyle = '#555';
  c.lineWidth   = S * 0.012;
  // front
  c.beginPath(); c.moveTo(px(-0.08), py(-0.22)); c.lineTo(px(-0.20), py(-0.26)); c.stroke();
  c.beginPath(); c.moveTo(px( 0.08), py(-0.22)); c.lineTo(px( 0.20), py(-0.26)); c.stroke();
  // rear
  c.beginPath(); c.moveTo(px(-0.08), py( 0.18)); c.lineTo(px(-0.20), py( 0.16)); c.stroke();
  c.beginPath(); c.moveTo(px( 0.08), py( 0.18)); c.lineTo(px( 0.20), py( 0.16)); c.stroke();

  // ── body top highlight (specular) ────────────────────────────────
  const specGrad = c.createLinearGradient(px(-0.04), py(-0.40), px(0.04), py(0.10));
  specGrad.addColorStop(0,   'rgba(255,255,255,0.28)');
  specGrad.addColorStop(0.4, 'rgba(255,255,255,0.10)');
  specGrad.addColorStop(1,   'rgba(255,255,255,0)');
  c.fillStyle = specGrad;
  c.beginPath();
  c.moveTo(px( 0.00), py(-0.44));
  c.lineTo(px( 0.04), py(-0.36));
  c.lineTo(px( 0.04), py( 0.20));
  c.lineTo(px(-0.04), py( 0.20));
  c.lineTo(px(-0.04), py(-0.36));
  c.closePath();
  c.fill();

  return oc;
}

function loadSprite() {
  // Pre-render all 8 car canvases synchronously – no image file needed
  carCanvases = CAR_COLOURS.map((_, i) => buildCarCanvas(i));
  return Promise.resolve();
}

// Draw a car sprite onto any context.
// car.angle=0 means facing RIGHT (east) – same as Math.cos/sin movement.
// The sprite is drawn facing UP, so we rotate by (angle - PI/2).
function drawCarSprite(targetCtx, carIndex, x, y, angle, w, h) {
  targetCtx.save();
  targetCtx.translate(x, y);
  targetCtx.rotate(angle - Math.PI / 2);
  const src = carCanvases[carIndex % carCanvases.length];
  targetCtx.drawImage(src, -w / 2, -h / 2, w, h);
  targetCtx.restore();
}

// ─────────────────────────────────────────────
//  Menu – car selection thumbnails
// ─────────────────────────────────────────────
function buildCarSelectGrid() {
  const grid = document.getElementById('car-select-grid');
  grid.innerHTML = '';
  for (let i = 0; i < 8; i++) {
    const div = document.createElement('div');
    div.className = 'car-option' + (i === selectedCar ? ' selected' : '');
    div.dataset.index = i;

    const c = document.createElement('canvas');
    c.width  = 100;
    c.height = 120;
    const tctx = c.getContext('2d');
    // dark bg
    tctx.fillStyle = '#1a1a2e';
    tctx.fillRect(0, 0, 100, 120);

    // Draw top-down car sprite centred in thumbnail, facing up
    const src = carCanvases[i];
    const drawW = 52;
    const drawH = 88;
    tctx.drawImage(src, (100 - drawW) / 2, (120 - drawH) / 2, drawW, drawH);

    const num = document.createElement('div');
    num.className = 'car-num';
    num.textContent = `#${i + 1}`;

    div.appendChild(c);
    div.appendChild(num);
    div.addEventListener('click', () => selectCar(i));
    grid.appendChild(div);
  }
}

function selectCar(index) {
  selectedCar = index;
  document.querySelectorAll('.car-option').forEach((el, i) => {
    el.classList.toggle('selected', i === index);
  });
  document.getElementById('selected-name').textContent = CAR_NAMES[index];
}

// ─────────────────────────────────────────────
//  Screen management
// ─────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// ─────────────────────────────────────────────
//  Track helpers
// ─────────────────────────────────────────────
function buildTrackPoints() {
  const W = canvas.width;
  const H = canvas.height;
  trackPoints = TRACK_WAYPOINTS_NORM.map(([nx, ny]) => ({ x: nx * W, y: ny * H }));
}

function getWaypoint(i) {
  return trackPoints[((i % trackPoints.length) + trackPoints.length) % trackPoints.length];
}

// Closest waypoint index ahead of a car
function nextWaypointFor(car) {
  let best = -1, bestDist = Infinity;
  for (let i = 0; i < trackPoints.length; i++) {
    const wp = trackPoints[i];
    const d  = dist(car.x, car.y, wp.x, wp.y);
    if (d < bestDist) { bestDist = d; best = i; }
  }
  // advance to the next one
  return (best + 1) % trackPoints.length;
}

// ─────────────────────────────────────────────
//  Car factory
// ─────────────────────────────────────────────
//  Grid placement helper
//  Walks backwards along the track centreline and
//  places 4 rows × 2 cars in a proper F1 grid.
//  All positions are guaranteed on the tarmac.
// ─────────────────────────────────────────────
function buildStartingGrid() {
  const ROW_SPACING = Math.max(CAR_DRAW_H * 2.2, CAR_RADIUS * 4 + 10); // guaranteed no overlap
  const LANE_OFFSET = TRACK_WIDTH * 0.24; // left/right of centreline

  const n    = trackPoints.length;
  const grid = [];

  // Cursor: current segment index + how far along that segment we are (0=start, 1=end)
  // We start at the finish waypoint and walk backwards.
  let curSeg = FINISH_LINE_WP;   // index of the segment END point
  let curT   = 0.0;              // 0 = at trackPoints[curSeg], 1 = at trackPoints[prev]

  // Helper: interpolate position + forward angle at current cursor
  function cursorPosAngle() {
    const prev = ((curSeg - 1) + n) % n;
    const ax = trackPoints[prev].x, ay = trackPoints[prev].y;
    const bx = trackPoints[curSeg].x, by = trackPoints[curSeg].y;
    const cx = lerp(bx, ax, curT);
    const cy = lerp(by, ay, curT);
    // Forward direction = from prev toward curSeg
    const fwdAngle = angleTo(ax, ay, bx, by);
    return { cx, cy, fwdAngle };
  }

  // Helper: advance cursor backwards by `dist` pixels
  function walkBack(d) {
    let remaining = d;
    while (remaining > 0.001) {
      const prev    = ((curSeg - 1) + n) % n;
      const segLen  = dist(
        trackPoints[prev].x, trackPoints[prev].y,
        trackPoints[curSeg].x, trackPoints[curSeg].y
      );
      // How many px are left in the current segment (from curT toward prev)
      const available = segLen * (1 - curT);
      if (remaining <= available) {
        curT += remaining / segLen;
        remaining = 0;
      } else {
        remaining -= available;
        curSeg = prev;
        curT   = 0;
      }
    }
  }

  // Place 4 rows, each with 2 cars side by side
  // First row starts one spacing behind the finish line
  walkBack(ROW_SPACING * 0.9);

  for (let row = 0; row < 4; row++) {
    const { cx, cy, fwdAngle } = cursorPosAngle();
    const perpAngle = fwdAngle + Math.PI / 2;

    // Right lane (pole side), then left lane
    grid.push({
      x:     cx + Math.cos(perpAngle) * LANE_OFFSET,
      y:     cy + Math.sin(perpAngle) * LANE_OFFSET,
      angle: fwdAngle,
    });
    grid.push({
      x:     cx - Math.cos(perpAngle) * LANE_OFFSET,
      y:     cy - Math.sin(perpAngle) * LANE_OFFSET,
      angle: fwdAngle,
    });

    // Walk back for the next row (skip for last row)
    if (row < 3) walkBack(ROW_SPACING);
  }

  return grid; // 8 positions, index 0 = front-right (pole)
}

// ─────────────────────────────────────────────
//  Car factory
// ─────────────────────────────────────────────

// Find which waypoint is directly ahead of a given position on the track
function waypointAheadOf(x, y) {
  // Find the closest segment, then return the segment's END waypoint
  // (the one the car is heading toward)
  let minDist = Infinity;
  let bestWP  = 0;
  const n = trackPoints.length;
  for (let i = 0; i < n; i++) {
    const a  = trackPoints[i];
    const b  = trackPoints[(i + 1) % n];
    const cp = closestPointOnSegment(x, y, a.x, a.y, b.x, b.y);
    const d  = Math.hypot(x - cp.x, y - cp.y);
    if (d < minDist) {
      minDist = d;
      bestWP  = (i + 1) % n;  // end of this segment = next waypoint to hit
    }
  }
  return bestWP;
}

function createCar(index, isPlayer, gridPos) {
  const nextWP = waypointAheadOf(gridPos.x, gridPos.y);
  return {
    index,
    isPlayer,
    x:     gridPos.x,
    y:     gridPos.y,
    angle: gridPos.angle,
    speed: 0,
    lap:   1,
    nextWP,
    waypointProgress: 0,
    finished:   false,
    finishTime: null,
    name: isPlayer ? `YOU (${CAR_NAMES[index]})` : CAR_NAMES[index],
  };
}

// ─────────────────────────────────────────────
//  Game init
// ─────────────────────────────────────────────
function initGame() {
  canvas = document.getElementById('game-canvas');
  ctx    = canvas.getContext('2d');
  resizeCanvas();

  buildTrackPoints();

  // Build the starting grid then assign cars to positions.
  // Player car always gets pole (grid position 0).
  const grid = buildStartingGrid();
  cars = [];
  // Build a grid order: player at pole (index 0), AI fill the rest
  const gridOrder = [selectedCar];
  for (let i = 0; i < 8; i++) {
    if (i !== selectedCar) gridOrder.push(i);
  }
  gridOrder.forEach((carIndex, gridSlot) => {
    cars.push(createCar(carIndex, carIndex === selectedCar, grid[gridSlot]));
  });
  // Keep cars array in index order for consistent lookup
  cars.sort((a, b) => a.index - b.index);
  playerCar = cars.find(c => c.isPlayer);

  document.getElementById('hud-total-laps').textContent = totalLaps;
  document.getElementById('hud-total-cars').textContent = cars.length;

  keys = {};
  gameRunning    = true;
  gamePaused     = false;
  elapsedMs      = 0;
  countdownPhase = 'idle';
  lightsOn       = 0;

  startCountdown();
}

function resizeCanvas() {
  canvas.width  = window.innerWidth;
  canvas.height = window.innerHeight;
}

// ─────────────────────────────────────────────
//  Countdown  –  10-second F1 lights sequence
//
//  Timeline (seconds before GO):
//   10 → "GET READY" banner fades in
//    8 → light 1 on
//    6 → light 2 on
//    4 → light 3 on
//    2 → light 4 on
//    1 → light 5 on  (all 5 red)
//    0 → all lights OUT → "GO!"  → race starts
// ─────────────────────────────────────────────
function startCountdown() {
  countdownVal   = 10;
  countdownPhase = 'lights';
  lightsOn       = 0;
  setHudMsg('');

  // Start the render loop immediately so track + cars are visible during countdown
  startTime   = performance.now();
  if (animFrameId) cancelAnimationFrame(animFrameId);
  animFrameId = requestAnimationFrame(gameLoop);

  countdownTimer = setInterval(() => {
    countdownVal--;

    if (countdownVal === 8) { lightsOn = 1; }
    else if (countdownVal === 6) { lightsOn = 2; }
    else if (countdownVal === 4) { lightsOn = 3; }
    else if (countdownVal === 2) { lightsOn = 4; }
    else if (countdownVal === 1) { lightsOn = 5; }
    else if (countdownVal === 0) {
      // Lights out – GO! Kick all AI cars off the line immediately
      lightsOn       = 0;
      countdownPhase = 'go';
      startTime      = performance.now(); // reset race timer to 0 at GO

      // Give every AI car an instant launch speed so they all move on frame 1
      cars.forEach(car => {
        if (!car.isPlayer) {
          const diff = DIFFICULTY[difficulty];
          car.speed = MAX_SPEED * diff.aiSpeed * 0.55; // ~55% of target speed instantly
        }
      });

      // Clear "GO!" after 1.2 s
      setTimeout(() => {
        countdownPhase = 'idle';
        clearInterval(countdownTimer);
      }, 1200);
    }
  }, 1000);
}

function setHudMsg(msg) {
  document.getElementById('hud-msg').textContent = msg;
}

// ─────────────────────────────────────────────
//  Main loop
// ─────────────────────────────────────────────
function gameLoop(ts) {
  if (!gameRunning || gamePaused) return;

  if (countdownPhase === 'lights') {
    // Render every frame so track + cars are visible, but don't move cars yet
    draw();
    updateHUD();
    animFrameId = requestAnimationFrame(gameLoop);
    return;
  }

  // Race is running (countdownPhase === 'go' or 'idle')
  elapsedMs = ts - startTime;

  update();
  draw();
  updateHUD();

  if (!playerCar.finished) {
    animFrameId = requestAnimationFrame(gameLoop);
  } else {
    showFinish();
  }
}

// ─────────────────────────────────────────────
//  Update
// ─────────────────────────────────────────────
function update() {
  cars.forEach(car => {
    if (car.finished) return;
    if (car.isPlayer) updatePlayer(car);
    else              updateAI(car);
    moveCar(car);
    resolveTrackBoundary(car);  // wall collision
    checkWaypoint(car);
  });
  // Only resolve car-car collisions once the race is actually running
  if (countdownPhase !== 'lights') {
    resolveCarCollisions();
  }
}

function updatePlayer(car) {
  if (keys['ArrowUp']   || keys['KeyW']) car.speed = Math.min(car.speed + ACCEL, MAX_SPEED);
  if (keys['ArrowDown'] || keys['KeyS']) car.speed = Math.max(car.speed - BRAKE, -MAX_SPEED * 0.4);
  if (keys['ArrowLeft'] || keys['KeyA']) car.angle -= STEER_SPEED * (car.speed / MAX_SPEED);
  if (keys['ArrowRight']|| keys['KeyD']) car.angle += STEER_SPEED * (car.speed / MAX_SPEED);
  car.speed *= FRICTION;
}

function updateAI(car) {
  const diff = DIFFICULTY[difficulty];
  const wp   = getWaypoint(car.nextWP);
  const targetAngle = angleTo(car.x, car.y, wp.x, wp.y);
  const da   = angleDiff(car.angle, targetAngle);

  car.angle += Math.sign(da) * Math.min(Math.abs(da), diff.aiSteer);
  car.speed  = lerp(car.speed, MAX_SPEED * diff.aiSpeed, 0.12); // faster acceleration
  car.speed *= FRICTION;
}

function moveCar(car) {
  car.x += Math.cos(car.angle) * car.speed;
  car.y += Math.sin(car.angle) * car.speed;
}

// ─────────────────────────────────────────────
//  Track boundary collision
//  Finds the closest point on the track centreline
//  and pushes the car back if it goes past the edge.
// ─────────────────────────────────────────────
function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: ax, y: ay, t: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return { x: ax + t * dx, y: ay + t * dy, t };
}

function distToTrackCentre(x, y) {
  // Walk every track segment and return the closest distance + push vector
  let minDist = Infinity;
  let closestX = x, closestY = y;
  const n = trackPoints.length;
  for (let i = 0; i < n; i++) {
    const a = trackPoints[i];
    const b = trackPoints[(i + 1) % n];
    const cp = closestPointOnSegment(x, y, a.x, a.y, b.x, b.y);
    const d  = Math.hypot(x - cp.x, y - cp.y);
    if (d < minDist) {
      minDist  = d;
      closestX = cp.x;
      closestY = cp.y;
    }
  }
  return { dist: minDist, cx: closestX, cy: closestY };
}

function resolveTrackBoundary(car) {
  const { dist: d, cx, cy } = distToTrackCentre(car.x, car.y);

  if (d > TRACK_HALF) {
    // Direction from track centre to car (push-out vector)
    const nx = (car.x - cx) / (d || 1);
    const ny = (car.y - cy) / (d || 1);

    // Push car back onto the track edge
    car.x = cx + nx * TRACK_HALF;
    car.y = cy + ny * TRACK_HALF;

    // Reflect velocity component along the wall normal and dampen
    const dot = Math.cos(car.angle) * nx + Math.sin(car.angle) * ny;
    if (dot > 0) {
      // Car is moving into the wall – bounce it
      car.angle -= 2 * Math.atan2(
        Math.sin(car.angle) - ny * dot,
        Math.cos(car.angle) - nx * dot
      ) * 0.5;
      car.speed *= -WALL_BOUNCE;
    }

    // Grass penalty – slow down significantly when off track
    if (d > TRACK_HALF + 8) {
      car.speed *= GRASS_FRICTION;
    }
  }
}

// ─────────────────────────────────────────────
//  Car-to-car collision  (circle vs circle)
// ─────────────────────────────────────────────
function resolveCarCollisions() {
  const n = cars.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = cars[i];
      const b = cars[j];
      if (a.finished && b.finished) continue;

      const dx   = b.x - a.x;
      const dy   = b.y - a.y;
      const d    = Math.hypot(dx, dy);
      const minD = CAR_RADIUS * 2;

      if (d < minD && d > 0.01) {
        // Normalised collision axis
        const nx = dx / d;
        const ny = dy / d;

        // Separate the two cars so they no longer overlap
        const overlap = (minD - d) / 2;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;

        // Project each car's velocity onto the collision axis
        const aVx = Math.cos(a.angle) * a.speed;
        const aVy = Math.sin(a.angle) * a.speed;
        const bVx = Math.cos(b.angle) * b.speed;
        const bVy = Math.sin(b.angle) * b.speed;

        const aProj = aVx * nx + aVy * ny;  // speed of A along axis
        const bProj = bVx * nx + bVy * ny;  // speed of B along axis

        // Only resolve if cars are actually approaching each other
        if (aProj - bProj > 0) {
          // Exchange momentum along the collision axis (equal mass)
          const impulse = (aProj - bProj) * CAR_BOUNCE;

          // Apply impulse: subtract from A, add to B along axis
          const newAVx = aVx - impulse * nx;
          const newAVy = aVy - impulse * ny;
          const newBVx = bVx + impulse * nx;
          const newBVy = bVy + impulse * ny;

          a.speed = Math.hypot(newAVx, newAVy) * Math.sign(aProj);
          b.speed = Math.hypot(newBVx, newBVy) * Math.sign(bProj);

          // Nudge angles slightly to simulate glancing blows
          const spinA = angleDiff(a.angle, Math.atan2(newAVy, newAVx));
          const spinB = angleDiff(b.angle, Math.atan2(newBVy, newBVx));
          a.angle += spinA * 0.25;
          b.angle += spinB * 0.25;

          // Cap speeds after collision
          a.speed = Math.max(-MAX_SPEED * 0.4, Math.min(MAX_SPEED, a.speed));
          b.speed = Math.max(-MAX_SPEED * 0.4, Math.min(MAX_SPEED, b.speed));
        }
      }
    }
  }
}

function checkWaypoint(car) {
  const wp = getWaypoint(car.nextWP);
  if (dist(car.x, car.y, wp.x, wp.y) < TRACK_WIDTH * 0.9) {
    // Crossed finish line?
    if (car.nextWP === FINISH_LINE_WP) {
      car.lap++;
      if (car.lap > totalLaps) {
        car.finished   = true;
        car.finishTime = elapsedMs;
        if (car.isPlayer) return;
      }
    }
    car.nextWP = (car.nextWP + 1) % trackPoints.length;
    car.waypointProgress++;
  }
}

// ─────────────────────────────────────────────
//  Draw
// ─────────────────────────────────────────────
function draw() {
  const W = canvas.width;
  const H = canvas.height;

  // Sky / background
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#0a0a0a');
  grad.addColorStop(1, '#111111');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  drawTrack();
  drawCars();
  drawCountdown();
}

function drawTrack() {
  const pts = trackPoints;
  const n   = pts.length;

  // ── Outer border (black run-off area) ──
  ctx.save();
  ctx.strokeStyle = '#1a1a1a';
  ctx.lineWidth   = TRACK_WIDTH + 30;
  ctx.lineJoin    = 'round';
  ctx.lineCap     = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < n; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // ── Tarmac ──
  ctx.save();
  ctx.strokeStyle = '#2c2c2c';
  ctx.lineWidth   = TRACK_WIDTH;
  ctx.lineJoin    = 'round';
  ctx.lineCap     = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < n; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // ── Centre dashed line ──
  ctx.save();
  ctx.strokeStyle = '#ffffff33';
  ctx.lineWidth   = 2;
  ctx.setLineDash([18, 18]);
  ctx.lineJoin    = 'round';
  ctx.lineCap     = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < n; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // ── Kerbs (alternating red/white at corners) ──
  drawKerbs();

  // ── Finish line ──
  drawFinishLine();
}

function drawKerbs() {
  // Draw kerb markers at every 3rd waypoint
  const pts = trackPoints;
  for (let i = 0; i < pts.length; i += 3) {
    const p  = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    const angle = angleTo(p.x, p.y, p2.x, p2.y) + Math.PI / 2;
    const hw = TRACK_WIDTH / 2;
    for (let side = -1; side <= 1; side += 2) {
      const ox = Math.cos(angle) * hw * side;
      const oy = Math.sin(angle) * hw * side;
      ctx.save();
      ctx.translate(p.x + ox, p.y + oy);
      ctx.rotate(angle);
      ctx.fillStyle = (i / 3) % 2 === 0 ? '#cc2222' : '#eeeeee';
      ctx.fillRect(-8, -5, 16, 10);
      ctx.restore();
    }
  }
}

function drawFinishLine() {
  const p0 = trackPoints[FINISH_LINE_WP];
  const p1 = trackPoints[(FINISH_LINE_WP + 1) % trackPoints.length];
  const angle = angleTo(p0.x, p0.y, p1.x, p1.y) + Math.PI / 2;
  const hw = TRACK_WIDTH / 2 + 4;

  ctx.save();
  ctx.translate(p0.x, p0.y);
  ctx.rotate(angle);
  const squares = 8;
  const sqW = (hw * 2) / squares;
  const sqH = 10;
  for (let i = 0; i < squares; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#fff' : '#000';
    ctx.fillRect(-hw + i * sqW, -sqH / 2, sqW, sqH / 2);
    ctx.fillStyle = i % 2 === 0 ? '#000' : '#fff';
    ctx.fillRect(-hw + i * sqW, 0, sqW, sqH / 2);
  }
  ctx.restore();
}

function drawCars() {
  // Draw non-player cars first, player on top
  const sorted = [...cars].sort((a, b) => a.isPlayer ? 1 : -1);
  sorted.forEach(car => {
    drawCarSprite(ctx, car.index, car.x, car.y, car.angle, CAR_DRAW_W, CAR_DRAW_H);
    // Drop shadow – rotated with the car
    ctx.save();
    ctx.globalAlpha = 0.30;
    ctx.fillStyle = '#000';
    ctx.translate(car.x + 4, car.y + 5);
    ctx.rotate(car.angle - Math.PI / 2);
    ctx.beginPath();
    ctx.ellipse(0, 0, CAR_DRAW_W * 0.42, CAR_DRAW_H * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // ── Player indicator: inverted gold triangle above the car ──
    if (car.isPlayer) {
      const indicatorY = car.y - CAR_DRAW_H * 0.5 - 18; // float above car
      const triSize    = 10; // half-base of triangle

      ctx.save();
      // Pulsing glow
      ctx.shadowColor = '#f0c040';
      ctx.shadowBlur  = 12;

      // Filled inverted triangle (pointing down toward the car)
      ctx.beginPath();
      ctx.moveTo(car.x - triSize,     indicatorY - triSize); // top-left
      ctx.lineTo(car.x + triSize,     indicatorY - triSize); // top-right
      ctx.lineTo(car.x,               indicatorY + triSize * 0.6); // bottom point
      ctx.closePath();
      ctx.fillStyle = '#f0c040';
      ctx.fill();

      // Thin dark outline for contrast
      ctx.strokeStyle = '#000';
      ctx.lineWidth   = 1.5;
      ctx.stroke();

      ctx.restore();
    }
  });
}

function drawCountdown() {
  if (countdownPhase === 'idle') return;

  const W  = canvas.width;
  const H  = canvas.height;
  const cx = W / 2;
  const cy = H / 2;

  if (countdownPhase === 'go') {
    // ── "GO!" flash ──────────────────────────────────────────────
    ctx.save();
    ctx.font        = `bold ${Math.round(H * 0.18)}px Segoe UI, Arial`;
    ctx.textAlign   = 'center';
    ctx.textBaseline = 'middle';
    // outer glow
    ctx.shadowColor = '#00ff88';
    ctx.shadowBlur  = 60;
    ctx.fillStyle   = '#00ff88';
    ctx.fillText('GO!', cx, cy);
    ctx.restore();
    return;
  }

  // ── Lights panel (countdownPhase === 'lights') ────────────────

  // Semi-transparent backdrop
  ctx.save();
  const panelW = Math.min(W * 0.55, 520);
  const panelH = Math.min(H * 0.28, 180);
  const panelX = cx - panelW / 2;
  const panelY = cy - panelH / 2;
  const radius = 16;

  ctx.fillStyle = 'rgba(0,0,0,0.78)';
  ctx.beginPath();
  ctx.roundRect(panelX, panelY, panelW, panelH, radius);
  ctx.fill();
  ctx.strokeStyle = '#444';
  ctx.lineWidth   = 2;
  ctx.stroke();

  // "GET READY" label
  ctx.font        = `bold ${Math.round(panelH * 0.18)}px Segoe UI, Arial`;
  ctx.textAlign   = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle   = '#aaa';
  ctx.fillText('GET READY', cx, panelY + panelH * 0.08);

  // Countdown seconds remaining
  ctx.font        = `${Math.round(panelH * 0.16)}px Segoe UI, Arial`;
  ctx.fillStyle   = '#666';
  ctx.fillText(`${countdownVal}s`, cx, panelY + panelH * 0.28);

  // ── 5 lights ─────────────────────────────────────────────────
  const numLights  = 5;
  const lightR     = panelH * 0.20;
  const lightSpacing = panelW / (numLights + 1);
  const lightY     = panelY + panelH * 0.68;

  for (let i = 0; i < numLights; i++) {
    const lx  = panelX + lightSpacing * (i + 1);
    const lit = i < lightsOn;

    // Outer housing
    ctx.beginPath();
    ctx.arc(lx, lightY, lightR * 1.18, 0, Math.PI * 2);
    ctx.fillStyle = '#1a1a1a';
    ctx.fill();
    ctx.strokeStyle = '#333';
    ctx.lineWidth   = 2;
    ctx.stroke();

    if (lit) {
      // Glowing red light
      const grd = ctx.createRadialGradient(lx - lightR*0.3, lightY - lightR*0.3, 0, lx, lightY, lightR);
      grd.addColorStop(0,   '#ff6666');
      grd.addColorStop(0.5, '#cc0000');
      grd.addColorStop(1,   '#660000');
      ctx.beginPath();
      ctx.arc(lx, lightY, lightR, 0, Math.PI * 2);
      ctx.fillStyle = grd;
      ctx.fill();

      // Outer red glow
      ctx.save();
      ctx.shadowColor = '#ff0000';
      ctx.shadowBlur  = lightR * 1.8;
      ctx.beginPath();
      ctx.arc(lx, lightY, lightR * 0.6, 0, Math.PI * 2);
      ctx.fillStyle = '#ff2222';
      ctx.fill();
      ctx.restore();

      // Specular highlight
      ctx.beginPath();
      ctx.arc(lx - lightR*0.28, lightY - lightR*0.28, lightR * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,200,200,0.55)';
      ctx.fill();
    } else {
      // Unlit – dark red
      ctx.beginPath();
      ctx.arc(lx, lightY, lightR, 0, Math.PI * 2);
      ctx.fillStyle = '#1a0000';
      ctx.fill();
    }
  }

  ctx.restore();
}

// ─────────────────────────────────────────────
//  HUD update
// ─────────────────────────────────────────────
function updateHUD() {
  document.getElementById('hud-lap').textContent = Math.min(playerCar.lap, totalLaps);
  document.getElementById('hud-time').textContent = formatTime(elapsedMs);

  const kmh = Math.round(Math.abs(playerCar.speed) / MAX_SPEED * 280);
  document.getElementById('speedometer').innerHTML = `${kmh} <span>km/h</span>`;

  // Position
  const pos = getPlayerPosition();
  document.getElementById('hud-pos').textContent = pos;
}

function getPlayerPosition() {
  const sorted = [...cars].sort((a, b) => {
    const aScore = a.lap * 1000 + a.waypointProgress;
    const bScore = b.lap * 1000 + b.waypointProgress;
    return bScore - aScore;
  });
  return sorted.findIndex(c => c.isPlayer) + 1;
}

// ─────────────────────────────────────────────
//  Finish
// ─────────────────────────────────────────────
function showFinish() {
  gameRunning = false;
  const pos = getPlayerPosition();
  const medals = ['🥇', '🥈', '🥉'];
  const medal  = medals[pos - 1] || `${pos}th`;

  document.getElementById('finish-title').textContent =
    pos === 1 ? '🏆 VICTORY!' : pos <= 3 ? `${medal} PODIUM!` : 'RACE OVER';

  document.getElementById('finish-stats').innerHTML = `
    <div>Position: <span class="highlight">${medal} ${pos} / ${cars.length}</span></div>
    <div>Time: <span class="highlight">${formatTime(playerCar.finishTime)}</span></div>
    <div>Laps: <span class="highlight">${totalLaps}</span></div>
    <div>Car: <span class="highlight">${CAR_NAMES[selectedCar]}</span></div>
  `;

  showScreen('finish-screen');
}

// ─────────────────────────────────────────────
//  Input
// ─────────────────────────────────────────────
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Escape' && gameRunning) togglePause();
  // F11 – toggle fullscreen (fallback when not launched via --kiosk)
  if (e.code === 'F11') {
    e.preventDefault();
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }
  // Prevent page scroll
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

function togglePause() {
  gamePaused = !gamePaused;
  if (gamePaused) {
    showScreen('pause-screen');
    document.getElementById('game-screen').classList.add('active');
  } else {
    document.getElementById('pause-screen').classList.remove('active');
    startTime = performance.now() - elapsedMs;
    animFrameId = requestAnimationFrame(gameLoop);
  }
}

// ─────────────────────────────────────────────
//  Button wiring
// ─────────────────────────────────────────────
document.getElementById('start-btn').addEventListener('click', () => {
  totalLaps  = parseInt(document.getElementById('lap-count').value);
  difficulty = document.getElementById('difficulty').value;
  showScreen('game-screen');
  initGame();
});

document.getElementById('resume-btn').addEventListener('click', () => {
  if (gamePaused) togglePause();
});

document.getElementById('pause-menu-btn').addEventListener('click', () => {
  gameRunning = false;
  gamePaused  = false;
  if (animFrameId) cancelAnimationFrame(animFrameId);
  showScreen('menu-screen');
});

document.getElementById('play-again-btn').addEventListener('click', () => {
  showScreen('game-screen');
  initGame();
});

document.getElementById('finish-menu-btn').addEventListener('click', () => {
  showScreen('menu-screen');
});

// ─────────────────────────────────────────────
//  Resize
// ─────────────────────────────────────────────
window.addEventListener('resize', () => {
  if (canvas) {
    resizeCanvas();
    buildTrackPoints();
  }
});

// ─────────────────────────────────────────────
//  Boot
// ─────────────────────────────────────────────
loadSprite().then(() => {
  buildCarSelectGrid();
  showScreen('menu-screen');
  // Request fullscreen on first user interaction (browser requires a gesture)
  document.addEventListener('click', function enterFS() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
    document.removeEventListener('click', enterFS);
  }, { once: true });
});
