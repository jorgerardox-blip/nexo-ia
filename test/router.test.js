import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyError, parseRetryAfterMs, redactSecrets, ProviderError } from '../src/providers.js';
import { StateStore } from '../src/store.js';
import { routeChatCompletion } from '../src/router.js';
import { createAppServer } from '../src/server.js';

function tmpDataFile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `nexo-test-${name}-`));
  return path.join(dir, 'state.json');
}

function mockResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (k) => {
        const lower = k.toLowerCase();
        for (const [hk, hv] of Object.entries(headers)) {
          if (hk.toLowerCase() === lower) return hv;
        }
        return null;
      }
    },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  };
}

test('classifyError detects quota, rate limits, billing, auth, and server errors', () => {
  const r429 = classifyError(new ProviderError('Too many requests', { status: 429, retryAfterMs: 45000 }));
  assert.equal(r429.shouldFailover, true);
  assert.equal(r429.kind, 'rate_limit');
  assert.equal(r429.cooldownMs, 45000);

  const r402 = classifyError(new ProviderError('insufficient_quota', { status: 402 }));
  assert.equal(r402.shouldFailover, true);
  assert.equal(r402.kind, 'quota_exhausted');
  assert.ok(r402.cooldownMs >= 30 * 60 * 1000);

  const r503 = classifyError(new ProviderError('Service unavailable', { status: 503 }));
  assert.equal(r503.shouldFailover, true);
  assert.equal(r503.kind, 'upstream_error');

  const r401 = classifyError(new ProviderError('Invalid API key', { status: 401 }));
  assert.equal(r401.shouldFailover, true);
  assert.equal(r401.kind, 'auth_error');

  const r400 = classifyError(new ProviderError('Invalid JSON param', { status: 400 }));
  assert.equal(r400.shouldFailover, false);
});

test('parseRetryAfterMs handles numeric seconds and ignores invalid values', () => {
  assert.equal(parseRetryAfterMs('30'), 30000);
  assert.equal(parseRetryAfterMs('invalid'), 0);
  assert.equal(parseRetryAfterMs(null), 0);
});

test('redactSecrets masks raw keys and common token prefixes', () => {
  const out = redactSecrets('Failed with AIzaSySuperSecret12345 and sk-abc123def456ghi789', 'AIzaSySuperSecret12345');
  assert.equal(out.includes('AIzaSySuperSecret12345'), false);
  assert.equal(out.includes('sk-abc123def456ghi789'), false);
  assert.ok(out.includes('***'));
});

