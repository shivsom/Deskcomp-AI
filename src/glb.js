// Lets an ordinary .glb stand in for a VRM. With a human skeleton it gets every
// pose and motion. Without one it is a statue, which can only sway, lean, turn
// its head and hop.

import * as THREE from 'three';
import { VRMHumanoid } from '@pixiv/three-vrm';

const TALL = 1.62;

/** Bone names from Mixamo, VRoid, Unreal, Blender and character creators. */
const PARTS = {
  hips: /^(hips?|pelvis)$/,
  spine: /^(spine|spine0?1|abdomen|waist)$/,
  chest: /^(chest|spine0?[12]|spine0?3|upperchest|torso)$/,
  neck: /^neck(0?1)?$/,
  head: /^head$/,
  Shoulder: /^(shoulder|clavicle|collar)$/,
  UpperArm: /^(arm|upperarm|uparm|shoulderupper)$/,
  LowerArm: /^(forearm|lowerarm|loarm|elbow)$/,
  Hand: /^(hand|wrist)$/,
  UpperLeg: /^(upleg|upperleg|thigh|leg0?1)$/,
  LowerLeg: /^(leg|lowerleg|calf|shin|knee|loleg)$/,
  Foot: /^(foot|ankle)$/,
};
const FINGERS = { index: 'Index', middle: 'Middle', mid: 'Middle', ring: 'Ring', pinky: 'Little', little: 'Little' };
const JOINTS = ['Proximal', 'Intermediate', 'Distal'];
const NEEDED = ['hips', 'spine', 'head', ...['left', 'right'].flatMap((side) => ['UpperArm', 'LowerArm', 'Hand', 'UpperLeg', 'LowerLeg', 'Foot'].map((part) => side + part))];

/** Splits a bone name into its side and its plain part: "mixamorig:LeftForeArm" is left, forearm. */
export function readBone(name) {
  let part = name.replace(/^.*[:|]/, '').replace(/^mixamorig\d*/i, '').replace(/^(j_bip_|cc_base_|bip0?0?1?[ _]|def[-_.]|b_|bn_)/i, '');
  let side = '';
  const take = (pattern, which) => {
    if (side || !pattern.test(part)) return;
    side = which;
    part = part.replace(pattern, '');
  };
  take(/left/i, 'left');
  take(/right/i, 'right');
  take(/(^|[ _.\-])l(?=$|[ _.\-])/i, 'left');
  take(/(^|[ _.\-])r(?=$|[ _.\-])/i, 'right');
  part = part.replace(/^c_/i, '').replace(/[ _.\-]/g, '').toLowerCase();
  return { side, part };
}

export function findSkeleton(root) {
  const bones = {};
  const spine = [];
  root.traverse((node) => {
    const { side, part } = readBone(node.name);
    const finger = part.match(/^(?:hand)?(index|middle|mid|ring|pinky|little)(?:finger)?0?([1-3])$/);
    if (finger && side) {
      bones[`${side}${FINGERS[finger[1]]}${JOINTS[finger[2] - 1]}`] ??= node;
      return;
    }
    if (!side && /^(spine|chest|upperchest|abdomen|waist|torso)\d*$/.test(part)) return void spine.push(node);
    for (const [name, pattern] of Object.entries(PARTS)) {
      const paired = /^[A-Z]/.test(name);
      if (paired === Boolean(side) && pattern.test(part)) bones[side + name] ??= node;
    }
  });
  // Skeletons number their spines differently, so go by order from the hips.
  [bones.spine] = spine;
  if (spine.length > 1) bones.chest = spine[1];
  if (spine.length > 2) bones.upperChest = spine[2];
  for (const name of Object.keys(bones)) if (!bones[name]) delete bones[name];
  return NEEDED.every((name) => bones[name]) ? bones : null;
}

const at = (node) => node.getWorldPosition(new THREE.Vector3());

/** Turns a joint so that the limb below it points along a direction. */
function point(joint, tip, direction) {
  const now = at(tip).sub(at(joint)).normalize();
  const turn = new THREE.Quaternion().setFromUnitVectors(now, direction);
  const parent = joint.parent.getWorldQuaternion(new THREE.Quaternion());
  const world = turn.multiply(joint.getWorldQuaternion(new THREE.Quaternion()));
  joint.quaternion.copy(parent.invert().multiply(world));
  joint.updateMatrixWorld(true);
}

