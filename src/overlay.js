import { Avatar } from './avatar.js';
import { Music } from './music.js';
import { Sound, takePhoto } from './sound.js';

const { call, onStage } = window.deskcom;
const $ = (id) => document.getElementById(id);

const canvas = $('stage');
const avatar = new Avatar(canvas);
const sound = new Sound({ onQuiet: () => call('quiet') });
avatar.mouthLevel = () => sound.loudness();

const music = new Music((style, bpm) => {
  avatar.dance(style, bpm);
  call('music', style);
});
// The app calls this, because only it can grant the computer's sound.
window.hearMusic = (on) => (on ? music.start() : music.stop());

let fading;
let fresh = true;
let approvalId = 0;
let look = {};

function bubble(show) {
  clearTimeout(fading);
  $('bubble').hidden = !show;
  avatar.frame(show ? 'full' : avatar.shot);
}

function fadeLater() {
  clearTimeout(fading);
  fading = setTimeout(() => {
    if (sound.playing.size || $('bubble').matches(':hover')) fadeLater();
    else bubble(false);
  }, 7000 + $('words').textContent.length * 40);
}

function status(text) {
  $('status').textContent = text ?? '';
  $('status').hidden = !text;
}

// ---------------------------------------------------------------- listening

let listening = false;
let called = false;
let missing;
let since = 0;
let dimming;
// Said in one breath, name and request arrive together. The glow stays long enough to be seen.
const GLOW_MS = 1200;

/** Shows that the microphone is being listened to, with how loud it really is. */
function listen(on) {
  clearTimeout(missing);
  if (on && !listening) {
    since = performance.now();
    clearTimeout(dimming);
    document.body.classList.add('glowing');
    requestAnimationFrame(showLoudness);
  } else if (!on && listening) {
    dimming = setTimeout(() => document.body.classList.remove('glowing'), Math.max(0, GLOW_MS - (performance.now() - since)));
  }
  if (!on && avatar.struck?.name === 'listen') avatar.strike(null);
  listening = on;
  if (on) avatar.setFace('happy');
  $('talk').classList.toggle('live', on);
  $('ears').classList.remove('missed');
  $('ears').hidden = !on;
  $('heard').textContent = 'Listening';
}

let loud = 0;
function showLoudness(now) {
  if (!listening) return;
  loud += (sound.heard() - loud) * 0.3;
  $('aura').style.setProperty('--loud', loud.toFixed(3));
  $('aura').style.setProperty('--head', `${(avatar.headLine() * 100).toFixed(1)}%`);
  [...$('wave').children].forEach((bar, i) => {
    const sway = 0.65 + 0.35 * Math.sin(now / 90 + i * 1.9);
    bar.style.scale = `1 ${(0.16 + loud * 0.84 * sway).toFixed(3)}`;
  });
  requestAnimationFrame(showLoudness);
}

/** She was called, but no request followed. */
function missed() {
  $('heard').textContent = 'I heard nothing more. Call me again.';
  $('ears').classList.add('missed');
  $('ears').hidden = false;
  missing = setTimeout(() => ($('ears').hidden = true), 3000);
}

async function applyLook(next) {
  const changed = next.avatar !== look.avatar;
  look = next;
  if (changed) {
    try {
      await avatar.load(next.avatar);
    } catch (error) {
      console.error(error);
      await avatar.load('avatar/cai-lin.vrm');
      $('words').textContent = 'I could not open that model, so I came as myself. Check its path in settings.';
      bubble(true);
      fadeLater();
    }
    if (!avatar.vrm.statue) call('seats', { sit: avatar.seatLine('sit'), kneel: avatar.seatLine('kneel') });
  }
  avatar.setMotion(next.motion);
  avatar.idlePoses = next.idlePoses;
  try {
    await sound.microphone(next.mic);
  } catch {
    bubble(true);
    $('words').textContent = 'I cannot hear you. Check that Windows lets me use the microphone.';
    fadeLater();
  }
}

// Nothing is drawn while she cannot be seen.
const hidden = { gaming: false, away: false };
function rest() {
  if (hidden.gaming || hidden.away) avatar.stop();
  else avatar.start();
}

