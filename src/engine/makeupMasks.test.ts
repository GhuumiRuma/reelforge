import { expect, it } from 'vitest';
import { align, cellAround, EYES, FaceMasks, REGIONS, type FaceShape, type Plane } from './makeupMasks';

const shape: FaceShape = {
  shadowSpread: 0.5, browThickness: 0.5, linerThickness: 0.6, linerWing: 0.6, linerWingAngle: 0.25, lashStyle: 'natural',
  lashLength: 0.6, lowerLashLength: 0.6, waterlineLength: 1, blushLift: 0.5, blushSize: 0.5, highlightSoftness: 0.6,
  lipFullness: 0,
};

// A flat, front-on face in picture pixels: ears 400 px apart and each eye 90 px wide.
function face(openness = 1) {
  const points = new Float32Array(478 * 3);
  const set = (index: number, x: number, y: number) => {
    points[index * 3] = x;
    points[index * 3 + 1] = y;
  };
  for (let i = 0; i < 478; i++) set(i, 300, 320);
  set(234, 100, 300);
  set(454, 500, 300);
  set(10, 300, 60);
  set(152, 300, 600);
  set(168, 300, 250);
  set(1, 300, 350);
  for (const [eye, outer, inner] of [[EYES[0], 170, 260], [EYES[1], 430, 340]] as const) {
    for (let i = 0; i < 9; i++) {
      const x = outer + (inner - outer) * i / 8;
      const bulge = Math.sin(Math.PI * i / 8);
      set(eye.upperLid[i], x, 250 - 16 * bulge * openness);
      set(eye.lowerLid[i], x, 250 + 10 * bulge * openness);
      // The next ring down sits 6 to 14 px lower and runs on 8 px past the outer corner, as on a real face.
      set(eye.lashRing[i], x - Math.sign(inner - outer) * 8 * (1 - i / 8), 256 + 10 * bulge * openness + 8 * bulge);
    }
    eye.crease.forEach((index, j) => set(index, outer + (inner - outer) * j / 6, 250 - 40 * Math.sin(Math.PI * (j + 1) / 8)));
    // The fold of the lid, between the lash line and that ring. Its corners are the lash ring's.
    for (let i = 1; i < 8; i++) set(eye.fold[i], outer + (inner - outer) * i / 8, 250 - 28 * Math.sin(Math.PI * i / 8));
    eye.browUpper.forEach((index, j) => set(index, outer - 10 + (inner - outer + 20) * j / 4, 190));
    eye.browLower.forEach((index, j) => set(index, outer - 10 + (inner - outer + 20) * j / 4, 205));
  }
  return points;
}

function draw(planes: Plane[], points = face(), look: Partial<FaceShape> = {}, size = 256, eyeKeep: [number, number] = [1, 1]) {
  const cell = cellAround(points)!;
  const masks = new FaceMasks(size);
  expect(masks.build(points, cell, planes, { ...shape, ...look }, eyeKeep)).toBe(true);
  // The mask's value at a spot in the picture.
  const at = (plane: Plane, x: number, y: number) => {
    const spot = align(cell, x, y);
    const column = Math.floor((spot.x / cell.width + 0.5) * size);
    const row = Math.floor((spot.y / cell.height + 0.5) * size);
    return masks.plane(plane)[row * size + column] ?? 0;
  };
  const scale = size / cell.width;
  return { at, scale };
}

// How far a mask stays at least half strength straight up and down through a spot, in picture pixels.
function thickness(at: (x: number, y: number) => number, x: number, from: number, to: number) {
  let count = 0;
  for (let y = from; y <= to; y += 0.5) if (at(x, y) >= 0.5) count += 0.5;
  return count;
}

it('fills eyeliner as a tapered stroke with a wing flicking up past the outer corner, not a hairline', () => {
  const { at } = draw(['liner']);
  const liner = (x: number, y: number) => at('liner', x, y);
  const outer = thickness(liner, 180, 225, 260);
  const inner = thickness(liner, 252, 225, 260);
  expect(outer).toBeGreaterThanOrEqual(5);
  expect(inner).toBeLessThan(outer / 2);
  // The wing leaves the outer corner (x = 170) outward and upward.
  expect(Math.max(...[230, 235, 240, 245].map((y) => liner(160, y)))).toBeGreaterThan(0.5);
  expect(liner(160, 255)).toBeLessThan(0.1);
});

