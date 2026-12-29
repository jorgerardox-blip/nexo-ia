# NexoIA — Base Multi-IA con Salto Automático por Cuota en la Nube

**NexoIA** es un enrutador y chat web en la nube que unifica varias inteligencias artificiales (**Google Gemini, Groq, OpenRouter, Mistral, DeepSeek, OpenAI, Anthropic Claude** y cualquier API compatible con OpenAI) detrás de **un solo hilo de conversación**.

Cuando la IA principal agota su cuota (`429`, `RESOURCE_EXHAUSTED`, `insufficient_quota`, `402`, servidor saturado `503`/`529` o tiempo agotado):
1. La marca automáticamente **en pausa (cooldown)** respetando el header `Retry-After` (o con backoff progresivo).
2. **Salta al instante a la siguiente IA** de tu cadena de prioridad.
3. Le envía **todo el hilo de conversación anterior** para que la charla continúe sin perder contexto.
4. Te muestra qué IA respondió y un aviso desplegable con el detalle del salto.

> **Importante:** NexoIA se conecta mediante **claves API oficiales** (no mezcla cuentas personales de chat del navegador). Para empezar **gratis**, podés crear claves gratuitas en [Google AI Studio (Gemini)](https://aistudio.google.com/apikey), [Groq](https://console.groq.com/keys) y [OpenRouter](https://openrouter.ai/keys) (modelos `:free`).

---

## Probarlo ahora (sin claves API)

```bash
cd nexo-ia
npm start
```

Abrí `http://localhost:3000`. Si todavía no cargaste ninguna clave API, arranca en **Modo Simulador**:
- Escribí varios mensajes seguidos en el mismo hilo.
- Activá **"Simular cuota agotada en IA #1"** y enviá otro mensaje.
- Vas a ver en vivo cómo detecta el error `429`, pone en pausa a Google Gemini y salta a Groq **recordando todo el hilo anterior**.

Correr tests automáticos del motor de failover:

```bash
npm test
```

---

## Subirlo a la nube

### Opción 1: Render.com (más simple, plan gratuito)
1. Subí esta carpeta a un repositorio de GitHub.
2. En [Render](https://render.com), elegí **New → Blueprint** y seleccioná el repositorio (usa `render.yaml` automáticamente).
3. Cargá tus claves en las variables de entorno (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, etc.).
4. Guardá la clave `APP_ACCESS_KEY` generada por Render para entrar a tu chat protegido.

> Nota: En el plan gratuito de Render el disco `/tmp` es temporal. Si querés que tus hilos queden guardados para siempre tras reinicios, usá **Fly.io** (con volumen persistente ya configurado en `fly.toml`), **Railway** con volumen en `/app/data`, o agregá un disco persistente en Render.

### Opción 2: Fly.io (región `gru` São Paulo + volumen persistente)
```bash
fly launch --no-deploy
fly volumes create nexo_data --region gru --size 1
fly secrets set APP_ACCESS_KEY="tu-clave-secreta" GEMINI_API_KEY="..." GROQ_API_KEY="..." OPENROUTER_API_KEY="..."
fly deploy
```

### Opción 3: Railway o cualquier servidor con Docker
```bash
docker build -t nexo-ia .
docker run -d -p 3000:3000 \
  -v $(pwd)/data:/app/data \
  -e APP_ACCESS_KEY="tu-clave-secreta" \
  -e GEMINI_API_KEY="..." \
  -e GROQ_API_KEY="..." \
  -e OPENROUTER_API_KEY="..." \
  nexo-ia
```

---

## Usar tu NexoIA en la nube desde otras apps (`/v1/chat/completions`)

NexoIA expone una API compatible con OpenAI:

```bash
curl https://TU-APP.onrender.com/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer TU_APP_ACCESS_KEY" \
  -d '{
    "model": "auto",
    "messages": [
      {"role": "user", "content": "Hola, ¿seguís el hilo?"}
    ]
  }'
```

La respuesta incluye el campo `nexo_failover` y los headers `X-Nexo-Provider`, `X-Nexo-Model` y `X-Nexo-Failover`.

---

## Seguridad
- Nunca subas tu archivo `.env` ni tus claves API a GitHub.
- En la nube pública configurá siempre `APP_ACCESS_KEY` y `ALLOW_UI_KEYS=false`.
- Todas las claves mostradas en la interfaz se enmascaran (`AIza••••1234`) y se redactan automáticamente de cualquier mensaje de error.
