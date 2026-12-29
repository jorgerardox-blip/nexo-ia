import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULT_PROVIDERS } from './providers.js';

export const DEFAULT_SYSTEM_PROMPT =
  'Sos un asistente útil, claro y conciso. Respondé en el mismo idioma que usa la persona (por defecto español). Tené en cuenta todo el hilo de conversación anterior aunque hayas reemplazado a otra IA por límite de cuota.';

export function maskApiKey(key) {
  if (!key || typeof key !== 'string') return '';
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

function defaultState() {
  return {
    settings: {
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
      demoMode: false,
      demoModeManual: false,
      temperature: 0.7,
      maxHistoryMessages: 40
    },
    providers: DEFAULT_PROVIDERS.map((p) => ({ ...p, savedApiKey: '' })),
    cooldowns: {}, // providerId -> { until, reason, kind, failCount, lastErrorAt, status }
    stats: {
      totalRequests: 0,
      totalFailovers: 0,
      byProvider: {} // providerId -> { ok, fail, quotaHits }
    },
    threads: []
  };
}

export class StateStore {
  constructor(filePath, { env = process.env, allowUiKeys = true } = {}) {
    this.filePath = filePath;
    this.env = env;
    this.allowUiKeys = allowUiKeys;
    this.state = defaultState();
    this.load();
  }

  load() {
    const fileExisted = fs.existsSync(this.filePath);
    try {
      if (fileExisted) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          this.state = this._mergeState(parsed);
        }
      }
    } catch (err) {
      console.error('[NexoIA] No se pudo leer el estado guardado, usando valores iniciales:', err.message);
      this.state = defaultState();
    }

    const anyRealKey = this.state.providers.some((p) => Boolean(this.resolveApiKey(p.id).key));
    if (!fileExisted) {
      if (!anyRealKey) {
        this.state.settings.demoMode = true;
      }
      this.save();
    } else if (!this.state.settings.demoModeManual && this.state.settings.demoMode && anyRealKey) {
      // Automatically switch to live mode when the user adds env/real API keys and restarts
      this.state.settings.demoMode = false;
      this.save();
    }
  }

  _mergeState(parsed) {
    const base = defaultState();
    const mergedSettings = { ...base.settings, ...(parsed.settings || {}) };

    // Keep user ordering, fill missing builtin providers at the end
    const existingList = Array.isArray(parsed.providers) ? parsed.providers : [];
    const seen = new Set();
    const mergedProviders = [];

    for (const item of existingList) {
      if (!item?.id) continue;
      const builtin = DEFAULT_PROVIDERS.find((d) => d.id === item.id);
      mergedProviders.push({
        ...(builtin || {}),
        ...item,
        savedApiKey: typeof item.savedApiKey === 'string' ? item.savedApiKey : ''
      });
      seen.add(item.id);
    }

    for (const d of DEFAULT_PROVIDERS) {
      if (!seen.has(d.id)) {
        mergedProviders.push({ ...d, savedApiKey: '' });
      }
    }

    return {
      settings: mergedSettings,
      providers: mergedProviders,
      cooldowns: parsed.cooldowns && typeof parsed.cooldowns === 'object' ? parsed.cooldowns : {},
      stats: {
        totalRequests: parsed.stats?.totalRequests || 0,
        totalFailovers: parsed.stats?.totalFailovers || 0,
        byProvider: parsed.stats?.byProvider && typeof parsed.stats.byProvider === 'object' ? parsed.stats.byProvider : {}
      },
      threads: Array.isArray(parsed.threads) ? parsed.threads : []
    };
  }

  save() {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  getSettings() {
    return { ...this.state.settings, allowUiKeys: this.allowUiKeys };
  }

  updateSettings(patch = {}) {
    if (typeof patch.systemPrompt === 'string') {
      this.state.settings.systemPrompt = patch.systemPrompt.slice(0, 4000);
    }
    if (typeof patch.demoMode === 'boolean') {
      this.state.settings.demoMode = patch.demoMode;
      this.state.settings.demoModeManual = true;
    }
    if (typeof patch.temperature === 'number' && Number.isFinite(patch.temperature)) {
      this.state.settings.temperature = Math.min(2, Math.max(0, patch.temperature));
    }
    if (typeof patch.maxHistoryMessages === 'number' && Number.isFinite(patch.maxHistoryMessages)) {
      this.state.settings.maxHistoryMessages = Math.min(100, Math.max(4, Math.round(patch.maxHistoryMessages)));
    }
    this.save();
    return this.getSettings();
  }

  getRawProviders() {
    return this.state.providers;
  }

  getProviderById(id) {
    return this.state.providers.find((p) => p.id === id) || null;
  }

  resolveApiKey(providerId) {
    const provider = this.getProviderById(providerId);
    if (!provider) return { key: '', source: 'none' };

    if (provider.envKey && this.env[provider.envKey]?.trim()) {
      return { key: this.env[provider.envKey].trim(), source: 'env' };
    }
    if (provider.savedApiKey?.trim()) {
      return { key: provider.savedApiKey.trim(), source: 'ui' };
    }
    return { key: '', source: 'none' };
  }

  getPublicProviders(now = Date.now()) {
    return this.state.providers.map((p) => {
      const { key, source } = this.resolveApiKey(p.id);
      const cd = this.state.cooldowns[p.id];
      const cooldownActive = Boolean(cd && cd.until > now);
      const stat = this.state.stats.byProvider[p.id] || { ok: 0, fail: 0, quotaHits: 0 };

      return {
        id: p.id,
        name: p.name,
        adapter: p.adapter,
        baseUrl: p.baseUrl,
        model: p.model,
        envKey: p.envKey || '',
        enabled: p.enabled !== false,
        freeTierNote: p.freeTierNote || '',
        signupUrl: p.signupUrl || '',
        timeoutMs: p.timeoutMs || 35000,
        maxTokens: p.maxTokens || 2048,
        builtin: Boolean(p.builtin),
        hasKey: Boolean(key),
        keySource: source,
        maskedKey: key ? maskApiKey(key) : '',
        status: !p.enabled
          ? 'disabled'
          : cooldownActive
            ? 'cooldown'
            : key || this.state.settings.demoMode
              ? 'ready'
              : 'missing_key',
        cooldown: cooldownActive
          ? {
              until: cd.until,
              remainingSec: Math.max(1, Math.ceil((cd.until - now) / 1000)),
              reason: cd.reason || 'En pausa por límite de cuota',
              kind: cd.kind || 'rate_limit',
              failCount: cd.failCount || 1
            }
          : null,
        stats: stat
      };
    });
  }

  updateProvider(id, patch = {}) {
    const idx = this.state.providers.findIndex((p) => p.id === id);
    if (idx === -1) return null;
    const p = this.state.providers[idx];

    if (typeof patch.enabled === 'boolean') p.enabled = patch.enabled;
    if (typeof patch.name === 'string' && patch.name.trim()) p.name = patch.name.trim().slice(0, 60);
    if (typeof patch.model === 'string' && patch.model.trim()) p.model = patch.model.trim().slice(0, 120);
    if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) {
      const url = patch.baseUrl.trim();
      if (/^https?:\/\//i.test(url)) p.baseUrl = url.replace(/\/+$/, '');
    }
    if (typeof patch.adapter === 'string' && ['openai_compat', 'gemini', 'anthropic'].includes(patch.adapter)) {
      p.adapter = patch.adapter;
    }
    if (typeof patch.timeoutMs === 'number' && Number.isFinite(patch.timeoutMs)) {
      p.timeoutMs = Math.min(120000, Math.max(5000, Math.round(patch.timeoutMs)));
    }
    if (typeof patch.apiKey === 'string') {
      if (!this.allowUiKeys) {
        throw new Error('Guardar claves desde la web está deshabilitado (ALLOW_UI_KEYS=false). Usá variables de entorno en la nube.');
      }
      p.savedApiKey = patch.apiKey.trim();
      if (p.savedApiKey && !this.state.settings.demoModeManual) {
        this.state.settings.demoMode = false;
      }
      // Clearing or updating key resets auth cooldown immediately
      if (this.state.cooldowns[id]?.kind === 'auth_error') {
        delete this.state.cooldowns[id];
      }
    }
    if (patch.clearSavedKey) {
      p.savedApiKey = '';
    }

    this.save();
    return this.getPublicProviders().find((item) => item.id === id);
  }

  addCustomProvider({ name, baseUrl, model, apiKey = '', adapter = 'openai_compat' }) {
    if (!name?.trim() || !baseUrl?.trim() || !model?.trim()) {
      throw new Error('Completá nombre, URL base y modelo para agregar una IA.');
    }
    if (!/^https?:\/\//i.test(baseUrl.trim())) {
      throw new Error('La URL base debe empezar con http:// o https://');
    }
    if (apiKey && !this.allowUiKeys) {
      throw new Error('Guardar claves desde la web está deshabilitado en este servidor.');
    }
    const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'custom';
    const id = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    const provider = {
      id,
      name: name.trim().slice(0, 60),
      adapter: ['openai_compat', 'gemini', 'anthropic'].includes(adapter) ? adapter : 'openai_compat',
      baseUrl: baseUrl.trim().replace(/\/+$/, ''),
      model: model.trim().slice(0, 120),
      envKey: '',
      enabled: true,
      freeTierNote: 'Proveedor personalizado',
      signupUrl: '',
      timeoutMs: 35000,
      maxTokens: 2048,
      builtin: false,
      savedApiKey: apiKey.trim()
    };
    this.state.providers.push(provider);
    this.save();
    return this.getPublicProviders().find((item) => item.id === id);
  }

  deleteProvider(id) {
    const p = this.getProviderById(id);
    if (!p) return false;
    if (p.builtin) throw new Error('Los proveedores base no se eliminan; podés desactivarlos.');
    this.state.providers = this.state.providers.filter((item) => item.id !== id);
    delete this.state.cooldowns[id];
    this.save();
    return true;
  }

  reorderProviders(orderIds) {
    if (!Array.isArray(orderIds) || orderIds.length === 0) return this.getPublicProviders();
    const map = new Map(this.state.providers.map((p) => [p.id, p]));
    const next = [];
    for (const id of orderIds) {
      if (map.has(id)) {
        next.push(map.get(id));
        map.delete(id);
      }
    }
    for (const remaining of map.values()) {
      next.push(remaining);
    }
    this.state.providers = next;
    this.save();
    return this.getPublicProviders();
  }

  isCoolingDown(providerId, now = Date.now()) {
    const cd = this.state.cooldowns[providerId];
    return Boolean(cd && cd.until > now);
  }

  markCooldown(providerId, { cooldownMs, reason, kind, status }, now = Date.now()) {
    if (!cooldownMs || cooldownMs <= 0) return;
    const prev = this.state.cooldowns[providerId];
    const failCount = prev && prev.until > now - 30 * 60 * 1000 ? (prev.failCount || 1) + 1 : 1;
    // Escalate cooldown gently on repeated hits (max 2 hours)
    const multiplier = kind === 'rate_limit' ? Math.min(8, Math.pow(2, failCount - 1)) : 1;
    const finalMs = Math.min(2 * 60 * 60 * 1000, Math.round(cooldownMs * multiplier));

    this.state.cooldowns[providerId] = {
      until: now + finalMs,
      reason: reason || 'En pausa',
      kind: kind || 'rate_limit',
      status: status || 0,
      failCount,
      lastErrorAt: now
    };
    this.save();
  }

  clearCooldown(providerId) {
    if (providerId === 'all') {
      this.state.cooldowns = {};
    } else {
      delete this.state.cooldowns[providerId];
    }
    this.save();
  }

  recordAttempt(providerId, { ok, isQuota = false, hadFailover = false, countRequest = false }) {
    if (countRequest) this.state.stats.totalRequests += 1;
    if (hadFailover) this.state.stats.totalFailovers += 1;
    if (!this.state.stats.byProvider[providerId]) {
      this.state.stats.byProvider[providerId] = { ok: 0, fail: 0, quotaHits: 0 };
    }
    const stat = this.state.stats.byProvider[providerId];
    if (ok) {
      stat.ok += 1;
      if (this.state.cooldowns[providerId]) {
        delete this.state.cooldowns[providerId];
      }
    } else {
      stat.fail += 1;
      if (isQuota) stat.quotaHits += 1;
    }
    this.save();
  }

  getStats() {
    return {
      totalRequests: this.state.stats.totalRequests,
      totalFailovers: this.state.stats.totalFailovers,
      byProvider: { ...this.state.stats.byProvider }
    };
  }

  // ===== Conversation Threads =====

  listThreads() {
    return [...this.state.threads]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((t) => {
        const lastAssistant = [...t.messages].reverse().find((m) => m.role === 'assistant');
        return {
          id: t.id,
          title: t.title,
          createdAt: t.createdAt,
          updatedAt: t.updatedAt,
          messageCount: t.messages.length,
          lastProviderName: lastAssistant?.meta?.providerName || null,
          lastModel: lastAssistant?.meta?.model || null
        };
      });
  }

  getThread(id) {
    return this.state.threads.find((t) => t.id === id) || null;
  }

  createThread({ title = 'Nueva conversación' } = {}) {
    const now = Date.now();
    const thread = {
      id: `thr_${crypto.randomBytes(6).toString('hex')}`,
      title: String(title || 'Nueva conversación').trim().slice(0, 80) || 'Nueva conversación',
      createdAt: now,
      updatedAt: now,
      messages: []
    };
    this.state.threads.unshift(thread);
    this.save();
    return thread;
  }

  renameThread(id, title) {
    const thread = this.getThread(id);
    if (!thread) return null;
    thread.title = String(title || '').trim().slice(0, 80) || thread.title;
    thread.updatedAt = Date.now();
    this.save();
    return thread;
  }

  deleteThread(id) {
    const before = this.state.threads.length;
    this.state.threads = this.state.threads.filter((t) => t.id !== id);
    if (this.state.threads.length === before) return false;
    this.save();
    return true;
  }

  appendMessage(threadId, { role, content, meta = null }) {
    const thread = this.getThread(threadId);
    if (!thread) return null;
    const msg = {
      id: `msg_${crypto.randomBytes(5).toString('hex')}`,
      role,
      content,
      createdAt: Date.now(),
      ...(meta ? { meta } : {})
    };
    thread.messages.push(msg);
    thread.updatedAt = msg.createdAt;
    // Auto-title thread from the first user message
    if (role === 'user' && thread.messages.filter((m) => m.role === 'user').length === 1 && thread.title === 'Nueva conversación') {
      const cleaned = content.replace(/\s+/g, ' ').trim();
      thread.title = cleaned.length > 48 ? `${cleaned.slice(0, 48)}…` : cleaned;
    }
    this.save();
    return msg;
  }
}
