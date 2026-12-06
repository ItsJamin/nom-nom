FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NOMNOM_DB_PATH=/data/nomnom.db \
    NOMNOM_HTTPS=false \
    NOMNOM_URL_PREFIX="" \
    NOMNOM_SSL_CERT=/data/certs/cert.pem \
    NOMNOM_SSL_KEY=/data/certs/key.pem \
    PORT=4949

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY wsgi.py entrypoint.py ./

RUN mkdir -p /data /data/certs

VOLUME ["/data"]
EXPOSE 4949

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import os, ssl, urllib.request; https = os.environ.get('NOMNOM_HTTPS', '').lower() in ('1','true','yes','on'); port = os.environ.get('PORT', '4949'); raw = os.environ.get('NOMNOM_URL_PREFIX', '').strip('/'); prefix = f'/{raw}' if raw else ''; url = f'{\"https\" if https else \"http\"}://127.0.0.1:{port}{prefix}/health'; ctx = ssl._create_unverified_context() if https else None; urllib.request.urlopen(url, timeout=3, context=ctx)" || exit 1

CMD ["python", "entrypoint.py"]