it('draws the wing as a filled flick from the outer corner up to a sharp point, never drooping below the eye', () => {
  const { at } = draw(['liner']);
  const liner = (x: number, y: number) => at('liner', x, y);
  // Its lower edge carries on up and out from the corner (y = 250), rather than first following the lid down.
  const bottom = (x: number) => {
    let lowest = 0;
    for (let y = 220; y <= 262; y += 0.5) if (liner(x, y) > 0.5) lowest = y;
    return lowest;
  };
  for (const x of [150, 154, 158, 162, 166]) expect(bottom(x), `${x}`).toBeLessThan(250);
  expect(bottom(156)).toBeLessThanOrEqual(245);
  for (let x = 140; x <= 156; x += 2) for (let y = 250; y <= 262; y += 2) expect(liner(x, y), `${x}, ${y}`).toBeLessThan(0.05);
  // Solid from its lower edge to its upper one just outside the corner, narrowing toward the point (about 139, 234).
  expect(thickness(liner, 164, 225, 260)).toBeGreaterThanOrEqual(6);
  expect(thickness(liner, 152, 225, 260)).toBeLessThan(thickness(liner, 164, 225, 260));
  expect(liner(152, 238)).toBeGreaterThan(0.5);
});

it('ends the liner in a point at the outer corner when it has no wing', () => {
  const { at } = draw(['liner'], face(), { linerWing: 0 }, 768);
  const liner = (x: number, y: number) => at('liner', x, y);
  // Nothing runs on past the corner (x = 170, y = 250).
  let past = 0;
  for (let x = 150; x <= 167; x++) for (let y = 225; y <= 260; y++) past = Math.max(past, liner(x, y));
  expect(past).toBeLessThan(0.05);
  // It still reaches the corner, narrowing to a point there rather than stopping blunt.
  expect(liner(172, 247)).toBeGreaterThan(0.5);
  expect(thickness(liner, 172, 225, 260)).toBeLessThan(thickness(liner, 180, 225, 260) * 0.6);
});

it('lays eyeshadow on the lid up to its fold and blends the second shade over the fold, never onto the brow or the eye', () => {
  for (const shadowSpread of [0.5, 1]) {
    const { at } = draw(['lid', 'crease'], face(), { shadowSpread });
    // The lid shade fills the lid (the lash line is at y = 234 here and the fold at 222) and goes no higher than the
    // crease shade; the brow is from 190 to 205.
    expect(at('lid', 215, 229), `${shadowSpread}`).toBeGreaterThan(0.5);
    expect(at('lid', 215, 208), `${shadowSpread}`).toBeLessThan(0.05);
    expect(at('crease', 200, 216), `${shadowSpread}`).toBeGreaterThan(0.3);
    for (const plane of ['lid', 'crease'] as const) {
      expect(Math.max(...[192, 197, 202].map((y) => at(plane, 215, y))), `${plane} ${shadowSpread}`).toBeLessThan(0.05);
      expect(at(plane, 215, 240), `${plane} ${shadowSpread}`).toBe(0);
    }
    // The second shade is strongest over the outer part of the eye and fades toward the nose.
    const most = (x: number) => Math.max(...[...Array(20).keys()].map((d) => at('crease', x, 206 + d)));
    expect(most(250), `${shadowSpread}`).toBeLessThan(most(190) * 0.6);
  }
});

it('draws upper lashes as separate curved strands above the lid', () => {
  const { at } = draw(['lashes']);
  // Count the fine hairs crossing a row a little above the lid, trying a few rows since they don't all end at one height.
  const across = (y: number) => {
    let strands = 0;
    let inside = false;
    for (let x = 165; x <= 265; x += 0.5) {
      const value = at('lashes', x, y);
      if (!inside && value > 0.3) strands++;
      if (value > 0.3) inside = true;
      else if (value < 0.1) inside = false;
    }
    return strands;
  };
  expect(Math.max(...[...Array(11).keys()].map((i) => across(210 + 2 * i)))).toBeGreaterThanOrEqual(6);
  expect(at('lashes', 215, 280)).toBe(0);
});

