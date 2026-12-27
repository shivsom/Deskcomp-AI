// One interface over Claude, GPT, OpenRouter and a local model. Messages use Claude's
// block format inside the app and are translated for the others.

const { findLocal, pickModel, tidyUrl } = require('./local.cjs');
const Anthropic = require('@anthropic-ai/sdk');

// US dollars per million tokens: input, output, cache read.
const PRICES = {
  'claude-opus-5-6': [4, 20, 0.2],
  'claude-sonnet-5-6': [2, 10, 0.1],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
};
const WEB_SEARCH = 0.01;

function costOf(model, usage) {
  const price = PRICES[model];
  if (!price || !usage) return 0;
  const fresh = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) * 1.25;
  const searches = (usage.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH;
  return searches + (fresh * price[0] + usage.output_tokens * price[1] + (usage.cache_read_input_tokens ?? 0) * price[2]) / 1e6;
}

function claudeUsage(model, usage) {
  const cached = usage.cache_read_input_tokens ?? 0;
  return { input: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + cached, cached, output: usage.output_tokens, usd: costOf(model, usage) };
}

class Claude {
  constructor({ apiKey, client }) {
    this.name = 'claude';
    // Without a saved key the SDK looks for an `ant auth login` sign-in.
    this.client = client ?? new Anthropic(apiKey ? { apiKey } : {});
  }

  async send({ system, messages, tools, model, effort = 'low', onText, signal }) {
    const fallback = !model.includes('haiku');
    const stream = this.client.beta.messages.stream(
      {
        model,
        max_tokens: 16000,
        // The persona and tools never change, so they are cached.
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        messages,
        tools: [
          ...tools,
          { type: 'web_search_20260318', name: 'web_search', max_uses: 4 },
          { type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 3, max_content_tokens: 12000 },
        ],
        output_config: { effort },
        ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
      },
      { signal },
    );
    stream.on('text', (delta) => onText?.(delta));
    const message = await stream.finalMessage();
    const calls = message.stop_reason === 'tool_use' ? message.content.filter((block) => block.type === 'tool_use') : [];
    return {
      content: message.content,
      calls: calls.map(({ id, name, input }) => ({ id, name, input })),
      stop: message.stop_reason,
      // Search results and fetched pages are outside text like any other.
      readOutside: message.content.some((block) => /^web_(search|fetch)_tool_result$/.test(block.type)),
      used: claudeUsage(model, message.usage),
    };
  }
}

const NO_TOOLS = '\n\nYou have no tools right now, so you can only talk. If he asks you to do something on the computer, say that this model cannot, and that he can pick one that supports tools.';

/** Local models cost nothing. OpenRouter says what it charged, and OpenAI does not. */
function openAIUsage(name, { prompt_tokens: input = 0, completion_tokens: output = 0, prompt_tokens_details: details, cost }) {
  const usd = name === 'local' ? 0 : name === 'openrouter' ? cost : undefined;
  return { input, cached: details?.cached_tokens ?? 0, output, ...(typeof usd === 'number' ? { usd } : {}) };
}

/** GPT, OpenRouter, or a local server that speaks the same protocol (Ollama, LM Studio). */
class OpenAICompatible {
  constructor({ name, baseUrl, apiKey }) {
    this.name = name;
    this.baseUrl = tidyUrl(baseUrl);
    this.apiKey = apiKey;
  }

  /** Sends, and if the local server is not where settings say, looks for it once. */
  async send(request) {
    try {
      return await this.ask(request);
    } catch (error) {
      const lost = this.name === 'local' && !request.signal?.aborted && (error.status === 404 || error.message === 'fetch failed');
      const [found] = lost ? await findLocal(this.baseUrl) : [];
      const model = found && pickModel(found.models, request.model);
      if (!model || (model === request.model && found.url === this.baseUrl)) throw Object.assign(error, { provider: this.name, models: found?.models });
      this.baseUrl = found.url;
      return this.ask({ ...request, model });
    }
  }

