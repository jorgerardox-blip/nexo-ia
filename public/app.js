const STORAGE_KEY = 'nexo_access_key';
const THEME_KEY = 'nexo_theme';

const state = {
  accessKey: localStorage.getItem(STORAGE_KEY) || '',
  settings: null,
  providers: [],
  threads: [],
  activeThread: null,
  stats: { totalRequests: 0, totalFailovers: 0 },
  simulateNextPrimary: false,
  isSending: false,
  openTraceIds: new Set()
};

const el = (id) => document.getElementById(id);

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderMarkdown(raw) {
  const escaped = escapeHtml(raw);
  const codeBlocks = [];
  let text = escaped.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${code.trimEnd()}</code></pre>`);
    return `@@CODE_BLOCK_${idx}@@`;
  });

  // Inline code
  text = text.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  // Bold & italic
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  // Blockquotes
  text = text.replace(/^&gt;\s?(.*)$/gm, '<blockquote>$1</blockquote>');
  // Simple markdown links (only https/http)
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

  // Paragraphs & lists
  const lines = text.split('\n');
  const out = [];
  let inList = false;
  for (const line of lines) {
    if (/^\s*[-*]\s+/.test(line)) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${line.replace(/^\s*[-*]\s+/, '')}</li>`);
      continue;
    }
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
    if (line.startsWith('@@CODE_BLOCK_') || line.startsWith('<blockquote>')) {
      out.push(line);
    } else if (line.trim() === '') {
      continue;
    } else {
      out.push(`<p>${line}</p>`);
    }
  }
  if (inList) out.push('</ul>');

  return out
    .join('')
    .replace(/@@CODE_BLOCK_(\d+)@@/g, (_, i) => codeBlocks[Number(i)] || '');
}

let toastTimer = null;
function showToast(message) {
  const toast = el('toast');
  toast.textContent = message;
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 2800);
}

