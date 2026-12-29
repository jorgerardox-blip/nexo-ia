/**
 * Adapters for multiple AI providers behind one unified conversation interface.
 * Supports:
 *  - gemini (native Google Generative Language API)
 *  - anthropic (native Anthropic Messages API)
 *  - openai_compat (OpenAI, Groq, OpenRouter, DeepSeek, Mistral, Together, Fireworks, custom)
 */

export const DEFAULT_PROVIDERS = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    adapter: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.8-flash',
    envKey: 'GEMINI_API_KEY',
    enabled: true,
    freeTierNote: 'Gratis sin tarjeta en Google AI Studio (ajustable a cualquier Gemini Flash)',
    signupUrl: 'https://aistudio.google.com/apikey',
    timeoutMs: 35000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'openrouter',
    name: 'OpenRouter (Auto Free)',
    adapter: 'openai_compat',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openrouter/free',
    envKey: 'OPENROUTER_API_KEY',
    enabled: true,
    freeTierNote: 'Gratis sin tarjeta · openrouter/free elige automáticamente un modelo :free vivo',
    signupUrl: 'https://openrouter.ai/keys',
    timeoutMs: 35000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'groq',
    name: 'Groq',
    adapter: 'openai_compat',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    envKey: 'GROQ_API_KEY',
    enabled: true,
    freeTierNote: 'Gratis sin tarjeta · velocidad extrema (verificá el modelo activo en tu panel)',
    signupUrl: 'https://console.groq.com/keys',
    timeoutMs: 30000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'sambanova',
    name: 'SambaNova',
    adapter: 'openai_compat',
    baseUrl: 'https://api.sambanova.ai/v1',
    model: 'gpt-oss-120b',
    envKey: 'SAMBANOVA_API_KEY',
    enabled: true,
    freeTierNote: 'Gratis sin tarjeta (GPT OSS 120B / Gemma 4 31B · 200K tokens/día)',
    signupUrl: 'https://cloud.sambanova.ai/apis',
    timeoutMs: 35000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    adapter: 'openai_compat',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    model: 'nvidia/nemotron-3-ultra',
    envKey: 'NVIDIA_API_KEY',
    enabled: true,
    freeTierNote: 'Gratis para prototipado en NVIDIA Developer Program',
    signupUrl: 'https://build.nvidia.com',
    timeoutMs: 40000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare Workers AI',
    adapter: 'openai_compat',
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1',
    model: '@cf/openai/gpt-oss-120b',
    envKey: 'CLOUDFLARE_API_TOKEN',
    enabled: true,
    freeTierNote: '10.000 Neurons/día gratis (definí CLOUDFLARE_ACCOUNT_ID o editá la URL)',
    signupUrl: 'https://dash.cloudflare.com/',
    timeoutMs: 35000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'cohere',
    name: 'Cohere',
    adapter: 'openai_compat',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    model: 'command-a-03-2025',
    envKey: 'COHERE_API_KEY',
    enabled: true,
    freeTierNote: 'Gratis sin tarjeta (clave Trial para pruebas)',
    signupUrl: 'https://dashboard.cohere.com/api-keys',
    timeoutMs: 35000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    adapter: 'openai_compat',
    baseUrl: 'https://api.mistral.ai/v1',
    model: 'mistral-small-latest',
    envKey: 'MISTRAL_API_KEY',
    enabled: false,
    freeTierNote: 'Requiere plan API activo (opcional)',
    signupUrl: 'https://console.mistral.ai/api-keys',
    timeoutMs: 35000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    adapter: 'openai_compat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    envKey: 'DEEPSEEK_API_KEY',
    enabled: false,
    freeTierNote: 'De pago muy económico (opcional)',
    signupUrl: 'https://platform.deepseek.com/api_keys',
    timeoutMs: 45000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'openai',
    name: 'OpenAI',
    adapter: 'openai_compat',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    envKey: 'OPENAI_API_KEY',
    enabled: false,
    freeTierNote: 'De pago (opcional)',
    signupUrl: 'https://platform.openai.com/api-keys',
    timeoutMs: 35000,
    maxTokens: 2048,
    builtin: true
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    adapter: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-5-6',
    envKey: 'ANTHROPIC_API_KEY',
    enabled: false,
    freeTierNote: 'De pago (el mejor en Computer Use, opcional)',
    signupUrl: 'https://console.anthropic.com/settings/keys',
    timeoutMs: 40000,
    maxTokens: 2048,
    builtin: true
  }
];