test('routeChatCompletion jumps across providers on 429 & 503 preserving full thread history', async () => {
  const file = tmpDataFile('failover');
  const store = new StateStore(file, {
    env: {
      GEMINI_API_KEY: 'AIzaTestGeminiKey123456',
      GROQ_API_KEY: 'gsk_TestGroqKey123456',
      OPENROUTER_API_KEY: 'sk-TestOpenRouterKey123456'
    }
  });
  store.updateSettings({ demoMode: false });

  const calls = [];
  const fakeFetch = async (url, opts) => {
    const parsed = JSON.parse(opts.body);
    calls.push({ url, body: parsed });

    if (url.includes('generativelanguage.googleapis.com')) {
      return mockResponse(
        429,
        { error: { message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } },
        { 'retry-after': '120' }
      );
    }
    if (url.includes('openrouter.ai')) {
      return mockResponse(503, { error: { message: 'Overloaded' } });
    }
    if (url.includes('api.groq.com')) {
      return mockResponse(200, {
        model: 'llama-3.3-70b-versatile',
        choices: [{ message: { content: 'Sigo tu hilo perfectamente desde Groq.' } }],
        usage: { prompt_tokens: 55, completion_tokens: 12, total_tokens: 67 }
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const threadMessages = [
    { role: 'user', content: 'Me llamo Lucía y estoy armando una tienda de café.' },
    { role: 'assistant', content: '¡Qué buen proyecto, Lucía! ¿En qué etapa estás?' },
    { role: 'user', content: '¿Qué nombre me sugerís?' }
  ];

  const now = 1_000_000;
  const result = await routeChatCompletion({
    store,
    messages: threadMessages,
    fetchImpl: fakeFetch,
    nowFn: () => now
  });

  assert.equal(result.providerId, 'groq');
  assert.equal(result.hadFailover, true);
  assert.equal(result.content, 'Sigo tu hilo perfectamente desde Groq.');
  assert.equal(calls.length, 3);

  // Verify the backup provider received the ENTIRE multi-turn thread history!
  const groqSent = calls[2].body.messages;
  assert.ok(groqSent.some((m) => m.role === 'user' && m.content.includes('Lucía')));
  assert.ok(groqSent.some((m) => m.role === 'assistant' && m.content.includes('¡Qué buen proyecto, Lucía!')));
  assert.ok(groqSent.some((m) => m.role === 'user' && m.content.includes('nombre me sugerís')));

  // Next request inside cooldown window must SKIP gemini and openrouter directly
  calls.length = 0;
  const second = await routeChatCompletion({
    store,
    messages: [...threadMessages, { role: 'assistant', content: result.content }, { role: 'user', content: 'Dame 2 más' }],
    fetchImpl: fakeFetch,
    nowFn: () => now + 5000
  });
  assert.equal(second.providerId, 'groq');
  assert.equal(calls.length, 1);
  const cooldownSkipped = second.attempts
    .filter((a) => a.status === 'skipped' && a.kind !== 'missing_key')
    .map((a) => a.providerId);
  assert.deepEqual(cooldownSkipped, ['gemini', 'openrouter']);

  // Reset cooldown -> gemini is tried again
  store.clearCooldown('gemini');
  assert.equal(store.isCoolingDown('gemini', now + 5000), false);
});

test('StateStore persists conversation threads and masks secrets on reload', () => {
  const file = tmpDataFile('persist');
  const store1 = new StateStore(file, { env: {} });
  store1.updateProvider('groq', { apiKey: 'gsk_supersecretkey9999' });
  const thr = store1.createThread({ title: 'Nueva conversación' });
  store1.appendMessage(thr.id, { role: 'user', content: 'Recordá este código: ZORRO-42' });
  store1.appendMessage(thr.id, { role: 'assistant', content: 'Guardado ZORRO-42.' });

  const store2 = new StateStore(file, { env: {} });
  const reloaded = store2.getThread(thr.id);
  assert.equal(reloaded.messages.length, 2);
  assert.equal(reloaded.title, 'Recordá este código: ZORRO-42');

  const pub = store2.getPublicProviders().find((p) => p.id === 'groq');
  assert.equal(pub.hasKey, true);
  assert.equal(pub.maskedKey.includes('supersecretkey'), false);
  assert.equal(pub.maskedKey, 'gsk_••••9999');
});

test('HTTP server protects routes with APP_ACCESS_KEY and exposes /v1/chat/completions failover', async () => {
  const file = tmpDataFile('server');
  const fakeFetch = async (url) => {
    if (url.includes('generativelanguage.googleapis.com')) {
      return mockResponse(429, { error: { message: 'rate limit' } });
    }
    if (url.includes('api.groq.com')) {
      return mockResponse(200, {
        model: 'llama-3.3-70b-versatile',
        choices: [{ message: { content: 'Respuesta desde Groq tras failover.' } }],
        usage: { prompt_tokens: 10, completion_tokens: 8, total_tokens: 18 }
      });
    }
    return mockResponse(500, { error: 'unexpected' });
  };

  const { server, store } = createAppServer({
    dataFile: file,
    accessKey: 'mi-clave-nube',
    allowUiKeys: false,
    env: {
      GEMINI_API_KEY: 'AIzaSecretGemini',
      GROQ_API_KEY: 'gsk_SecretGroq'
    },
    fetchImpl: fakeFetch
  });
  store.updateSettings({ demoMode: false });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Health endpoint stays public
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    // Unauthenticated call must return 401
    const unauth = await fetch(`${base}/api/bootstrap`);
    assert.equal(unauth.status, 401);

    // Authenticated OpenAI-compatible proxy triggers automatic failover
    const v1 = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mi-clave-nube'
      },
      body: JSON.stringify({
        model: 'auto',
        messages: [{ role: 'user', content: 'Hola desde otra app' }]
      })
    });
    assert.equal(v1.status, 200);
    assert.equal(v1.headers.get('x-nexo-provider'), 'groq');
    assert.equal(v1.headers.get('x-nexo-failover'), 'true');
    const v1Json = await v1.json();
    assert.equal(v1Json.choices[0].message.content, 'Respuesta desde Groq tras failover.');
    assert.equal(v1Json.nexo_failover.providerId, 'groq');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('supports Codex tool calling, SSE streaming, and /v1/responses with automatic failover', async () => {
  const file = tmpDataFile('codex');
  const seenBodies = [];
  const fakeFetch = async (url, opts) => {
    const parsed = JSON.parse(opts.body);
    seenBodies.push({ url, parsed });
    if (url.includes('generativelanguage.googleapis.com')) {
      return mockResponse(429, { error: { message: 'quota exhausted' } });
    }
    if (url.includes('api.groq.com')) {
      return mockResponse(200, {
        model: 'llama-3.3-70b-versatile',
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_shell_1',
                  type: 'function',
                  function: { name: 'run_shell', arguments: '{"cmd":"ls -la"}' }
                }
              ]
            }
          }
        ],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }
      });
    }
    return mockResponse(500, { error: 'unexpected' });
  };

  const { server, store } = createAppServer({
    dataFile: file,
    accessKey: 'codex-key',
    env: {
      GEMINI_API_KEY: 'AIzaSecretGemini',
      GROQ_API_KEY: 'gsk_SecretGroq'
    },
    fetchImpl: fakeFetch
  });
  store.updateSettings({ demoMode: false });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Non-streaming tool call failover preserving system, tool_calls, and role:tool
    const toolRes = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer codex-key' },
      body: JSON.stringify({
        model: 'auto',
        messages: [
          { role: 'system', content: 'Sos un agente Codex.' },
          { role: 'user', content: 'Listá archivos.' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'prev_1', type: 'function', function: { name: 'pwd', arguments: '{}' } }] },
          { role: 'tool', tool_call_id: 'prev_1', content: '/app' }
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'run_shell',
              description: 'Run command',
              parameters: { type: 'object', properties: { cmd: { type: 'string' } } }
            }
          }
        ]
      })
    });
    assert.equal(toolRes.status, 200);
    assert.equal(toolRes.headers.get('x-nexo-failover'), 'true');
    const toolJson = await toolRes.json();
    assert.equal(toolJson.choices[0].finish_reason, 'tool_calls');
    assert.equal(toolJson.choices[0].message.tool_calls[0].function.name, 'run_shell');

    const groqBody = seenBodies.find((b) => b.url.includes('api.groq.com')).parsed;
    assert.equal(groqBody.tools[0].function.name, 'run_shell');
    assert.ok(groqBody.messages.some((m) => m.role === 'tool' && m.tool_call_id === 'prev_1'));
    assert.ok(groqBody.messages.some((m) => m.role === 'system' && m.content.includes('Codex')));

    // 2. Streaming SSE chat completions with tool_calls
    const sseRes = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer codex-key' },
      body: JSON.stringify({
        model: 'auto',
        stream: true,
        messages: [{ role: 'user', content: 'Usá la terminal' }]
      })
    });
    assert.equal(sseRes.status, 200);
    assert.ok((sseRes.headers.get('content-type') || '').includes('text/event-stream'));
    const sseText = await sseRes.text();
    assert.ok(sseText.includes('"tool_calls"'));
    assert.ok(sseText.includes('data: [DONE]'));

    // 3. OpenAI /v1/responses compatibility
    const respRes = await fetch(`${base}/v1/responses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer codex-key' },
      body: JSON.stringify({
        model: 'auto',
        instructions: 'Sos Codex.',
        input: 'Ejecutá ls -la',
        tools: [{ type: 'function', name: 'run_shell', description: 'Run cmd', parameters: { type: 'object' } }]
      })
    });
    assert.equal(respRes.status, 200);
    const respJson = await respRes.json();
    assert.equal(respJson.object, 'response');
    assert.equal(respJson.output[0].type, 'function_call');
    assert.equal(respJson.output[0].name, 'run_shell');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('auto-switches off demoMode when env API key is added and serves mouse-control step + script download', async () => {
  const file = tmpDataFile('mouse');
  // Boot 1: no keys -> demoMode true
  const s1 = new StateStore(file, { env: {} });
  assert.equal(s1.getSettings().demoMode, true);

  // Boot 2: user adds GEMINI_API_KEY in Render Environment -> auto-switches to live mode
  const s2 = new StateStore(file, { env: { GEMINI_API_KEY: 'AIzaLiveKey123' } });
  assert.equal(s2.getSettings().demoMode, false);

  const fakeFetch = async (url) => {
    if (url.includes('generativelanguage.googleapis.com')) {
      return mockResponse(429, { error: { message: 'quota exceeded' } });
    }
    if (url.includes('api.groq.com')) {
      return mockResponse(200, {
        model: 'llama-3.3-70b-versatile',
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_mouse_1',
                  type: 'function',
                  function: {
                    name: 'computer_action',
                    arguments: JSON.stringify({ action: 'click', x: 9999, y: 240, reason: 'Abrir el menú principal' })
                  }
                }
              ]
            }
          }
        ]
      });
    }
    return mockResponse(500, { error: 'unexpected' });
  };

  const { server } = createAppServer({
    dataFile: file,
    accessKey: 'mouse-key',
    env: {
      GEMINI_API_KEY: 'AIzaLiveKey123',
      GROQ_API_KEY: 'gsk_LiveGroq123'
    },
    fetchImpl: fakeFetch
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const stepRes = await fetch(`${base}/api/computer/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer mouse-key' },
      body: JSON.stringify({
        goal: 'Abrí el menú',
        width: 1280,
        height: 720,
        screenshotDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        history: [{ action: 'wait', reason: 'Cargando pantalla' }]
      })
    });
    assert.equal(stepRes.status, 200);
    assert.equal(stepRes.headers.get('x-nexo-failover'), 'true');
    const stepJson = await stepRes.json();
    assert.equal(stepJson.providerId, 'groq');
    assert.equal(stepJson.action.action, 'click');
    assert.equal(stepJson.action.x, 1280); // safely clamped to screen width
    assert.equal(stepJson.action.y, 240);

    const dlRes = await fetch(`${base}/api/download/mouse-agent`, {
      headers: { Authorization: 'Bearer mouse-key' }
    });
    assert.equal(dlRes.status, 200);
    const scriptText = await dlRes.text();
    assert.ok(scriptText.includes('pyautogui.FAILSAFE = True'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});


