// Her own poses, as joint angles in degrees on the VRM skeleton. They are laid
// over the breathing idle motion, so she never freezes. Arms start straight out
// to the sides, she faces +Z, and her left is +X.

const wave = (t, speed, size) => Math.sin(t * speed * Math.PI * 2) * size;
const DOWN = 72;

/** Arms and torso for both sides, written once. A "right" entry mirrors "left". */
const both = (bones) => Object.fromEntries(Object.entries(bones).flatMap(([name, [x, y, z]]) => [[`left${name}`, [x, y, z]], [`right${name}`, [x, -y, -z]]]));

const curl = (side, amount) => {
  const turn = (side === 'left' ? -1 : 1) * amount;
  return Object.fromEntries(['Index', 'Middle', 'Ring', 'Little'].flatMap((finger) => ['Proximal', 'Intermediate'].map((part) => [`${side}${finger}${part}`, [0, 0, turn]])));
};

/**
 * hold: seconds. bones: fixed angles. live(t): angles that move.
 * lift(t): height of her hips in metres. eyes: 1 closes them.
 */
export const POSES = {
  hips: {
    hold: 6,
    bones: { ...both({ UpperArm: [0, 12, -48], LowerArm: [0, 25, -98] }), ...curl('left', 35), ...curl('right', 35), spine: [0, 0, 3], head: [0, 0, -7] },
  },
  crossed: {
    hold: 5,
    bones: { leftUpperArm: [0, -32, -62], leftLowerArm: [0, -108, 12], rightUpperArm: [0, 38, 60], rightLowerArm: [0, 104, -2], head: [-4, 14, 4], ...curl('left', 20), ...curl('right', 20) },
  },
  think: {
    hold: 6,
    bones: { rightUpperArm: [0, 30, 68], rightLowerArm: [0, 154, -1], ...curl('right', 55), leftUpperArm: [0, -30, -66], leftLowerArm: [0, -92, 8], head: [4, -10, -6] },
  },
  giggle: {
    hold: 3,
    bones: { rightUpperArm: [0, 34, 62], rightLowerArm: [0, 148, -8], ...curl('right', 25), leftUpperArm: [0, -10, -DOWN], head: [8, 0, 8] },
    live: (t) => ({ chest: [wave(t, 4, 1.6), 0, 0] }),
    eyes: 1,
  },
  shy: {
    hold: 5,
    bones: { ...both({ UpperArm: [0, -28, -70], LowerArm: [0, -48, -6] }), head: [10, -14, 9] },
    live: (t) => ({ spine: [0, wave(t, 0.5, 9), 0] }),
  },
  petted: {
    hold: 3.5,
    bones: { ...both({ UpperArm: [0, -24, -68], LowerArm: [0, -100, 38] }), ...curl('left', 50), ...curl('right', 50) },
    live: (t) => ({ head: [9, 0, 7 + wave(t, 0.8, 5)] }),
    eyes: 1,
  },
  startle: {
    hold: 1.6,
    bones: { ...both({ UpperArm: [0, -20, -40], LowerArm: [0, -70, 75] }), spine: [-7, 0, 0], head: [-6, 0, 5] },
    lift: (t) => (t < 0.3 ? Math.sin((t / 0.3) * Math.PI) * 0.05 : 0),
  },
  wave: {
    hold: 3.2,
    bones: { rightUpperArm: [0, 15, 8], leftUpperArm: [0, 0, -DOWN], head: [0, 0, -8] },
    live: (t) => ({ rightLowerArm: [0, 20, -78 + wave(t, 1.6, 20)] }),
  },
  heart: {
    hold: 4,
    bones: { ...both({ UpperArm: [0, -8, 42], LowerArm: [0, -8, 96], Hand: [0, 0, 28] }), head: [0, 0, 6] },
    live: (t) => ({ spine: [0, 0, wave(t, 0.6, 4)] }),
  },
  stretch: {
    hold: 4,
    bones: { ...both({ UpperArm: [0, 14, 44], LowerArm: [0, 30, 122] }), spine: [-6, 0, 0], chest: [-5, 0, 0], head: [-10, 0, 0] },
    live: (t) => ({ spine: [-6, 0, wave(t, 0.35, 6)] }),
    eyes: 1,
  },
  hair: {
    hold: 4.5,
    bones: { rightUpperArm: [0, 10, -38], rightLowerArm: [0, 40, -118], leftUpperArm: [0, 12, -48], leftLowerArm: [0, 25, -98], ...curl('left', 35), head: [0, -8, -9], spine: [0, 0, -4] },
  },
  hop: {
    hold: 1.4,
    bones: both({ UpperArm: [0, -10, -46], LowerArm: [0, -30, 70] }),
    lift: (t) => Math.abs(Math.sin(t * 7)) * 0.09 * Math.max(0, 1 - t),
  },
  // A hand behind her ear, for as long as she listens.
  listen: {
    hold: Infinity,
    bones: { rightUpperArm: [0, 20, 25], rightLowerArm: [0, 140, -40], ...curl('right', 12), leftUpperArm: [0, 12, -48], leftLowerArm: [0, 25, -98], ...curl('left', 35), spine: [5, 0, 0] },
    live: (t) => ({ head: [4, 6, 9 + wave(t, 0.3, 2)] }),
  },
  // While he drags her around.
  held: {
    hold: Infinity,
    bones: both({ UpperArm: [0, -12, 14], LowerArm: [0, -10, 62] }),
    live: (t) => ({ spine: [0, 0, wave(t, 0.9, 5)], leftUpperLeg: [wave(t, 1.1, 14) - 8, 0, 4], rightUpperLeg: [-wave(t, 1.1, 14) - 8, 0, -4], leftLowerLeg: [22, 0, 0], rightLowerLeg: [22, 0, 0] }),
  },
};