export class ProviderError extends Error {
  constructor(message, { status = 0, code = '', retryAfterMs = 0, rawBody = '' } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
    this.rawBody = rawBody;
  }
}

export function redactSecrets(text, secret) {
  let out = String(text || '');
  if (secret && secret.length >= 6) {
    out = out.split(secret).join('***');
  }
  return out
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})\b/g, 'sk-***')
    .replace(/\b(gsk_[A-Za-z0-9_-]{8,})\b/g, 'gsk_***')
    .replace(/\b(AIza[A-Za-z0-9_-]{8,})\b/g, 'AIza***')
    .slice(0, 420);
}

export function parseRetryAfterMs(headerVal) {
  if (!headerVal) return 0;
  const trimmed = String(headerVal).trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(Math.round(seconds * 1000), 60 * 60 * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const diff = dateMs - Date.now();
    return diff > 0 ? Math.min(diff, 60 * 60 * 1000) : 0;
  }
  return 0;
}

/**
 * Classifies an upstream error into whether the router should fail over
 * to the next AI provider and how long to cool down the failed provider.
 */
export function classifyError(err) {
  const status = Number(err?.status || 0);
  const text = `${err?.code || ''} ${err?.message || ''} ${err?.rawBody || ''}`.toLowerCase();

  // Abort / timeout / network failure
  if (err?.name === 'AbortError' || status === 0 || status === 408 || text.includes('fetch failed') || text.includes('econnreset') || text.includes('enotfound') || text.includes('etimedout')) {
    return {
      shouldFailover: true,
      kind: 'timeout_or_network',
      label: 'tiempo agotado o red',
      cooldownMs: 30 * 1000
    };
  }

  // Billing / out of credits (long cooldown)
  if (
    status === 402 ||
    text.includes('insufficient_quota') ||
    text.includes('exceeded your current quota') ||
    text.includes('billing') ||
    text.includes('credit balance') ||
    text.includes('payment required') ||
    text.includes('out of credits')
  ) {
    return {
      shouldFailover: true,
      kind: 'quota_exhausted',
      label: 'cuota o saldo agotado',
      cooldownMs: 30 * 60 * 1000
    };
  }

  // Rate limit / quota per minute or day
  if (
    status === 429 ||
    text.includes('rate_limit') ||
    text.includes('rate limit') ||
    text.includes('resource_exhausted') ||
    text.includes('too many requests') ||
    text.includes('quota')
  ) {
    return {
      shouldFailover: true,
      kind: 'rate_limit',
      label: 'límite de cuota (429)',
      cooldownMs: err?.retryAfterMs > 0 ? err.retryAfterMs : 60 * 1000
    };
  }

  // Auth / key invalid / forbidden (skip for 10 min so user can fix)
  if (status === 401 || status === 403 || text.includes('invalid api key') || text.includes('api_key_invalid') || text.includes('unauthorized')) {
    return {
      shouldFailover: true,
      kind: 'auth_error',
      label: 'clave inválida o sin permiso',
      cooldownMs: 10 * 60 * 1000
    };
  }

  // Model not found / deprecated
  if (status === 404 || text.includes('model_not_found') || text.includes('does not exist')) {
    return {
      shouldFailover: true,
      kind: 'model_not_found',
      label: 'modelo no disponible',
      cooldownMs: 15 * 60 * 1000
    };
  }

  // Server overloaded / transient outage
  if (status >= 500 || status === 529 || text.includes('overloaded') || text.includes('temporarily unavailable')) {
    return {
      shouldFailover: true,
      kind: 'upstream_error',
      label: `servidor saturado (${status})`,
      cooldownMs: 45 * 1000
    };
  }

  // Usually 400 bad request — still fail over if it's context length or unsupported param?
  if (status === 400 && (text.includes('context length') || text.includes('maximum context') || text.includes('too many tokens'))) {
    return {
      shouldFailover: true,
      kind: 'context_length',
      label: 'hilo demasiado largo para este modelo',
      cooldownMs: 0
    };
  }

  return {
    shouldFailover: false,
    kind: 'client_error',
    label: `error de solicitud (${status})`,
    cooldownMs: 0
  };
}