async function api(url, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (state.accessKey) {
    headers['x-access-key'] = state.accessKey;
  }
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    el('auth-gate').classList.remove('hidden');
    throw new Error(data.error || 'Se requiere clave de acceso.');
  }
  if (!res.ok) {
    const err = new Error(data.error || `Error HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return data;
}

function formatSeconds(sec) {
  if (sec >= 3600) return `${Math.ceil(sec / 3600)}h`;
  if (sec >= 60) return `${Math.ceil(sec / 60)}m`;
  return `${sec}s`;
}

function statusLabel(status) {
  if (status === 'ready') return 'Lista';
  if (status === 'cooldown') return 'En pausa';
  if (status === 'disabled') return 'Apagada';
  return 'Sin clave';
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(THEME_KEY, theme);
  const isDark = theme === 'dark';
  el('theme-icon-sun').classList.toggle('hidden', isDark);
  el('theme-icon-moon').classList.toggle('hidden', !isDark);
}

function renderSidebar() {
  el('thread-count').textContent = String(state.threads.length);
  const threadList = el('thread-list');
  threadList.innerHTML = '';

  for (const t of state.threads) {
    const row = document.createElement('div');
    row.className = `thread-item ${state.activeThread?.id === t.id ? 'active' : ''}`;
    row.innerHTML = `
      <div class="thread-item-main">
        <div class="thread-item-title">${escapeHtml(t.title)}</div>
        <div class="thread-item-sub">${t.messageCount} msj${t.lastProviderName ? ` · ${escapeHtml(t.lastProviderName)}` : ''}</div>
      </div>
      <button class="thread-delete-btn" title="Eliminar hilo" aria-label="Eliminar ${escapeHtml(t.title)}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
      </button>
    `;
    row.querySelector('.thread-item-main').addEventListener('click', () => loadThread(t.id));
    row.querySelector('.thread-delete-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteThread(t.id);
    });
    threadList.appendChild(row);
  }

  // Mini chain status list
  const chainList = el('sidebar-chain-list');
  chainList.innerHTML = '';
  let anyCooldown = false;

  for (const p of state.providers.filter((x) => x.enabled)) {
    if (p.status === 'cooldown') anyCooldown = true;
    const li = document.createElement('li');
    li.className = 'mini-chain-item';
    const badgeText =
      p.status === 'cooldown' && p.cooldown
        ? formatSeconds(p.cooldown.remainingSec)
        : p.status === 'ready'
          ? 'OK'
          : '—';
    li.innerHTML = `
      <div class="mini-chain-left">
        <span class="status-dot ${p.status}"></span>
        <span class="mini-chain-name">${escapeHtml(p.name)}</span>
      </div>
      <span class="mini-chain-badge ${p.status}">${escapeHtml(badgeText)}</span>
    `;
    chainList.appendChild(li);
  }

  el('btn-reset-all-cooldowns').classList.toggle('hidden', !anyCooldown);
}

function renderTopbar() {
  const title = state.activeThread?.title || 'Nueva conversación';
  el('active-thread-title').textContent = title;

  const readyList = state.providers.filter((p) => p.status === 'ready');
  const nextProvider = readyList[0];
  const indicator = el('mode-indicator');
  if (state.settings?.demoMode) {
    indicator.innerHTML = `<span class="status-dot ready"></span> Simulador activo · Siguiente: ${escapeHtml(nextProvider ? nextProvider.name : 'ninguna')}`;
  } else if (nextProvider) {
    indicator.innerHTML = `<span class="status-dot ready"></span> Activa: ${escapeHtml(nextProvider.name)} (${readyList.length} listas)`;
  } else {
    indicator.innerHTML = `<span class="status-dot cooldown"></span> Sin IAs listas · configurá una clave`;
  }

  // Update preferred provider select
  const select = el('preferred-provider-select');
  const prev = select.value;
  select.innerHTML = '<option value="auto">Automático (failover)</option>';
  for (const p of state.providers.filter((x) => x.enabled)) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `Iniciar con ${p.name}`;
    select.appendChild(opt);
  }
  if ([...select.options].some((o) => o.value === prev)) select.value = prev;

  // Demo banner visibility
  el('demo-banner').classList.toggle('hidden', !state.settings?.demoMode);
  const simBtn = el('btn-simulate-next');
  simBtn.setAttribute('aria-pressed', String(state.simulateNextPrimary));
  simBtn.innerHTML = `<span class="chip-dot"></span> ${
    state.simulateNextPrimary ? 'Se simulará cuota agotada (429)' : 'Simular cuota agotada en IA #1'
  }`;
}

function renderMessages() {
  const container = el('messages-container');
  const messages = state.activeThread?.messages || [];

  if (messages.length === 0) {
    const chainPreview = state.providers
      .filter((p) => p.enabled)
      .slice(0, 4)
      .map((p, i) => `${i > 0 ? '<span class="flow-arrow">→</span>' : ''}<span class="flow-node"><span class="status-dot ${p.status}"></span>${escapeHtml(p.name)}</span>`)
      .join('');

    container.innerHTML = `
      <div class="welcome-state">
        <h2 class="welcome-title">Un solo hilo de conversación para todas tus IAs.</h2>
        <p class="welcome-copy">
          NexoIA mantiene el historial completo en el servidor. Cuando una IA agota su cuota o devuelve error 429, la pone en pausa y salta automáticamente a la siguiente sin perder contexto.
        </p>
        <div class="welcome-flow">${chainPreview}</div>
        <div class="prompt-suggestions">
          <button type="button" class="suggestion-card" data-prompt="Hola, quiero planear una app web sencilla para administrar mis gastos diarios. ¿Por dónde empiezo?">
            <strong>Empezar un proyecto</strong>
            <span>Probá el hilo continuo con varias preguntas seguidas</span>
          </button>
          <button type="button" class="suggestion-card" data-prompt="Explicame en 3 pasos cómo funciona el salto automático entre IAs cuando se agota una cuota.">
            <strong>Entender el failover</strong>
            <span>Cómo NexoIA conserva la conversación entre proveedores</span>
          </button>
          <button type="button" class="suggestion-card" data-prompt="Escribí un resumen ejecutivo de 4 puntos sobre las ventajas de combinar Gemini, Groq y OpenRouter.">
            <strong>Combinar cuotas gratis</strong>
            <span>Aprovechá múltiples APIs desde un único endpoint</span>
          </button>
        </div>
      </div>
    `;
    container.querySelectorAll('.suggestion-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        el('chat-input').value = btn.dataset.prompt || '';
        autoResizeTextarea();
        el('chat-input').focus();
      });
    });
    return;
  }

  const inner = document.createElement('div');
  inner.className = 'messages-inner';

  for (const msg of messages) {
    const row = document.createElement('div');
    const isError = Boolean(msg.meta?.isError);
    row.className = `msg-row ${msg.role}${isError ? ' error' : ''}`;

    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble';
    if (msg.role === 'assistant') {
      bubble.classList.add('md');
      bubble.innerHTML = renderMarkdown(msg.content);
    } else {
      bubble.textContent = msg.content;
    }
    row.appendChild(bubble);

    if (msg.role === 'assistant' && msg.meta) {
      const meta = document.createElement('div');
      meta.className = 'msg-meta';

      if (msg.meta.providerName) {
        const pill = document.createElement('span');
        pill.className = 'provider-pill';
        pill.textContent = `${msg.meta.providerName} · ${msg.meta.model || ''}`;
        meta.appendChild(pill);
      }

      if (msg.meta.latencyMs) {
        const lat = document.createElement('span');
        lat.textContent = `${(msg.meta.latencyMs / 1000).toFixed(2)}s`;
        meta.appendChild(lat);
      }

      const attempts = msg.meta.attempts || [];
      if (msg.meta.hadFailover || attempts.some((a) => a.status === 'failed')) {
        const failPill = document.createElement('button');
        failPill.type = 'button';
        failPill.className = 'failover-pill';
        const skippedNames = attempts.filter((a) => a.status !== 'ok').map((a) => a.providerName);
        failPill.textContent = `⚡ Saltó de ${skippedNames[0] || 'IA previa'} → ${msg.meta.providerName || 'respaldo'}`;
        failPill.addEventListener('click', () => {
          if (state.openTraceIds.has(msg.id)) {
            state.openTraceIds.delete(msg.id);
          } else {
            state.openTraceIds.add(msg.id);
          }
          renderMessages();
        });
        meta.appendChild(failPill);
      }

      row.appendChild(meta);

      if (state.openTraceIds.has(msg.id) && attempts.length > 0) {
        const trace = document.createElement('div');
        trace.className = 'trace-details';
        for (const a of attempts) {
          const tRow = document.createElement('div');
          tRow.className = 'trace-row';
          tRow.innerHTML = `
            <div><strong>${escapeHtml(a.providerName)}</strong> · <span class="muted">${escapeHtml(a.reason)}</span></div>
            <span class="trace-status ${escapeHtml(a.status)}">${escapeHtml(a.status)}</span>
          `;
          trace.appendChild(tRow);
        }
        row.appendChild(trace);
      }
    }

    inner.appendChild(row);
  }

  if (state.isSending) {
    const typing = document.createElement('div');
    typing.className = 'typing-row';
    typing.innerHTML = `<div class="typing-dots"><span></span><span></span><span></span></div><span>Enviando hilo al enrutador NexoIA…</span>`;
    inner.appendChild(typing);
  }

  container.innerHTML = '';
  container.appendChild(inner);
  container.scrollTop = container.scrollHeight;
}

function renderSettings() {
  // Stats
  el('stats-strip').innerHTML = `
    <div class="stat-box">
      <div class="stat-value">${state.stats.totalRequests || 0}</div>
      <div class="stat-label">Respuestas totales</div>
    </div>
    <div class="stat-box">
      <div class="stat-value">${state.stats.totalFailovers || 0}</div>
      <div class="stat-label">Saltos por cuota</div>
    </div>
    <div class="stat-box">
      <div class="stat-value">${state.providers.filter((p) => p.status === 'ready').length}</div>
      <div class="stat-label">IAs listas ahora</div>
    </div>
  `;

  // General form
  if (state.settings) {
    el('setting-demo-mode').checked = Boolean(state.settings.demoMode);
    el('setting-system-prompt').value = state.settings.systemPrompt || '';
    el('setting-temperature').value = String(state.settings.temperature ?? 0.7);
    el('setting-max-history').value = String(state.settings.maxHistoryMessages ?? 40);
  }

  // Cloud & Codex endpoint previews
  const origin = window.location.origin;
  if (el('codex-config-code')) {
    el('codex-config-code').textContent = `model = "auto"
model_provider = "nexo"

[model_providers.nexo]
name = "NexoIA"
base_url = "${origin}/v1"
env_key = "NEXO_API_KEY"
wire_api = "responses"`;
  }
  if (el('opencode-config-code')) {
    el('opencode-config-code').textContent = `{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "nexo": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "NexoIA (Failover)",
      "options": {
        "baseURL": "${origin}/v1",
        "apiKey": "{env:NEXO_API_KEY}"
      },
      "models": {
        "auto": { "name": "NexoIA Auto (salto de cuota)" }
      }
    }
  },
  "model": "nexo/auto"
}`;
  }
  if (el('mouse-agent-code')) {
    el('mouse-agent-code').textContent = `pip install pyautogui mss pillow
