import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';

// Motion clips. Everything except `idle` plays once and falls back to idle.
const CLIPS = {
  idle: 'avatar/idle_loop.vrma',
  show: 'avatar/VRMA_01.vrma',
  greet: 'avatar/VRMA_02.vrma',
  peace: 'avatar/VRMA_03.vrma',
  spin: 'avatar/VRMA_05.vrma',
  pose: 'avatar/VRMA_06.vrma',
};

// What a face looks like, as VRM expression weights.
const FACES = {
  neutral: { relaxed: 0.15 },
  happy: { happy: 0.75 },
  loving: { relaxed: 0.7, happy: 0.25 },
  smug: { relaxed: 0.45, happy: 0.1, angry: 0.12 },
  surprised: { surprised: 0.7 },
  sad: { sad: 0.6 },
  annoyed: { angry: 0.45 },
  thinking: { relaxed: 0.1, sad: 0.08 },
};

const lerp = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));

/** Loads a VRM, plays its motions and draws it at a capped frame rate. */
export class Avatar {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(22, 1, 0.1, 20);
    const key = new THREE.DirectionalLight(0xfff4ee, 2.3);
    key.position.set(0.6, 1.4, 2);
    this.scene.add(key, new THREE.AmbientLight(0xe8e0ff, 0.9));

    this.gaze = new THREE.Object3D();
    this.gaze.position.set(0, 1.4, 3);
    this.scene.add(this.gaze);