function extractPlainText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part?.type === 'text' && typeof part.text === 'string') return part.text;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function normalizeOpenAIMessages(messages) {
  const out = [];
  for (const m of messages || []) {
    if (!m || !m.role) continue;
    if (m.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: m.tool_call_id || m.id || 'call_0',
        ...(m.name ? { name: m.name } : {}),
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '')
      });
      continue;
    }
    if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      out.push({
        role: 'assistant',
        content: m.content ?? null,
        tool_calls: m.tool_calls
      });
      continue;
    }
    if (m.role === 'user' || m.role === 'assistant' || m.role === 'system' || m.role === 'developer') {
      const mappedRole = m.role === 'developer' ? 'system' : m.role;
      if (Array.isArray(m.content) && m.content.length > 0) {
        out.push({ role: mappedRole, content: m.content });
      } else if (typeof m.content === 'string' && m.content.trim().length > 0) {
        out.push({ role: mappedRole, content: m.content });
      }
    }
  }
  return out;
}

function parseDataUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('data:')) return null;
  const match = url.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function toGeminiFunctionDeclarations(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return [];
  return tools
    .filter((t) => t?.type === 'function' && t?.function?.name)
    .map((t) => {
      const fn = t.function;
      const decl = {
        name: fn.name,
        description: fn.description || ''
      };
      if (fn.parameters && typeof fn.parameters === 'object') {
        decl.parameters = fn.parameters;
      }
      return decl;
    });
}

function toAnthropicTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return [];
  return tools
    .filter((t) => t?.type === 'function' && t?.function?.name)
    .map((t) => ({
      name: t.function.name,
      description: t.function.description || '',
      input_schema: t.function.parameters && typeof t.function.parameters === 'object'
        ? t.function.parameters
        : { type: 'object', properties: {} }
    }));
}

async function fetchWithTimeout(url, options, timeoutMs, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || 35000);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAICompat({ provider, apiKey, messages, systemPrompt, temperature, maxTokens, tools, toolChoice, fetchImpl }) {
  let base = provider.baseUrl.replace(/\/+$/, '');
  if (base.includes('{ACCOUNT_ID}')) {
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    if (!accountId) {
      throw new ProviderError('Falta CLOUDFLARE_ACCOUNT_ID en variables de entorno o en la URL del proveedor.', {
        status: 401,
        code: 'missing_account_id'
      });
    }
    base = base.replace('{ACCOUNT_ID}', encodeURIComponent(accountId));
  }
  const url = `${base}/chat/completions`;
  const normalized = normalizeOpenAIMessages(messages);
  const fullMessages = systemPrompt && !normalized.some((m) => m.role === 'system')
    ? [{ role: 'system', content: systemPrompt }, ...normalized]
    : normalized;

  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };

  if (base.includes('openrouter.ai')) {
    headers['HTTP-Referer'] = process.env.PUBLIC_URL || 'http://localhost:3000';
    headers['X-Title'] = 'NexoIA Router';
  }

  const body = {
    model: provider.model,
    messages: fullMessages,
    temperature: typeof temperature === 'number' ? temperature : 0.7,
    max_tokens: maxTokens || provider.maxTokens || 2048
  };

  if (Array.isArray(tools) && tools.length > 0) {
    body.tools = tools;
    if (toolChoice !== undefined) body.tool_choice = toolChoice;
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    },
    provider.timeoutMs,
    fetchImpl
  );

  const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'));
  const rawText = await res.text();
  let json = null;
  try {
    json = rawText ? JSON.parse(rawText) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const errMsg = json?.error?.message || json?.message || rawText || `HTTP ${res.status}`;
    throw new ProviderError(redactSecrets(errMsg, apiKey), {
      status: res.status,
      code: json?.error?.code || json?.error?.type || '',
      retryAfterMs,
      rawBody: redactSecrets(rawText, apiKey)
    });
  }

  const msg = json?.choices?.[0]?.message || {};
  const text = typeof msg.content === 'string' ? msg.content.trim() : '';
  const toolCalls = Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0 ? msg.tool_calls : null;
  const finishReason = json?.choices?.[0]?.finish_reason || (toolCalls ? 'tool_calls' : 'stop');

  if (!text && !toolCalls) {
    throw new ProviderError('Respuesta vacía del proveedor', { status: 502, code: 'empty_response' });
  }

  return {
    content: text,
    toolCalls,
    finishReason,
    model: json?.model || provider.model,
    usage: {
      promptTokens: json?.usage?.prompt_tokens ?? null,
      completionTokens: json?.usage?.completion_tokens ?? null,
      totalTokens: json?.usage?.total_tokens ?? null
    }
  };
}

