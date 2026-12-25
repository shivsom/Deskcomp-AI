// The token saver. Common requests are matched here and run without a language
// model. When the model works out a new request, the steps it used are kept as
// a template, so the same kind of request is free the next time.
// A saved skill still goes through the permission gate, every step, every run.

const NAME = "(?:(?:cai|kai|kay|kei|ky|tsai|sai|chai|h|k)[\\s-]?(?:lin|lynn|ling|lyn|ly|li|l|lean)\\b|(?:cai|kai|kaiin|kayin|kain|kin|kiin)\\b|(?:彩|开|凯|采|蔡)(?:琳|林|鳞|麟|玲)?)";
const CALL = new RegExp(`^(?:(?:hey|hi|ok|okay|hello|嘿|嗨)[\\s,，]+)?${NAME}[\\s,，.。!！:]+`, 'i');

const LIKE_NAME = /(?:^|\s)(?:[kcqgths]|ts)[aeiy]\w*|^h\b|[彩开凯采蔡才财猜琳林]/i;

/**
 * What follows her name in speech that woke her. The sound handed over may
 * begin with the end of an earlier sentence, which is dropped. Returns null
 * when nothing in the opening resembles her name, so it was a false alarm.
 */
function afterName(text) {
  const opening = text.split(' ').slice(0, 8).join(' ').slice(0, 60);
  const found = opening.match(new RegExp(`(?:^|[\\s,，.。!！?？])${NAME}`, 'i'));
  if (found) return text.slice(found.index + found[0].length).replace(/^[\s,，.。!！?？:]+/, '');
  return LIKE_NAME.test(text.split(' ').slice(0, 4).join(' ').slice(0, 24)) ? text : null;
}

const PLACE = '(?:the |my )?(desktop|documents|downloads|pictures|music|videos)';

const BUILT_IN = [
  [/^(?:turn|switch|toggle|show|hide|put)?\s*(?:on|off|up)?\s*(?:the |my )?(?:fps|frame ?rate)(?: (?:stats?|counter|overlay|display|meter))?(?: on| off| up)?$/i, () => [['toggle_fps_overlay', {}]]],
  [/^(?:set|turn|change|put) (?:the )?volume (?:to |at )?(\d{1,3}) ?(?:%|percent)?$/i, ([, n]) => [['set_volume', { percent: Math.min(100, +n) }]]],
  [/^(?:un)?mute(?: (?:the )?(?:sound|volume|pc|computer|audio))?$/i, () => [['media_control', { action: 'mute' }]]],
  [/^(?:pause|play|resume|stop)(?: (?:the |my )?(?:music|song|video|media))?$/i, () => [['media_control', { action: 'play_pause' }]]],
  [/^(?:next|skip)(?: (?:the |this )?(?:song|track|music|one))?$/i, () => [['media_control', { action: 'next' }]]],
  [/^(?:previous|last) (?:song|track|one)$/i, () => [['media_control', { action: 'previous' }]]],
  [/^(?:turn |switch )?(on|off|start|stop|enable|disable) gam(?:e|ing) mode$/i, ([, w]) => [['gaming_mode', { on: /on|start|enable/i.test(w) }]]],
  [/^(?:turn |switch )?gam(?:e|ing) mode (on|off)$/i, ([, w]) => [['gaming_mode', { on: /on/i.test(w) }]]],
  [new RegExp(`^(?:make|create|add)(?: me)? (?:a )?(?:new )?folder (?:called |named? )?["']?([\\w][\\w \\-.]{0,40}?)["']?(?: (?:on|in) ${PLACE})?$`, 'i'), ([, name, place = 'desktop']) => (JOINING.test(name) || /^(for|in|on|inside|with)\b/i.test(name) ? null : [['create_folder', { path: `${place.toLowerCase()}/${name}` }]])],
  [new RegExp(`^open ${PLACE}(?: folder)?$`, 'i'), ([, place]) => [['open_file', { path: place.toLowerCase() }]]],
  [/^open (?:the )?(display|sound|bluetooth|wifi|network|battery|storage|graphics|keyboard|mouse|privacy) settings$/i, ([, page]) => [['open_settings', { page: page.toLowerCase() }]]],
  [/^(?:open|launch|start) (?!the |my |a |an |up )([\w][\w .+\-]{1,30})$/i, ([, name]) => (/\b(and|then|file|folder|website|page|settings|email|mail)\b|\.\w+$/i.test(name) ? null : [['open_app', { name }]])],
  [/^打开(音乐|视频)$/, () => [['media_control', { action: 'play_pause' }]]],
  [/^(?:显示|打开|关闭)(?:帧率|帧数|FPS)$/i, () => [['toggle_fps_overlay', {}]]],
];

