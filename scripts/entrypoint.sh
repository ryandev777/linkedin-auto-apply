#!/usr/bin/env bash
set -euo pipefail

DISPLAY_NUM="${DISPLAY_NUM:-99}"
export DISPLAY=":${DISPLAY_NUM}"
TELA="${RESOLUCAO:-1920x1080x24}"

echo "[entrypoint] subindo display virtual ${DISPLAY} (${TELA})"
Xvfb "${DISPLAY}" -screen 0 "${TELA}" -nolisten tcp &
XVFB_PID=$!

# espera o X subir de verdade antes de seguir
for _ in $(seq 1 50); do
  if xdpyinfo -display "${DISPLAY}" >/dev/null 2>&1; then break; fi
  sleep 0.2
done

fluxbox >/dev/null 2>&1 &

if [ "${VNC:-true}" = "true" ]; then
  echo "[entrypoint] VNC em :5900 / noVNC em http://localhost:${PORTA_VNC:-7900}"
  x11vnc -display "${DISPLAY}" -forever -shared -nopw -quiet -rfbport 5900 \
         -bg -o /app/data/x11vnc.log >/dev/null 2>&1 || true
  websockify --web /usr/share/novnc "${PORTA_VNC:-7900}" localhost:5900 \
         >/app/data/websockify.log 2>&1 &
fi

encerrar() {
  echo "[entrypoint] encerrando..."
  kill "${XVFB_PID}" 2>/dev/null || true
  exit 0
}
trap encerrar SIGTERM SIGINT

node src/index.mjs "$@" &
APP_PID=$!
wait "${APP_PID}"
