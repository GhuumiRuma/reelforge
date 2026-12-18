// A port of StreamStudio's makeup masks (Engine/Makeup: FaceRegions, FaceCell, MaskRaster and FaceMasks). Every
// feature is a filled, soft-edged shape, one value from 0 to 1 per pixel, drawn in the face's own roll-free frame and
// sized by shares of the ear-to-ear width, so it looks the same at any tilt or distance. Keep the shapes in step with
// StreamStudio: its looks were tuned live against real faces.

type Vec = { x: number; y: number };

export const PLANES = [
  'skin', 'lips', 'whites', 'teeth', 'blush', 'contour', 'highlight', 'underEye', 'lid', 'crease', 'liner',
  'lashes', 'brows', 'lipLine', 'eyeZone', 'lipGloss', 'browSide', 'innerCorner', 'outerCorner', 'lipFull',
  'lowerLashes', 'waterline', 'lidSheen',
] as const;
export type Plane = typeof PLANES[number];

export type LashStyle = 'natural' | 'wispy' | 'doll' | 'cat' | 'volume';

export interface FaceShape {
  shadowSpread: number;
  browThickness: number;
  linerThickness: number;
  linerWing: number;
  linerWingAngle: number;
  lashStyle: LashStyle;
  lashLength: number;
  lowerLashLength: number;
  waterlineLength: number;
  blushLift: number;
  blushSize: number;
  highlightSoftness: number;
  // How much fuller the lips are made, from 0 to 1. The lip liner moves out with it to the edge of the wider colour.
  lipFullness: number;
}

interface Eye {
  outer: number;
  inner: number;
  opening: number[];
  upperLid: number[];
  lowerLid: number[];
  // The ring just below the lower lid, outer corner first like lowerLid. The lower lashes grow between the two.
  lashRing: number[];
  // The ring above the upper lid, outer corner first like upperLid. It lies about along the fold of the lid, where the
  // mobile lid tucks in under the socket.
  fold: number[];
  // The ring above that, from the outer corner, up under the brow bone.
  crease: number[];
  underEyeEdge: number[];
  iris: number;
  irisRing: number[];
  browUpper: number[];
  browLower: number[];
}

// MediaPipe's "right" is the person's right, the left of the picture when they face the camera.
export const REGIONS = {
  rightEdge: 234, leftEdge: 454, forehead: 10, chin: 152, noseBridge: 168, noseTip: 1,
  mouthRight: 61, mouthLeft: 291, upperLipTop: 0, lowerLipBottom: 17, upperLipMiddle: 13, lowerLipMiddle: 14,
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149,
    150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  // Each side of the face's outline from the corner of the forehead, down the temple, cheek and jaw to the point of the
  // chin, and where its cheek hollows.
  sideRight: [67, 103, 54, 21, 162, 127, 234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152],
  sideLeft: [297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152],
  hollowRight: 93, hollowLeft: 323,
  // The middle of the nose from between the brows down to the tip, and each side of its bridge level with each of those
  // points from the inner corners of the eyes down.
  noseRidge: [9, 168, 6, 197, 195, 5, 4, 1],
  noseSideRight: [193, 122, 196, 3, 51, 45],
  noseSideLeft: [417, 351, 419, 248, 281, 275],
  // The top of each cheekbone, from below the outer half of the eye out and up toward the temple.
  cheekboneRight: [118, 117, 111, 143, 139],
  cheekboneLeft: [347, 346, 340, 372, 368],
  lipsOuter: [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146],
  lipsInner: [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95],
};

export const EYES: [Eye, Eye] = [
  {
    outer: 33, inner: 133,
    opening: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
    upperLid: [33, 246, 161, 160, 159, 158, 157, 173, 133],
    lowerLid: [33, 7, 163, 144, 145, 153, 154, 155, 133],
    lashRing: [130, 25, 110, 24, 23, 22, 26, 112, 243],
    fold: [130, 247, 30, 29, 27, 28, 56, 190, 243],
    crease: [113, 225, 224, 223, 222, 221, 189],
    underEyeEdge: [143, 111, 117, 118, 119, 120, 121, 128, 245],
    iris: 468, irisRing: [469, 470, 471, 472],
    browUpper: [70, 63, 105, 66, 107], browLower: [46, 53, 52, 65, 55],
  },
  {
    outer: 263, inner: 362,
    opening: [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
    upperLid: [263, 466, 388, 387, 386, 385, 384, 398, 362],
    lowerLid: [263, 249, 390, 373, 374, 380, 381, 382, 362],
    lashRing: [359, 255, 339, 254, 253, 252, 256, 341, 463],
    fold: [359, 467, 260, 259, 257, 258, 286, 414, 463],
    crease: [342, 445, 444, 443, 442, 441, 413],
    underEyeEdge: [372, 340, 346, 347, 348, 349, 350, 357, 465],
    iris: 473, irisRing: [474, 475, 476, 477],
    browUpper: [300, 293, 334, 296, 336], browLower: [276, 283, 282, 295, 285],
  },
];

const v = (x: number, y: number): Vec => ({ x, y });
const add = (a: Vec, b: Vec) => v(a.x + b.x, a.y + b.y);
const sub = (a: Vec, b: Vec) => v(a.x - b.x, a.y - b.y);
const mul = (a: Vec, s: number) => v(a.x * s, a.y * s);
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const length = (a: Vec) => Math.hypot(a.x, a.y);
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: Vec, b: Vec, t: number) => v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const UP = v(0, -1);
const DOWN = v(0, 1);
const UNIT_X = v(1, 0);

export function smoothStep(edge0: number, edge1: number, x: number) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function unit(d: Vec) {
  const size = length(d);
  return size > 1e-5 ? mul(d, 1 / size) : UNIT_X;
}

const direction = (from: Vec, to: Vec) => unit(sub(to, from));

function middle(points: Vec[]) {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  return v(x / points.length, y / points.length);
}

// Grows or shrinks a shape about its middle, by one amount along an axis and another across it.
function stretch(points: Vec[], axis: Vec, along: number, across: number) {
  const centre = middle(points);
  const side = v(-axis.y, axis.x);
  return points.map((point) => {
    const d = sub(point, centre);
    return add(centre, add(mul(axis, dot(d, axis) * along), mul(side, dot(d, side) * across)));
  });
}

function catmullRom(a: Vec, b: Vec, c: Vec, d: Vec, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  const f = (p: number, q: number, r: number, s: number) =>
    0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t2 + (3 * q - 3 * r + s - p) * t3);
  return v(f(a.x, b.x, c.x, d.x), f(a.y, b.y, c.y, d.y));
}

// Smooths a line through its points, putting `extra` more points in each gap.
function subdivide(line: Vec[], extra: number) {
  const out: Vec[] = [];
  const n = line.length;
  for (let i = 0; i < n - 1; i++) {
    const before = line[Math.max(i - 1, 0)];
    const after = line[Math.min(i + 2, n - 1)];
    for (let k = 0; k <= extra; k++) out.push(catmullRom(before, line[i], line[i + 1], after, k / (extra + 1)));
  }
  out.push(line[n - 1]);
  return out;
}

// The point a share (0 to 1) of the way along a line, counting by points.
function along(line: Vec[], share: number) {
  const at = clamp(share, 0, 1) * (line.length - 1);
  const i = Math.min(Math.floor(at), line.length - 2);
  return lerp(line[i], line[i + 1], at - i);
}

function alongValues(values: number[], share: number) {
  const at = clamp(share, 0, 1) * (values.length - 1);
  const i = Math.min(Math.floor(at), values.length - 2);
  return values[i] + (values[i + 1] - values[i]) * (at - i);
}

// Unit vectors at right angles to a line, all on the same side, turned to point up the face.
function upwardNormals(line: Vec[]) {
  const n = line.length;
  let upness = 0;
  const normals = line.map((_, i) => {
    const d = direction(line[Math.max(i - 1, 0)], line[Math.min(i + 1, n - 1)]);
    const normal = v(-d.y, d.x);
    upness += dot(normal, UP);
    return normal;
  });
  return upness < 0 ? normals.map((normal) => mul(normal, -1)) : normals;
}

// Directions averaged with their neighbours `radius` points either side.
function smoothed(normals: Vec[], radius: number) {
  return normals.map((_, i) => {
    let sum = v(0, 0);
    for (let j = Math.max(i - radius, 0); j <= Math.min(i + radius, normals.length - 1); j++) sum = add(sum, normals[j]);
    return unit(sum);
  });
}

// The outline of a stripe that follows a line and is half[i] wide each side of point i.
function ribbon(line: Vec[], half: number[]) {
  const n = line.length;
  const outline = new Array<Vec>(2 * n);
  for (let i = 0; i < n; i++) {
    const d = direction(line[Math.max(i - 1, 0)], line[Math.min(i + 1, n - 1)]);
    const normal = v(-d.y, d.x);
    outline[i] = add(line[i], mul(normal, half[i]));
    outline[2 * n - 1 - i] = sub(line[i], mul(normal, half[i]));
  }
  return outline;
}

const bump = (share: number) => Math.sin(Math.PI * clamp(share, 0, 1));

