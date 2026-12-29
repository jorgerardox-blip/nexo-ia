# NexoIA — Base Multi-IA con Salto Automático por Cuota en la Nube

**NexoIA** une **7 APIs gratuitas sin tarjeta** (**Google Gemini, OpenRouter `openrouter/free`, Groq, SambaNova, NVIDIA NIM, Cloudflare Workers AI y Cohere**) —más opcionales de pago como OpenAI, Anthropic Claude, DeepSeek y Mistral— detrás de **un solo hilo de conversación**, **endpoint compatible con Codex** (`/v1/chat/completions` + `/v1/responses`) y **control de mouse en tu PC** (`/api/computer/step`).

Cuando la IA principal agota su cuota (`429`, `RESOURCE_EXHAUSTED`, `insufficient_quota`, `402`, servidor saturado `503`/`529` o timeout):
1. La pone automáticamente **en pausa (cooldown)** respetando `Retry-After`.
2. **Salta al instante a la siguiente IA** de tu cadena enviándole **todo el hilo anterior** (incluyendo `tools`, `tool_calls`, `role: "tool"` y capturas de pantalla).
3. Te muestra qué IA respondió y el detalle del salto.

---

## Usarlo como Codex (OpenCode, Codex CLI, Cline, OpenHands)

NexoIA soporta `tools` / `tool_calls`, `role: "tool"`, imágenes (`image_url`), **streaming SSE (`stream: true`)**, `POST /v1/chat/completions` y `POST /v1/responses`.

En la pestaña **Configurar IAs y Nube → Usar como Codex** tenés los bloques listos para copiar con tu URL real de Render:
- **OpenCode** (`opencode.json` — alternativa gratis estilo Codex)
- **Codex CLI** (`~/.codex/config.toml`)
- **Cline / Kilo Code / OpenHands / Agent S / Browser Use** (`Base URL: https://TU-APP.onrender.com/v1`, `Model: auto`, `API Key: tu APP_ACCESS_KEY`)

---

## Controlar el mouse y teclado de tu PC (`nexo-mouse-agent.py`)

El script [`client/nexo-mouse-agent.py`](client/nexo-mouse-agent.py) conecta tu computadora (**Windows / macOS / Linux**) a tu NexoIA en la nube:

```bash
pip install pyautogui mss pillow
python nexo-mouse-agent.py \
  --url https://TU-APP.onrender.com \
  --key TU_APP_ACCESS_KEY \
  --goal "Abrí el bloc de notas y escribí hola"
```

- **Modo seguro por defecto:** te muestra cada clic y te pide confirmar con `Enter` (con `--auto` ejecuta sin preguntar).
- **Freno de emergencia:** mové el mouse rápido a la esquina superior izquierda `(0, 0)` o presioná `Ctrl+C`.

---

## Claves gratis (sin tarjeta)

Agregalas en **Render → Environment** (al detectar una clave real en variables de entorno, NexoIA sale automáticamente de *Modo simulador*):

| Proveedor | Variable | Link |
| :--- | :--- | :--- |
| Google Gemini | `GEMINI_API_KEY` | https://aistudio.google.com/apikey |
| OpenRouter (`openrouter/free`) | `OPENROUTER_API_KEY` | https://openrouter.ai/keys |
| Groq | `GROQ_API_KEY` | https://console.groq.com/keys |
| SambaNova | `SAMBANOVA_API_KEY` | https://cloud.sambanova.ai/apis |
| NVIDIA NIM | `NVIDIA_API_KEY` | https://build.nvidia.com |
| Cloudflare Workers AI | `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | https://dash.cloudflare.com/ |
| Cohere (Trial) | `COHERE_API_KEY` | https://dashboard.cohere.com/api-keys |

---

## Desarrollo local y tests

```bash
npm start
npm test
```

## Despliegue en la nube
- **Render (gratis):** Blueprint listo en `render.yaml` (se despliega sin claves obligatorias).
- **Fly.io (volumen persistente en `gru`):** `fly.toml`.
- **Railway / Docker:** `railway.json` y `Dockerfile`.
