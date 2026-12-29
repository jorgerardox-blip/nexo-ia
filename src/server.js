import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { StateStore } from './store.js';
import { routeChatCompletion } from './router.js';
import { invokeProvider, classifyError } from './providers.js';
import { runComputerStep } from './desktop.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const CLIENT_DIR = path.join(ROOT_DIR, 'client');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('El cuerpo de la solicitud es demasiado grande.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('JSON inválido.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractAccessKey(req) {
  const custom = req.headers['x-access-key'];
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function serveStatic(res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_DIR, `.${safePath}`);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    return false;
  }
  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
  });
  fs.createReadStream(resolved).pipe(res);
  return true;
}

export function createAppServer({
  dataFile = process.env.DATA_FILE || path.join(ROOT_DIR, 'data', 'state.json'),
  accessKey = process.env.APP_ACCESS_KEY || '',
  allowUiKeys = process.env.ALLOW_UI_KEYS !== 'false',
  env = process.env,
  fetchImpl = fetch
} = {}) {
  const store = new StateStore(dataFile, { env, allowUiKeys });

  // Seed one welcoming empty/intro thread if none exists so the workspace feels ready right away
  if (store.listThreads().length === 0) {
    store.createThread({ title: 'Nueva conversación' });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = req.method || 'GET';

      // Basic CORS support for OpenAI-compatible API endpoint
      if (pathname.startsWith('/v1/')) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-access-key');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        if (method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }
      }

      // Public health check (used by Render/Railway/Fly.io)
      if (method === 'GET' && pathname === '/api/health') {
        const providers = store.getPublicProviders();
        return sendJson(res, 200, {
          ok: true,
          service: 'nexo-ia',
          demoMode: store.getSettings().demoMode,
          readyProviders: providers.filter((p) => p.status === 'ready').length,
          cooldownProviders: providers.filter((p) => p.status === 'cooldown').length
        });
      }

      if (method === 'GET' && pathname === '/api/auth/status') {
        return sendJson(res, 200, {
          requiresKey: Boolean(accessKey),
          authenticated: !accessKey || timingSafeEquals(extractAccessKey(req), accessKey)
        });
      }

      // Serve frontend assets without auth so login gate renders cleanly
      if (method === 'GET' && !pathname.startsWith('/api/') && !pathname.startsWith('/v1/')) {
        if (serveStatic(res, pathname)) return;
        // SPA fallback
        if (serveStatic(res, '/index.html')) return;
        return sendJson(res, 404, { error: 'Recurso no encontrado' });
      }

      // Protect all mutating/data API routes when APP_ACCESS_KEY is configured
      if (accessKey) {
        const provided = extractAccessKey(req);
        if (!provided || !timingSafeEquals(provided, accessKey)) {
          return sendJson(res, 401, {
            error: 'Acceso protegido. Ingresá la clave de acceso del servidor (APP_ACCESS_KEY).'
          });
        }
      }

      // ===== OpenAI-Compatible Cloud Proxy Endpoints =====
      if (method === 'GET' && pathname === '/v1/models') {
        const providers = store.getPublicProviders();
        return sendJson(res, 200, {
          object: 'list',
          data: [
            {
              id: 'auto',
              object: 'model',
              owned_by: 'nexo-ia',
              description: 'Enrutador automático con salto por cuota agotada'
            },
            ...providers.map((p) => ({
              id: `${p.id}/${p.model}`,
              object: 'model',
              owned_by: p.id
            }))
          ]
        });
      }

      if (method === 'POST' && pathname === '/v1/chat/completions') {
        const body = await readJsonBody(req);
        const messages = Array.isArray(body.messages) ? body.messages : [];
        if (messages.length === 0) {
          return sendJson(res, 400, { error: { message: 'El campo messages es obligatorio.' } });
        }

        const requestedModel = typeof body.model === 'string' ? body.model : 'auto';
        const preferredProviderId = requestedModel.includes('/') ? requestedModel.split('/')[0] : 'auto';
        const wantsStream = Boolean(body.stream);
        const hasCallerSystem = messages.some((m) => m?.role === 'system' || m?.role === 'developer');

        try {
          const result = await routeChatCompletion({
            store,
            messages,
            systemPrompt: hasCallerSystem ? '' : undefined,
            temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
            maxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : (typeof body.max_completion_tokens === 'number' ? body.max_completion_tokens : undefined),
            tools: Array.isArray(body.tools) ? body.tools : undefined,
            toolChoice: body.tool_choice,
            preferredProviderId,
            fetchImpl
          });

          const completionId = `chatcmpl_${crypto.randomBytes(6).toString('hex')}`;
          const created = Math.floor(Date.now() / 1000);
          const modelLabel = `${result.providerId}/${result.model}`;
          const finishReason = result.toolCalls ? 'tool_calls' : (result.finishReason || 'stop');
          const baseHeaders = {
            'X-Nexo-Provider': result.providerId,
            'X-Nexo-Model': result.model,
            'X-Nexo-Failover': String(result.hadFailover)
          };

          if (wantsStream) {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
              ...baseHeaders
            });
            const writeChunk = (delta, fin = null) => {
              res.write(`data: ${JSON.stringify({
                id: completionId,
                object: 'chat.completion.chunk',
                created,
                model: modelLabel,
                choices: [{ index: 0, delta, finish_reason: fin }]
              })}\n\n`);
            };
            writeChunk({ role: 'assistant' });
            if (result.content) {
              // Emit text in clean slices so streaming UIs render smoothly
              const step = 120;
              for (let i = 0; i < result.content.length; i += step) {
                writeChunk({ content: result.content.slice(i, i + step) });
              }
            }
            if (result.toolCalls) {
              const streamCalls = result.toolCalls.map((tc, index) => ({
                index,
                id: tc.id,
                type: tc.type || 'function',
                function: {
                  name: tc.function?.name || '',
                  arguments: typeof tc.function?.arguments === 'string'
                    ? tc.function.arguments
                    : JSON.stringify(tc.function?.arguments || {})
                }
              }));
              writeChunk({ tool_calls: streamCalls });
            }
            writeChunk({}, finishReason);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          const messagePayload = {
            role: 'assistant',
            content: result.toolCalls && !result.content ? null : result.content
          };
          if (result.toolCalls) {
            messagePayload.tool_calls = result.toolCalls;
          }

          return sendJson(
            res,
            200,
            {
              id: completionId,
              object: 'chat.completion',
              created,
              model: modelLabel,
              choices: [
                {
                  index: 0,
                  message: messagePayload,
                  finish_reason: finishReason
                }
              ],
              usage: {
                prompt_tokens: result.usage?.promptTokens ?? 0,
                completion_tokens: result.usage?.completionTokens ?? 0,
                total_tokens:
                  result.usage?.totalTokens ??
                  ((result.usage?.promptTokens ?? 0) + (result.usage?.completionTokens ?? 0))
              },
              nexo_failover: {
                providerId: result.providerId,
                providerName: result.providerName,
                hadFailover: result.hadFailover,
                latencyMs: result.latencyMs,
                attempts: result.attempts
              }
            },
            baseHeaders
          );
        } catch (err) {
          return sendJson(res, err.status || 502, {
            error: {
              message: err.message,
              type: 'nexo_router_error',
              attempts: err.attempts || []
            }
          });
        }
      }

      // OpenAI Responses API compatibility (used by newer Codex CLI / Agents SDK)
      if (method === 'POST' && pathname === '/v1/responses') {
        const body = await readJsonBody(req);
        const messages = [];
        if (typeof body.instructions === 'string' && body.instructions.trim()) {
          messages.push({ role: 'system', content: body.instructions.trim() });
        }
        if (typeof body.input === 'string' && body.input.trim()) {
          messages.push({ role: 'user', content: body.input });
        } else if (Array.isArray(body.input)) {
          for (const item of body.input) {
            if (!item) continue;
            if (typeof item === 'string') {
              messages.push({ role: 'user', content: item });
            } else if (item.type === 'function_call_output') {
              messages.push({
                role: 'tool',
                tool_call_id: item.call_id || 'call_0',
                content: typeof item.output === 'string' ? item.output : JSON.stringify(item.output ?? '')
              });
            } else if (item.type === 'function_call') {
              messages.push({
                role: 'assistant',
                content: null,
                tool_calls: [{
                  id: item.call_id || item.id || 'call_0',
                  type: 'function',
                  function: { name: item.name || 'tool', arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {}) }
                }]
              });
            } else if (item.role) {
              const c = Array.isArray(item.content)
                ? item.content.map((part) => (part?.type === 'input_text' || part?.type === 'output_text' ? { type: 'text', text: part.text || '' } : part))
                : item.content;
              messages.push({ role: item.role, content: c });
            }
          }
        }

        if (messages.length === 0) {
          return sendJson(res, 400, { error: { message: 'El campo input es obligatorio.' } });
        }

        const mappedTools = Array.isArray(body.tools)
          ? body.tools
              .filter((t) => t?.type === 'function' && (t.name || t.function?.name))
              .map((t) => (t.function ? t : {
                type: 'function',
                function: {
                  name: t.name,
                  description: t.description || '',
                  parameters: t.parameters || { type: 'object', properties: {} }
                }
              }))
          : undefined;

        const requestedModel = typeof body.model === 'string' ? body.model : 'auto';
        const preferredProviderId = requestedModel.includes('/') ? requestedModel.split('/')[0] : 'auto';

        try {
          const result = await routeChatCompletion({
            store,
            messages,
            systemPrompt: messages.some((m) => m.role === 'system') ? '' : undefined,
            temperature: typeof body.temperature === 'number' ? body.temperature : undefined,
            maxTokens: typeof body.max_output_tokens === 'number' ? body.max_output_tokens : undefined,
            tools: mappedTools,
            preferredProviderId,
            fetchImpl
          });

          const responseId = `resp_${crypto.randomBytes(6).toString('hex')}`;
          const output = [];
          if (result.content) {
            output.push({
              id: `msg_${crypto.randomBytes(5).toString('hex')}`,
              type: 'message',
              role: 'assistant',
              status: 'completed',
              content: [{ type: 'output_text', text: result.content, annotations: [] }]
            });
          }
          if (result.toolCalls) {
            for (const tc of result.toolCalls) {
              output.push({
                id: `fc_${crypto.randomBytes(5).toString('hex')}`,
                type: 'function_call',
                call_id: tc.id,
                name: tc.function?.name || 'tool',
                arguments: typeof tc.function?.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function?.arguments || {}),
                status: 'completed'
              });
            }
          }

          const payload = {
            id: responseId,
            object: 'response',
            created_at: Math.floor(Date.now() / 1000),
            status: 'completed',
            model: `${result.providerId}/${result.model}`,
            output,
            output_text: result.content || '',
            usage: {
              input_tokens: result.usage?.promptTokens ?? 0,
              output_tokens: result.usage?.completionTokens ?? 0,
              total_tokens: result.usage?.totalTokens ?? ((result.usage?.promptTokens ?? 0) + (result.usage?.completionTokens ?? 0))
            },
            nexo_failover: {
              providerId: result.providerId,
              providerName: result.providerName,
              hadFailover: result.hadFailover,
              latencyMs: result.latencyMs,
              attempts: result.attempts
            }
          };

          const headers = {
            'X-Nexo-Provider': result.providerId,
            'X-Nexo-Model': result.model,
            'X-Nexo-Failover': String(result.hadFailover)
          };

          if (body.stream) {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-transform',
              Connection: 'keep-alive',
              ...headers
            });
            res.write(`event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { ...payload, status: 'in_progress', output: [] } })}\n\n`);
            if (result.content) {
              res.write(`event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: result.content })}\n\n`);
            }
            res.write(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response: payload })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
            return;
          }

          return sendJson(res, 200, payload, headers);
        } catch (err) {
          return sendJson(res, err.status || 502, {
            error: {
              message: err.message,
              type: 'nexo_router_error',
              attempts: err.attempts || []
            }
          });
        }
      }

      // ===== Computer Use (Mouse / Keyboard / Screen) API =====
      if (method === 'POST' && pathname === '/api/computer/step') {
        const body = await readJsonBody(req, 6 * 1024 * 1024);
        try {
          const stepResult = await runComputerStep({
            store,
            goal: body.goal,
            screenshotDataUrl: body.screenshotDataUrl || '',
            width: Number(body.width) || 1280,
            height: Number(body.height) || 720,
            history: Array.isArray(body.history) ? body.history : [],
            preferredProviderId: body.preferredProviderId || 'auto',
            simulateQuotaIds: Array.isArray(body.simulateQuotaIds) ? body.simulateQuotaIds : [],
            fetchImpl
          });
          return sendJson(res, 200, stepResult, {
            'X-Nexo-Provider': stepResult.providerId,
            'X-Nexo-Failover': String(stepResult.hadFailover)
          });
        } catch (err) {
          return sendJson(res, err.status || 502, {
            error: err.message,
            attempts: err.attempts || []
          });
        }
      }

      if (method === 'GET' && pathname === '/api/download/mouse-agent') {
        const scriptPath = path.join(CLIENT_DIR, 'nexo-mouse-agent.py');
        if (!fs.existsSync(scriptPath)) {
          return sendJson(res, 404, { error: 'Script de mouse no encontrado.' });
        }
        res.writeHead(200, {
          'Content-Type': 'text/x-python; charset=utf-8',
          'Content-Disposition': 'attachment; filename="nexo-mouse-agent.py"',
          'Cache-Control': 'no-store'
        });
        fs.createReadStream(scriptPath).pipe(res);
        return;
      }

      // ===== App API Endpoints =====
      if (method === 'GET' && pathname === '/api/bootstrap') {
        return sendJson(res, 200, {
          settings: store.getSettings(),
          providers: store.getPublicProviders(),
          threads: store.listThreads(),
          stats: store.getStats(),
          requiresKey: Boolean(accessKey)
        });
      }

      if (method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const settings = store.updateSettings(body);
        return sendJson(res, 200, {
          settings,
          providers: store.getPublicProviders()
        });
      }

      if (method === 'GET' && pathname === '/api/threads') {
        return sendJson(res, 200, { threads: store.listThreads() });
      }

      if (method === 'POST' && pathname === '/api/threads') {
        const body = await readJsonBody(req);
        const thread = store.createThread({ title: body.title });
        return sendJson(res, 201, { thread, threads: store.listThreads() });
      }

      const threadMatch = pathname.match(/^\/api\/threads\/([^/]+)$/);
      if (threadMatch) {
        const threadId = decodeURIComponent(threadMatch[1]);
        if (method === 'GET') {
          const thread = store.getThread(threadId);
          if (!thread) return sendJson(res, 404, { error: 'Conversación no encontrada.' });
          return sendJson(res, 200, { thread });
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          const thread = store.renameThread(threadId, body.title);
          if (!thread) return sendJson(res, 404, { error: 'Conversación no encontrada.' });
          return sendJson(res, 200, { thread, threads: store.listThreads() });
        }
        if (method === 'DELETE') {
          const ok = store.deleteThread(threadId);
          if (!ok) return sendJson(res, 404, { error: 'Conversación no encontrada.' });
          return sendJson(res, 200, { ok: true, threads: store.listThreads() });
        }
      }

      const chatMatch = pathname.match(/^\/api\/threads\/([^/]+)\/chat$/);
      if (method === 'POST' && chatMatch) {
        const threadId = decodeURIComponent(chatMatch[1]);
        const thread = store.getThread(threadId);
        if (!thread) return sendJson(res, 404, { error: 'Conversación no encontrada.' });

        const body = await readJsonBody(req);
        const content = typeof body.content === 'string' ? body.content.trim() : '';
        if (!content) {
          return sendJson(res, 400, { error: 'Escribí un mensaje antes de enviar.' });
        }

        const userMessage = store.appendMessage(threadId, { role: 'user', content });
        const conversationMessages = thread.messages.map((m) => ({
          role: m.role,
          content: m.content
        }));

        try {
          const result = await routeChatCompletion({
            store,
            messages: conversationMessages,
            preferredProviderId: body.preferredProviderId || 'auto',
            simulateQuotaIds: Array.isArray(body.simulateQuotaIds) ? body.simulateQuotaIds : [],
            fetchImpl
          });

          const assistantMessage = store.appendMessage(threadId, {
            role: 'assistant',
            content: result.content,
            meta: {
              providerId: result.providerId,
              providerName: result.providerName,
              model: result.model,
              latencyMs: result.latencyMs,
              hadFailover: result.hadFailover,
              demoMode: result.demoMode,
              attempts: result.attempts,
              usage: result.usage
            }
          });

          return sendJson(res, 200, {
            userMessage,
            assistantMessage,
            thread: store.getThread(threadId),
            threads: store.listThreads(),
            providers: store.getPublicProviders(),
            stats: store.getStats()
          });
        } catch (err) {
          // Persist error note in metadata? Keep thread clean by returning the error plus attempts log
          const errorMessage = store.appendMessage(threadId, {
            role: 'assistant',
            content: `No se pudo obtener respuesta en este intento: ${err.message}`,
            meta: {
              isError: true,
              hadFailover: (err.attempts || []).length > 1,
              attempts: err.attempts || []
            }
          });

          return sendJson(res, err.status || 502, {
            error: err.message,
            userMessage,
            assistantMessage: errorMessage,
            attempts: err.attempts || [],
            thread: store.getThread(threadId),
            threads: store.listThreads(),
            providers: store.getPublicProviders(),
            stats: store.getStats()
          });
        }
      }

      if (method === 'POST' && pathname === '/api/providers/reorder') {
        const body = await readJsonBody(req);
        const providers = store.reorderProviders(body.order);
        return sendJson(res, 200, { providers });
      }

      if (method === 'POST' && pathname === '/api/providers') {
        const body = await readJsonBody(req);
        try {
          const provider = store.addCustomProvider(body);
          return sendJson(res, 201, { provider, providers: store.getPublicProviders() });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      const resetMatch = pathname.match(/^\/api\/providers\/([^/]+)\/reset-cooldown$/);
      if (method === 'POST' && resetMatch) {
        const providerId = decodeURIComponent(resetMatch[1]);
        store.clearCooldown(providerId);
        return sendJson(res, 200, { providers: store.getPublicProviders() });
      }

      const testMatch = pathname.match(/^\/api\/providers\/([^/]+)\/test$/);
      if (method === 'POST' && testMatch) {
        const providerId = decodeURIComponent(testMatch[1]);
        const provider = store.getProviderById(providerId);
        if (!provider) return sendJson(res, 404, { error: 'Proveedor no encontrado.' });
        const { key } = store.resolveApiKey(providerId);
        if (!key) return sendJson(res, 400, { error: 'Este proveedor no tiene clave API configurada.' });

        const started = Date.now();
        try {
          const result = await invokeProvider({
            provider,
            apiKey: key,
            messages: [{ role: 'user', content: 'Respondé únicamente con la palabra: OK' }],
            systemPrompt: 'Respondé brevemente.',
            temperature: 0,
            maxTokens: 20,
            fetchImpl
          });
          store.recordAttempt(providerId, { ok: true, countRequest: false });
          return sendJson(res, 200, {
            ok: true,
            model: result.model,
            reply: result.content,
            latencyMs: Date.now() - started,
            providers: store.getPublicProviders()
          });
        } catch (err) {
          const info = classifyError(err);
          return sendJson(res, 400, {
            ok: false,
            error: `${info.label}: ${err.message}`,
            kind: info.kind,
            latencyMs: Date.now() - started
          });
        }
      }

      const providerMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
      if (providerMatch) {
        const providerId = decodeURIComponent(providerMatch[1]);
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          try {
            const provider = store.updateProvider(providerId, body);
            if (!provider) return sendJson(res, 404, { error: 'Proveedor no encontrado.' });
            return sendJson(res, 200, { provider, providers: store.getPublicProviders() });
          } catch (err) {
            return sendJson(res, 400, { error: err.message });
          }
        }
        if (method === 'DELETE') {
          try {
            const ok = store.deleteProvider(providerId);
            if (!ok) return sendJson(res, 404, { error: 'Proveedor no encontrado.' });
            return sendJson(res, 200, { ok: true, providers: store.getPublicProviders() });
          } catch (err) {
            return sendJson(res, 400, { error: err.message });
          }
        }
      }

      return sendJson(res, 404, { error: 'Ruta API no encontrada.' });
    } catch (err) {
      console.error('[NexoIA Error]', err);
      return sendJson(res, err.status || 500, { error: err.message || 'Error interno del servidor.' });
    }
  });

  return { server, store };
}

// Start when executed directly
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const { server, store } = createAppServer();
  server.listen(port, host, () => {
    const mode = store.getSettings().demoMode ? 'Simulador (Demo)' : 'Producción (APIs reales)';
    console.log(`NexoIA activo en http://${host}:${port} · Modo: ${mode}`);
  });
}