it('keeps the lashes at the inner corner short and lets the outer ones grow longest', () => {
  for (const lashStyle of ['natural', 'wispy', 'doll', 'cat', 'volume'] as const) {
    const { at } = draw(['lashes'], face(), { lashStyle, lashLength: 1 });
    // How much lash grows from a stretch of the lid, per pixel of it: longer hairs cover more.
    const amount = (from: number, to: number) => {
      let sum = 0;
      for (let x = from; x <= to; x += 0.5) for (let y = 160; y < 252; y += 0.5) sum += at('lashes', x, y);
      return sum / (to - from);
    };
    expect(amount(245, 262), lashStyle).toBeLessThan(amount(150, 200) * 0.6);
  }
});

it('draws only the band along the roots of the upper lashes when they have no length', () => {
  const { at } = draw(['lashes'], face(), { lashLength: 0 });
  // The left eye's upper lid, from x = 170 (outer) to 260.
  const lid = (x: number) => 250 - 16 * Math.sin(Math.PI * (x - 170) / 90);
  let above = 0;
  for (let x = 172; x <= 258; x += 0.5) for (let d = 6; d <= 16; d++) above = Math.max(above, at('lashes', x, lid(x) - d));
  expect(above).toBeLessThan(0.05);
  for (const x of [180, 200, 220, 240]) {
    expect(Math.max(...[0, 1, 2, 3].map((d) => at('lashes', x, lid(x) - d))), String(x)).toBeGreaterThan(0.2);
  }
});

it('puts the waterline on the inner edge of the lower lid and fades a short one out instead of cutting it off', () => {
  const full = draw(['waterline']);
  expect(full.at('waterline', 215, 258)).toBeGreaterThan(0.5);
  expect(full.at('waterline', 215, 266)).toBeLessThan(0.1);
  const half = draw(['waterline'], face(), { waterlineLength: 0.5 });
  expect(half.at('waterline', 190, 255)).toBeGreaterThan(0.5);
  expect(half.at('waterline', 250, 255)).toBeLessThan(0.05);
});

it('fills each brow as a band as wide as the hairs, tapering at the tail', () => {
  const { at } = draw(['brows']);
  const brow = (x: number, y: number) => at('brows', x, y);
  expect(thickness(brow, 215, 180, 215)).toBeGreaterThanOrEqual(10);
  expect(thickness(brow, 162, 180, 215)).toBeLessThan(thickness(brow, 215, 180, 215));
});

// The left eye's lower lid, from x = 170 (outer) to 260, and roughly where its lashes grow: about halfway to the next
// ring, a share s of the way along from the outer corner.
const lowerLid = (x: number) => 250 + 10 * Math.sin(Math.PI * (x - 170) / 90);
const lashLine = (s: number) => {
  const w = 0.42 + 0.15 * (1 - s);
  return { x: 170 + 90 * s - 8 * (1 - s) * w, y: 250 + 10 * Math.sin(Math.PI * s) + (6 + 8 * Math.sin(Math.PI * s)) * w };
};

it('grows the lower lashes from the rim of the lid, leaving the lid margin above them bare', () => {
  const { at } = draw(['lowerLashes'], face(), {}, 768);
  for (const s of [0.2, 0.5, 0.7]) {
    const root = lashLine(s);
    expect(at('lowerLashes', root.x, lowerLid(root.x) + 1), String(s)).toBeLessThan(0.1);
    const hairs = [-2, -1, 0, 1, 2].flatMap((dx) => [1, 2, 3, 4].map((dy) => at('lowerLashes', root.x + dx, root.y + dy)));
    expect(Math.max(...hairs), String(s)).toBeGreaterThan(0.6);
  }
});

it('sets the lower lashes in an even row along the lower lash line', () => {
  // Fine enough a mask to tell the separate hairs apart.
  const { at } = draw(['lowerLashes'], face(), {}, 768);
  // Cross the hairs just under their roots, noting where each one is crossed.
  for (const below of [1.5, 2]) {
    let inside = false;
    let start = lashLine(0);
    const centres: { x: number; y: number }[] = [];
    for (let s = 0; s <= 0.75; s += 0.002) {
      const spot = lashLine(s);
      const value = at('lowerLashes', spot.x, spot.y + below);
      if (!inside && value > 0.6) {
        inside = true;
        start = spot;
      } else if (inside && value < 0.3) {
        inside = false;
        centres.push({ x: (start.x + spot.x) / 2, y: (start.y + spot.y) / 2 });
      }
    }
    const gaps = centres.slice(1).map((centre, i) => Math.hypot(centre.x - centres[i].x, centre.y - centres[i].y));
    expect(centres.length).toBeGreaterThanOrEqual(17);
    expect(Math.max(...gaps)).toBeLessThan(Math.min(...gaps) * 1.6);
  }
});