    this.face = 'neutral';
    this.weights = {};
    this.mouth = 0;
    this.mouthLevel = () => 0;
    this.hips = new THREE.Vector3();
    this.pointer = { x: 0, y: 0 };
    this.blink = { wait: 2, t: -1 };
    this.fps = 30;
    this.motion = 1;
    this.time = 0;
    this.last = 0;
    this.clips = new Map();
    this.loader = new GLTFLoader();
    this.loader.register((parser) => new VRMLoaderPlugin(parser));
    this.loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  }

  async load(url) {
    const gltf = await this.loader.loadAsync(url);
    const vrm = gltf.userData.vrm;
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    VRMUtils.rotateVRM0(vrm);
    vrm.scene.traverse((node) => {
      node.frustumCulled = false;
    });
    if (this.vrm) {
      this.scene.remove(this.vrm.scene);
      VRMUtils.deepDispose(this.vrm.scene);
    }
    this.vrm = vrm;
    this.clips.clear();
    this.action = null;
    this.pose = null;
    this.scene.add(vrm.scene);
    if (vrm.lookAt) vrm.lookAt.target = this.gaze;
    this.joints = [...(vrm.springBoneManager?.joints ?? [])].map((joint) => ({
      joint,
      stiffness: joint.settings.stiffness,
      drag: joint.settings.dragForce,
      gravity: joint.settings.gravityPower,
      soft: /bust/i.test(joint.bone.name),
      skirt: /skirt/i.test(joint.bone.name),
    }));
    this.setMotion(this.motion);
    this.mixer = new THREE.AnimationMixer(vrm.scene);
    this.mixer.addEventListener('finished', () => this.play('idle'));
    await this.play('idle');
    this.mixer.update(0);
    vrm.springBoneManager?.reset();
    this.frame();
  }

  /**
   * How loosely hair, clothes and body follow her movement: 0 is stiff,
   * 1 is natural, 2 is very bouncy.
   */
  setMotion(amount) {
    this.motion = amount;
    for (const { joint, stiffness, drag, gravity, soft, skirt } of this.joints ?? []) {
      // A skirt that is loosened flies up when she jumps.
      const loose = skirt ? Math.min(amount, 0.7) : soft ? amount * 1.5 : amount;
      joint.settings.stiffness = stiffness / Math.max(0.35, loose);
      joint.settings.dragForce = Math.min(0.9, soft ? 0.32 / Math.max(0.6, loose) : skirt ? Math.max(drag, 0.6) : drag);
      joint.settings.gravityPower = gravity;
    }
  }

  async play(name, fade = 0.5) {
    const url = CLIPS[name];
    if (!url || !this.vrm) return;
    if (!this.clips.has(name)) {
      const gltf = await this.loader.loadAsync(url);
      const [animation] = gltf.userData.vrmAnimations ?? [];
      if (!animation) return;
      const clip = createVRMAnimationClip(animation, this.vrm);
      // The gaze and face are driven live, so the clip only moves the body.
      clip.tracks = clip.tracks.filter((track) => track.name.endsWith('.quaternion') || track.name.endsWith('.position'));
      this.clips.set(name, clip);
    }
    const action = this.mixer.clipAction(this.clips.get(name));
    if (action === this.action && name === 'idle') return;
    action.reset();
    action.setLoop(name === 'idle' ? THREE.LoopRepeat : THREE.LoopOnce);
    action.clampWhenFinished = true;
    action.play();
    if (this.action && this.action !== action) action.crossFadeFrom(this.action, fade, false);
    this.action = action;
    this.clipName = name;
  }

  setFace(name) {
    this.face = FACES[name] ? name : 'neutral';
  }

  /** Fits the whole figure, or the upper body, into the window. */
  frame(shot = this.shot ?? 'full') {
    this.shot = shot;
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const head = this.vrm?.humanoid.getNormalizedBoneNode('head')?.getWorldPosition(new THREE.Vector3()).y ?? 1.4;
    const top = head + 0.3;
    const bottom = shot === 'full' ? -0.06 : head - 0.62;
    const tall = (top - bottom) / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.camera.position.set(this.camera.position.x, (top + bottom) / 2, tall);
    this.camera.updateProjectionMatrix();
  }

  update(dt) {
    const { vrm } = this;
    if (!vrm) return;
    this.time += dt;
    const head = vrm.humanoid.getNormalizedBoneNode('head');
    const neck = vrm.humanoid.getNormalizedBoneNode('neck');
    // The mixer skips bones whose clip value has not changed, so last frame's
    // head turn has to be undone first or it would pile up.
    if (this.pose) {
      head.quaternion.copy(this.pose.head);
      neck.quaternion.copy(this.pose.neck);
    }
    this.mixer.update(dt);
    this.pose = { head: head.quaternion.clone(), neck: neck.quaternion.clone() };

    const px = THREE.MathUtils.clamp(this.pointer.x, -1, 1);
    const py = THREE.MathUtils.clamp(this.pointer.y, -1, 1);
    this.gaze.position.x = lerp(this.gaze.position.x, px * 1.6, 5, dt);
    this.gaze.position.y = lerp(this.gaze.position.y, 1.4 + py * 0.8, 5, dt);
    if (this.clipName === 'idle') {
      const yaw = (this.gaze.position.x / 1.6) * 0.3;
      const pitch = -((this.gaze.position.y - 1.4) / 0.8) * 0.16;
      const talk = this.mouth * 0.05;
      const flip = vrm.meta?.metaVersion === '0' ? -1 : 1;
      const turn = new THREE.Euler(
        (pitch + Math.sin(this.time * 6) * talk) * flip,
        yaw,
        Math.sin(this.time * 0.7) * 0.03 + Math.sin(this.time * 3.1) * talk,
      );
      const half = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromEuler(turn), 0.5);
      neck.quaternion.multiply(half);
      head.quaternion.multiply(half);
    }

    const expressions = vrm.expressionManager;
    const target = FACES[this.face];
    for (const name of ['happy', 'angry', 'sad', 'relaxed', 'surprised']) {
      // Smiles are eased while she talks so the mouth shapes stay readable.
      const goal = (target[name] ?? 0) * (1 - this.mouth * 0.45);
      this.weights[name] = lerp(this.weights[name] ?? 0, goal, 6, dt);
      expressions?.setValue(name, this.weights[name]);
    }

    this.mouth = lerp(this.mouth, this.mouthLevel(), 24, dt);
    const wave = (Math.sin(this.time * 9.3) + 1) / 2;
    expressions?.setValue('aa', this.mouth * (0.45 + 0.4 * wave));
    expressions?.setValue('ih', this.mouth * 0.35 * (1 - wave));
    expressions?.setValue('ou', this.mouth * 0.3 * ((Math.sin(this.time * 5.1) + 1) / 2));

    if (this.blink.t >= 0) {
      this.blink.t += dt / 0.2;
      if (this.blink.t >= 1) this.blink = { wait: 1.8 + Math.random() * 4, t: -1 };
    } else if ((this.blink.wait -= dt) <= 0) {
      this.blink.t = 0;
    }
    const closed = this.blink.t >= 0 ? Math.sin(this.blink.t * Math.PI) : 0;
    expressions?.setValue('blink', closed * (1 - (this.weights.happy ?? 0)));

    // The physics overshoots on long steps, so slow frames are split up.
    const steps = Math.max(1, Math.ceil(dt * 60));
    vrm.update(dt / steps);
    for (let i = 1; i < steps; i++) vrm.springBoneManager?.update(dt / steps);

    // Keep her centred when a motion walks her sideways.
    const hips = vrm.humanoid.getRawBoneNode('hips');
    if (hips) this.camera.position.x = lerp(this.camera.position.x, hips.getWorldPosition(this.hips).x, 3, dt);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const tick = (now) => {
      if (!this.running) return;
      requestAnimationFrame(tick);
      if (now - this.last < 1000 / this.fps - 2) return;
      const dt = Math.min((now - this.last) / 1000, 0.1);
      this.last = now;
      this.update(dt);
      this.renderer.render(this.scene, this.camera);
    };
    requestAnimationFrame(tick);
  }

  stop() {
    this.running = false;
  }

  /** True when the pixel under a window position belongs to her. */
  covers(x, y) {
    const gl = this.renderer.getContext();
    const ratio = this.renderer.getPixelRatio();
    this.renderer.render(this.scene, this.camera);
    const pixel = new Uint8Array(4);
    gl.readPixels(x * ratio, (this.canvas.clientHeight - y) * ratio, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[3] > 20;
  }
}
