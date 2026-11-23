# Imagem oficial do Playwright: já traz o Chromium e todas as libs de sistema.
# A versão da imagem TEM que casar com a do pacote playwright no package.json.
FROM mcr.microsoft.com/playwright:v1.49.1-jammy

# Xvfb (display virtual) + VNC + noVNC: é assim que você faz o login na mão
# e assiste/assume o controle quando o bot pede ajuda.
# DEBIAN_FRONTEND como ARG (não ENV): o tzdata travaria o build pedindo o fuso
# horário, mas não queremos essa variável sobrando na imagem final.
ARG DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb \
      x11vnc \
      x11-utils \
      fluxbox \
      novnc \
      websockify \
    && ln -sf /usr/share/novnc/vnc.html /usr/share/novnc/index.html \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY src ./src
COPY manual ./manual
COPY scripts ./scripts
RUN chmod +x scripts/entrypoint.sh

# config/ e data/ entram por volume (docker-compose.yml), não vão pra imagem:
# config tem seus dados pessoais, data tem o histórico de candidaturas.
RUN mkdir -p /app/data /app/config /app/.chrome-profile

ENV DISPLAY=:99 \
    NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

EXPOSE 7900

ENTRYPOINT ["/app/scripts/entrypoint.sh"]
CMD ["loop"]