  async ask(request) {
    const { system, messages, tools, model, onText, signal } = request;
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
      body: JSON.stringify({
        model,
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: 'system', content: system }, ...messages.flatMap(toOpenAI)],
        ...(tools.length ? { tools: tools.map(({ name, description, input_schema }) => ({ type: 'function', function: { name, description, parameters: input_schema } })) } : {}),
      }),
    });
    if (!response.ok) {
      const problem = (await response.text()).slice(0, 300);
      // Many small and fine-tuned models can chat but not use tools.
      if (tools.length && [400, 404].includes(response.status) && /tool/i.test(problem)) return this.ask({ ...request, system: system + NO_TOOLS, tools: [] });
      const error = new Error(`${this.name} answered ${response.status}: ${problem}`);
      error.status = response.status;
      throw error;
    }
    let text = '';
    let stop = '';
    let used;
    const calls = [];
    const show = withoutThoughts((words) => {
      text += words;
      onText?.(words);
    });
    for await (const event of serverEvents(response.body)) {
      if (event.error) throw new Error(event.error.message ?? 'The model stopped with an error.');
      if (event.usage) used = openAIUsage(this.name, event.usage);
      const choice = event.choices?.[0];
      if (!choice) continue;
      stop = choice.finish_reason ?? stop;
      if (choice.delta?.content) show(choice.delta.content);
      for (const part of choice.delta?.tool_calls ?? []) {
        const call = (calls[part.index ?? 0] ??= { id: '', name: '', json: '' });
        call.id ||= part.id ?? '';
        call.name ||= part.function?.name ?? '';
        call.json += part.function?.arguments ?? '';
      }
    }
    show('', true);
    // A reply cut off by length can hold half a call; that must not run.
    const complete = stop === 'length' || stop === 'content_filter' ? [] : calls.filter(Boolean);
    const parsed = complete.map((call, i) => ({ id: call.id || `call_${i}`, name: call.name, input: parseJson(call.json) }));
    const content = [
      ...(text ? [{ type: 'text', text }] : []),
      ...parsed.map((call) => ({ type: 'tool_use', ...call, input: call.input ?? {} })),
    ];
    return { content, calls: parsed, stop, readOutside: false, used, model };
  }
}

/** Some local models write their reasoning first, inside <think> tags. It is dropped. */
function withoutThoughts(emit) {
  let held = '';
  let state = 'start';
  return (words, last = false) => {
    if (state === 'open') return words && emit(words);
    held += words;
    if (state === 'start') {
      const begun = held.trimStart();
      if (begun.startsWith('<think>')) state = 'thinking';
      else if (last || !'<think>'.startsWith(begun)) {
        state = 'open';
        if (held) emit(held);
      }
    }
    if (state === 'thinking') {
      const end = held.indexOf('</think>');
      if (end === -1) return;
      state = 'open';
      const rest = held.slice(end + 8).trimStart();
      if (rest) emit(rest);
    }
  };
}

function parseJson(json) {
  try {
    return JSON.parse(json || '{}');
  } catch {
    return null;
  }
}

function toOpenAI({ role, content }) {
  if (typeof content === 'string') return [{ role, content }];
  if (role === 'assistant') {
    const uses = content.filter((block) => block.type === 'tool_use');
    return [
      {
        role,
        content: content.filter((block) => block.type === 'text').map((block) => block.text).join('') || null,
        ...(uses.length ? { tool_calls: uses.map(({ id, name, input }) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(input) } })) } : {}),
      },
    ];
  }
  const out = [];
  const loose = [];
  const image = ({ source }) => ({ type: 'image_url', image_url: { url: `data:${source.media_type};base64,${source.data}` } });
  for (const block of content) {
    if (block.type === 'tool_result') {
      const parts = Array.isArray(block.content) ? block.content : [{ type: 'text', text: String(block.content) }];
      out.push({ role: 'tool', tool_call_id: block.tool_use_id, content: parts.filter((part) => part.type === 'text').map((part) => part.text).join('\n') });
      loose.push(...parts.filter((part) => part.type === 'image').map(image));
    } else if (block.type === 'image') loose.push(image(block));
    else if (block.type === 'text') loose.push({ type: 'text', text: block.text });
  }
  if (loose.length) out.push({ role: 'user', content: loose });
  return out;
}

async function* serverEvents(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      const data = line.match(/^data:\s*(.+)$/)?.[1];
      if (data && data !== '[DONE]') yield JSON.parse(data);
    }
  }
}

/** Requests that need the stronger model: building, fixing, looking, planning. */
const HARD = /\b(code|script|program|debug|error|bug|fix|install|configure|explain|analy[sz]e|compare|research|summari[sz]e|plan|schedule|screen|essay|report|write|email|mail|calendar|why|how (?:do|does|can|to))\b|代码|屏幕|为什么|邮件/i;

const isHard = (text) => text.length > 220 || HARD.test(text);

/** The providers to try, in order, each with the model for this request. */
function route(settings, text) {
  const hard = isHard(text);
  const list = {
    claude: settings.claudeKey || settings.claudeSignIn ? { make: () => new Claude({ apiKey: settings.claudeKey }), model: hard ? settings.claudeStrong : settings.claudeChat, effort: hard ? 'medium' : 'low' } : null,
    openai: settings.openaiKey ? { make: () => new OpenAICompatible({ name: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: settings.openaiKey }), model: settings.openaiModel } : null,
    openrouter: settings.openrouterKey && settings.openrouterModel ? { make: () => new OpenAICompatible({ name: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: settings.openrouterKey }), model: settings.openrouterModel } : null,
    local: settings.localModel ? { make: () => new OpenAICompatible({ name: 'local', baseUrl: settings.localUrl }), model: settings.localModel } : null,
  };
  const order = [settings.provider, 'claude', 'openai', 'openrouter', 'local'];
  return [...new Set(order)].map((name) => list[name] && { name, hard, ...list[name] }).filter(Boolean);
}

module.exports = { Claude, OpenAICompatible, route, isHard, costOf, toOpenAI };