it('draws only the line along the roots of the lower lashes when they have no length', () => {
  const { at } = draw(['lowerLashes'], face(), { lowerLashLength: 0 }, 768);
  for (const s of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]) {
    const root = lashLine(s);
    // The most there is within 2 px either side of the root, `from` to `to` px below it.
    const below = (from: number, to: number) => Math.max(...[-2, -1, 0, 1, 2].flatMap((dx) =>
      Array.from({ length: to - from + 1 }, (_, d) => at('lowerLashes', root.x + dx, root.y + from + d))));
    expect(below(0, 2), String(s)).toBeGreaterThan(0.4);
    expect(below(4, 10), String(s)).toBeLessThan(0.05);
  }
});

// The same face with its whole outline on an oval round (300, 330), 400 px across and 540 px tall, and mouth corners.
function outlined() {
  const points = face();
  const kept = [REGIONS.forehead, REGIONS.chin, REGIONS.rightEdge, REGIONS.leftEdge];
  REGIONS.oval.forEach((index, k) => {
    if (kept.includes(index)) return;
    const angle = -Math.PI / 2 + 2 * Math.PI * k / REGIONS.oval.length;
    points[index * 3] = 300 + 200 * Math.cos(angle);
    points[index * 3 + 1] = 330 + 270 * Math.sin(angle);
  });
  points[REGIONS.mouthRight * 3] = 255;
  points[REGIONS.mouthRight * 3 + 1] = 450;
  points[REGIONS.mouthLeft * 3] = 345;
  points[REGIONS.mouthLeft * 3 + 1] = 450;
  return points;
}

it('lays contour on the edge of the face and fades it inward, rather than floating in the cheek', () => {
  const { at } = draw(['contour'], outlined());
  // Where the cheek hollows, the face's edge is at x = 100.
  expect(at('contour', 102, 330)).toBeGreaterThan(0.5);
  expect(at('contour', 160, 330)).toBeLessThan(at('contour', 102, 330) / 3);
  expect(at('contour', 90, 330)).toBeLessThan(0.02);
  // Not a patch beside the nose.
  expect(at('contour', 235, 365)).toBeLessThan(0.1);
});

// The spot `share` of the way out from the middle of the outlined face toward its edge, `degrees` round from the right.
const onOutline = (degrees: number, share: number) => {
  const angle = degrees * Math.PI / 180;
  return [300 + 200 * share * Math.cos(angle), 330 + 270 * share * Math.sin(angle)] as const;
};

it('runs the contour all along the jaw to the chin, hugging its edge', () => {
  const { at } = draw(['contour'], outlined());
  // At the corner of the jaw, partway to the chin and beside the point of the chin.
  for (const degrees of [135, 115, 100]) {
    const edge = at('contour', ...onOutline(degrees, 0.98));
    expect(edge).toBeGreaterThan(0.2);
    expect(at('contour', ...onOutline(degrees, 0.9))).toBeLessThan(edge / 2);
    expect(at('contour', ...onOutline(degrees, 1.06))).toBeLessThan(0.02);
  }
});

it('follows the edge of the jaw down onto its underside when the head is tipped back', () => {
  const tipped = outlined();
  // The chin 540 px nearer the camera than the top of the forehead: the head tipped back 45 degrees.
  tipped[REGIONS.chin * 3 + 2] = -540;
  const flat = draw(['contour'], outlined());
  const back = draw(['contour'], tipped);
  const [x, y] = onOutline(135, 1);
  // Facing the camera the shade stops at the jaw; tipped back it reaches the underside of the jaw that comes into view.
  expect(flat.at('contour', x, y + 30)).toBeLessThan(0.02);
  expect(back.at('contour', x, y + 30)).toBeGreaterThan(0.4);
  expect(back.at('contour', x, y - 20)).toBeLessThan(back.at('contour', x, y + 30) / 2);
});