async function callGemini({ provider, apiKey, messages, systemPrompt, temperature, maxTokens, tools, fetchImpl }) {
  const base = provider.baseUrl.replace(/\/+$/, '');
  const modelId = encodeURIComponent(provider.model);
  const url = `${base}/models/${modelId}:generateContent`;

  const normalized = normalizeOpenAIMessages(messages);
  const sysParts = [];
  if (systemPrompt) sysParts.push(systemPrompt);
  const contents = [];
  const callIdToName = new Map();

  const pushParts = (role, parts) => {
    if (!parts || parts.length === 0) return;
    if (contents.length > 0 && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  };

  for (const msg of normalized) {
    if (msg.role === 'system') {
      const t = extractPlainText(msg.content);
      if (t) sysParts.push(t);
      continue;
    }
    if (msg.role === 'tool') {
      const fnName = msg.name || callIdToName.get(msg.tool_call_id) || 'tool';
      let responseObj = { result: msg.content };
      try {
        const parsed = JSON.parse(msg.content);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) responseObj = parsed;
      } catch {
        // wrap raw string
      }
      pushParts('user', [{ functionResponse: { name: fnName, response: responseObj } }]);
      continue;
    }
    if (msg.role === 'assistant') {
      const parts = [];
      const text = extractPlainText(msg.content);
      if (text) parts.push({ text });
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          const fnName = tc?.function?.name || 'tool';
          if (tc?.id) callIdToName.set(tc.id, fnName);
          let args = {};
          try {
            args = typeof tc?.function?.arguments === 'string'
              ? JSON.parse(tc.function.arguments || '{}')
              : (tc?.function?.arguments || {});
          } catch {
            args = {};
          }
          parts.push({ functionCall: { name: fnName, args } });
        }
      }
      pushParts('model', parts);
      continue;
    }
    // user message (text or multimodal image_url)
    const parts = [];
    if (Array.isArray(msg.content)) {
      for (const p of msg.content) {
        if (p?.type === 'text' && p.text) parts.push({ text: p.text });
        if (p?.type === 'image_url' && p.image_url?.url) {
          const parsedData = parseDataUrl(p.image_url.url);
          if (parsedData) parts.push({ inlineData: parsedData });
        }
      }
    } else {
      parts.push({ text: msg.content });
    }
    pushParts('user', parts);
  }

  const body = {
    contents,
    generationConfig: {
      temperature: typeof temperature === 'number' ? temperature : 0.7,
      maxOutputTokens: maxTokens || provider.maxTokens || 2048
    }
  };

  if (sysParts.length > 0) {
    body.systemInstruction = {
      parts: [{ text: sysParts.join('\n\n') }]
    };
  }

  const decls = toGeminiFunctionDeclarations(tools);
  if (decls.length > 0) {
    body.tools = [{ functionDeclarations: decls }];
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify(body)
    },
    provider.timeoutMs,
    fetchImpl
  );

  const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'));
  const rawText = await res.text();
  let json = null;
  try {
    json = rawText ? JSON.parse(rawText) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const errMsg = json?.error?.message || rawText || `HTTP ${res.status}`;
    throw new ProviderError(redactSecrets(errMsg, apiKey), {
      status: res.status,
      code: json?.error?.status || String(json?.error?.code || ''),
      retryAfterMs,
      rawBody: redactSecrets(rawText, apiKey)
    });
  }

  const parts = json?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p?.text || '').join('').trim();
  const fnCalls = parts.filter((p) => p?.functionCall?.name);
  const toolCalls = fnCalls.length > 0
    ? fnCalls.map((p, idx) => ({
        id: `call_gem_${Date.now()}_${idx}`,
        type: 'function',
        function: {
          name: p.functionCall.name,
          arguments: JSON.stringify(p.functionCall.args || {})
        }
      }))
    : null;

  if (!text && !toolCalls) {
    throw new ProviderError('Gemini devolvió una respuesta vacía', { status: 502, code: 'empty_response' });
  }

  return {
    content: text,
    toolCalls,
    finishReason: toolCalls ? 'tool_calls' : 'stop',
    model: json?.modelVersion || provider.model,
    usage: {
      promptTokens: json?.usageMetadata?.promptTokenCount ?? null,
      completionTokens: json?.usageMetadata?.candidatesTokenCount ?? null,
      totalTokens: json?.usageMetadata?.totalTokenCount ?? null
    }
  };
}

