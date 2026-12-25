// Every action passes through here before it runs. The language model can ask
// for anything, but only this file decides whether it happens.

/**
 * read        looks at something, changes nothing
 * modify      creates or changes something that can be undone
 * destructive deletes, overwrites, or runs an unlisted command
 * outbound    leaves the computer: mail, invitations
 * private     camera, or anything else that needs a yes each time
 */
const ASK_ALWAYS = new Set(['destructive', 'outbound', 'private']);

class Gate {
  /**
   * @param {{confirm: (request) => Promise<boolean>, log: (entry) => void}} options
   */
  constructor({ confirm, log }) {
    this.confirm = confirm;
    this.log = log;
  }

  /**
   * @param {object} action  {tool, tier, summary, detail, sends}
   * @param {object} context {tainted, privateRead, speaker}
   */
  rule(action, context) {
    if (context.speaker === 'stranger' && (action.tier !== 'read' || action.personal)) return 'deny';
    if (ASK_ALWAYS.has(action.tier)) return 'ask';
    // Once she has read a web page, a mail, a file or the screen, that text
    // could be steering her. From then on, changes need a yes, and so does
    // anything that could carry data out.
    if (context.tainted && (action.tier !== 'read' || action.sends)) return 'ask';
    if (context.privateRead && action.sends) return 'ask';
    return 'allow';
  }

  async run(action, context, execute) {
    const rule = this.rule(action, context);
    const entry = { tool: action.tool, tier: action.tier, summary: action.summary, detail: action.detail };
    if (rule === 'deny') {
      this.log({ ...entry, outcome: 'blocked: voice not recognised' });
      return { ok: false, denied: true, text: 'Blocked: this voice is not the owner, so only harmless questions are allowed.' };
    }
    if (rule === 'ask') {
      const yes = await this.confirm({ ...entry, tainted: Boolean(context.tainted) });
      if (!yes) {
        this.log({ ...entry, outcome: 'refused by user' });
        return { ok: false, denied: true, text: 'He said no, or did not answer. Do not try another way round it.' };
      }
    }
    try {
      const result = await execute();
      this.log({ ...entry, outcome: rule === 'ask' ? 'done, approved' : 'done' });
      return { ok: true, ...result };
    } catch (error) {
      this.log({ ...entry, outcome: `failed: ${error.message}` });
      return { ok: false, text: `Failed: ${error.message}` };
    }
  }
}

module.exports = { Gate };
