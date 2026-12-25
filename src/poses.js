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
  // While he drags her around.
  held: {
    hold: Infinity,
    bones: both({ UpperArm: [0, -12, 14], LowerArm: [0, -10, 62] }),
    live: (t) => ({ spine: [0, 0, wave(t, 0.9, 5)], leftUpperLeg: [wave(t, 1.1, 14) - 8, 0, 4], rightUpperLeg: [-wave(t, 1.1, 14) - 8, 0, -4], leftLowerLeg: [22, 0, 0], rightLowerLeg: [22, 0, 0] }),
  },
};

/** What she does by herself, and how often each comes up. */
export const IDLE = ['hips', 'hips', 'crossed', 'think', 'hair', 'hair', 'stretch', 'shy', 'wave', 'pose', 'peace', 'show'];
