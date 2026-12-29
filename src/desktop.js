import { routeChatCompletion } from './router.js';

export const ALLOWED_COMPUTER_ACTIONS = [
  'click',
  'double_click',
  'right_click',
  'move',
  'drag',
  'type',
  'key',
  'hotkey',
  'scroll',
  'wait',
  'done'
];

export const COMPUTER_ACTION_TOOL = {
  type: 'function',
  function: {
    name: 'computer_action',
    description: 'Ejecuta la siguiente acción de mouse, teclado o scroll sobre la pantalla del usuario para completar su objetivo.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ALLOWED_COMPUTER_ACTIONS,
          description: 'Tipo de acción a ejecutar.'
        },
        x: {
          type: 'number',
          description: 'Coordenada horizontal en píxeles (0 a width).'
        },
        y: {
          type: 'number',
          description: 'Coordenada vertical en píxeles (0 a height).'
        },
        to_x: {
          type: 'number',
          description: 'Coordenada X destino (solo para drag).'
        },
        to_y: {
          type: 'number',
          description: 'Coordenada Y destino (solo para drag).'
        },
        text: {
          type: 'string',
          description: 'Texto a escribir (para type).'
        },
        key: {
          type: 'string',
          description: 'Tecla individual (ej: enter, tab, escape, backspace).'
        },
        keys: {
          type: 'array',
          items: { type: 'string' },
          description: 'Combinación de teclas (ej: ["ctrl", "c"] o ["alt", "tab"]).'
        },
        delta_y: {
          type: 'number',
          description: 'Desplazamiento vertical de scroll (positivo arriba, negativo abajo).'
        },
        reason: {
          type: 'string',
          description: 'Explicación breve en español de qué ves y por qué hacés esta acción.'
        }
      },
      required: ['action', 'reason']
    }
  }
};

function clampCoord(val, max) {
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  const upper = Number.isFinite(max) && max > 0 ? max : 1920;
  return Math.max(0, Math.min(upper, Math.round(num)));
}

export function normalizeComputerAction(raw, { width = 1280, height = 720 } = {}) {
  const actionType = ALLOWED_COMPUTER_ACTIONS.includes(raw?.action) ? raw.action : 'wait';
  const out = {
    action: actionType,
    reason: typeof raw?.reason === 'string' && raw.reason.trim() ? raw.reason.trim().slice(0, 400) : 'Sin detalle'
  };

  if (['click', 'double_click', 'right_click', 'move', 'drag'].includes(actionType)) {
    const x = clampCoord(raw?.x, width);
    const y = clampCoord(raw?.y, height);
    if (x !== null) out.x = x;
    if (y !== null) out.y = y;
  }
  if (actionType === 'drag') {
    const toX = clampCoord(raw?.to_x, width);
    const toY = clampCoord(raw?.to_y, height);
    if (toX !== null) out.to_x = toX;
    if (toY !== null) out.to_y = toY;
  }
  if (actionType === 'type' && typeof raw?.text === 'string') {
    out.text = raw.text.slice(0, 2000);
  }
  if (actionType === 'key' && typeof raw?.key === 'string') {
    out.key = raw.key.trim().toLowerCase().slice(0, 32);
  }
  if (actionType === 'hotkey' && Array.isArray(raw?.keys)) {
    out.keys = raw.keys.map((k) => String(k).trim().toLowerCase()).filter(Boolean).slice(0, 5);
  }
  if (actionType === 'scroll') {
    const dy = Number(raw?.delta_y);
    out.delta_y = Number.isFinite(dy) ? Math.max(-2000, Math.min(2000, Math.round(dy))) : -400;
  }
  return out;
}

function parseActionFromText(text) {
  if (!text || typeof text !== 'string') return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function runComputerStep({
  store,
  goal,
  screenshotDataUrl = '',
  width = 1280,
  height = 720,
  history = [],
  preferredProviderId = 'auto',
  simulateQuotaIds = [],
  fetchImpl = fetch
}) {
  if (!goal || typeof goal !== 'string' || !goal.trim()) {
    const err = new Error('El campo goal (objetivo) es obligatorio.');
    err.status = 400;
    throw err;
  }

  const systemPrompt = [
    'Sos NexoIA en modo Control de Computadora (Computer Use).',
    `La pantalla actual mide ${width}x${height} píxeles (origen 0,0 arriba a la izquierda).`,
    'Analizá la captura de pantalla y el historial de acciones para elegir el SIGUIENTE paso mínimo y seguro.',
    'Usá la herramienta computer_action. Si el objetivo ya está cumplido, devolvé action: "done" con un resumen en reason.',
    'Nunca escribas contraseñas ni hagas compras/borrados destructivos sin pedir confirmación.'
  ].join('\n');

  const messages = [{ role: 'system', content: systemPrompt }];

  const safeHistory = Array.isArray(history) ? history.slice(-12) : [];
  if (safeHistory.length > 0) {
    const summary = safeHistory
      .map((h, i) => `${i + 1}. ${h.action || 'paso'}${h.x !== undefined ? ` (${h.x},${h.y})` : ''}${h.text ? ` "${String(h.text).slice(0, 60)}"` : ''} — ${h.reason || ''}`)
      .join('\n');
    messages.push({
      role: 'user',
      content: `Objetivo: ${goal.trim()}\n\nAcciones ya realizadas:\n${summary}`
    });
    messages.push({
      role: 'assistant',
      content: 'Entendido. Enviame la captura actual para decidir el siguiente paso.'
    });
  }

  const userParts = [
    {
      type: 'text',
      text: `Objetivo: ${goal.trim()}\nTamaño de pantalla: ${width}x${height}.\nDevolvé la próxima acción llamando a computer_action (o JSON con {action, x, y, text, key, keys, delta_y, reason}).`
    }
  ];

  if (screenshotDataUrl && typeof screenshotDataUrl === 'string' && screenshotDataUrl.startsWith('data:image/')) {
    userParts.push({
      type: 'image_url',
      image_url: { url: screenshotDataUrl }
    });
  }

  messages.push({ role: 'user', content: userParts });

  const result = await routeChatCompletion({
    store,
    messages,
    systemPrompt: '',
    temperature: 0.1,
    maxTokens: 600,
    tools: [COMPUTER_ACTION_TOOL],
    toolChoice: 'auto',
    preferredProviderId,
    simulateQuotaIds,
    fetchImpl
  });

  let rawAction = null;
  if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
    const tc = result.toolCalls[0];
    try {
      rawAction = typeof tc?.function?.arguments === 'string'
        ? JSON.parse(tc.function.arguments || '{}')
        : (tc?.function?.arguments || null);
    } catch {
      rawAction = null;
    }
  }
  if (!rawAction) {
    rawAction = parseActionFromText(result.content);
  }
  if (!rawAction) {
    rawAction = {
      action: result.demoMode ? 'done' : 'wait',
      reason: result.content ? result.content.slice(0, 320) : 'No se pudo interpretar una acción de mouse.'
    };
  }

  return {
    action: normalizeComputerAction(rawAction, { width, height }),
    providerId: result.providerId,
    providerName: result.providerName,
    model: result.model,
    hadFailover: result.hadFailover,
    demoMode: result.demoMode,
    latencyMs: result.latencyMs,
    attempts: result.attempts
  };
}
