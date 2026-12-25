// Spoken Mandarin practice. It runs without a language model: she says a
// phrase, he repeats it, and the two are compared syllable by syllable.

const { pinyin } = require('pinyin-pro');

const DECK = [
  ['你好', 'hello'], ['早上好', 'good morning'], ['晚安', 'good night'], ['谢谢你', 'thank you'], ['不客气', "you're welcome"],
  ['对不起', 'sorry'], ['没关系', "it's fine"], ['再见', 'goodbye'], ['请问', 'excuse me, may I ask'], ['我不知道', "I don't know"],
  ['我叫什么名字', 'what is my name'], ['你叫什么名字', 'what is your name'], ['我是学生', 'I am a student'], ['我来自印度', 'I come from India'], ['很高兴认识你', 'nice to meet you'],
  ['你会说英语吗', 'do you speak English'], ['请再说一遍', 'please say it again'], ['请说慢一点', 'please speak a little slower'], ['我在学中文', 'I am learning Chinese'], ['这个怎么说', 'how do you say this'],
  ['多少钱', 'how much is it'], ['太贵了', 'too expensive'], ['我要这个', 'I want this one'], ['洗手间在哪里', 'where is the bathroom'], ['我饿了', 'I am hungry'],
  ['我想喝水', 'I want to drink water'], ['好吃', 'delicious'], ['买单', 'the bill, please'], ['现在几点', 'what time is it now'], ['今天天气很好', 'the weather is nice today'],
  ['我喜欢编程', 'I like programming'], ['你有空吗', 'are you free'], ['明天见', 'see you tomorrow'], ['我们走吧', "let's go"], ['等一下', 'wait a moment'],
  ['我想你', 'I miss you'], ['你真好看', 'you look great'], ['加油', 'keep going, you can do it'], ['别担心', "don't worry"], ['慢慢来', 'take your time'],
];

const ROUND = 5;
const PASS = 0.75;

const syllables = (text) =>
  pinyin(text, { toneType: 'num', type: 'array', nonZh: 'removed' }).map((item) => ({ sound: item.replace(/\d/, ''), tone: item.match(/\d/)?.[0] ?? '0' }));

/** Lines up what was heard with what was wanted, then scores sounds and tones. */
function compare(wanted, heard) {
  const a = syllables(wanted);
  const b = syllables(heard);
  const cost = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  const gap = (x, y) => (x.sound !== y.sound ? 1 : x.tone !== y.tone && x.tone !== '0' && y.tone !== '0' ? 0.4 : 0);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) cost[i][j] = Math.min(cost[i - 1][j] + 1, cost[i][j - 1] + 1, cost[i - 1][j - 1] + gap(a[i - 1], b[j - 1]));
  }
  const missed = [];
  const tones = [];
  for (let i = a.length, j = b.length; i > 0; ) {
    if (j > 0 && cost[i][j] === cost[i - 1][j - 1] + gap(a[i - 1], b[j - 1])) {
      const step = gap(a[i - 1], b[j - 1]);
      if (step === 1) missed.unshift(i - 1);
      else if (step) tones.unshift(i - 1);
      i--;
      j--;
    } else if (j > 0 && cost[i][j] === cost[i][j - 1] + 1) j--;
    else {
      missed.unshift(i - 1);
      i--;
    }
  }
  const marks = pinyin(wanted, { type: 'array', nonZh: 'removed' });
  return {
    score: Math.max(0, 1 - cost[a.length][b.length] / a.length),
    missed: missed.map((i) => marks[i]),
    tones: tones.map((i) => marks[i]),
  };
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

class MandarinPractice {
  constructor(store) {
    this.store = store;
    // How well each phrase is known: 0 is new, 5 is solid.
    this.levels = store.read('mandarin.json', {});
    this.queue = null;
  }

  get active() {
    return Boolean(this.queue);
  }

  start() {
    this.queue = [...DECK]
      .map((card, order) => ({ card, rank: (this.levels[card[0]] ?? 0) * 100 + order + Math.random() * 8 }))
      .sort((a, b) => a.rank - b.rank)
      .slice(0, ROUND)
      .map(({ card }) => card);
    this.right = 0;
    this.tries = 0;
    return { say: ['Lesson time, darling. Repeat after me.', ...this.prompt()], show: this.card() };
  }

  prompt() {
    const [phrase, meaning] = this.queue[0];
    return [`${meaning[0].toUpperCase()}${meaning.slice(1)}.`, `${phrase}。`];
  }

  card() {
    const [phrase, meaning] = this.queue[0];
    return `${phrase}\n${pinyin(phrase)}\n${meaning}`;
  }

  /** @returns {{say: string[], show?: string, face?: string, done?: boolean}} */
  answer(heard) {
    if (/\b(stop|quit|exit|enough|end)\b|停|结束|不学了/i.test(heard)) return this.finish('As you wish.');
    const [phrase] = this.queue[0];
    const { score, missed, tones } = compare(phrase, heard);
    this.tries += 1;
    if (score >= PASS) {
      this.levels[phrase] = Math.min(5, (this.levels[phrase] ?? 0) + 1);
      this.right += 1;
      return this.next(tones.length ? `Good. Watch the tone on ${tones.join(', ')}.` : pick(['Perfect.', 'Beautiful. Say it like that again and I may blush.', 'Exactly right, clever man.']), 'happy');
    }
    if (this.tries < 3) {
      const hint = !/[\u4e00-\u9fff]/.test(heard) ? 'I did not catch any Mandarin there. Once more.' : missed.length ? `Close. Listen for ${missed.slice(0, 3).join(', ')}.` : 'Almost. Again, with me.';
      return { say: [hint, `${phrase}。`], show: this.card(), face: 'smug', slow: true };
    }
    this.levels[phrase] = Math.max(0, (this.levels[phrase] ?? 0) - 1);
    return this.next('We will come back to that one.', 'neutral');
  }

  next(remark, face) {
    this.queue.shift();
    this.tries = 0;
    this.store.write('mandarin.json', this.levels);
    if (!this.queue.length) return this.finish(remark);
    return { say: [remark, ...this.prompt()], show: this.card(), face };
  }

  finish(remark) {
    this.store.write('mandarin.json', this.levels);
    this.queue = null;
    return { say: [remark, `You got ${this.right} right today.`], face: 'loving', done: true };
  }
}

const WANTS_PRACTICE = /^(?:let'?s |can we |i want to |start )?(?:do |have )?(?:a )?(?:(?:practi[cs]e|learn|study|teach me)(?: some| my| speaking)? (?:mandarin|chinese)|(?:mandarin|chinese) (?:practi[cs]e|lesson|class))$|^(?:练习|学)(?:中文|普通话|汉语)$/i;

module.exports = { MandarinPractice, compare, WANTS_PRACTICE, DECK };
