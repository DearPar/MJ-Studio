/**
 * 统一 LLM 客户端：同时支持 OpenAI 与 Anthropic 两种协议。
 *
 * 设计要点：
 *  - 配置里可用 protocol 显式指定 'openai' | 'anthropic'
 *  - 未指定时按 baseUrl 自动推断（含 anthropic 关键字即走 Anthropic）
 *  - 统一返回 { text, provider, raw }，调用方不感知协议差异
 */

export function resolveProtocol(cfg) {
  const p = String(cfg?.protocol || '').toLowerCase();
  if (p === 'anthropic' || p === 'claude') return 'anthropic';
  if (p === 'openai' || p === 'openai-compatible') return 'openai';
  const base = String(cfg?.baseUrl || '').toLowerCase();
  if (base.includes('anthropic') || base.includes('claude')) return 'anthropic';
  return 'openai';
}

function trimBase(baseUrl) {
  return String(baseUrl || '').replace(/\/+$/, '');
}

function buildOpenAiRequest(cfg, { system, user, maxTokens, temperature }) {
  const base = trimBase(cfg.baseUrl);
  const endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const isLocalEngine = /:11435\/v1/.test(cfg.baseUrl || '');
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: user });
  return {
    endpoint,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey || 'local'}`,
    },
    body: {
      model: cfg.model,
      temperature: Number(temperature ?? cfg.temperature ?? 0.7),
      messages,
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      // 内置引擎（llama.cpp）上的思考型模型（Qwen4 等）：默认 effort 较高会把
      // token 预算全花在 reasoning 上，导致 content 为空。这里显式下调。
      ...(isLocalEngine ? { reasoning_effort: 'low', chat_template_kwargs: { reasoning_effort: 'low' } } : {}),
    },
    extract: (data) => data?.choices?.[0]?.message?.content,
  };
}

function buildAnthropicRequest(cfg, { system, user, maxTokens, temperature }) {
  const base = trimBase(cfg.baseUrl) || 'https://api.anthropic.com';
  // 兼容用户直接粘贴 https://api.anthropic.com/v1 或完整 /v1/messages
  let endpoint;
  if (base.endsWith('/messages')) endpoint = base;
  else if (base.endsWith('/v1')) endpoint = `${base}/messages`;
  else endpoint = `${base}/v1/messages`;

  return {
    endpoint,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': cfg.apiKey,
      'anthropic-version': cfg.anthropicVersion || '2023-06-01',
    },
    body: {
      model: cfg.model,
      max_tokens: maxTokens || 4096,
      temperature: Number(temperature ?? cfg.temperature ?? 0.7),
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: user }],
    },
    extract: (data) => {
      // Anthropic 返回 content 为块数组
      const blocks = data?.content;
      if (!Array.isArray(blocks)) return null;
      return blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('');
    },
  };
}

/**
 * 发起一次对话补全。
 * @returns {Promise<{text: string, provider: string, protocol: string}>}
 * @throws  Error 带 status 字段，便于上层区分「配置错误」与「网络错误」
 */
export async function chatComplete(cfg, options = {}) {
  // 本机推理服务（Ollama / LM Studio）不需要 API Key
  const isLocalBase = /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])(:\d+)?/i.test(cfg?.baseUrl || '');
  if (!cfg?.baseUrl || !cfg?.model || (!cfg?.apiKey && !isLocalBase)) {
    const err = new Error('LLM 配置不完整（需要 baseUrl / apiKey / model）');
    err.code = 'LLM_CONFIG_INCOMPLETE';
    throw err;
  }

  const protocol = resolveProtocol(cfg);
  const builder = protocol === 'anthropic' ? buildAnthropicRequest : buildOpenAiRequest;
  const req = builder(cfg, options);

  const res = await fetch(req.endpoint, {
    method: 'POST',
    headers: req.headers,
    body: JSON.stringify(req.body),
    signal: AbortSignal.timeout(options.timeoutMs || 45000),
  });

  const textBody = await res.text();
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}: ${textBody.slice(0, 300)}`);
    err.status = res.status;
    err.code = 'LLM_HTTP_ERROR';
    throw err;
  }

  let data;
  try {
    data = JSON.parse(textBody);
  } catch {
    const err = new Error(`响应不是合法 JSON：${textBody.slice(0, 200)}`);
    err.code = 'LLM_BAD_JSON';
    throw err;
  }

  const text = req.extract(data);
  if (!text) {
    const err = new Error(`响应中没有文本内容：${textBody.slice(0, 200)}`);
    err.code = 'LLM_EMPTY_CONTENT';
    throw err;
  }

  return {
    text: String(text).trim(),
    protocol,
    provider: `${cfg.providerName || (protocol === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容 API')} (${cfg.model})`,
  };
}

export function describeProtocol(cfg) {
  return resolveProtocol(cfg) === 'anthropic' ? 'Anthropic Messages API' : 'OpenAI Chat Completions';
}
