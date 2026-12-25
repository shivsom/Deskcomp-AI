// The Stage 1 emotion engine: a fast emotion, a slower mood and a fixed
// personality baseline. It keeps her mood steady between replies; the language
// model does the appraising. State lasts for one session only.

const EMOTIONS = ['joy', 'trust', 'fear', 'surprise', 'sadness', 'disgust', 'anger', 'anticipation'];

const PERSONALITY = {
  baseline: [0.5, 0.6, 0.05, 0.1, 0.05, 0, 0, 0.45],
  gain: [1, 1, 0.7, 1, 0.8, 0.6, 0.5, 1],
  rhoEmotion: 0.5,
  rhoMood: 0.85,
  moodBias: 0.3,
  pullEmotion: 0.1,
  pullMood: 0.02,
};

const clip = (value) => Math.min(1, Math.max(0, value));

class Emotion {
  constructor(personality = PERSONALITY) {
    this.p = personality;
    this.emotion = [...personality.baseline];
    this.mood = [...personality.baseline];
  }

  /** @param {Partial<Record<string, number>>} appraisal 0..1 per emotion; missing ones sit at baseline. */
  update(appraisal = {}) {
    const { p } = this;
    EMOTIONS.forEach((name, i) => {
      const base = p.baseline[i];
      const raw = Number.isFinite(appraisal[name]) ? clip(appraisal[name]) * p.gain[i] : base;
      const goal = clip(raw + p.moodBias * (this.mood[i] - base));
      let emotion = p.rhoEmotion * this.emotion[i] + (1 - p.rhoEmotion) * goal;
      emotion = clip(emotion + p.pullEmotion * (base - emotion));
      let mood = p.rhoMood * this.mood[i] + (1 - p.rhoMood) * emotion;
      mood = clip(mood + p.pullMood * (base - mood));
      this.emotion[i] = emotion;
      this.mood[i] = mood;
    });
    return this.expressed();
  }

  expressed() {
    return Object.fromEntries(EMOTIONS.map((name, i) => [name, clip(0.7 * this.emotion[i] + 0.3 * this.mood[i])]));
  }

  /** The feelings that stand out from her baseline, in words, for the prompt. */
  describe() {
    const now = this.expressed();
    const standout = EMOTIONS.map((name, i) => ({ name, value: now[name], shift: now[name] - this.p.baseline[i] }))
      .filter(({ shift }) => Math.abs(shift) > 0.08)
      .sort((a, b) => Math.abs(b.shift) - Math.abs(a.shift))
      .slice(0, 3)
      .map(({ name, shift }) => `${shift > 0 ? 'more' : 'less'} ${name} than usual`);
    return standout.length ? standout.join(', ') : 'content and playful, her usual self';
  }

  /** The resting face between replies. */
  face() {
    const e = this.expressed();
    if (e.sadness > 0.35) return 'sad';
    if (e.anger > 0.3) return 'annoyed';
    if (e.joy > 0.6 && e.trust > 0.6) return 'loving';
    return 'neutral';
  }
}

module.exports = { Emotion, EMOTIONS, PERSONALITY };