python nexo-mouse-agent.py \\
  --url ${origin} \\
  --key TU_APP_ACCESS_KEY \\
  --goal "Abrí el bloc de notas y escribí hola"`;
  }
  el('cloud-endpoint-code').textContent = `Base URL: ${origin}/v1
Model:    auto
API Key:  TU_APP_ACCESS_KEY

curl ${origin}/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer TU_APP_ACCESS_KEY" \\
  -d '{
    "model": "auto",
    "messages": [{"role": "user", "content": "Hola"}]
  }'`;

  // Providers editor
  const editor = el('providers-editor');
  editor.innerHTML = '';
  const allowUiKeys = state.settings?.allowUiKeys !== false;

  state.providers.forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'provider-card';
    const keyBadge =
      p.keySource === 'env'
        ? `Variable ${p.envKey}`
        : p.keySource === 'ui'
          ? `Guardada (${p.maskedKey})`
          : p.envKey
            ? `Sin clave (${p.envKey})`
            : 'Sin clave';

    card.innerHTML = `
      <div class="provider-card-top">
        <div class="provider-card-title">
          <span class="rank-num">#${idx + 1}</span>
          <strong>${escapeHtml(p.name)}</strong>
          <span class="status-tag ${p.status}">${statusLabel(p.status)}${p.cooldown ? ` · ${formatSeconds(p.cooldown.remainingSec)}` : ''}</span>
        </div>
        <div class="provider-controls">
          <button type="button" class="icon-btn btn-up" title="Subir prioridad" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="icon-btn btn-down" title="Bajar prioridad" ${idx === state.providers.length - 1 ? 'disabled' : ''}>↓</button>
          <input type="checkbox" class="switch btn-toggle" ${p.enabled ? 'checked' : ''} aria-label="Activar ${escapeHtml(p.name)}" />
        </div>
      </div>
      <div class="provider-fields">
        <label class="field">
          <span>Modelo</span>
          <input type="text" class="input-model" value="${escapeHtml(p.model)}" />
        </label>
        <label class="field">
          <span>Clave API · ${escapeHtml(keyBadge)}</span>
          <input type="password" class="input-key" placeholder="${p.keySource === 'env' ? 'Definida en la nube (.env)' : 'Pegar clave API...'}" ${!allowUiKeys ? 'disabled' : ''} />
        </label>
      </div>
      <div class="provider-card-footer">
        <span>${escapeHtml(p.freeTierNote || '')}${p.signupUrl ? ` · <a href="${escapeHtml(p.signupUrl)}" target="_blank" rel="noopener noreferrer">Conseguir clave</a>` : ''}</span>
        <div class="provider-actions-inline">
          ${p.status === 'cooldown' ? `<button type="button" class="btn btn-ghost btn-reset-cd">Reactivar</button>` : ''}
          ${p.hasKey ? `<button type="button" class="btn btn-ghost btn-test">Probar</button>` : ''}
          <button type="button" class="btn btn-secondary btn-save-provider">Guardar</button>
          ${!p.builtin ? `<button type="button" class="btn btn-danger-ghost btn-delete-provider">Eliminar</button>` : ''}
        </div>
      </div>
    `;

    card.querySelector('.btn-up').addEventListener('click', () => moveProvider(idx, -1));
    card.querySelector('.btn-down').addEventListener('click', () => moveProvider(idx, 1));
    card.querySelector('.btn-toggle').addEventListener('change', async (e) => {
      await updateProvider(p.id, { enabled: e.target.checked });
    });

    card.querySelector('.btn-save-provider').addEventListener('click', async () => {
      const model = card.querySelector('.input-model').value.trim();
      const apiKey = card.querySelector('.input-key').value.trim();
      const patch = { model };
      if (apiKey) patch.apiKey = apiKey;
      await updateProvider(p.id, patch);
      card.querySelector('.input-key').value = '';
      showToast(`${p.name} actualizado`);
    });

    const resetBtn = card.querySelector('.btn-reset-cd');
    if (resetBtn) {
      resetBtn.addEventListener('click', async () => {
        const data = await api(`/api/providers/${encodeURIComponent(p.id)}/reset-cooldown`, { method: 'POST' });
        state.providers = data.providers;
        renderAll();
        showToast(`${p.name} reactivado`);
      });
    }

    const testBtn = card.querySelector('.btn-test');
    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        testBtn.disabled = true;
        testBtn.textContent = 'Probando…';
        try {
          const data = await api(`/api/providers/${encodeURIComponent(p.id)}/test`, { method: 'POST' });
          state.providers = data.providers;
          renderAll();
          showToast(`${p.name} OK (${data.latencyMs}ms)`);
        } catch (err) {
          showToast(`Error en ${p.name}: ${err.message}`);
        } finally {
          testBtn.disabled = false;
          testBtn.textContent = 'Probar';
        }
      });
    }

    const delBtn = card.querySelector('.btn-delete-provider');
    if (delBtn) {
      delBtn.addEventListener('click', async () => {
        const data = await api(`/api/providers/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
        state.providers = data.providers;
        renderAll();
        showToast(`${p.name} eliminado`);
      });
    }

    editor.appendChild(card);
  });
}

function renderAll() {
  renderSidebar();
  renderTopbar();
  renderMessages();
  if (!el('settings-overlay').classList.contains('hidden')) {
    renderSettings();
  }
}

async function moveProvider(index, delta) {
  const next = [...state.providers];
  const target = index + delta;
  if (target < 0 || target >= next.length) return;
  [next[index], next[target]] = [next[target], next[index]];
  const order = next.map((p) => p.id);
  const data = await api('/api/providers/reorder', {
    method: 'POST',
    body: JSON.stringify({ order })
  });
  state.providers = data.providers;
  renderAll();
}

async function updateProvider(id, patch) {
  try {
    const data = await api(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
    state.providers = data.providers;
    renderAll();
  } catch (err) {
    showToast(err.message);
  }
}

async function bootstrap() {
  try {
    const auth = await fetch('/api/auth/status', {
      headers: state.accessKey ? { 'x-access-key': state.accessKey } : {}
    }).then((r) => r.json());

    if (auth.requiresKey && !auth.authenticated) {
      el('auth-gate').classList.remove('hidden');
      return;
    }

    el('auth-gate').classList.add('hidden');
    const data = await api('/api/bootstrap');
    state.settings = data.settings;
    state.providers = data.providers;
    state.threads = data.threads;
    state.stats = data.stats;

    if (state.threads.length > 0) {
      await loadThread(state.threads[0].id);
    } else {
      await createNewThread();
    }
    renderAll();
  } catch (err) {
    showToast(err.message);
  }
}

async function loadThread(id) {
  try {
    const data = await api(`/api/threads/${encodeURIComponent(id)}`);
    state.activeThread = data.thread;
    closeMobileSidebar();
    renderAll();
  } catch (err) {
    showToast(err.message);
  }
}

async function createNewThread() {
  const data = await api('/api/threads', {
    method: 'POST',
    body: JSON.stringify({ title: 'Nueva conversación' })
  });
  state.threads = data.threads;
  state.activeThread = data.thread;
  closeMobileSidebar();
  renderAll();
  el('chat-input').focus();
}

async function deleteThread(id) {
  const data = await api(`/api/threads/${encodeURIComponent(id)}`, { method: 'DELETE' });
  state.threads = data.threads;
  if (state.activeThread?.id === id) {
    if (state.threads.length > 0) {
      await loadThread(state.threads[0].id);
    } else {
      await createNewThread();
    }
  } else {
    renderAll();
  }
}

async function sendMessage(e) {
  e?.preventDefault();
  if (state.isSending) return;
  const input = el('chat-input');
  const content = input.value.trim();
  if (!content) return;

  if (!state.activeThread) {
    await createNewThread();
  }

  // Determine which provider to simulate quota error on if toggled
  const preferred = el('preferred-provider-select').value;
  let simulateQuotaIds = [];
  if (state.settings?.demoMode && state.simulateNextPrimary) {
    const ready = state.providers.filter((p) => p.status === 'ready');
    const first =
      preferred !== 'auto'
        ? ready.find((p) => p.id === preferred) || ready[0]
        : ready[0];
    if (first) simulateQuotaIds = [first.id];
  }

  // Optimistic user bubble
  state.activeThread.messages.push({
    id: `temp_${Date.now()}`,
    role: 'user',
    content
  });
  input.value = '';
  autoResizeTextarea();
  state.isSending = true;
  el('btn-send').disabled = true;
  renderMessages();

  try {
    const data = await api(`/api/threads/${encodeURIComponent(state.activeThread.id)}/chat`, {
      method: 'POST',
      body: JSON.stringify({
        content,
        preferredProviderId: preferred,
        simulateQuotaIds
      })
    });
    state.activeThread = data.thread;
    state.threads = data.threads;
    state.providers = data.providers;
    state.stats = data.stats;
    state.simulateNextPrimary = false;

    if (data.assistantMessage?.meta?.hadFailover) {
      showToast(`Cuota agotada → saltó a ${data.assistantMessage.meta.providerName}`);
    }
  } catch (err) {
    if (err.data?.thread) {
      state.activeThread = err.data.thread;
    } else if (state.activeThread) {
      state.activeThread.messages.push({
        id: `err_${Date.now()}`,
        role: 'assistant',
        content: `No se pudo enviar el mensaje: ${err.message}`,
        meta: { isError: true }
      });
    }
    if (err.data?.providers) state.providers = err.data.providers;
    if (err.data?.stats) state.stats = err.data.stats;
    showToast(err.message);
  } finally {
    state.isSending = false;
    el('btn-send').disabled = false;
    renderAll();
  }
}

function autoResizeTextarea() {
  const ta = el('chat-input');
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`;
}

function exportActiveThread() {
  if (!state.activeThread || state.activeThread.messages.length === 0) {
    showToast('No hay mensajes para exportar todavía');
    return;
  }
  const lines = [`# ${state.activeThread.title}`, ''];
  for (const m of state.activeThread.messages) {
    const header =
      m.role === 'user'
        ? '## Vos'
        : `## ${m.meta?.providerName || 'IA'}${m.meta?.model ? ` (\`${m.meta.model}\`)` : ''}`;
    lines.push(header, '', m.content, '');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `nexo-ia-${state.activeThread.id}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function openMobileSidebar() {
  el('sidebar').classList.add('open');
  el('sidebar-backdrop').classList.remove('hidden');
}

function closeMobileSidebar() {
  el('sidebar').classList.remove('open');
  el('sidebar-backdrop').classList.add('hidden');
}

// Event Wiring
el('btn-new-thread').addEventListener('click', createNewThread);
el('chat-form').addEventListener('submit', sendMessage);
el('chat-input').addEventListener('input', autoResizeTextarea);
el('chat-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

el('btn-simulate-next').addEventListener('click', () => {
  state.simulateNextPrimary = !state.simulateNextPrimary;
  renderTopbar();
});

el('btn-export-thread').addEventListener('click', exportActiveThread);
el('btn-theme-toggle').addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme');
  applyTheme(cur === 'dark' ? 'light' : 'dark');
});

el('btn-open-sidebar').addEventListener('click', openMobileSidebar);
el('btn-close-sidebar').addEventListener('click', closeMobileSidebar);
el('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

el('btn-open-settings').addEventListener('click', () => {
  el('settings-overlay').classList.remove('hidden');
  renderSettings();
});

el('btn-close-settings').addEventListener('click', () => {
  el('settings-overlay').classList.add('hidden');
});

el('settings-overlay').addEventListener('click', (e) => {
  if (e.target === el('settings-overlay')) {
    el('settings-overlay').classList.add('hidden');
  }
});

el('btn-reset-all-cooldowns').addEventListener('click', async () => {
  const data = await api('/api/providers/all/reset-cooldown', { method: 'POST' });
  state.providers = data.providers;
  renderAll();
  showToast('Todas las IAs reactivadas');
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.remove('active');
      t.setAttribute('aria-selected', 'false');
    });
    tab.classList.add('active');
    tab.setAttribute('aria-selected', 'true');
    const target = tab.dataset.tab;
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
    el(`tab-${target}`).classList.remove('hidden');
  });
});

el('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({
        demoMode: el('setting-demo-mode').checked,
        systemPrompt: el('setting-system-prompt').value,
        temperature: Number(el('setting-temperature').value),
        maxHistoryMessages: Number(el('setting-max-history').value)
      })
    });
    state.settings = data.settings;
    state.providers = data.providers;
    renderAll();
    showToast('Ajustes guardados');
  } catch (err) {
    showToast(err.message);
  }
});