async function callAnthropic({ provider, apiKey, messages, systemPrompt, temperature, maxTokens, tools, fetchImpl }) {
  const base = provider.baseUrl.replace(/\/+$/, '');
  const url = `${base}/messages`;

  const normalized = normalizeOpenAIMessages(messages);
  const sysParts = [];
  if (systemPrompt) sysParts.push(systemPrompt);
  const anthropicMessages = [];

  const pushBlocks = (role, blocks) => {
    if (!blocks || blocks.length === 0) return;
    if (anthropicMessages.length > 0 && anthropicMessages[anthropicMessages.length - 1].role === role) {
      anthropicMessages[anthropicMessages.length - 1].content.push(...blocks);
    } else {
      anthropicMessages.push({ role, content: blocks });
    }
  };

  for (const msg of normalized) {
    if (msg.role === 'system') {
      const t = extractPlainText(msg.content);
      if (t) sysParts.push(t);
      continue;
    }
    if (msg.role === 'tool') {
      pushBlocks('user', [{
        type: 'tool_result',
        tool_use_id: msg.tool_call_id || 'call_0',
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content ?? '')
      }]);
      continue;
    }
    if (msg.role === 'assistant') {
      const blocks = [];
      const text = extractPlainText(msg.content);
      if (text) blocks.push({ type: 'text', text });
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          let input = {};
          try {
            input = typeof tc?.function?.arguments === 'string'
              ? JSON.parse(tc.function.arguments || '{}')
              : (tc?.function?.arguments || {});
          } catch {
            input = {};
          }
          blocks.push({
            type: 'tool_use',
            id: tc.id || `call_${Date.now()}`,
            name: tc?.function?.name || 'tool',
            input
          });
        }
      }
      pushBlocks('assistant', blocks);
      continue;
    }
    const blocks = [];
    if (Array.isArray(msg.content)) {
      for (const p of msg.content) {
        if (p?.type === 'text' && p.text) blocks.push({ type: 'text', text: p.text });
        if (p?.type === 'image_url' && p.image_url?.url) {
          const parsedData = parseDataUrl(p.image_url.url);
          if (parsedData) {
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: parsedData.mimeType, data: parsedData.data }
            });
          }
        }
      }
    } else {
      blocks.push({ type: 'text', text: msg.content });
    }
    pushBlocks('user', blocks);
  }

  const body = {
    model: provider.model,
    messages: anthropicMessages,
    max_tokens: maxTokens || provider.maxTokens || 2048,
    temperature: typeof temperature === 'number' ? temperature : 0.7
  };

  if (sysParts.length > 0) {
    body.system = sysParts.join('\n\n');
  }

  const aTools = toAnthropicTools(tools);
  if (aTools.length > 0) {
    body.tools = aTools;
  }

  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(body)
    },
    provider.timeoutMs,
    fetchImpl
  );

  const retryAfterMs = parseRetryAfterMs(res.headers?.get?.('retry-after'));
  const rawText = await res.text();
  let json = null;
  try {
    json = rawText ? JSON.parse(rawText) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const errMsg = json?.error?.message || rawText || `HTTP ${res.status}`;
    throw new ProviderError(redactSecrets(errMsg, apiKey), {
      status: res.status,
      code: json?.error?.type || '',
      retryAfterMs,
      rawBody: redactSecrets(rawText, apiKey)
    });
  }

  const contentBlocks = json?.content || [];
  const text = contentBlocks
    .filter((block) => block?.type === 'text')
    .map((block) => block.text)
    .join('')
    .trim();
  const toolUses = contentBlocks.filter((block) => block?.type === 'tool_use');
  const toolCalls = toolUses.length > 0
    ? toolUses.map((u) => ({
        id: u.id,
        type: 'function',
        function: {
          name: u.name,
          arguments: JSON.stringify(u.input || {})
        }
      }))
    : null;

  if (!text && !toolCalls) {
    throw new ProviderError('Anthropic devolvió una respuesta vacía', { status: 502, code: 'empty_response' });
  }

  const inputTokens = json?.usage?.input_tokens ?? null;
  const outputTokens = json?.usage?.output_tokens ?? null;
  return {
    content: text,
    toolCalls,
    finishReason: toolCalls ? 'tool_calls' : 'stop',
    model: json?.model || provider.model,
    usage: {
      promptTokens: inputTokens,
      completionTokens: outputTokens,
      totalTokens: inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null
    }
  };
}