// The outlined face tipped back `degrees`: shorter in the picture, and with its chin nearer the camera than its forehead
// unless `depth` is false.
function tippedBack(degrees: number, depth = true) {
  const angle = degrees * Math.PI / 180;
  const points = outlined();
  for (let i = 0; i < 478; i++) points[i * 3 + 1] = 330 + (points[i * 3 + 1] - 330) * Math.cos(angle);
  if (depth) points[REGIONS.chin * 3 + 2] = -540 * Math.sin(angle);
  return points;
}

it('makes room below the chin for the underside of the jaw when tipping back foreshortens the face', () => {
  const { at } = draw(['contour'], tippedBack(60));
  // The chin is now at y = 465 and the jaw's edge shows 40 px below it. The shade reaches down to that edge and fades
  // out inside the cell rather than being cut off at its edge.
  expect(at('contour', 300, 500)).toBeGreaterThan(0.15);
  expect(at('contour', 260, 500)).toBeGreaterThan(0.2);
  expect(at('contour', 300, 530)).toBeLessThan(0.01);
  // Tipped back only a little, a face keeps the cell it would have facing the camera.
  expect(cellAround(tippedBack(25))).toEqual(cellAround(tippedBack(25, false)));
});

it('draws the part of a shape inside the cell just as it is when the shape runs past the edge of the cell', () => {
  const points = outlined();
  // Cells 1024 px square at 8 px a mask pixel, with a face width so small that the skin isn't blurred: one round the
  // whole face, and others moved whole mask pixels from it so that each edge of the cell cuts across the face.
  const skin = (dx: number, dy: number) => {
    const masks = new FaceMasks(128);
    const cell = { cx: 300 + 8 * dx, cy: 330 + 8 * dy, roll: 0, width: 1024, height: 1024, faceWidth: 4 };
    expect(masks.build(points, cell, ['skin'], shape)).toBe(true);
    return masks.plane('skin');
  };
  const whole = skin(0, 0);
  for (const [dx, dy] of [[52, 48], [-52, -48]]) {
    const cut = skin(dx, dy);
    let worst = 0;
    for (let row = Math.max(0, -dy); row < Math.min(128, 128 - dy); row++) {
      for (let column = Math.max(0, -dx); column < Math.min(128, 128 - dx); column++) {
        worst = Math.max(worst, Math.abs(cut[row * 128 + column] - whole[(row + dy) * 128 + column + dx]));
      }
    }
    expect(worst, `${dx}, ${dy}`).toBeLessThan(1e-4);
  }
});

// The outlined face with a nose down the middle from between the brows (y = 200) to its tip (y = 358), its bridge 15 px
// either side of the middle.
function nosed() {
  const points = outlined();
  const set = (index: number, x: number, y: number) => {
    points[index * 3] = x;
    points[index * 3 + 1] = y;
  };
  const heights = [200, 250, 275, 300, 320, 335, 348, 358];
  REGIONS.noseRidge.forEach((index, k) => set(index, 300, heights[k]));
  REGIONS.noseSideRight.forEach((index, k) => set(index, 285, heights[k + 1]));
  REGIONS.noseSideLeft.forEach((index, k) => set(index, 315, heights[k + 1]));
  return points;
}

it('shades each side of the nose bridge and lights its middle and its tip, as it is done by hand', () => {
  const { at } = draw(['contour', 'highlight'], nosed());
  for (const y of [275, 300]) {
    // Shade just outside the bridge, fading out over the cheek and leaving the middle of the nose bare.
    const side = at('contour', 282, y);
    expect(side).toBeGreaterThan(0.5);
    expect(at('contour', 270, y)).toBeLessThan(side * 0.6);
    expect(at('contour', 300, y)).toBeLessThan(side / 4);
    // A narrow line of light down the middle that doesn't spread onto the shaded side.
    expect(at('highlight', 300, y)).toBeGreaterThan(0.6);
    expect(at('highlight', 282, y)).toBeLessThan(0.15);
  }
  // The line stops short of the tip, which has a dot of its own; the shade fades out there.
  const tip = at('highlight', 300, 351);
  expect(tip).toBeGreaterThan(0.6);
  expect(at('highlight', 300, 330)).toBeLessThan(Math.min(tip, at('highlight', 300, 275)) / 2);
  expect(at('contour', 282, 351)).toBeLessThan(0.2);
});