el('add-provider-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/providers', {
      method: 'POST',
      body: JSON.stringify({
        name: el('custom-name').value,
        model: el('custom-model').value,
        baseUrl: el('custom-base-url').value,
        apiKey: el('custom-api-key').value
      })
    });
    state.providers = data.providers;
    e.target.reset();
    renderAll();
    showToast(`${data.provider.name} agregado`);
  } catch (err) {
    showToast(err.message);
  }
});

document.querySelectorAll('[data-copy-target]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const text = el(btn.dataset.copyTarget).textContent || '';
    await navigator.clipboard.writeText(text);
    showToast('Copiado al portapapeles');
  });
});

if (el('btn-download-mouse-agent')) {
  el('btn-download-mouse-agent').addEventListener('click', async () => {
    try {
      const headers = state.accessKey ? { 'x-access-key': state.accessKey } : {};
      const res = await fetch('/api/download/mouse-agent', { headers });
      if (!res.ok) throw new Error('No se pudo descargar el script.');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'nexo-mouse-agent.py';
      a.click();
      URL.revokeObjectURL(a.href);
      showToast('Descargado nexo-mouse-agent.py');
    } catch (err) {
      showToast(err.message);
    }
  });
}

el('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const key = el('auth-key-input').value.trim();
  state.accessKey = key;
  localStorage.setItem(STORAGE_KEY, key);
  const res = await fetch('/api/auth/status', { headers: { 'x-access-key': key } }).then((r) => r.json());
  if (!res.authenticated) {
    el('auth-error').textContent = 'Clave incorrecta. Verificá APP_ACCESS_KEY.';
    el('auth-error').classList.remove('hidden');
    return;
  }
  el('auth-error').classList.add('hidden');
  bootstrap();
});

// Keep cooldown countdown timers live every 5 seconds without interrupting typing
setInterval(async () => {
  if (!state.providers.some((p) => p.status === 'cooldown')) return;
  try {
    const data = await api('/api/bootstrap');
    state.providers = data.providers;
    renderSidebar();
    renderTopbar();
    if (!el('settings-overlay').classList.contains('hidden')) {
      renderSettings();
    }
  } catch {
    // Ignore transient poll errors
  }
}, 5000);

initTheme();
bootstrap();