const MAX_SLOT_WORDS = 6;
const JOINING = /\b(and|then|after|also|but)\b|[,;，；]/i;

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Drops her name, politeness and end punctuation: "Hey Cai Lin, please mute." becomes "mute". */
function tidy(utterance) {
  return utterance
    .trim()
    .replace(CALL, '')
    .replace(/^(?:(?:can|could|would|will) you |please |just |请|帮我)+/i, '')
    .replace(/(?:[\s,]+(?:please|for me|now|darling|thanks|thank you))*[\s.!?。！？]*$/i, '')
    .replace(/\s+/g, ' ');
}

/**
 * Builds a template out of one solved request. Words that appear both in the
 * request and in a step's arguments become blanks.
 */
function learn(request, steps) {
  const phrase = tidy(request);
  if (!phrase || phrase.length > 160 || phrase.split(' ').length < 2) return null;
  const strings = [];
  for (const [, input] of steps) {
    for (const value of Object.values(input)) if (typeof value === 'string') strings.push(value);
  }
  const words = phrase.split(' ');
  const found = [];
  for (let size = Math.min(MAX_SLOT_WORDS, words.length - 1); size >= 1; size--) {
    for (let start = 0; start + size <= words.length; start++) {
      const piece = words.slice(start, start + size).join(' ').replace(/^["']|["'.,]$/g, '');
      if (piece.length < 2 || JOINING.test(piece) || /^(the|a|an|on|in|to|it|my|me|of|with|desktop|documents|downloads|pictures|music|videos|file|folder|open|make|create|write|named?|called)$/i.test(piece)) continue;
      const from = phrase.indexOf(piece);
      const clash = found.some((slot) => from < slot.from + slot.piece.length && slot.from < from + piece.length);
      const once = phrase.split(piece).length === 2;
      if (clash || !once) continue;
      // The piece has to be a whole value, or a whole name inside a path.
      const whole = new RegExp(`(^|[\\\\/])${escape(piece)}(?=$|[\\\\/]|\\.\\w{1,5}$)`);
      if (strings.some((value) => whole.test(value))) found.push({ piece, from });
    }
  }
  found.sort((a, b) => a.from - b.from);
  let pattern = '';
  let last = 0;
  found.forEach(({ piece, from }) => {
    pattern += `${escape(phrase.slice(last, from))}(.+?)`;
    last = from + piece.length;
  });
  pattern += escape(phrase.slice(last));
  // A request that is nearly all blanks would match far too much.
  if (pattern.replace(/\(\.\+\?\)/g, '').replace(/\s/g, '').length < 6) return null;

  const template = steps.map(([tool, input]) => [
    tool,
    Object.fromEntries(
      Object.entries(input).map(([key, value]) => {
        if (typeof value !== 'string') return [key, value];
        let filled = value;
        found.forEach(({ piece }, i) => {
          filled = filled.replace(new RegExp(`(^|[\\\\/])${escape(piece)}(?=$|[\\\\/]|\\.\\w{1,5}$)`), `$1\u0001${i}\u0001`);
        });
        return [key, filled];
      }),
    ),
  ]);
  return { example: phrase, pattern: `^${pattern}$`, template, uses: 0 };
}

function fill(skill, utterance) {
  const match = utterance.match(new RegExp(skill.pattern, 'i'));
  if (!match) return null;
  const slots = match.slice(1).map((slot) => slot.trim().replace(/^["']|["']$/g, ''));
  if (slots.some((slot) => !slot || slot.split(' ').length > MAX_SLOT_WORDS || JOINING.test(slot) || /[\\/:*?"<>|]|\.\./.test(slot))) return null;
  return skill.template.map(([tool, input]) => [
    tool,
    Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === 'string' ? value.replace(/\u0001(\d+)\u0001/g, (_, i) => slots[+i]) : value])),
  ]);
}

class Skills {
  constructor(store) {
    this.store = store;
    this.learned = store.read('skills.json', []);
  }

  save() {
    this.store.write('skills.json', this.learned);
  }

  match(utterance) {
    const request = tidy(utterance);
    for (const [pattern, build] of BUILT_IN) {
      const match = request.match(pattern);
      const steps = match && build(match);
      if (steps) return { steps };
    }
    for (const skill of this.learned) {
      const steps = fill(skill, request);
      if (steps) return { steps, skill };
    }
    return null;
  }

  add(request, steps) {
    const skill = learn(request, steps);
    if (!skill || this.learned.some((known) => known.pattern === skill.pattern)) return null;
    this.learned = [skill, ...this.learned].slice(0, 200);
    this.save();
    return skill;
  }

  used(skill) {
    skill.uses += 1;
    this.save();
  }

  forget(pattern) {
    this.learned = this.learned.filter((skill) => skill.pattern !== pattern);
    this.save();
  }
}

module.exports = { Skills, learn, fill, tidy, afterName };