/** What she does by herself, and how often each comes up. */
export const IDLE = ['hips', 'hips', 'crossed', 'think', 'hair', 'hair', 'stretch', 'shy', 'wave', 'pose', 'peace', 'show'];

/**
 * Ways to sit. below: metres shown under her hips. edge: metres from her hips
 * down to what she sits on. Only the legs are fixed, so she can still pose with her arms.
 */
export const SEATS = {
  // On the top edge of a window, legs hanging and swinging.
  sit: {
    below: 0.74,
    edge: 0.2,
    bones: { ...both({ UpperArm: [0, -34, -62], LowerArm: [0, -42, -2] }), hips: [0, 38, 0], spine: [0, -16, 0], neck: [0, -12, 0], leftUpperLeg: [-80, 0, -5], rightUpperLeg: [-86, 0, 7] },
    live: (t) => ({ leftLowerLeg: [76 + wave(t, 0.3, 4), 0, 0], rightLowerLeg: [70 - wave(t, 0.45, 9), 0, 0] }),
  },
  // On the taskbar, legs folded under her.
  kneel: {
    below: 0.17,
    edge: 0.12,
    bones: { ...both({ UpperArm: [0, -26, -66], LowerArm: [0, -44, -4] }), leftUpperLeg: [-84, 0, 4], rightUpperLeg: [-84, 0, -4], leftLowerLeg: [150, 0, 0], rightLowerLeg: [150, 0, 0], leftFoot: [25, 0, 0], rightFoot: [25, 0, 0] },
  },
};

const beat = (b, size, every = 1) => Math.sin((b / every) * Math.PI * 2) * size;

/** Dances by the feel of the music. `b` counts beats. */
export const DANCES = {
  soft: {
    bones: both({ UpperArm: [0, -26, -68], LowerArm: [0, -50, -4] }),
    live: (b) => ({ spine: [0, beat(b, 5, 8), beat(b, 4, 4)], head: [4, 0, beat(b, 8, 4)] }),
    eyes: 0.8,
  },
  groove: {
    live: (b) => ({
      hips: [0, beat(b, 9, 2), beat(b, 3, 2)], spine: [0, -beat(b, 8, 2), -beat(b, 5, 2)], head: [beat(b, 5), 0, beat(b, 6, 2)],
      leftUpperArm: [0, -18, -58 + beat(b, 10, 2)], rightUpperArm: [0, 18, 58 + beat(b, 10, 2)],
      leftLowerArm: [0, -78 + beat(b, 14), 18], rightLowerArm: [0, 78 + beat(b, 14), -18],
    }),
  },
  lively: {
    live: (b) => ({
      spine: [0, beat(b, 10, 2), beat(b, 6, 2)], head: [beat(b, 6), 0, -beat(b, 8, 2)],
      leftUpperArm: [0, -14, -26 + beat(b, 14)], rightUpperArm: [0, 14, 26 + beat(b, 14)],
      leftLowerArm: [0, -20, 100 + beat(b, 16)], rightLowerArm: [0, 20, -100 + beat(b, 16)],
    }),
    lift: (b) => Math.abs(Math.sin(b * Math.PI)) * 0.035,
  },
  heavy: {
    bones: { ...curl('left', 70), ...curl('right', 70) },
    live: (b) => ({
      spine: [6 + beat(b, 7), 0, 0], chest: [4 + beat(b, 5), 0, 0], head: [10 + beat(b, 20), 0, 0],
      leftUpperArm: [0, -34, -52], rightUpperArm: [0, 34, 52], leftLowerArm: [0, -92 + beat(b, 10), 24], rightLowerArm: [0, 92 + beat(b, 10), -24],
    }),
  },
};