it('keeps a closed eye shut and draws no waterline or long lower lashes on it', () => {
  const open = draw(['waterline', 'lowerLashes']);
  const shut = draw(['waterline', 'lowerLashes'], face(0));
  expect(shut.at('waterline', 215, 252)).toBe(0);
  const reach = (at: typeof open.at) => Math.max(...[...Array(40).keys()].map((x) =>
    [...Array(30).keys()].filter((d) => at('lowerLashes', 190 + x, 252 + d) > 0.3).length));
  expect(reach(shut.at)).toBeLessThan(reach(open.at));
});

it('fades a turned-away eye', () => {
  const points = face();
  const cell = cellAround(points)!;
  const masks = new FaceMasks(256);
  masks.build(points, cell, ['liner'], shape, [1, 0]);
  const spot = align(cell, 380, 231);
  const right = align(cell, 220, 231);
  const value = (p: { x: number; y: number }) =>
    masks.plane('liner')[Math.floor((p.y / cell.height + 0.5) * 256) * 256 + Math.floor((p.x / cell.width + 0.5) * 256)];
  expect(value(spot)).toBe(0);
  expect(value(right)).toBeGreaterThan(0);
});

it('fades the tint beside a brow with its eye when that eye is turned away', () => {
  const front = draw(['browSide'], outlined());
  const turned = draw(['browSide'], outlined(), {}, 256, [1, 0.25]);
  // Just past the tail of each brow: the person's right one at x = 142 and their left at 438.
  for (const x of [142, 438]) expect(front.at('browSide', x, 210), String(x)).toBeGreaterThan(0.3);
  expect(turned.at('browSide', 142, 210)).toBe(front.at('browSide', 142, 210));
  expect(turned.at('browSide', 438, 210)).toBeCloseTo(0.25 * front.at('browSide', 438, 210), 3);
});

// The face with lips between corners at (250, 450) and (350, 450), the upper one 16 px thick in the middle and the lower
// one 20 px, parted by `gap` px in the middle.
function mouthed(gap = 0) {
  const points = face();
  const set = (index: number, x: number, y: number) => {
    points[index * 3] = x;
    points[index * 3 + 1] = y;
  };
  // Both rings run from the person's right corner along the upper lip to the left one and back along the lower lip.
  for (let k = 0; k < 20; k++) {
    const upper = k <= 10;
    const bulge = Math.sin(Math.PI * (upper ? k : k - 10) / 10);
    const seam = 450 + (upper ? -1 : 1) * bulge * gap / 2;
    const x = upper ? 250 + 10 * k : 350 - 10 * (k - 10);
    set(REGIONS.lipsInner[k], x, seam);
    set(REGIONS.lipsOuter[k], x, seam + (upper ? -16 : 20) * bulge);
  }
  return points;
}

it('keeps the band that makes the lips fuller in proportion to the lips however far the mouth opens', () => {
  // The band's area in square pixels.
  const area = (gap: number) => {
    const { at } = draw(['lipFull'], mouthed(gap), {}, 512);
    let sum = 0;
    for (let x = 230; x <= 370; x++) for (let y = 390; y <= 510; y++) sum += at('lipFull', x, y);
    return sum;
  };
  // Parting the lips lengthens their edge a little, but growing the edge about the mouth's middle would also widen the
  // band above and below by a share of the gap, nearly doubling it here.
  expect(area(30)).toBeLessThan(area(0) * 1.2);
});

it('moves the lip liner out with the fullness to outline the wider colour', () => {
  // In the middle the upper lip's edge is at y = 434 and the lower's at 470. Full lips reach 35% of each lip's thickness
  // further out, to 428.4 and 477.
  const bare = draw(['lipLine'], mouthed(), {}, 768);
  const full = draw(['lipLine'], mouthed(), { lipFullness: 1 }, 768);
  for (const [edge, fuller] of [[434, 428.4], [470, 477]]) {
    expect(bare.at('lipLine', 300, edge), String(edge)).toBeGreaterThan(0.5);
    expect(bare.at('lipLine', 300, fuller), String(edge)).toBeLessThan(0.05);
    expect(full.at('lipLine', 300, fuller), String(edge)).toBeGreaterThan(0.5);
    expect(full.at('lipLine', 300, edge), String(edge)).toBeLessThan(0.05);
  }
});