export async function invokeProvider({ provider, apiKey, messages, systemPrompt, temperature, maxTokens, tools, toolChoice, fetchImpl }) {
  if (provider.adapter === 'gemini') {
    return callGemini({ provider, apiKey, messages, systemPrompt, temperature, maxTokens, tools, fetchImpl });
  }
  if (provider.adapter === 'anthropic') {
    return callAnthropic({ provider, apiKey, messages, systemPrompt, temperature, maxTokens, tools, fetchImpl });
  }
  return callOpenAICompat({ provider, apiKey, messages, systemPrompt, temperature, maxTokens, tools, toolChoice, fetchImpl });
}

/**
 * Built-in simulator used when the user tries Demo Mode without API keys yet.
 * Demonstrates true multi-turn context carryover and automatic failover on 429 quota errors.
 */
export async function invokeSimulatedProvider({ provider, messages, shouldSimulateQuota }) {
  await new Promise((r) => setTimeout(r, 260));
  if (shouldSimulateQuota) {
    throw new ProviderError(
      `Quota exceeded for ${provider.name} (${provider.model}). Simulated HTTP 429 RESOURCE_EXHAUSTED.`,
      {
        status: 429,
        code: 'RESOURCE_EXHAUSTED',
        retryAfterMs: 120 * 1000
      }
    );
  }

  const userTurns = messages.filter((m) => m.role === 'user');
  const lastUser = userTurns[userTurns.length - 1]?.content?.trim() || '';
  const turnCount = userTurns.length;
  const prevTopics = userTurns.slice(0, -1).map((m) => m.content.trim()).slice(-2);

  let reply = `*(Respuesta en modo simulador desde **${provider.name}** · \`${provider.model}\`)*\n\n`;
  reply += `Recibí tu mensaje #${turnCount} dentro del mismo hilo:\n> "${lastUser.slice(0, 220)}"\n\n`;

  if (prevTopics.length > 0) {
    reply += `**Contexto mantenido del hilo anterior:** recuerdo ${prevTopics.length === 1 ? 'tu mensaje previo' : 'tus mensajes previos'} (${prevTopics.map((t) => `"${t.slice(0, 48)}${t.length > 48 ? '…' : ''}"`).join(' y ')}), así que aunque haya saltado de otra IA, no perdí el hilo.\n\n`;
  } else {
    reply += `Este es el inicio del hilo. Enviá otro mensaje o activá **"Simular cuota agotada"** para ver cómo NexoIA salta automáticamente al siguiente proveedor conservando toda la conversación.\n\n`;
  }

  reply += `Cuando agregues tus claves reales (Gemini, Groq u OpenRouter — todas tienen plan gratuito), este mismo enrutador usará las APIs reales.`;

  return {
    content: reply,
    model: `${provider.model} (demo)`,
    usage: {
      promptTokens: Math.max(12, Math.round(messages.reduce((acc, m) => acc + m.content.length / 4, 0))),
      completionTokens: Math.round(reply.length / 4),
      totalTokens: null
    }
  };
}