/** @returns an object with the parts of a VRM that the avatar uses */
export function adopt(model) {
  const scene = new THREE.Group();
  scene.add(model);
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const size = box.getSize(new THREE.Vector3());
  const scale = TALL / size.y;
  model.scale.multiplyScalar(scale);
  model.position.sub(new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2)).multiplyScalar(scale);
  scene.updateMatrixWorld(true);

  const bones = findSkeleton(model);
  if (!bones) return { scene, meta: { metaVersion: '1' }, statue: new Statue(model), update() {} };

  // Some exporters leave the model with its back to us.
  if (at(bones.leftUpperArm).x < at(bones.rightUpperArm).x) {
    model.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI));
    scene.updateMatrixWorld(true);
  }
  // Motions expect a T pose; many models rest with their arms lowered.
  for (const [side, x] of [['left', 1], ['right', -1]]) {
    const out = new THREE.Vector3(x, 0, 0);
    point(bones[`${side}UpperArm`], bones[`${side}LowerArm`], out);
    point(bones[`${side}LowerArm`], bones[`${side}Hand`], out);
  }
  const humanoid = new VRMHumanoid(Object.fromEntries(Object.entries(bones).map(([name, node]) => [name, { node }])));
  scene.add(humanoid.normalizedHumanBonesRoot);
  return { scene, humanoid, meta: { metaVersion: '1' }, update: () => humanoid.update() };
}

const BEND = `
uniform vec4 uBody; // twist, lean sideways, lean forward, breath
uniform vec3 uHead; // turn, tilt, nod
uniform vec2 uSpan; // lowest point, height
mat3 turnY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }
mat3 turnZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }
mat3 turnX(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); }
mat3 headTurn(float h) { float w = smoothstep(.83, .9, h); return turnY(uHead.x * w) * turnZ(uHead.y * w) * turnX(uHead.z * w); }
mat3 bodyTurn(float h) { return turnZ(uBody.y * h) * turnX(uBody.z * h) * turnY(uBody.x * h); }
`;

class Statue {
  constructor(model) {
    this.body = { value: new THREE.Vector4() };
    this.head = { value: new THREE.Vector3() };
    model.traverse((mesh) => {
      if (!mesh.isMesh) return;
      mesh.geometry.computeBoundingBox();
      const { min, max } = mesh.geometry.boundingBox;
      const span = { value: new THREE.Vector2(min.y, max.y - min.y) };
      for (const material of [mesh.material].flat()) {
        material.onBeforeCompile = (shader) => {
          Object.assign(shader.uniforms, { uBody: this.body, uHead: this.head, uSpan: span });
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${BEND}`)
            .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nfloat h = (position.y - uSpan.x) / uSpan.y;\nmat3 bend = bodyTurn(h) * headTurn(h);\nobjectNormal = bend * objectNormal;')
            .replace('#include <begin_vertex>', `vec3 transformed = position;
              vec3 neck = vec3(0., uSpan.x + uSpan.y * .85, 0.);
              transformed.z *= 1. + uBody.w * exp(-pow((h - .72) * 9., 2.));
              transformed = neck + headTurn(h) * (transformed - neck);
              vec3 foot = vec3(0., uSpan.x, 0.);
              transformed = foot + bodyTurn(h) * (transformed - foot);`);
        };
        material.needsUpdate = true;
      }
    });
  }

  /** @param {{time, gaze: {x, y}, mouth, move, t}} now what the avatar is doing */
  update({ time, gaze, mouth, move, t }, dt) {
    const goal = { twist: gaze.x * 0.12, side: Math.sin(time * 0.8) * 0.025, forward: 0, turn: gaze.x * 0.3, tilt: Math.sin(time * 0.6) * 0.03, nod: -gaze.y * 0.12 + Math.sin(time * 6) * mouth * 0.05 };
    if (move === 'held') goal.side = Math.sin(time * 5) * 0.16;
    else if (move === 'spin') goal.spin = Math.min(1, t / 1.6) * Math.PI * 2;
    else if (move === 'crossed') Object.assign(goal, { twist: 0.5, turn: 0.35, tilt: 0 });
    else if (move === 'startle' || move === 'stretch') Object.assign(goal, { forward: -0.12, nod: -0.1 });
    else if (move === 'giggle') Object.assign(goal, { forward: 0.1 + Math.sin(t * 24) * 0.015, nod: 0.14 });
    else if (move === 'greet') Object.assign(goal, { forward: 0.22, nod: 0.18 });
    else if (move === 'petted' || move === 'shy') Object.assign(goal, { tilt: 0.2 + Math.sin(t * 4) * 0.05, twist: Math.sin(t * 3) * 0.15, nod: 0.1 });
    else if (move) Object.assign(goal, { twist: Math.sin(t * 2.2) * 0.45, side: Math.sin(t * 2.2) * 0.08, tilt: -0.12 });
    const ease = (from, to) => from + ((to ?? 0) - from) * (1 - Math.exp(-9 * dt));
    const { value: body } = this.body;
    const { value: head } = this.head;
    body.set(ease(body.x, goal.twist), ease(body.y, goal.side), ease(body.z, goal.forward), Math.sin(time * 1.7) * 0.02);
    head.set(ease(head.x, goal.turn), ease(head.y, goal.tilt), ease(head.z, goal.nod));
    return goal.spin ?? 0;
  }
}
