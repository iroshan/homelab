FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-venv \
    python3-pip \
    espeak-ng \
    libespeak-ng1 \
    ffmpeg \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/venv/bin/pip install --no-cache-dir \
       numpy \
       faster-whisper \
       kokoro-onnx \
       onnxruntime \
       phonemizer \
       av

WORKDIR /app
RUN npm init -y >/dev/null 2>&1 && npm install --omit=dev ws
COPY app/ /app/

RUN mkdir -p /data /cases /models && chown -R 1000:1000 /app /data

ENV STUDIO_APP_DIR=/app \
    STUDIO_DATA_DIR=/data \
    STUDIO_CASES_DIR=/cases \
    STUDIO_SPEECH_DIR=/models \
    STUDIO_PYTHON=/opt/venv/bin/python \
    STUDIO_HOST=0.0.0.0 \
    STUDIO_PORT=3000 \
    STUDIO_OAUTH_PORT=1455 \
    STUDIO_OAUTH_RELAY_PORT=1456 \
    HF_HUB_OFFLINE=1 \
    TOKENIZERS_PARALLELISM=false

USER 1000:1000
EXPOSE 3000 1456

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "/app/server.cjs"]
