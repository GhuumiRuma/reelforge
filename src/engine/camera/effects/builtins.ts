/**
 * The effects the camera ships with. They go through the same `registerEffect` a third-party effect would, and every
 * painter draws with the plain 2D canvas API in fractions of its canvas, so a new one can copy any of these.
 */
import { FILTERS } from '../../../lib/effects/filters';
import { type EffectDef, type Painter, registerEffect } from './effects';

const TAU = Math.PI * 2;

/** A repeatable pseudo-random number in [0, 1) for a seed, so an animated painter draws the same picture on every frame. */
const rand = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Fills the canvas with a gradient. Angles are CSS ones: 0 points up, 90 points right, 180 points down. */
function fillLinear(ctx: CanvasRenderingContext2D, w: number, h: number, angle: number, stops: [number, string][]) {
  const a = (angle * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  const g = ctx.createLinearGradient(w / 2 - dx * half, h / 2 - dy * half, w / 2 + dx * half, h / 2 + dy * half);
  for (const [at, color] of stops) g.addColorStop(at, color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** A rounded rectangle path, written with arcTo because `roundRect` is missing from older browsers. */
function pill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

/** A four-pointed sparkle centred on (x, y). */
function sparkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.closePath();
}

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

// ---------------------------------------------------------------------------
// Backdrops

const studio: Painter = (ctx, w, h) => {
  const g = ctx.createRadialGradient(w / 2, h * 0.38, 0, w / 2, h * 0.38, h * 0.75);
  g.addColorStop(0, '#5a5a6e');
  g.addColorStop(1, '#14141c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};

const pastel: Painter = (ctx, w, h) =>
  fillLinear(ctx, w, h, 160, [
    [0, '#ffc8dd'],
    [0.5, '#e2cfff'],
    [1, '#bde0fe'],
  ]);

const sunset: Painter = (ctx, w, h) => {
  fillLinear(ctx, w, h, 180, [
    [0, '#5a2a8a'],
    [0.45, '#ff4d6d'],
    [0.75, '#ff9a3c'],
    [1, '#ffd166'],
  ]);
  const g = ctx.createRadialGradient(w / 2, h * 0.7, 0, w / 2, h * 0.7, w * 0.42);
  g.addColorStop(0, 'rgba(255,244,200,0.95)');
  g.addColorStop(0.45, 'rgba(255,214,102,0.5)');
  g.addColorStop(1, 'rgba(255,214,102,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};

const ocean: Painter = (ctx, w, h) =>
  fillLinear(ctx, w, h, 180, [
    [0, '#48cae4'],
    [0.5, '#0077b6'],
    [1, '#03045e'],
  ]);

const aurora: Painter = (ctx, w, h, t) => {
  fillLinear(ctx, w, h, 180, [
    [0, '#050816'],
    [1, '#0b2a3f'],
  ]);
  ctx.globalCompositeOperation = 'lighter';
  const blobs: [string, number, number][] = [
    ['rgba(40,255,160,0.55)', 0, 0.32],
    ['rgba(60,140,255,0.5)', 1.7, 0.45],
    ['rgba(190,80,255,0.45)', 3.4, 0.58],
  ];
  blobs.forEach(([color, phase, y], i) => {
    const x = w * (0.5 + 0.32 * Math.sin(t * 0.35 + phase));
    const cy = h * (y + 0.06 * Math.sin(t * 0.5 + phase * 2));
    const r = w * (0.75 + 0.1 * Math.sin(t * 0.4 + i));
    const g = ctx.createRadialGradient(x, cy, 0, x, cy, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  ctx.globalCompositeOperation = 'source-over';
};

const BOKEH = ['#ff7eb6', '#ffd166', '#7df9ff', '#b388ff', '#ffffff'];
const bokeh: Painter = (ctx, w, h, t) => {
  fillLinear(ctx, w, h, 160, [
    [0, '#2b1055'],
    [1, '#7597de'],
  ]);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 24; i++) {
    const u = mod(rand(i + 40) + t * (0.015 + 0.025 * rand(i + 7)), 1);
    ctx.globalAlpha = 0.34 * Math.sin(Math.PI * u);
    ctx.fillStyle = BOKEH[i % BOKEH.length];
    ctx.beginPath();
    ctx.arc(w * rand(i) + w * 0.03 * Math.sin(t * 0.6 + i), h * (1.05 - 1.1 * u), w * (0.035 + 0.08 * rand(i + 3)), 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
};

const stars: Painter = (ctx, w, h, t) => {
  fillLinear(ctx, w, h, 180, [
    [0, '#02030a'],
    [1, '#0d1b3d'],
  ]);
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 110; i++) {
    ctx.globalAlpha = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * (1.2 + 2 * rand(i + 2)) + i * 5.1));
    ctx.beginPath();
    ctx.arc(w * rand(i), h * rand(i + 77), w * (0.002 + 0.0045 * rand(i + 9)), 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
};

const synth: Painter = (ctx, w, h, t) => {
  const horizon = h * 0.6;
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#12063a');
  sky.addColorStop(1, '#ff3d9a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizon);
  const sr = w * 0.3;
  const sy = horizon - sr * 0.55;
  const sun = ctx.createLinearGradient(0, sy - sr, 0, sy + sr);
  sun.addColorStop(0, '#ffe14d');
  sun.addColorStop(1, '#ff3d9a');
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, horizon);
  ctx.clip();
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(w / 2, sy, sr, 0, TAU);
  ctx.fill();
  ctx.fillStyle = sky;
  for (let k = 0; k < 6; k++) ctx.fillRect(w / 2 - sr, sy + sr * (0.12 + 0.15 * k), sr * 2, sr * 0.018 * (k + 1));
  ctx.restore();
  ctx.fillStyle = '#0c0524';
  ctx.fillRect(0, horizon, w, h - horizon);
  ctx.strokeStyle = '#ff3d9a';
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = Math.max(1, w * 0.004);
  ctx.beginPath();
  for (let k = -12; k <= 12; k++) {
    ctx.moveTo(w / 2 + k * w * 0.014, horizon);
    ctx.lineTo(w / 2 + k * w * 0.19, h);
  }
  ctx.stroke();
  for (let k = 0; k < 10; k++) {
    const u = mod(k / 10 + t * 0.2, 1);
    const y = horizon + (h - horizon) * u * u;
    ctx.lineWidth = Math.max(1, w * (0.002 + 0.008 * u));
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
};

const CONFETTI = ['#ff3d6e', '#ffd166', '#06d6a0', '#4cc9f0', '#b388ff', '#ffffff'];
const confetti: Painter = (ctx, w, h, t) => {
  ctx.fillStyle = '#16161d';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 50; i++) {
    const s = w * (0.013 + 0.018 * rand(i + 12));
    ctx.save();
    ctx.translate(w * rand(i) + w * 0.03 * Math.sin(t * 2 + i), h * (mod(rand(i + 30) + t * (0.09 + 0.12 * rand(i + 5)), 1.1) - 0.05));
    ctx.rotate(t * (1 + 2 * rand(i + 8)) + i);
    ctx.fillStyle = CONFETTI[i % CONFETTI.length];
    ctx.fillRect(-s, -s / 2, s * 2, s);
    ctx.restore();
  }
};

// ---------------------------------------------------------------------------
// Stickers

const emoji =
  (glyph: string): Painter =>
  (ctx, w, h) => {
    ctx.font = `${Math.round(h * 0.7)}px ${EMOJI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, w / 2, h / 2 + h * 0.05);
  };

const EMOJI_STICKERS: [string, string, string][] = [
  ['heart', '❤️', 'Heart'],
  ['fire', '🔥', 'Fire'],
  ['laugh', '😂', 'Laughing'],
  ['love', '😍', 'Heart eyes'],
  ['party', '🎉', 'Party'],
  ['crown', '👑', 'Crown'],
  ['star', '⭐', 'Star'],
  ['hundred', '💯', '100'],
  ['rainbow', '🌈', 'Rainbow'],
  ['music', '🎵', 'Music'],
  ['eyes', '👀', 'Eyes'],
  ['boom', '💥', 'Boom'],
  ['unicorn', '🦄', 'Unicorn'],
  ['blossom', '🌸', 'Blossom'],
  ['cool', '😎', 'Cool'],
  ['clap', '👏', 'Clap'],
  ['skull', '💀', 'Skull'],
];

/** The pill with a dot and a word, for the LIVE and REC stickers. `blink` makes the dot flash once a second. */
const badge =
  (label: string, fill: string, blink: boolean): Painter =>
  (ctx, w, h, t) => {
    const m = h * 0.04;
    pill(ctx, m, m, w - 2 * m, h - 2 * m, h);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.globalAlpha = blink && mod(t, 1) > 0.55 ? 0.2 : 1;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(h * 0.5, h / 2, h * 0.14, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.font = `800 ${Math.round(h * 0.5)}px ${SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, h * 0.8, h / 2 + h * 0.03);
  };

const wow: Painter = (ctx, w, h) => {
  const points = 12;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = (i % 2 ? 0.34 : 0.48) * w;
    const a = (i / (points * 2)) * TAU - Math.PI / 2;
    ctx.lineTo(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fillStyle = '#ffe14d';
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = w * 0.035;
  ctx.strokeStyle = '#ff3d6e';
  ctx.stroke();
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-0.14);
  ctx.font = `900 ${Math.round(w * 0.24)}px ${SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1b1030';
  ctx.fillText('WOW!', 0, w * 0.01);
  ctx.restore();
};

const bubble: Painter = (ctx, w, h) => {
  const bh = h * 0.78;
  ctx.fillStyle = '#fff';
  pill(ctx, w * 0.03, h * 0.03, w * 0.94, bh, h * 0.3);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w * 0.2, bh);
  ctx.lineTo(w * 0.14, h * 0.97);
  ctx.lineTo(w * 0.4, bh);
  ctx.closePath();
  ctx.fill();
  ctx.font = `900 ${Math.round(h * 0.42)}px ${SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#16161d';
  ctx.fillText('OMG!', w / 2, h * 0.03 + bh / 2 + h * 0.02);
};

const arrow: Painter = (ctx, w, h) => {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(w * 0.16, h * 0.16);
  ctx.quadraticCurveTo(w * 0.16, h * 0.82, w * 0.74, h * 0.8);
  ctx.moveTo(w * 0.56, h * 0.62);
  ctx.lineTo(w * 0.8, h * 0.8);
  ctx.lineTo(w * 0.58, h * 0.97);
  for (const [width, color] of [
    [w * 0.14, 'rgba(0,0,0,0.55)'],
    [w * 0.085, '#ffffff'],
  ] as const) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
};

const glitter: Painter = (ctx, w, h, t) => {
  ctx.shadowColor = 'rgba(255,225,77,0.9)';
  ctx.shadowBlur = w * 0.05;
  ctx.fillStyle = '#fff';
  ([
    [0.5, 0.5, 0.36, 0],
    [0.2, 0.22, 0.17, 1.3],
    [0.8, 0.26, 0.13, 2.4],
    [0.74, 0.8, 0.15, 3.1],
  ] as const).forEach(([x, y, r, phase]) => {
    sparkle(ctx, w * x, h * y, w * r * (0.8 + 0.2 * Math.sin(t * 3 + phase)));
    ctx.fill();
  });
  ctx.shadowBlur = 0;
};

// ---------------------------------------------------------------------------
// Frames

const film: Painter = (ctx, w, h) => {
  const bar = w * 0.1;
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(0, 0, bar, h);
  ctx.fillRect(w - bar, 0, bar, h);
  ctx.globalCompositeOperation = 'destination-out';
  const holes = 16;
  for (let i = 0; i < holes; i++) {
    const y = ((i + 0.5) / holes) * h - h * 0.012;
    pill(ctx, bar * 0.3, y, bar * 0.4, h * 0.026, bar * 0.1);
    ctx.fill();
    pill(ctx, w - bar * 0.7, y, bar * 0.4, h * 0.026, bar * 0.1);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = Math.max(1, w * 0.003);
  ctx.strokeRect(bar, 0, w - 2 * bar, h);
};

const vignette: Painter = (ctx, w, h) => {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) * 0.52);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.72)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
};

const neon: Painter = (ctx, w, h) => {
  const glow = (inset: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = w * 0.05;
    ctx.lineWidth = w * 0.011;
    pill(ctx, inset, inset, w - 2 * inset, h - 2 * inset, w * 0.08);
    ctx.stroke();
  };
  glow(w * 0.035, '#ff2ea6');
  glow(w * 0.06, '#22e4ff');
  ctx.shadowBlur = 0;
};

const rec: Painter = (ctx, w, h, t) => {
  const m = w * 0.06;
  const len = w * 0.1;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = Math.max(2, w * 0.007);
  ctx.lineCap = 'square';
  ctx.beginPath();
  for (const [x, y, dx, dy] of [
    [m, m, 1, 1],
    [w - m, m, -1, 1],
    [m, h - m, 1, -1],
    [w - m, h - m, -1, -1],
  ] as const) {
    ctx.moveTo(x + dx * len, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + dy * len);
  }
  ctx.stroke();
  ctx.fillStyle = mod(t, 1) > 0.55 ? 'rgba(255,45,85,0.2)' : '#ff2d55';
  ctx.beginPath();
  ctx.arc(m * 1.9, m * 1.9 + w * 0.012, w * 0.017, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.font = `700 ${Math.round(w * 0.045)}px ${SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('REC', m * 1.9 + w * 0.035, m * 1.9 + w * 0.014);
};

const polaroid: Painter = (ctx, w, h) => {
  const side = w * 0.05;
  const bottom = h * 0.2;
  ctx.fillStyle = '#f7f5ef';
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.rect(side, side, w - 2 * side, h - side - bottom);
  ctx.fill('evenodd');
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = Math.max(1, w * 0.003);
  ctx.strokeRect(side, side, w - 2 * side, h - side - bottom);
};

const cinema: Painter = (ctx, w, h) => {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h * 0.19);
  ctx.fillRect(0, h * 0.81, w, h * 0.19);
};

const greenChecker: Painter = (ctx, w, h) => {
  const side = Math.max(24, Math.round(w / 12));
  for (let y = 0; y < h; y += side) {
    for (let x = 0; x < w; x += side) {
      ctx.fillStyle = (Math.floor(x / side) + Math.floor(y / side)) % 2 === 0 ? '#35c76f' : '#9be6b8';
      ctx.fillRect(x, y, Math.min(side, w - x), Math.min(side, h - y));
    }
  }
};

// ---------------------------------------------------------------------------

let installed = false;

/** Registers everything above. Safe to call again, and safe to call before or after another effect is registered. */
export function installBuiltins() {
  if (installed) return;
  installed = true;
  const defs: EffectDef[] = [];

  for (const f of FILTERS) {
    defs.push({ kind: 'look', id: f.id, name: f.id === 'none' ? 'Normal' : f.name, params: f.params, swatch: f.swatch });
  }

  defs.push(
    { kind: 'backdrop', id: 'green-checker', name: 'Green check', paint: greenChecker },
    { kind: 'backdrop', id: 'blur', name: 'Blur my room', blurred: true },
    { kind: 'backdrop', id: 'studio', name: 'Studio', paint: studio },
    { kind: 'backdrop', id: 'black', name: 'Black', color: '#000000' },
    { kind: 'backdrop', id: 'white', name: 'White', color: '#ffffff' },
    { kind: 'backdrop', id: 'pink', name: 'Hot pink', color: '#ff3d6e' },
    { kind: 'backdrop', id: 'pastel', name: 'Pastel', paint: pastel },
    { kind: 'backdrop', id: 'sunset', name: 'Sunset', paint: sunset },
    { kind: 'backdrop', id: 'ocean', name: 'Ocean', paint: ocean },
    { kind: 'backdrop', id: 'aurora', name: 'Aurora', paint: aurora, animated: true },
    { kind: 'backdrop', id: 'bokeh', name: 'Bokeh', paint: bokeh, animated: true },
    { kind: 'backdrop', id: 'stars', name: 'Stars', paint: stars, animated: true },
    { kind: 'backdrop', id: 'synth', name: 'Synthwave', paint: synth, animated: true },
    { kind: 'backdrop', id: 'confetti', name: 'Confetti', paint: confetti, animated: true },
  );

  for (const [id, glyph, name] of EMOJI_STICKERS) defs.push({ kind: 'sticker', id, name, paint: emoji(glyph) });
  defs.push(
    { kind: 'sticker', id: 'live', name: 'LIVE', paint: badge('LIVE', '#ff2d55', false), aspect: 2.5 },
    { kind: 'sticker', id: 'rec', name: 'REC', paint: badge('REC', 'rgba(20,20,28,0.92)', true), animated: true, aspect: 2.5 },
    { kind: 'sticker', id: 'wow', name: 'Wow', paint: wow },
    { kind: 'sticker', id: 'omg', name: 'OMG', paint: bubble, aspect: 1.5 },
    { kind: 'sticker', id: 'arrow', name: 'Arrow', paint: arrow },
    { kind: 'sticker', id: 'glitter', name: 'Glitter', paint: glitter, animated: true },
  );

  defs.push(
    { kind: 'frame', id: 'vignette', name: 'Vignette', paint: vignette },
    { kind: 'frame', id: 'film', name: 'Film', paint: film },
    { kind: 'frame', id: 'neon', name: 'Neon', paint: neon },
    { kind: 'frame', id: 'rec', name: 'Camcorder', paint: rec, animated: true },
    { kind: 'frame', id: 'polaroid', name: 'Polaroid', paint: polaroid },
    { kind: 'frame', id: 'cinema', name: 'Cinema', paint: cinema },
  );

  for (const d of defs) registerEffect(d);
}
