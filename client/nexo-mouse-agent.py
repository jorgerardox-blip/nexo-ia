#!/usr/bin/env python3
"""
NexoIA Mouse Agent — Cliente seguro para controlar tu PC (Windows / macOS / Linux)
usando tu servidor NexoIA en la nube con salto automático de cuota entre IAs gratis.

Instalación (una sola vez):
    pip install pyautogui mss pillow

Uso (modo seguro: pide confirmación antes de cada clic):
    python nexo-mouse-agent.py --url https://TU-APP.onrender.com --key TU_APP_ACCESS_KEY --goal "Abrí el bloc de notas y escribí hola"

Frenar de emergencia:
    Mové el mouse rápido a la esquina superior izquierda (0, 0) o presioná Ctrl+C.
"""

import argparse
import base64
import io
import json
import sys
import time
import urllib.error
import urllib.request

try:
    import mss
    import pyautogui
    from PIL import Image
except ImportError:
    print("Faltan librerías. Ejecutá primero:\n  pip install pyautogui mss pillow")
    sys.exit(1)

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.25


def capture_screen_data_url(max_width=1280):
    with mss.mss() as sct:
        monitor = sct.monitors[1]
        shot = sct.grab(monitor)
        img = Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")
        orig_w, orig_h = img.size
        if orig_w > max_width:
            ratio = max_width / float(orig_w)
            img = img.resize((max_width, int(orig_h * ratio)), Image.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/png;base64,{b64}", img.size[0], img.size[1], orig_w, orig_h


def call_nexo_step(base_url, access_key, payload):
    url = base_url.rstrip("/") + "/api/computer/step"
    data = json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if access_key:
        headers["Authorization"] = f"Bearer {access_key}"
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"HTTP {e.code}: {body}") from e


def execute_action(act, scale_x, scale_y):
    kind = act.get("action")
    if kind in ("click", "double_click", "right_click", "move"):
        x = int(act.get("x", 0) * scale_x)
        y = int(act.get("y", 0) * scale_y)
        if kind == "move":
            pyautogui.moveTo(x, y, duration=0.25)
        elif kind == "click":
            pyautogui.click(x, y)
        elif kind == "double_click":
            pyautogui.doubleClick(x, y)
        elif kind == "right_click":
            pyautogui.rightClick(x, y)
    elif kind == "drag":
        x = int(act.get("x", 0) * scale_x)
        y = int(act.get("y", 0) * scale_y)
        tx = int(act.get("to_x", x) * scale_x)
        ty = int(act.get("to_y", y) * scale_y)
        pyautogui.moveTo(x, y, duration=0.2)
        pyautogui.dragTo(tx, ty, duration=0.4)
    elif kind == "type":
        pyautogui.write(str(act.get("text", "")), interval=0.02)
    elif kind == "key":
        pyautogui.press(str(act.get("key", "enter")))
    elif kind == "hotkey":
        keys = act.get("keys") or []
        if keys:
            pyautogui.hotkey(*keys)
    elif kind == "scroll":
        pyautogui.scroll(int(act.get("delta_y", -400)))
    elif kind == "wait":
        time.sleep(1.5)


def main():
    parser = argparse.ArgumentParser(description="Cliente de control de mouse para NexoIA")
    parser.add_argument("--url", required=True, help="URL de tu NexoIA (ej. https://nexo-ia.onrender.com)")
    parser.add_argument("--key", required=True, help="Tu APP_ACCESS_KEY de Render")
    parser.add_argument("--goal", required=True, help="Qué querés que haga la IA")
    parser.add_argument("--max-steps", type=int, default=15, help="Máximo de pasos (por defecto: 15)")
    parser.add_argument("--auto", action="store_true", help="Ejecutar sin pedir confirmación (usalo solo en VM o con cuidado)")
    args = parser.parse_args()

    history = []
    print(f"NexoIA Mouse Agent iniciado · Objetivo: {args.goal}")
    print("Freno de emergencia: esquina superior izquierda (0,0) o Ctrl+C.\n")

    for step in range(1, args.max_steps + 1):
        img_url, img_w, img_h, orig_w, orig_h = capture_screen_data_url()
        scale_x = orig_w / float(img_w)
        scale_y = orig_h / float(img_h)

        print(f"[Paso {step}/{args.max_steps}] Consultando a NexoIA...")
        res = call_nexo_step(args.url, args.key, {
            "goal": args.goal,
            "screenshotDataUrl": img_url,
            "width": img_w,
            "height": img_h,
            "history": history,
        })

        act = res["action"]
        prov = res.get("providerName", "IA")
        salt = " (⚡ tras salto de cuota)" if res.get("hadFailover") else ""
        print(f"  -> {prov}{salt}: {act}")

        if act.get("action") == "done":
            print(f"\n¡Objetivo completado! {act.get('reason', '')}")
            break

        if not args.auto:
            choice = input("  ¿Ejecutar esta acción? [Enter = sí / s = saltar / q = salir]: ").strip().lower()
            if choice == "q":
                print("Detenido por el usuario.")
                break
            if choice == "s":
                history.append({**act, "reason": f"Saltada por el usuario: {act.get('reason', '')}"})
                continue

        execute_action(act, scale_x, scale_y)
        history.append(act)
        time.sleep(0.8)


if __name__ == "__main__":
    main()
