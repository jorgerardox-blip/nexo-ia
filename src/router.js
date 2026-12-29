import { classifyError, invokeProvider, invokeSimulatedProvider } from './providers.js';

/**
 * Core failover router.
 * Sends the FULL normalized conversation thread to the highest-priority available AI.
 * If quota/rate-limit/outage occurs, puts that provider on cooldown and seamlessly
 * retries the exact same thread on the next provider in the chain.
 */
export async function routeChatCompletion({
  store,
  messages,
  systemPrompt,
  temperature,
  maxTokens,
  tools,
  toolChoice,
  preferredProviderId = null,
  simulateQuotaIds = [],
  demoModeOverride = null,
  fetchImpl = fetch,
  nowFn = () => Date.now()
}) {
  const settings = store.getSettings();
  const isDemo = demoModeOverride !== null ? Boolean(demoModeOverride) : Boolean(settings.demoMode);
  const maxHistory = settings.maxHistoryMessages || 40;

  // Keep leading system/developer messages intact when trimming long agent threads
  const systemMsgs = messages.filter((m) => m?.role === 'system' || m?.role === 'developer');
  const nonSystemMsgs = messages.filter((m) => m?.role !== 'system' && m?.role !== 'developer');
  const trimmedNonSystem = nonSystemMsgs.length > maxHistory ? nonSystemMsgs.slice(-maxHistory) : nonSystemMsgs;
  const trimmedMessages = [...systemMsgs, ...trimmedNonSystem];
  const finalSystemPrompt = systemPrompt !== undefined ? systemPrompt : settings.systemPrompt;
  const finalTemp = typeof temperature === 'number' ? temperature : settings.temperature;

  let orderedProviders = store.getRawProviders().filter((p) => p.enabled !== false);

  if (preferredProviderId && preferredProviderId !== 'auto') {
    const pinned = orderedProviders.find((p) => p.id === preferredProviderId);
    if (pinned) {
      orderedProviders = [pinned, ...orderedProviders.filter((p) => p.id !== preferredProviderId)];
    }
  }

  const attempts = [];
  const simulatedSet = new Set(Array.isArray(simulateQuotaIds) ? simulateQuotaIds : []);

  const candidates = [];
  for (const p of orderedProviders) {
    const { key } = store.resolveApiKey(p.id);
    if (!isDemo && !key) {
      attempts.push({
        providerId: p.id,
        providerName: p.name,
        model: p.model,
        status: 'skipped',
        reason: 'Sin clave API configurada',
        kind: 'missing_key',
        latencyMs: 0
      });
      continue;
    }

    const now = nowFn();
    if (store.isCoolingDown(p.id, now)) {
      const cd = store.state.cooldowns[p.id];
      const remainingSec = Math.max(1, Math.ceil((cd.until - now) / 1000));
      attempts.push({
        providerId: p.id,
        providerName: p.name,
        model: p.model,
        status: 'skipped',
        reason: `En pausa (${cd.reason} · ${remainingSec}s restantes)`,
        kind: cd.kind || 'cooldown',
        latencyMs: 0
      });
      continue;
    }

    candidates.push({ provider: p, apiKey: key });
  }

  if (candidates.length === 0) {
    const hadAnyCooldown = attempts.some((a) => a.status === 'skipped' && a.kind !== 'missing_key');
    const err = new Error(
      hadAnyCooldown
        ? 'Todas las IAs configuradas agotaron su cuota temporalmente y están en pausa. Esperá unos segundos o reactivá una desde Configuración.'
        : 'No hay ninguna IA lista. Agregá al menos una clave API (Gemini, Groq u OpenRouter) o activá el Modo Simulador.'
    );
    err.status = hadAnyCooldown ? 429 : 400;
    err.attempts = attempts;
    throw err;
  }

  let failureCount = 0;
  for (const { provider, apiKey } of candidates) {
    const started = nowFn();
    try {
      const result = isDemo
        ? await invokeSimulatedProvider({
            provider,
            messages: trimmedMessages,
            shouldSimulateQuota: simulatedSet.has(provider.id)
          })
        : await invokeProvider({
            provider,
            apiKey,
            messages: trimmedMessages,
            systemPrompt: finalSystemPrompt,
            temperature: finalTemp,
            maxTokens,
            tools,
            toolChoice,
            fetchImpl
          });

      const latencyMs = Math.max(1, nowFn() - started);
      const hadFailover = failureCount > 0 || attempts.some((a) => a.status === 'skipped' && a.kind !== 'missing_key');

      attempts.push({
        providerId: provider.id,
        providerName: provider.name,
        model: result.model || provider.model,
        status: 'ok',
        reason: hadFailover ? 'Respondió como respaldo manteniendo el hilo' : 'Respondió normalmente',
        kind: 'ok',
        latencyMs
      });

      store.recordAttempt(provider.id, {
        ok: true,
        hadFailover,
        countRequest: true
      });

      return {
        content: result.content,
        toolCalls: result.toolCalls || null,
        finishReason: result.finishReason || (result.toolCalls ? 'tool_calls' : 'stop'),
        providerId: provider.id,
        providerName: provider.name,
        model: result.model || provider.model,
        usage: result.usage || null,
        latencyMs,
        demoMode: isDemo,
        hadFailover,
        attempts
      };
    } catch (err) {
      const latencyMs = Math.max(1, nowFn() - started);
      const info = classifyError(err);
      const isQuota = info.kind === 'rate_limit' || info.kind === 'quota_exhausted';
      failureCount += 1;

      attempts.push({
        providerId: provider.id,
        providerName: provider.name,
        model: provider.model,
        status: 'failed',
        reason: `${info.label}: ${err.message}`,
        kind: info.kind,
        httpStatus: err.status || 0,
        latencyMs
      });

      store.recordAttempt(provider.id, { ok: false, isQuota });

      if (info.cooldownMs > 0) {
        store.markCooldown(
          provider.id,
          {
            cooldownMs: info.cooldownMs,
            reason: info.label,
            kind: info.kind,
            status: err.status || 0
          },
          nowFn()
        );
      }

      if (!info.shouldFailover) {
        err.status = err.status || 400;
        err.attempts = attempts;
        throw err;
      }
      // Continue loop to next provider with exact same full conversation thread
    }
  }

  const finalErr = new Error(
    'Todas las IAs disponibles fallaron o agotaron su cuota en este intento. Revisá el detalle del salto o agregá otro proveedor de respaldo.'
  );
  finalErr.status = 502;
  finalErr.attempts = attempts;
  throw finalErr;
}