// A steady 0 to 1 that looks random from one strand to the next.
function scatter(k: number) {
  const x = Math.sin(k * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

const volumeTaper = (share: number) =>
  share < 0.25 ? 0.8 + 0.2 * (share / 0.25) : 1 - 0.6 * smoothStep(0.25, 1, share);

interface Strands {
  count: number;
  halfBase: number;
  lean: number;
  length: (k: number, share: number) => number;
  fan: number;
  splay: number;
  // How far roots stray from even spacing and hairs from their neighbours' angle, how evenly the lean toward the outer
  // corner carries along the lid (an exponent on the distance from the inner corner) and how much the tips curl.
  drift: number;
  wobble: number;
  sweep: number;
  curl: number;
}

type StrandFeel = Partial<Pick<Strands, 'drift' | 'wobble' | 'sweep' | 'curl'>>;

const strands = (count: number, halfBase: number, lean: number, length: Strands['length'], fan = 1, splay = 0.14,
  feel: StrandFeel = {}): Strands => ({ count, halfBase, lean, length, fan, splay, drift: 0.7, wobble: 0.24, sweep: 2, curl: 0.32, ...feel });

// Real upper lashes are short and sparse at the tear duct, grow through the middle, are longest across the outer third
// and dip a little right at the corner. `share` runs from the outer corner (0) to the inner one (1); `from` is where
// the shortening toward the nose begins.
const innerShort = (share: number, from = 0.35) => 0.28 + 0.72 * (1 - smoothStep(from, 1, share));
const natural = (share: number) => (0.84 + 0.16 * smoothStep(0, 0.22, share)) * innerShort(share);
// Hairs differ: most a little shorter or longer than their neighbours, and every so often a short new one among them.
const uneven = (k: number) => (0.8 + 0.25 * scatter(k * 5 + 3)) * (scatter(k * 11 + 7) < 0.18 ? 0.65 : 1);

function strandsFor(style: LashStyle): Strands {
  switch (style) {
    case 'wispy':
      return strands(19, 0.002, 1, (k, share) => (k % 3 === 0 ? 1 : k % 3 === 1 ? 0.55 : 0.8) * natural(share) * (0.9 + 0.15 * scatter(k)), 2, 0.07);
    case 'doll':
      return strands(14, 0.0026, 0.4, (k, share) => (0.55 + 0.45 * bump(share)) * innerShort(share, 0.6) * uneven(k), 2, 0.16);
    case 'cat':
      return strands(13, 0.0026, 1.5, (k, share) => (1.05 - 0.75 * share) * uneven(k), 2, 0.12);
    case 'volume':
      return strands(24, 0.003, 0.9, (k, share) => volumeTaper(share) * innerShort(share, 0.5) * (0.75 + 0.25 * scatter(k)), 3, 0.15);
    default:
      return strands(40, 0.0019, 0.9, (k, share) => natural(share) * uneven(k));
  }
}

/** A face's own frame: centred on it, turned with its roll, and a margin bigger than its mesh. */
export interface FaceCell {
  cx: number;
  cy: number;
  roll: number;
  width: number;
  height: number;
  faceWidth: number;
}

const MARGIN = 0.12;
const at = (points: ArrayLike<number>, index: number) => v(points[index * 3], points[index * 3 + 1]);

function faceRoll(points: ArrayLike<number>) {
  const right = at(points, EYES[0].outer);
  const left = at(points, EYES[1].outer);
  return Math.atan2(left.y - right.y, left.x - right.x);
}

const faceWidthOf = (points: ArrayLike<number>) => distance(at(points, REGIONS.rightEdge), at(points, REGIONS.leftEdge));

/** How far the head is turned from the camera, in radians, from the ears' depth and the nose's offset. */
export function faceYaw(points: ArrayLike<number>, roll = faceRoll(points)) {
  const sin = Math.sin(roll);
  const cos = Math.cos(roll);
  const right = REGIONS.rightEdge * 3;
  const left = REGIONS.leftEdge * 3;
  const across = (points[left] - points[right]) * cos + (points[left + 1] - points[right + 1]) * sin;
  if (across < 1) return Math.PI / 2;
  const byDepth = Math.abs(Math.atan2((points[left + 2] || 0) - (points[right + 2] || 0), across));
  const nose = REGIONS.noseTip * 3;
  const offset = (points[nose] - (points[left] + points[right]) / 2) * cos
    + (points[nose + 1] - (points[left + 1] + points[right + 1]) / 2) * sin;
  return Math.max(byDepth, Math.abs(Math.atan(offset / (0.7 * across))));
}

/** How far the head is tipped back, in radians, from how much nearer the chin is than the top of the forehead. */
function facePitch(points: ArrayLike<number>, roll = faceRoll(points)) {
  const top = REGIONS.forehead * 3;
  const chin = REGIONS.chin * 3;
  const down = -(points[chin] - points[top]) * Math.sin(roll) + (points[chin + 1] - points[top + 1]) * Math.cos(roll);
  if (down < 1) return Math.PI / 2;
  return Math.atan2((points[top + 2] || 0) - (points[chin + 2] || 0), down);
}

// With the head tipped back the underside of the jaw comes into view below the mesh's jawline, as much as a tenth of
// the face's width once it is well back.
const JAW_DROP = 0.1;
const JAW_DROP_START = 10 * Math.PI / 180;
const JAW_DROP_END = 50 * Math.PI / 180;

/** How far below the mesh's jawline the jaw's edge shows, as a share of the face's width. */
const jawDropAt = (points: ArrayLike<number>, roll: number) =>
  JAW_DROP * smoothStep(JAW_DROP_START, JAW_DROP_END, facePitch(points, roll));

// Where the face's edge is only a guess, from the head tipping back, it is softer so a miss never shows as a line.
const jawBlur = (jawDrop: number) => 0.005 + 0.08 * jawDrop;

/** How much of a face's makeup is drawn as it turns toward profile, from all of it to none. */
export const visibleAt = (yaw: number) => 1 - smoothStep(40 * Math.PI / 180, 65 * Math.PI / 180, yaw);

export function cellAround(points: ArrayLike<number>): FaceCell | undefined {
  const count = Math.floor(points.length / 3);
  for (let i = 0; i < count * 3; i++) if (!Number.isFinite(points[i])) return undefined;
  const roll = faceRoll(points);
  const sin = Math.sin(roll);
  const cos = Math.cos(roll);
  let minAlong = Infinity;
  let maxAlong = -Infinity;
  let minAcross = Infinity;
  let maxAcross = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = points[i * 3];
    const y = points[i * 3 + 1];
    const a = x * cos + y * sin;
    const b = -x * sin + y * cos;
    minAlong = Math.min(minAlong, a);
    maxAlong = Math.max(maxAlong, a);
    minAcross = Math.min(minAcross, b);
    maxAcross = Math.max(maxAcross, b);
  }
  const centreAlong = (minAlong + maxAlong) / 2;
  let centreAcross = (minAcross + maxAcross) / 2;
  let height = Math.max(maxAcross - minAcross, 1) * (1 + 2 * MARGIN);
  const faceWidth = Math.max(faceWidthOf(points), 1);
  // Tipped back, the face's edge is drawn below the chin, on the underside of the jaw, then pushed out to the edge you
  // can see (by up to 0.016 of the face's width) and blurred, and contour is blurred a little more after it is cut to
  // that edge. Tipping back also foreshortens the face and so shrinks the margin, so the cell grows down to keep all of
  // that in where the margin falls short.
  const drop = jawDropAt(points, roll);
  const shortfall = maxAcross + (drop + 0.03 + 3 * jawBlur(drop)) * faceWidth - (centreAcross + height / 2);
  if (shortfall > 0) {
    centreAcross += shortfall / 2;
    height += shortfall;
  }
  const cell = {
    cx: centreAlong * cos - centreAcross * sin,
    cy: centreAlong * sin + centreAcross * cos,
    roll,
    width: Math.max(maxAlong - minAlong, 1) * (1 + 2 * MARGIN),
    height,
    faceWidth,
  };
  return cell.faceWidth >= 4 && Number.isFinite(cell.cx + cell.cy + cell.roll) ? cell : undefined;
}

export function align(cell: FaceCell, x: number, y: number): Vec {
  const sin = Math.sin(cell.roll);
  const cos = Math.cos(cell.roll);
  const dx = x - cell.cx;
  const dy = y - cell.cy;
  return v(dx * cos + dy * sin, -dx * sin + dy * cos);
}

/** Where a point in a face's cell lies in the picture, undoing `align`. */
export function unalign(cell: FaceCell, x: number, y: number): Vec {
  const sin = Math.sin(cell.roll);
  const cos = Math.cos(cell.roll);
  return v(cell.cx + x * cos - y * sin, cell.cy + x * sin + y * cos);
}

type MaskBlend = 'strongest' | 'add' | 'cut';

// The part of a polygon inside the square from 0 to `size` each way: each side of the square in turn cuts it where its
// edges cross that side (Sutherland and Hodgman's method).
function clipToSquare(polygon: Vec[], size: number) {
  for (const [axis, limit, sign] of [['x', 0, 1], ['x', size, -1], ['y', 0, 1], ['y', size, -1]] as const) {
    if (polygon.length < 3) break;
    const kept: Vec[] = [];
    let previous = polygon[polygon.length - 1];
    let wasIn = (previous[axis] - limit) * sign >= 0;
    for (const point of polygon) {
      const isIn = (point[axis] - limit) * sign >= 0;
      if (isIn !== wasIn) {
        const cut = lerp(previous, point, (limit - previous[axis]) / (point[axis] - previous[axis]));
        kept.push(axis === 'x' ? v(limit, cut.y) : v(cut.x, limit));
      }
      if (isIn) kept.push(point);
      previous = point;
      wasIn = isIn;
    }
    polygon = kept;
  }
  return polygon;
}

/**
 * Draws soft-edged shapes into a square mask. A shape's edge comes from how much of each pixel it really covers
 * (Raph Levien's accumulation method), so a thin line stays smooth and doesn't shimmer as the face moves.
 */
class MaskRaster {
  private readonly edges: Float32Array;
  private readonly scratch: Float32Array;
  private readonly sums: Float32Array;
  private readonly stride: number;

  constructor(readonly size: number) {
    this.stride = size + 2;
    this.edges = new Float32Array(this.stride * size + 2);
    this.scratch = new Float32Array(size * size);
    this.sums = new Float32Array(size);
  }

  /** Fills a polygon given in mask pixels (the middle of the first pixel is 0.5, 0.5). */
  fill(polygon: Vec[], mask: Float32Array, blend: MaskBlend, strength = 1) {
    if (polygon.length < 3 || strength <= 0) return;
    const size = this.size;
    let inside = true;
    for (const point of polygon) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
      if (point.x < 0 || point.x > size || point.y < 0 || point.y > size) inside = false;
    }
    if (!inside) {
      polygon = clipToSquare(polygon, size);
      if (polygon.length < 3) return;
    }
    let top = Infinity;
    let bottom = -Infinity;
    let left = Infinity;
    let right = -Infinity;
    // Clamping only catches rounding in where a shape was cut at the mask's edge.
    for (const point of polygon) {
      const x = clamp(point.x, 0, size);
      const y = clamp(point.y, 0, size);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    const firstRow = Math.floor(top);
    const endRow = Math.min(size, Math.ceil(bottom));
    const firstColumn = Math.floor(left);
    const lastColumn = Math.min(size - 1, Math.ceil(right));
    if (endRow <= firstRow) return;
    const edges = this.edges;
    for (let y = firstRow; y < endRow; y++) {
      const start = y * this.stride + firstColumn;
      edges.fill(0, start, start + Math.min(this.stride - firstColumn, lastColumn - firstColumn + 3));
    }
    let previous = this.clamped(polygon[polygon.length - 1]);
    for (const point of polygon) {
      const next = this.clamped(point);
      this.edge(previous, next);
      previous = next;
    }
    for (let y = firstRow; y < endRow; y++) {
      let sum = 0;
      const line = y * this.stride;
      const row = y * size;
      for (let x = firstColumn; x <= lastColumn; x++) {
        sum += edges[line + x];
        const cover = Math.min(1, Math.abs(sum));
        if (cover < 0.0005) continue;
        const i = row + x;
        if (blend === 'strongest') mask[i] = Math.max(mask[i], cover * strength);
        else if (blend === 'add') mask[i] += cover * strength * (1 - mask[i]);
        else mask[i] *= 1 - cover * strength;
      }
    }
  }

  /** Blurs by about `sigmaX` pixels along each row and `sigmaY` down each column (two box passes). */
  soften(mask: Float32Array, sigmaX: number, sigmaY = sigmaX) {
    const radiusX = this.radiusFor(sigmaX);
    const radiusY = this.radiusFor(sigmaY);
    if (!radiusX && !radiusY) return;
    this.boxPass(mask, radiusX, radiusY);
    this.boxPass(mask, radiusX, radiusY);
  }

  // Two box passes of radius r spread by sqrt(2/3 r (r + 1)), so this is the radius for the spread asked for.
  private radiusFor(sigma: number) {
    return sigma < 0.4 ? 0
      : Math.min(Math.max(1, Math.round((Math.sqrt(1 + 6 * sigma * sigma) - 1) / 2)), Math.floor(this.size / 4));
  }

  private clamped(point: Vec) {
    return v(clamp(point.x, 0, this.size), clamp(point.y, 0, this.size));
  }

  private edge(from: Vec, to: Vec) {
    if (from.y === to.y) return;
    let d0 = 1;
    if (from.y > to.y) {
      [from, to] = [to, from];
      d0 = -1;
    }
    const edges = this.edges;
    const slope = (to.x - from.x) / (to.y - from.y);
    let x = from.x;
    const endRow = Math.min(this.size, Math.ceil(to.y));
    for (let y = Math.floor(from.y); y < endRow; y++) {
      const line = y * this.stride;
      const height = Math.min(y + 1, to.y) - Math.max(y, from.y);
      const nextX = clamp(x + slope * height, 0, this.size);
      const d = height * d0;
      const near = Math.min(x, nextX);
      const far = Math.max(x, nextX);
      const nearFloor = Math.floor(near);
      const nearIndex = nearFloor;
      const farCeiling = Math.ceil(far);
      const farIndex = farCeiling;
      if (farIndex <= nearIndex + 1) {
        const mid = 0.5 * (x + nextX) - nearFloor;
        edges[line + nearIndex] += d - d * mid;
        edges[line + nearIndex + 1] += d * mid;
      } else {
        const s = 1 / (far - near);
        const nearPart = near - nearFloor;
        const first = 0.5 * s * (1 - nearPart) * (1 - nearPart);
        const farPart = far - farCeiling + 1;
        const last = 0.5 * s * farPart * farPart;
        edges[line + nearIndex] += d * first;
        if (farIndex === nearIndex + 2) {
          edges[line + nearIndex + 1] += d * (1 - first - last);
        } else {
          const second = s * (1.5 - nearPart);
          edges[line + nearIndex + 1] += d * (second - first);
          for (let i = nearIndex + 2; i < farIndex - 1; i++) edges[line + i] += d * s;
          const beforeLast = second + (farIndex - nearIndex - 3) * s;
          edges[line + farIndex - 1] += d * (1 - beforeLast - last);
        }
        edges[line + farIndex] += d * last;
      }
      x = nextX;
    }
  }

  private boxPass(mask: Float32Array, radiusX: number, radiusY: number) {
    const n = this.size;
    const scratch = this.scratch;
    const sums = this.sums;
    const scaleX = 1 / (2 * radiusX + 1);
    const scaleY = 1 / (2 * radiusY + 1);
    for (let y = 0; y < n; y++) {
      const row = y * n;
      let sum = 0;
      for (let x = 0; x <= radiusX && x < n; x++) sum += mask[row + x];
      for (let x = 0; x < n; x++) {
        scratch[row + x] = sum * scaleX;
        const arriving = x + radiusX + 1;
        const leaving = x - radiusX;
        if (arriving < n) sum += mask[row + arriving];
        if (leaving >= 0) sum -= mask[row + leaving];
      }
    }
    sums.set(scratch.subarray(0, n));
    for (let y = 1; y <= radiusY && y < n; y++) {
      const row = y * n;
      for (let x = 0; x < n; x++) sums[x] += scratch[row + x];
    }
    for (let y = 0; y < n; y++) {
      const row = y * n;
      const arriving = y + radiusY + 1;
      const leaving = y - radiusY;
      for (let x = 0; x < n; x++) {
        let sum = sums[x];
        mask[row + x] = Math.max(0, sum * scaleY);
        if (arriving < n) sum += scratch[arriving * n + x];
        if (leaving >= 0) sum -= scratch[leaving * n + x];
        sums[x] = sum;
      }
    }
  }
}

// How far up toward the top of the lid shade each band reaches, and how strong it is.
const LID_BANDS: [number, number][] = [[1, 0.4], [0.85, 0.6], [0.7, 0.8], [0.55, 1]];
const FAR_CHEEK_START = 15 * Math.PI / 180;
const FAR_CHEEK_END = 35 * Math.PI / 180;

/**
 * Draws the parts of one face as soft masks in its own cell. One instance works on one face at a time.
 * `eyeKeep` fades each eye's makeup (person's right, then left) when that eye is turned away.
 */
export class FaceMasks {
  private readonly raster: MaskRaster;
  private readonly planes = new Map<Plane, Float32Array>();
  private outline?: Float32Array;
  private fine?: Float32Array;
  private aligned: Vec[] = [];
  private cell!: FaceCell;
  private farSide = 0;
  private farKeep = 1;
  private jawDrop = 0;
  private keep = 1;
  built = new Set<Plane>();

  constructor(readonly size = 256) {
    this.raster = new MaskRaster(size);
  }

  plane(name: Plane) {
    let plane = this.planes.get(name);
    if (!plane) this.planes.set(name, plane = new Float32Array(this.size * this.size));
    return plane;
  }

  /** `points` are the mesh in picture pixels as x, y, depth each. Returns false, drawing nothing, if they aren't usable. */
  build(points: ArrayLike<number>, cell: FaceCell, needs: Iterable<Plane>, shape: FaceShape, eyeKeep: [number, number] = [1, 1]) {
    this.built = new Set();
    if (points.length < 468 * 3) return false;
    for (let i = 0; i < 468 * 3; i++) if (!Number.isFinite(points[i])) return false;
    this.cell = cell;
    this.seeFarCheek(points, cell.roll);
    this.jawDrop = jawDropAt(points, cell.roll);
    const count = Math.floor(points.length / 3);
    this.aligned = Array.from({ length: count }, (_, i) => align(cell, points[i * 3], points[i * 3 + 1]));
    const build = new Set(needs);
    if (['skin', 'underEye', 'browSide', 'blush', 'contour', 'highlight'].some((plane) => build.has(plane as Plane))) build.add('skin');
    if (build.has('lipGloss')) build.add('lips');
    for (const plane of build) this.plane(plane).fill(0);

    if (build.has('skin')) this.drawSkin();
    const has = (...planes: Plane[]) => planes.some((plane) => build.has(plane));
    if (has('whites', 'eyeZone', 'underEye', 'innerCorner', 'outerCorner', 'lid', 'crease', 'lidSheen', 'liner', 'lashes', 'lowerLashes', 'waterline')) {
      this.drawEyes(build, shape, eyeKeep);
    }
    if (build.has('brows')) this.drawBrows(shape.browThickness, eyeKeep);
    if (build.has('browSide')) this.drawBrowSides(eyeKeep);
    if (has('lips', 'teeth', 'lipLine', 'lipGloss', 'lipFull')) this.drawMouth(build, shape.lipFullness);
    if (has('blush', 'contour', 'highlight')) this.drawCheeksAndContours(build, shape);
    this.keep = 1;
    this.built = build;
    return true;
  }

  private at(index: number) {
    return this.aligned[index];
  }

  private gather(indices: number[]) {
    return indices.map((index) => this.aligned[index]);
  }

  private get faceWidth() {
    return this.cell.faceWidth;
  }

  // The nose slides toward the ear that is turning away, and the mesh only guesses that cheek.
  private seeFarCheek(points: ArrayLike<number>, roll: number) {
    this.farSide = 0;
    this.farKeep = 1;
    const keep = 1 - smoothStep(FAR_CHEEK_START, FAR_CHEEK_END, faceYaw(points, roll));
    if (keep >= 1) return;
    const sin = Math.sin(roll);
    const cos = Math.cos(roll);
    const right = REGIONS.rightEdge * 3;
    const left = REGIONS.leftEdge * 3;
    const nose = REGIONS.noseTip * 3;
    const offset = (points[nose] - (points[left] + points[right]) / 2) * cos
      + (points[nose + 1] - (points[left + 1] + points[right + 1]) / 2) * sin;
    this.farSide = offset >= 0 ? 1 : -1;
    this.farKeep = keep;
  }

  private keepSide(outward: number) {
    return outward === this.farSide ? this.farKeep : 1;
  }

  private fill(plane: Float32Array, outline: Vec[], blend: MaskBlend = 'strongest', strength = 1) {
    const { size } = this;
    const toX = size / this.cell.width;
    const toY = size / this.cell.height;
    const texels = outline.map((point) => v(point.x * toX + size / 2, point.y * toY + size / 2));
    this.raster.fill(texels, plane, blend, blend === 'cut' ? strength : strength * this.keep);
  }

  // Softens by a share of the face's width, which is the same distance across and down whatever the cell's shape.
  private soften(plane: Float32Array, share: number) {
    const d = share * this.faceWidth;
    this.raster.soften(plane, d * this.size / this.cell.width, d * this.size / this.cell.height);
  }

  // A soft oval: full strength at the middle, easing to nothing at its edge (`falloff` sets how gently).
  private blob(plane: Float32Array, centre: Vec, axis: Vec, alongAxis: number, across: number, strength: number, falloff = 2) {
    strength *= this.keep;
    if (strength <= 0) return;
    const { size, cell } = this;
    axis = unit(axis);
    const side = v(-axis.y, axis.x);
    const halfX = Math.sqrt((alongAxis * axis.x) ** 2 + (across * side.x) ** 2);
    const halfY = Math.sqrt((alongAxis * axis.y) ** 2 + (across * side.y) ** 2);
    const toX = size / cell.width;
    const toY = size / cell.height;
    const midX = centre.x * toX + size / 2;
    const midY = centre.y * toY + size / 2;
    const x0 = Math.max(1, Math.floor(midX - halfX * toX));
    const x1 = Math.min(size - 2, Math.ceil(midX + halfX * toX));
    const y0 = Math.max(1, Math.floor(midY - halfY * toY));
    const y1 = Math.min(size - 2, Math.ceil(midY + halfY * toY));
    for (let y = y0; y <= y1; y++) {
      const dy = ((y + 0.5) / size - 0.5) * cell.height - centre.y;
      for (let x = x0; x <= x1; x++) {
        const dx = ((x + 0.5) / size - 0.5) * cell.width - centre.x;
        const u = (dx * axis.x + dy * axis.y) / alongAxis;
        const w = (dx * side.x + dy * side.y) / across;
        const q = u * u + w * w;
        if (q >= 1) continue;
        const value = (1 - q) ** falloff * strength;
        const i = y * size + x;
        if (value > plane[i]) plane[i] = value;
      }
    }
  }

  // A stripe that is widest in the middle and thins to nothing at both ends.
  private stripe(plane: Float32Array, line: Vec[], halfWidth: number, strength: number) {
    const smooth = subdivide(line, 6);
    const n = smooth.length;
    const half = smooth.map((_, i) => halfWidth * Math.max(Math.sin(Math.PI * i / (n - 1)), 0) ** 0.7);
    this.fill(plane, ribbon(smooth, half), 'strongest', strength);
  }

  // A stripe half[i] wide each side of point i of a line, drawn in overlapping three-point pieces so its strength can
  // change along it without seams. `strength` is given each piece's share of the way along (its middle point's).
  private shadeAlong(plane: Float32Array, line: Vec[], half: number[], strength: (share: number) => number) {
    const n = line.length;
    for (let j = 0; j + 2 < n; j++) {
      this.fill(plane, ribbon(line.slice(j, j + 3), half.slice(j, j + 3)), 'strongest', strength((j + 1) / (n - 1)));
    }
  }

  // Keeps only what lies on the skin, so makeup never lands on the eyes, lips or brows.
  private cutToSkin(plane: Float32Array, gain = 1) {
    const skin = this.plane('skin');
    for (let i = 0; i < plane.length; i++) plane[i] = Math.min(plane[i] * skin[i] * gain, 1);
  }

  // Like cutToSkin, but out to the face's real outline rather than just inside it, for shading that has to reach it.
  // The mesh's outline runs a little inside the edge you can see, most along the jaw, so it is pushed out to meet it.
  private cutToFace(plane: Float32Array) {
    const outline = this.outline ??= new Float32Array(this.size * this.size);
    outline.fill(0);
    const ears = this.earLine;
    const fw = this.faceWidth;
    this.drawFace(outline, 1, jawBlur(this.jawDrop), (point) => add(this.silhouette(point),
      mul(direction(this.faceMiddle, point), (0.006 + 0.01 * smoothStep(0, 0.4 * fw, point.y - ears)) * fw)));
    for (let i = 0; i < plane.length; i++) plane[i] = Math.min(plane[i] * outline[i], 1);
  }

  private get earLine() {
    return (this.at(REGIONS.rightEdge).y + this.at(REGIONS.leftEdge).y) / 2;
  }

  private get faceMiddle() {
    return middle(this.gather(REGIONS.oval));
  }

  // Where a point on the mesh's outline shows as the edge of the face: the same place, except that with the head tipped
  // back the jaw's edge is lower, on the underside of the jaw the mesh leaves out.
  private silhouette(point: Vec) {
    if (this.jawDrop <= 0) return point;
    const fw = this.faceWidth;
    return add(point, mul(DOWN, this.jawDrop * fw * smoothStep(0.08 * fw, 0.25 * fw, point.y - this.earLine)));
  }

  private drawSkin() {
    this.drawFace(this.plane('skin'), 0.97, 0.012);
  }

  // The face inside its outline, drawn `reach` of the way out from its middle (or moved to wherever `place` puts each
  // point), without the eyes, brows or lips.
  private drawFace(plane: Float32Array, reach: number, blur: number, place?: (point: Vec) => Vec) {
    const face = this.gather(REGIONS.oval);
    const centre = middle(face);
    this.fill(plane, face.map((point) => place ? place(point) : lerp(centre, point, reach)));
    // Not the eyes, brows or lips, with a little room round each.
    for (const eye of EYES) {
      this.fill(plane, stretch(this.opening(eye), direction(this.at(eye.inner), this.at(eye.outer)), 1.2, 1.7), 'cut');
      const brow = [...this.gather(eye.browUpper), ...this.gather(eye.browLower).reverse()];
      this.fill(plane, stretch(brow, direction(this.at(eye.browUpper[0]), this.at(eye.browUpper[4])), 1.1, 1.35), 'cut');
    }
    this.fill(plane, stretch(this.gather(REGIONS.lipsOuter), UNIT_X, 1.12, 1.12), 'cut');
    this.soften(plane, blur);
  }

  private drawMouth(build: Set<Plane>, fullness: number) {
    const outer = this.gather(REGIONS.lipsOuter);
    const inner = this.gather(REGIONS.lipsInner);
    const fuller = this.fullerLips(outer, inner);
    if (build.has('lipFull')) {
      // The band just past the real edge of the lips, out to where fuller lips would end.
      const band = this.plane('lipFull');
      this.fill(band, fuller);
      this.fill(band, outer, 'cut');
      this.soften(band, 0.007);
    }
    const lips = this.plane('lips');
    if (build.has('lips')) {
      this.fill(lips, outer);
      this.fill(lips, inner, 'cut');
      this.soften(lips, 0.008);
    }
    if (build.has('teeth')) {
      const teeth = this.plane('teeth');
      this.fill(teeth, stretch(inner, UNIT_X, 0.92, 0.92));
      this.soften(teeth, 0.003);
    }
    if (build.has('lipLine')) {
      // A thin ring along the outer edge of the lips, moved out with their fullness to outline the wider colour.
      const edge = fullness > 0 ? outer.map((point, i) => lerp(point, fuller[i], fullness)) : outer;
      const centre = middle(edge);
      let turning = 0;
      for (let i = 0; i < edge.length; i++) {
        const a = sub(edge[i], centre);
        const b = sub(edge[(i + 1) % edge.length], centre);
        turning += a.x * b.y - a.y * b.x;
      }
      const half = 0.006 * this.faceWidth;
      const out1: Vec[] = [];
      const in1: Vec[] = [];
      for (let i = 0; i < edge.length; i++) {
        const d = direction(edge[(i + edge.length - 1) % edge.length], edge[(i + 1) % edge.length]);
        const normal = turning > 0 ? v(d.y, -d.x) : v(-d.y, d.x);
        out1.push(add(edge[i], mul(normal, half)));
        in1.push(sub(edge[i], mul(normal, half)));
      }
      const liner = this.plane('lipLine');
      this.fill(liner, out1);
      this.fill(liner, in1, 'cut');
      this.soften(liner, 0.003);
    }
    if (build.has('lipGloss')) {
      const gloss = this.plane('lipGloss');
      const mouthWidth = distance(this.at(REGIONS.mouthLeft), this.at(REGIONS.mouthRight));
      const across = direction(this.at(REGIONS.mouthRight), this.at(REGIONS.mouthLeft));
      const lowerHeight = distance(this.at(REGIONS.lowerLipMiddle), this.at(REGIONS.lowerLipBottom));
      const upperHeight = distance(this.at(REGIONS.upperLipTop), this.at(REGIONS.upperLipMiddle));
      this.blob(gloss, lerp(this.at(REGIONS.lowerLipMiddle), this.at(REGIONS.lowerLipBottom), 0.5), across,
        0.2 * mouthWidth, Math.max(0.4 * lowerHeight, 0.008 * this.faceWidth), 1);
      this.blob(gloss, lerp(this.at(REGIONS.upperLipTop), this.at(REGIONS.upperLipMiddle), 0.5), across,
        0.14 * mouthWidth, Math.max(0.35 * upperHeight, 0.006 * this.faceWidth), 0.5);
      for (let i = 0; i < gloss.length; i++) gloss[i] *= lips[i];
    }
  }

  // Where the outer edge of the lips would be if they were fuller. Each point moves straight out from its partner on the
  // inner edge by 35% of the lip's thickness there, so the lips grow in proportion to themselves and opening the mouth
  // doesn't push the edge further out. Where the two edges meet at the corners, the corners still go out along the mouth
  // by at least 4% of their distance from its middle. A closed mouth gains about as much as when the whole edge was
  // scaled about its middle, by 4% across and 35% up and down.
  private fullerLips(outer: Vec[], inner: Vec[]) {
    const right = this.at(REGIONS.mouthRight);
    const left = this.at(REGIONS.mouthLeft);
    const across = direction(right, left);
    const mid = lerp(right, left, 0.5);
    return outer.map((point, i) => {
      const push = mul(sub(point, inner[i]), 0.35);
      const least = 0.04 * dot(sub(point, mid), across);
      const sideways = dot(push, across);
      const more = least > 0 ? Math.max(least - sideways, 0) : Math.min(least - sideways, 0);
      return add(add(point, push), mul(across, more));
    });
  }

  private drawEyes(build: Set<Plane>, shape: FaceShape, eyeKeep: [number, number]) {
    EYES.forEach((eye, e) => {
      this.keep = eyeKeep[e];
      if (this.keep <= 0) return;
      if (build.has('whites')) {
        const whites = this.plane('whites');
        this.fill(whites, stretch(this.opening(eye), UNIT_X, 0.97, 0.97));
        // The coloured part isn't white. The iris points only come with the 478-point mesh.
        if (this.aligned.length > eye.irisRing[3]) {
          const iris = this.at(eye.iris);
          const radius = eye.irisRing.reduce((total, ring) => total + distance(iris, this.at(ring)), 0) / 4 * 1.2;
          const disc = Array.from({ length: 16 }, (_, k) =>
            add(iris, mul(v(Math.cos(k * Math.PI / 8), Math.sin(k * Math.PI / 8)), radius)));
          this.fill(whites, disc, 'cut');
        }
      }
      if (build.has('eyeZone')) {
        this.fill(this.plane('eyeZone'), stretch(this.opening(eye), direction(this.at(eye.inner), this.at(eye.outer)), 1.45, 2.3));
      }
      if (build.has('underEye')) {
        // A crescent under the lower lid, about half way to the mesh's far under-eye line and tapering at the corners.
        const area = new Array<Vec>(18);
        for (let i = 0; i < 9; i++) {
          const lid = this.at(eye.lowerLid[i]);
          const edge = this.at(eye.underEyeEdge[i]);
          area[i] = lid;
          area[17 - i] = lerp(lid, edge, 0.5 * (0.3 + 0.7 * Math.sin(Math.PI * i / 8)));
        }
        this.fill(this.plane('underEye'), area);
      }
      const outer = this.at(eye.outer);
      const inner = this.at(eye.inner);
      const width = distance(outer, inner);
      const toOuter = direction(inner, outer);
      if (build.has('innerCorner')) {
        // A small dab in the corner by the nose, which the eye itself is taken out of below.
        this.blob(this.plane('innerCorner'), sub(inner, mul(toOuter, 0.03 * width)), toOuter, 0.17 * width, 0.12 * width, 0.95, 1);
      }
      if (['lid', 'crease', 'lidSheen', 'outerCorner'].some((plane) => build.has(plane as Plane))) this.drawShadow(eye, build, shape.shadowSpread);
      if (build.has('liner') || build.has('lashes')) this.drawLashLine(eye, build, shape);
      if (build.has('lowerLashes') || build.has('waterline')) this.drawLowerEye(eye, build, shape);
    });
    this.keep = 1;
    const soft: [Plane, number][] = [['whites', 0.003], ['eyeZone', 0.01], ['underEye', 0.01], ['lid', 0.012], ['crease', 0.012],
      ['lidSheen', 0.01], ['liner', 0.003], ['waterline', 0.002], ['innerCorner', 0.012], ['outerCorner', 0.016]];
    for (const [plane, share] of soft) if (build.has(plane)) this.soften(this.plane(plane), share);
    if (build.has('underEye')) this.cutToSkin(this.plane('underEye'));
    const shadows = (['lid', 'crease', 'lidSheen', 'innerCorner', 'outerCorner'] as const).filter((plane) => build.has(plane));
    if (shadows.length) this.keepShadowOnLids(shadows);
  }

  // Eyeshadow fades out just under each brow, however far it is spread, and never tints the eye itself.
  private keepShadowOnLids(planes: Plane[]) {
    const guard = this.fine ??= new Float32Array(this.size * this.size);
    guard.fill(0);
    const fw = this.faceWidth;
    for (const eye of EYES) {
      const down = this.eyeDown(eye);
      const out = direction(this.at(eye.inner), this.at(eye.outer));
      const edge = this.gather(eye.browLower).map((point) => add(point, mul(down, 0.006 * fw)));
      edge.unshift(add(edge[0], mul(out, 0.04 * fw)));
      edge.push(sub(edge[edge.length - 1], mul(out, 0.02 * fw)));
      this.fill(guard, [...edge, ...edge.map((point) => sub(point, mul(down, 0.12 * fw))).reverse()]);
    }
    this.soften(guard, 0.01);
    for (const eye of EYES) this.fill(guard, this.opening(eye));
    for (const name of planes) {
      const plane = this.plane(name);
      for (let i = 0; i < plane.length; i++) plane[i] *= 1 - guard[i];
    }
  }

  // Crossed lid points can otherwise reopen a closed eye as a self-intersecting mask.
  private opening(eye: Eye) {
    const n = eye.lowerLid.length;
    const opening = new Array<Vec>(eye.opening.length);
    opening[0] = this.at(eye.outer);
    opening[n - 1] = this.at(eye.inner);
    const down = this.eyeDown(eye);
    for (let i = 1; i < n - 1; i++) {
      let lower = this.at(eye.lowerLid[i]);
      let upper = this.at(eye.upperLid[i]);
      if (dot(sub(lower, upper), down) < 0) lower = upper = lerp(lower, upper, 0.5);
      opening[i] = lower;
      opening[opening.length - i] = upper;
    }
    return opening;
  }

  private eyeDown(eye: Eye) {
    const across = direction(this.at(eye.outer), this.at(eye.inner));
    const down = v(-across.y, across.x);
    return down.y < 0 ? mul(down, -1) : down;
  }

  private upperLid(eye: Eye) {
    const opening = this.opening(eye);
    return eye.upperLid.map((_, i) => (i ? opening[opening.length - i] : opening[0]));
  }

  /** How open an eye is, from 0 (shut) to 1. */
  private eyeOpening(eye: Eye) {
    const down = this.eyeDown(eye);
    let gap = 0;
    for (let i = 1; i < eye.lowerLid.length - 1; i++) gap += dot(sub(this.at(eye.lowerLid[i]), this.at(eye.upperLid[i])), down);
    const width = distance(this.at(eye.outer), this.at(eye.inner));
    return clamp(gap / ((eye.lowerLid.length - 2) * Math.max(width, 0.001) * 0.06), 0, 1);
  }

  // The skin just outside the ear end of each eyebrow, where face tints often go.
  private drawBrowSides(eyeKeep: [number, number]) {
    const plane = this.plane('browSide');
    const fw = this.faceWidth;
    EYES.forEach((eye, e) => {
      this.keep = eyeKeep[e];
      if (this.keep <= 0) return;
      const end = lerp(this.at(eye.browUpper[0]), this.at(eye.browLower[0]), 0.5);
      const outward = direction(this.at(eye.inner), this.at(eye.outer));
      this.blob(plane, add(add(end, mul(outward, 0.045 * fw)), mul(DOWN, 0.03 * fw)), add(mul(outward, 0.5), DOWN), 0.07 * fw, 0.04 * fw, 0.9);
    });
    this.keep = 1;
    this.soften(plane, 0.015);
    this.cutToSkin(plane);
  }

  // Eyeshadow laid on the way it is by hand. The lid shade is packed on the mobile lid from the lashes up to the fold and
  // blended a little past it. The second shade sits in the fold and is blended up and out toward the tail of the brow,
  // most over the outer two thirds and fading toward the nose; spread takes it from snug in the fold up toward the brow.
  // The outer corner shade is a sideways V, one arm along the outer lash line and one up along the fold.
  private drawShadow(eye: Eye, build: Set<Plane>, spread: number) {
    spread = clamp(spread, 0, 1);
    const upper = this.upperLid(eye);
    const n = upper.length;
    const fold = this.gather(eye.fold);
    const socketRing = this.gather(eye.crease);
    const socket = upper.map((_, j) => along(socketRing, j / (n - 1)));
    if (build.has('lid')) {
      // Bands reaching further up are fainter, and softening smooths the steps away, so its top never ends in a line.
      const lid = this.plane('lid');
      const reach = 1 + 0.3 * spread;
      for (const [reachUp, strength] of LID_BANDS) {
        const band = [...upper];
        for (let j = n - 1; j >= 0; j--) band.push(lerp(upper[j], fold[j], reach * reachUp));
        this.fill(lid, band, 'strongest', strength);
      }
    }
    if (build.has('lidSheen')) {
      // A shimmering lid catches the light across its middle, over the pupil, where it is most rounded.
      const lash = along(upper, 0.5);
      const top = along(fold, 0.5);
      const width = distance(upper[0], upper[n - 1]);
      this.blob(this.plane('lidSheen'), lerp(lash, top, 0.45), direction(upper[n - 1], upper[0]), 0.3 * width,
        Math.max(0.4 * distance(lash, top), 0.03 * width), 1, 1.2);
    }
    const line = fold.map((point, j) => lerp(point, socket[j], 0.1 + 0.5 * spread));
    if (build.has('crease')) {
      // Its outer end lifts away from the corner of the eye toward the tail of the brow, rather than wrapping down round
      // the corner, which is where the outer V goes.
      const plane = this.plane('crease');
      const tail = lerp(this.at(eye.browUpper[0]), this.at(eye.browLower[0]), 0.5);
      const half = fold.map((point, j) => Math.max((0.35 + 0.45 * spread) * distance(point, socket[j]), 0.006 * this.faceWidth)
        * (1 - 0.4 * smoothStep(0.5, 1, j / (n - 1))));
      const strength = fold.map((_, j) => 1 - 0.75 * smoothStep(0.45, 1, j / (n - 1)));
      const points = [lerp(line[1], tail, 0.3 + 0.2 * spread), ...line.slice(1)];
      half[0] = 0.6 * half[1];
      strength[0] = 0.75;
      const smooth = subdivide(points, 3);
      const m = smooth.length;
      const halves = smooth.map((_, i) => alongValues(half, i / (m - 1)));
      this.shadeAlong(plane, smooth, halves, (share) => alongValues(strength, share));
    }
    if (build.has('outerCorner')) {
      // Darkest at the point of the V, just past the corner, and blended in along both arms.
      const plane = this.plane('outerCorner');
      const width = distance(upper[0], upper[n - 1]);
      const out = direction(upper[n - 1], upper[0]);
      const point = add(lerp(upper[0], line[0], 0.3), mul(out, 0.06 * width));
      for (const [reach, strength] of [[0.45, 0.45], [0.33, 0.75], [0.22, 1]]) {
        const steps = 6;
        const lash = Array.from({ length: steps + 1 }, (_, k) => along(upper, reach * k / steps));
        const crease = Array.from({ length: steps + 1 }, (_, k) => along(line, reach * (steps - k) / steps));
        this.fill(plane, [point, ...lash, ...crease], 'strongest', strength);
      }
    }
  }

  private drawLashLine(eye: Eye, build: Set<Plane>, shape: FaceShape) {
    const lid = subdivide(this.upperLid(eye), 3);
    const up = upwardNormals(lid);
    if (build.has('liner')) this.drawLiner(eye, shape, lid, up);
    if (build.has('lashes')) {
      const open = 0.35 + 0.65 * this.eyeOpening(eye);
      const lashes = this.plane('lashes');
      // Hairs at the shortest setting still have some length, so at zero they are left out and only the band is drawn.
      if (shape.lashLength > 0) {
        this.drawStrands(lashes, lid, up, strandsFor(shape.lashStyle), (0.025 + 0.07 * shape.lashLength) * this.faceWidth * open, 1);
      }
      // Where the hairs crowd together at the lash line they read as one dark band, fuller at the outer corner.
      const n = lid.length;
      const rootHalf = lid.map((_, i) => 0.0026 * this.faceWidth * (1 - 0.6 * smoothStep(0.4, 1, i / (n - 1))));
      this.fill(lashes, ribbon(lid.map((point, i) => add(point, mul(up[i], rootHalf[i]))), rootHalf), 'strongest', 0.7);
    }
  }

  // Separate hairs along a lid, each a fine curved blade that leans toward the outer corner, curls at its tip and tapers
  // to a point. A strand with a fan is a little cluster of hairs from nearly the same root that spread apart.
  // `normals` point away from the eye; `reach` is how much of the lid they cover, from the outer corner.
  private drawStrands(plane: Float32Array, lid: Vec[], normals: Vec[], strands: Strands, longest: number, reach: number) {
    const steps = 8;
    const tipHalf = 0.0001 * this.faceWidth;
    for (let k = 0; k < strands.count; k++) {
      const share = (k + 0.5) / strands.count * reach;
      for (let f = 0; f < strands.fan; f++) {
        const offset = f - (strands.fan - 1) / 2;
        const jitter = scatter(k * 7 + f * 3 + 1) - 0.5;
        // Roots are not evenly spaced: hairs bunch a little and leave small gaps.
        const drift = (scatter(k * 13 + f * 5 + 2) - 0.5) * strands.drift / strands.count * reach;
        const t0 = clamp(share + drift + offset * 0.3 / strands.count * reach, 0, 1);
        const root = along(lid, t0);
        const normal = unit(along(normals, t0));
        const outward = direction(along(lid, Math.min(t0 + 0.03, 1)), along(lid, Math.max(t0 - 0.03, 0)));
        const lean = unit(add(normal, mul(outward, strands.lean * (1 - t0) ** strands.sweep)));
        // Fan the hairs out around the strand's own direction, each pointing a little its own way so neighbours cross.
        const turn = offset * strands.splay + jitter * strands.wobble;
        const sin = Math.sin(turn);
        const cos = Math.cos(turn);
        const towards = v(lean.x * cos - lean.y * sin, lean.x * sin + lean.y * cos);
        const size = longest * strands.length(k, share) * (1 - 0.14 * Math.abs(offset)) * (1 + 0.8 * strands.wobble * jitter);
        const curl = unit(sub(normal, mul(outward, 0.4)));
        // The fine short hairs toward the nose are thinner as well as shorter.
        const width = strands.halfBase * this.faceWidth * (1 - 0.4 * smoothStep(0.5, 1, t0));
        const centre: Vec[] = [];
        const half: number[] = [];
        for (let j = 0; j < steps; j++) {
          const t = j / (steps - 1);
          centre.push(add(add(root, mul(towards, size * t)), mul(curl, size * strands.curl * t * t)));
          half.push(width * (1 - t ** 1.3) + tipHalf);
        }
        // Dense at the root and thinning out toward a fine, slightly see-through tip, the way a coated hair looks.
        this.shadeAlong(plane, centre, half, (t) => 1 - 0.45 * t ** 1.6);
      }
    }
  }

  // Thickest near the outer corner, thinning smoothly to nothing at the nose, sitting just above the lash line. The wing
  // is filled in the way it is drawn by hand: a straight lower edge carrying on from the outer corner up toward the tail
  // of the brow to a sharp point, and an upper edge from that point back onto the liner part of the way along the lid.
  private drawLiner(eye: Eye, shape: FaceShape, lid: Vec[], up: Vec[]) {
    const n = lid.length;
    const width = (0.008 + 0.014 * shape.linerThickness) * this.faceWidth;
    const centre = new Array<Vec>(n);
    const half = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const share = i / (n - 1);
      const thick = 0.55 + 0.9 * (1 - share) ** 1.2;
      const fade = 1 - smoothStep(0.3, 1, share);
      half[i] = 0.5 * width * thick * (0.04 + 0.96 * fade);
      centre[i] = add(lid[i], mul(up[i], 0.5 * width * thick * (0.3 + 0.7 * fade)));
    }
    const plane = this.plane('liner');
    const top = centre.map((point, i) => add(point, mul(up[i], half[i])));
    const bottom = centre.map((point, i) => sub(point, mul(up[i], half[i])));
    const base = bottom[0];
    const outer = this.at(eye.outer);
    const alongEye = direction(this.at(eye.inner), outer);
    let lift = v(-alongEye.y, alongEye.x);
    if (lift.y > 0) lift = mul(lift, -1);
    // From a low sweep outward (about 11 degrees above the eye's line) to a steep one toward the end of the brow (70).
    // A short wing is a point along the eye's line. Without one the liner tapers to a point at the outer corner instead.
    const wing = clamp(shape.linerWing, 0, 1);
    const flickAngle = 0.2 + clamp(shape.linerWingAngle, 0, 1);
    const flick = unit(add(mul(alongEye, Math.cos(flickAngle)), mul(lift, Math.sin(flickAngle))));
    const tip = wing > 0
      ? add(base, mul(unit(lerp(alongEye, flick, smoothStep(0, 0.3, wing))), (0.012 + 0.12 * wing) * this.faceWidth))
      : base;
    // A longer wing joins further in. Its upper edge leaves the liner along the liner's own edge, so the two meet
    // smoothly, and dips a little toward the lower edge on its way to the point. Outside the join the wing is the
    // whole liner, so a thick end can't poke out above it where a closing lid bends down.
    const joinAt = Math.max(1, Math.round((0.12 + 0.25 * wing) * (n - 1)));
    const join = top[joinAt];
    const reach = distance(tip, join);
    const bend = lerp(add(join, mul(direction(top[joinAt + 1], join), 0.45 * reach)), lerp(lerp(tip, join, 0.5), base, 0.15), 0.5);
    const steps = 6;
    const edge = Array.from({ length: steps - 1 }, (_, k) => {
      const t = (k + 1) / steps;
      return add(add(mul(tip, (1 - t) ** 2), mul(bend, 2 * t * (1 - t))), mul(join, t * t));
    });
    this.fill(plane, ribbon(centre.slice(joinAt - 1), half.slice(joinAt - 1)));
    this.fill(plane, [base, tip, ...edge, join, ...bottom.slice(1, joinAt + 1).reverse()]);
  }

  // The coloured line on the inner edge of the lower lid, and the lashes below it.
  private drawLowerEye(eye: Eye, build: Set<Plane>, shape: FaceShape) {
    const lower = this.opening(eye).slice(0, eye.lowerLid.length);
    const lid = subdivide(lower, 3);
    const n = lid.length;
    const up = upwardNormals(lid);
    const open = this.eyeOpening(eye);
    if (build.has('waterline') && shape.waterlineLength > 0.05 && open > 0.02) {
      // From the outer corner. A line that stops short fades out over its last stretch rather than ending in a hard edge.
      const reach = clamp(shape.waterlineLength, 0, 1);
      const fade = reach * (0.12 + 0.43 * clamp((1 - reach) * 10, 0, 1));
      const halfWidth = 0.0042 * this.faceWidth;
      const show = clamp(open * 2, 0, 1);
      const waterline = this.plane('waterline');
      for (let j = 0; j + 2 < n; j++) {
        const strength = show * (1 - smoothStep(reach - fade, reach, (j + 1) / (n - 1)));
        if (strength < 0.01) continue;
        const centre = [0, 1, 2].map((c) => add(lid[j + c], mul(up[j + c], halfWidth * 0.9)));
        this.fill(waterline, ribbon(centre, [halfWidth, halfWidth, halfWidth]), 'strongest', strength);
      }
    }
    if (build.has('lowerLashes')) {
      // Real lower lashes don't grow from the edge of the eye but from the outer rim of the lid, about halfway down to
      // the next ring of the mesh, and a little further down toward the outer corner, where the lash line carries on
      // past the corner of the eye instead of curving up into it. On a closing eye the rim folds away.
      const ring = subdivide(eye.lashRing.map((index) => this.at(index)), 3);
      const roots = lid.map((point, i) => lerp(point, ring[i], (0.42 + 0.15 * (1 - i / (n - 1))) * (0.35 + 0.65 * open)));
      // Each hair hangs between the lid's own downward direction and the way the lid fans out to the next ring, which
      // turns the outer hairs outward the way the natural ones grow, smoothed so the row fans evenly.
      const down = smoothed(lid.map((point, i) => {
        const normal = mul(up[i], -1);
        const spread = direction(point, ring[i]);
        return dot(spread, normal) > 0 ? unit(add(normal, spread)) : normal;
      }), 4);
      // Short, fine hairs, longest at the outer corner and thinning toward the nose.
      const longest = (0.014 + 0.035 * shape.lowerLashLength) * this.faceWidth * (0.2 + 0.8 * open);
      const fine = strands(24, 0.0015, 0.25, (k, share) => (0.78 + 0.22 * scatter(k * 3 + 2)) * (1 - 0.55 * share), 1, 0.14,
        { drift: 0.15, wobble: 0.06, sweep: 1, curl: 0.1 });
      const reach = 0.88;
      const lashes = this.plane('lowerLashes');
      // As with the upper lashes, at zero only the line along the roots is drawn.
      if (shape.lowerLashLength > 0) this.drawStrands(lashes, roots, down, fine, longest, reach);
      // A soft line along their roots, as mascara leaves, running the whole row so no hair floats under the lid.
      const rootHalf = roots.map((_, i) => 0.0022 * this.faceWidth * (1 - 0.5 * (i / (n - 1)) / reach)
        * (1 - smoothStep(reach - 0.12, reach + 0.02, i / (n - 1))));
      this.fill(lashes, ribbon(roots.map((point, i) => add(point, mul(down[i], rootHalf[i]))), rootHalf), 'strongest', 0.5 * clamp(open * 2, 0, 1));
    }
  }

  // Each brow is a stroke along the middle of the hairs, as wide as they are: tapering to a point at the tail, and at
  // the head next to the nose lighter and a little narrower, as a filled-in brow is, so it never ends in a hard edge.
  private drawBrows(thickness: number, eyeKeep: [number, number]) {
    const brows = this.plane('brows');
    const grow = 0.7 + 0.9 * thickness;
    EYES.forEach((eye, e) => {
      this.keep = eyeKeep[e];
      if (this.keep <= 0) return;
      const centre: Vec[] = [];
      const width: number[] = [];
      for (let i = 0; i < eye.browUpper.length; i++) {
        const upper = this.at(eye.browUpper[i]);
        const lower = this.at(eye.browLower[i]);
        centre.push(lerp(upper, lower, 0.5));
        width.push(distance(upper, lower) * 0.5 * grow);
      }
      // From the tail (0) to the head (1).
      const line = subdivide(centre, 7);
      const n = line.length;
      const half = line.map((_, i) => {
        const share = i / (n - 1);
        return alongValues(width, share) * (0.25 + 0.75 * smoothStep(0, 0.35, share)) * (1 - 0.35 * smoothStep(0.75, 1, share));
      });
      this.shadeAlong(brows, line, half, (share) => 1 - 0.8 * smoothStep(0.6, 1, share));
    });
    this.keep = 1;
    this.soften(brows, 0.006);
  }

  private drawCheeksAndContours(build: Set<Plane>, shape: FaceShape) {
    const blush = build.has('blush') ? this.plane('blush') : undefined;
    const contour = build.has('contour') ? this.plane('contour') : undefined;
    const highlight = build.has('highlight') ? this.plane('highlight') : undefined;
    const fw = this.faceWidth;
    const soft = clamp(shape.highlightSoftness, 0, 1);
    const sides = [
      {
        eye: EYES[0], mouth: REGIONS.mouthRight, ear: REGIONS.rightEdge, outward: -1, edge: REGIONS.sideRight, hollow: REGIONS.hollowRight,
        nose: REGIONS.noseSideRight, cheekbone: REGIONS.cheekboneRight,
      },
      {
        eye: EYES[1], mouth: REGIONS.mouthLeft, ear: REGIONS.leftEdge, outward: 1, edge: REGIONS.sideLeft, hollow: REGIONS.hollowLeft,
        nose: REGIONS.noseSideLeft, cheekbone: REGIONS.cheekboneLeft,
      },
    ];
    // The nose's lines are narrow, so they go on a plane of their own that is barely blurred and is laid over the rest.
    const fine = (contour || highlight) ? (this.fine ??= new Float32Array(this.size * this.size)) : undefined;
    for (const side of sides) {
      const eyeCorner = this.at(side.eye.outer);
      const mouth = this.at(side.mouth);
      const ear = this.at(side.ear);
      const keep = this.keepSide(side.outward);
      if (blush) {
        // Between the outer corner of the eye and the corner of the mouth, drifting toward the ear; higher when lifted.
        let centre = lerp(eyeCorner, mouth, 0.7 - 0.35 * shape.blushLift);
        centre = lerp(centre, ear, 0.25);
        // Blush is a wide wash that fades gently, never a disc with a visible rim.
        const tall = (0.095 + 0.085 * shape.blushSize) * fw;
        const tilt = 25 * Math.PI / 180;
        this.blob(blush, centre, v(side.outward * Math.cos(tilt), -Math.sin(tilt)), 1.45 * tall, 1.05 * tall, keep, 1.2);
      }
      if (contour) {
        // Shade that straddles the very edge of the face, so once it is cut to the outline it is deepest right at the
        // edge and fades inward. It frames the whole side: from the corner of the forehead down the temple, lighter
        // over the outer cheekbone, deepest where the cheek hollows, then all along the jaw, thinning and easing off
        // to meet the other side under the chin. Widths and strengths follow the side's landmarks in order.
        const edge = subdivide(this.gather(side.edge).map((point) => this.silhouette(point)), 2);
        const n = edge.length;
        const halves = [0.012, 0.022, 0.032, 0.04, 0.045, 0.035, 0.03, 0.042, 0.045, 0.044, 0.042, 0.04, 0.037, 0.034,
          0.03, 0.026, 0.022];
        const strengths = [0, 0.35, 0.55, 0.7, 0.75, 0.6, 0.55, 0.85, 0.9, 0.9, 0.88, 0.82, 0.75, 0.66, 0.56, 0.46, 0.38];
        const half = edge.map((_, i) => alongValues(halves, i / (n - 1)) * fw);
        this.shadeAlong(contour, edge, half, (share) => alongValues(strengths, share) * keep);
        // The hollow under the cheekbone: a wedge rooted past the edge of the face that narrows and fades as it runs in
        // toward the corner of the mouth, ending under the outer half of the eye.
        const root = this.at(side.hollow);
        const tip = add(lerp(root, mouth, 0.5), mul(UP, 0.03 * fw));
        const start = add(root, mul(direction(tip, root), 0.03 * fw));
        const steps = 10;
        const line: Vec[] = [];
        const wedge: number[] = [];
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          line.push(add(lerp(start, tip, t), mul(UP, 0.012 * fw * Math.sin(Math.PI * t))));
          wedge.push(0.05 * fw * (1 - t) ** 0.9 + 0.002 * fw);
        }
        this.shadeAlong(contour, line, wedge, (share) => (0.95 - 0.6 * share) * keep);
      }
      if (highlight) {
        // The top of the cheekbone, above the hollow's shade, from below the outer half of the eye curving up toward the
        // temple: fullest on the bone itself, thinning and fading as it climbs.
        const grow = 1 + 0.5 * soft;
        const bone = subdivide(this.gather(side.cheekbone), 3);
        const n = bone.length;
        const half = bone.map((_, i) => alongValues([0.012, 0.02, 0.022, 0.016, 0.008], i / (n - 1)) * fw * grow);
        this.shadeAlong(highlight, bone, half, (share) => alongValues([0.4, 0.85, 0.9, 0.6, 0.15], share) * keep);
      }
    }
    if (highlight) {
      const grow = 1 + 0.8 * soft;
      // A soft glow up the middle of the forehead from between the brows, then the chin and the cupid's bow.
      const between = this.at(REGIONS.noseRidge[0]);
      this.blob(highlight, lerp(this.at(REGIONS.forehead), between, 0.6), UP, 0.12 * fw * grow, 0.06 * fw * grow, 0.55);
      this.blob(highlight, lerp(this.at(REGIONS.chin), this.at(REGIONS.lowerLipBottom), 0.3), UNIT_X, 0.07 * fw * grow, 0.04 * fw * grow, 0.7);
      this.blob(highlight, add(this.at(REGIONS.upperLipTop), mul(UP, 0.03 * fw)), UNIT_X, 0.05 * fw * grow, 0.02 * fw * grow, 0.6);
    }
    // A last light blur after the cut keeps the edge of the face from showing as a line where shading meets it.
    if (blush) {
      this.soften(blush, 0.045);
      this.cutToSkin(blush);
      this.soften(blush, 0.01);
    }
    if (contour) {
      // A light blur melts the shapes together, then the face's own outline cuts them, so the shade runs right up to
      // the edge of the face instead of fading out before it.
      this.soften(contour, 0.03);
      this.cutToFace(contour);
      this.soften(contour, 0.004);
      fine!.fill(0);
      for (const side of sides) this.drawNoseSide(fine!, side.nose, side.eye, this.keepSide(side.outward));
      this.soften(fine!, 0.016);
      this.cutToSkin(fine!, 1.3);
      for (let i = 0; i < contour.length; i++) contour[i] = Math.max(contour[i], fine![i]);
    }
    if (highlight) {
      // Spreading the shapes thins them out, so a softer highlight is also lifted to keep its glow.
      this.soften(highlight, 0.008 + 0.05 * soft);
      this.cutToSkin(highlight, 1 + 0.7 * soft);
      fine!.fill(0);
      this.drawNoseHighlight(fine!, soft);
      for (const side of sides) this.drawBrowBone(fine!, side.eye, soft, this.keepSide(side.outward));
      this.soften(fine!, 0.01 + 0.016 * soft);
      this.cutToSkin(fine!, 1.2 + 0.4 * soft);
      for (let i = 0; i < highlight.length; i++) highlight[i] = Math.max(highlight[i], fine![i]);
    }
  }

  // Contour down one side of the nose as it is drawn by hand: from under the inner end of the brow, curving in past the
  // inner corner of the eye onto the side of the bridge, then straight down just outside the bridge to the ball of the
  // nose, strongest along the bridge and fading into the brow and at the tip.
  private drawNoseSide(plane: Float32Array, nose: number[], eye: Eye, keep: number) {
    if (keep <= 0) return;
    const fw = this.faceWidth;
    const ridge = REGIONS.noseRidge;
    const browHead = lerp(this.at(eye.browLower[4]), this.at(eye.browUpper[4]), 0.2);
    // Each point just outside the edge of the bridge, a quarter of the way again out from the middle of the nose.
    const sideOf = nose.map((index, k) => lerp(this.at(ridge[k + 1]), this.at(index), 1.25));
    const line = subdivide([browHead, ...sideOf], 3);
    const n = line.length;
    const halves = [0.02, 0.018, 0.016, 0.016, 0.016, 0.017, 0.014];
    const strengths = [0.3, 0.7, 0.9, 0.9, 0.85, 0.65, 0.3];
    const half = line.map((_, i) => alongValues(halves, i / (n - 1)) * fw);
    this.shadeAlong(plane, line, half, (share) => alongValues(strengths, share) * keep);
  }

  // Highlight on the nose as it is placed by hand: a thin line down the middle of the bridge from between the brows,
  // stopping short of the tip so the nose looks lifted, and a separate small dot on the ball of the tip.
  private drawNoseHighlight(plane: Float32Array, soft: number) {
    const fw = this.faceWidth;
    const ridge = this.gather(REGIONS.noseRidge);
    // Between the brows to above the tip (the first five points); a little wider where it fans out between the brows,
    // fading in from the forehead's glow and out before the tip.
    const line = subdivide(ridge.slice(0, 5), 3);
    const n = line.length;
    const width = (0.01 + 0.008 * soft) * fw;
    const half = line.map((_, i) => width * alongValues([0.8, 1.3, 1, 0.9, 0.55], i / (n - 1)));
    this.shadeAlong(plane, line, half, (share) => alongValues([0.2, 0.85, 1, 0.95, 0.45], share));
    const tip = lerp(this.at(REGIONS.noseRidge[6]), this.at(REGIONS.noseRidge[7]), 0.3);
    const grow = 1 + 0.4 * soft;
    this.blob(plane, tip, UNIT_X, 0.032 * fw * grow, 0.024 * fw * grow, 1, 0.7);
  }

  // A thin sweep along the brow bone, under the arch of the brow out to its tail.
  private drawBrowBone(plane: Float32Array, eye: Eye, soft: number, keep: number) {
    if (keep <= 0) return;
    const fw = this.faceWidth;
    const arch = this.gather([eye.browLower[2], eye.browLower[1], eye.browLower[0]]).map((point) => add(point, mul(DOWN, 0.025 * fw)));
    this.stripe(plane, arch, (0.009 + 0.006 * soft) * fw, 0.5 * keep);
  }
}
