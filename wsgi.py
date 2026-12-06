"""WSGI entrypoint for Gunicorn and local development."""

import os

from app import create_app


app = create_app()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "4949"))
    https_enabled = os.environ.get("NOMNOM_HTTPS", "").strip().lower() in ("1", "true", "yes", "on")
    ssl_context = None
    if https_enabled:
        cert = os.environ.get("NOMNOM_SSL_CERT", "data/certs/cert.pem")
        key = os.environ.get("NOMNOM_SSL_KEY", "data/certs/key.pem")
        ssl_context = (cert, key) if (os.path.isfile(cert) and os.path.isfile(key)) else "adhoc"
    app.run(host="0.0.0.0", port=port, threaded=True, ssl_context=ssl_context)
