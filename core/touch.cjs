// What happens when he pokes her. Runs without the language model, so it is
// instant and costs nothing.

const REACTIONS = {
  head: [
    { move: 'petted', face: 'loving', lines: ['Mm. You may continue.', 'Careful. I could get used to this.', '再摸一下。'] },
    { move: 'giggle', face: 'happy', lines: ['Hehe. My hair took an hour, you know.', 'An empress, being petted. Scandalous.'] },
  ],
  face: [
    { move: 'startle', face: 'surprised', lines: ['Hey! That is my cheek.', 'Oh! Bold today, are we?'] },
    { move: 'shy', face: 'loving', lines: ['Staring is free. Poking costs one compliment.', '讨厌。'] },
  ],
  body: [
    { move: 'crossed', face: 'annoyed', lines: ['Hands to yourself, troublemaker.', 'Excuse me? Buy me dinner first.'] },
    { move: 'startle', face: 'surprised', lines: ['Ah! That tickles.', 'Hey, I am ticklish there.'] },
    { move: 'hips', face: 'smug', lines: ['You have my attention. Now what will you do with it?'] },
  ],
  hand: [
    { move: 'wave', face: 'happy', lines: ['Hello to you too.', 'High five. Now back to work.'] },
    { move: 'heart', face: 'loving', lines: ['This one is yours.', '给你的。'] },
  ],
  legs: [
    { move: 'hop', face: 'surprised', lines: ['Whoa! Watch the shoes.', 'Eek! That tickles.'] },
    { move: 'spin', face: 'happy', lines: ['You want a twirl? Fine, one twirl.'] },
  ],
};
const TOO_MUCH = { move: 'crossed', face: 'annoyed', lines: ['All right, that is enough poking for one empress.', 'Do you have no work to do, darling?'] };

const TALK_EVERY_MS = 7000;
const MANY = 6;
const MANY_WITHIN_MS = 6000;

class Touch {
  constructor({ now = Date.now, random = Math.random } = {}) {
    Object.assign(this, { now, random, times: [], spokeAt: -Infinity, last: '' });
  }

  /** @returns {{move: string, face: string, line: string}} line is empty when she has just spoken */
  react(zone) {
    const now = this.now();
    this.times = [...this.times.filter((time) => now - time < MANY_WITHIN_MS), now];
    const tooMuch = this.times.length >= MANY;
    if (tooMuch) this.times = [];
    const options = REACTIONS[zone] ?? REACTIONS.body;
    const { move, face, lines } = tooMuch ? TOO_MUCH : this.pick(options);
    let line = '';
    if (tooMuch || now - this.spokeAt >= TALK_EVERY_MS) {
      line = this.pick(lines.length > 1 ? lines.filter((text) => text !== this.last) : lines);
      this.last = line;
      this.spokeAt = now;
    }
    return { move, face, line };
  }

  pick(list) {
    return list[Math.floor(this.random() * list.length)];
  }
}

module.exports = { Touch, REACTIONS };