const stage = {
  chat() {
    $('bar').classList.add('on');
    $('input').focus();
  },
  thinking() {
    called = false;
    fresh = true;
    $('words').textContent = '';
    if (!$('you').dataset.new) $('you').hidden = true;
    delete $('you').dataset.new;
    status('');
    avatar.setFace('thinking');
    bubble(true);
  },
  you({ text }) {
    $('you').textContent = `You: ${text}`;
    $('you').hidden = false;
    $('you').dataset.new = '1';
  },
  text({ text }) {
    if (fresh) text = text.trimStart();
    if (!text) return;
    fresh = false;
    status('');
    $('words').textContent += text;
    $('bubble').scrollTop = $('bubble').scrollHeight;
  },
  show({ text }) {
    $('words').textContent = text;
  },
  cue({ face, move }) {
    if (face) avatar.setFace(face);
    if (move) avatar.play(move);
  },
  status({ text }) {
    status(text);
  },
  end() {
    if (!$('words').textContent) bubble(false);
    fadeLater();
  },
  voice({ state, on, reason }) {
    if (state === 'called') {
      called = true;
      stage.voice({ state: 'wake' });
      avatar.strike('listen');
    } else if (state === 'wake') {
      bubble(false);
      listen(true);
    } else if (state === 'listening') listen(true);
    else if (state === 'hearing') $('heard').textContent = on ? 'I hear you' : 'Listening';
    else {
      listen(false);
      if (state !== 'resting') return;
      fadeLater();
      if (called && reason === 'timeout') missed();
      called = false;
    }
  },
  approve({ id, tier, summary, detail, tainted }) {
    approvalId = id;
    $('ask').textContent = tier === 'outbound' ? `Send this out? ${summary}` : `May I? ${summary}`;
    $('detail').textContent = detail;
    $('detail').hidden = !detail;
    $('warning').hidden = !tainted;
    $('approve').hidden = false;
    // A click meant for something else must not land on "Allow".
    $('yes').disabled = true;
    setTimeout(() => ($('yes').disabled = false), 700);
  },
  approved() {
    $('approve').hidden = true;
  },
  gaming({ on }) {
    hidden.gaming = on;
    rest();
  },
  away({ on }) {
    hidden.away = on;
    if (on) {
      listen(false);
      bubble(false);
      avatar.strike(null);
    }
    rest();
  },
  sit({ seat }) {
    avatar.sit(seat);
    document.body.classList.toggle('seated', Boolean(seat));
  },
  chime() {
    sound.chime();
  },
  async photo() {
    call('photo', await takePhoto().catch(() => ''));
  },
  settings: applyLook,
};

onStage((message) => stage[message.type]?.(message));
window.addEventListener('message', ({ data, ports, origin }) => {
  if (data === 'voice-port' && origin === location.origin && ports[0]) sound.connect(ports[0]);
});

$('yes').onclick = () => call('approve', approvalId, true);
$('no').onclick = () => call('approve', approvalId, false);
$('gear').onclick = () => call('settings');
$('talk').onclick = async () => {
  if ($('talk').classList.contains('live')) return call('stop');
  if (!(await call('talk'))) {
    $('words').textContent = 'My voice is not installed yet. Open settings and press Install voice.';
    bubble(true);
    fadeLater();
  }
};
$('form').onsubmit = (event) => {
  event.preventDefault();
  const text = $('input').value.trim();
  if (!text) return;
  $('input').value = '';
  sound.speaker();
  stage.you({ text });
  call('say', text);
};
$('input').onkeydown = (event) => {
  if (event.key !== 'Escape') return;
  call('stop');
  $('input').blur();
  $('bar').classList.remove('on');
};

// The window is much bigger than she is, so clicks pass through wherever
// there is nothing of hers under the mouse.
let solid = false;
let dragging = false;
let lastCheck = 0;
window.addEventListener('mousemove', ({ clientX: x, clientY: y, target, timeStamp }) => {
  avatar.pointer = { x: (x / innerWidth) * 2 - 1, y: 1 - (y / innerHeight) * 2 };
  if (dragging || timeStamp - lastCheck < 50) return;
  lastCheck = timeStamp;
  const onBody = target === canvas && avatar.running && avatar.covers(x, y);
  // The bar appears when she is touched and stays while the mouse is on it.
  const onBar = y > innerHeight - 64 && $('bar').classList.contains('on');
  $('bar').classList.toggle('on', onBody || onBar);
  const next = target !== canvas || onBody;
  if (next !== solid) call('solid', (solid = next));
});
document.addEventListener('mouseleave', () => {
  avatar.pointer = { x: 0, y: 0 };
  if (!dragging) $('bar').classList.remove('on');
});
// A short press is a poke; anything longer or further is a drag.
const TAP_MS = 280;
const TAP_PIXELS = 6;
let press = null;
canvas.addEventListener('pointerdown', (event) => {
  if (event.button) return;
  canvas.setPointerCapture(event.pointerId);
  dragging = true;
  press = { x: event.screenX, y: event.screenY, at: event.timeStamp, zone: avatar.zone(event.clientX, event.clientY) };
  call('drag', true);
});
canvas.addEventListener('pointermove', ({ screenX, screenY }) => {
  if (!press || press.moved || Math.hypot(screenX - press.x, screenY - press.y) < TAP_PIXELS) return;
  press.moved = true;
  avatar.strike('held');
});
function letGo(event) {
  if (!press) return;
  const tapped = event.type === 'pointerup' && !press.moved && event.timeStamp - press.at < TAP_MS;
  const { zone, moved } = press;
  press = null;
  dragging = false;
  if (moved) avatar.strike(null);
  call('drag', false);
  if (tapped) poke(zone);
}
canvas.addEventListener('pointerup', letGo);
canvas.addEventListener('pointercancel', letGo);

async function poke(zone) {
  const { move, face, line } = await call('touch', zone);
  avatar.setFace(face);
  avatar.play(move);
  if (!line) return;
  $('you').hidden = true;
  status('');
  $('words').textContent = line;
  bubble(true);
  fadeLater();
}

canvas.addEventListener('dblclick', () => stage.chat());
canvas.addEventListener('contextmenu', () => call('settings'));
window.addEventListener('resize', () => avatar.frame());

call('ready').then(async (first) => {
  await applyLook(first);
  rest();
  avatar.play('greet');
});
