// Turns the model's text stream into speakable sentences plus stage cues.
// Every reply opens with a cue such as `~face=smug joy=7 trust=6 do=greet~`.

const { EMOTIONS } = require('./emotion.cjs');

const FACES = ['neutral', 'happy', 'loving', 'smug', 'surprised', 'sad', 'annoyed', 'thinking'];
const MOVES = ['greet', 'show', 'peace', 'spin', 'pose', 'hips', 'crossed', 'think', 'giggle', 'heart', 'shy', 'stretch'];
const CUE = /~\s*((?:[a-z]+=[\w.]+[\s,;]*)+)~\s*/g;
const MAX_CUE = 160;

function parseCue(body) {
  const cue = { appraisal: {} };
  for (const [, key, value] of body.matchAll(/([a-z]+)=([\w.]+)/g)) {
    if (key === 'face' && FACES.includes(value)) cue.face = value;
    else if (key === 'do' && MOVES.includes(value)) cue.move = value;
    else if (EMOTIONS.includes(key) && Number.isFinite(+value)) cue.appraisal[key] = Math.min(10, Math.max(0, +value)) / 10;
  }
  return cue;
}

/** What is left once markdown, links, emoji and stage directions are gone. */
function speakable(text) {
  return text
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(^|[.!?。！？]\s*)\*(?!\*)[^*\n]{1,60}\*(?=\s|$)/g, '$1 ')
    .replace(/[*_`#>|~]/g, '')
    .replace(/\p{Extended_Pictographic}|\u200d|\ufe0f/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

class ReplyStream {
  /** @param {{onText?, onCue?, onSentence?}} handlers */
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.held = '';
    this.unspoken = '';
    this.text = '';
  }

  push(chunk) {
    this.held += chunk;
    this.held = this.held.replace(CUE, (_, body) => {
      this.handlers.onCue?.(parseCue(body));
      return '';
    });
    // A lone "~" may be a cue still arriving, so wait for the rest of it.
    const open = this.held.indexOf('~');
    const ready = open === -1 || this.held.length - open > MAX_CUE ? this.held.length : open;
    this.release(this.held.slice(0, ready));
    this.held = this.held.slice(ready);
  }

  release(text) {
    if (!text) return;
    this.text += text;
    this.unspoken += text;
    this.handlers.onText?.(text);
    this.speak(false);
  }

  speak(everything) {
    // Code is shown, never read out, so an open fence holds speech back.
    if (!everything && (this.unspoken.match(/```/g)?.length ?? 0) % 2) return;
    const breaks = /[。！？…\n]+|[.!?]+["')\]]*(?=\s)/g;
    let cut = 0;
    for (let match; (match = breaks.exec(this.unspoken)); ) {
      const end = match.index + match[0].length;
      const sentence = speakable(this.unspoken.slice(cut, end));
      const cjk = /[\u4e00-\u9fff]/.test(sentence);
      if (sentence.length < (cjk ? 4 : 14)) continue;
      this.handlers.onSentence?.(sentence);
      cut = end;
    }
    this.unspoken = this.unspoken.slice(cut);
    if (everything) {
      const rest = speakable(this.unspoken);
      if (/[\p{L}\p{N}]/u.test(rest)) this.handlers.onSentence?.(rest);
      this.unspoken = '';
    }
  }

  end() {
    this.release(this.held);
    this.held = '';
    this.speak(true);
    return this.text.trim();
  }
}

module.exports = { ReplyStream, parseCue, speakable, FACES, MOVES };
