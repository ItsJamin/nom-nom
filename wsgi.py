"""WSGI entrypoint for Gunicorn and local development."""

import os

from app import create_app


class PrefixMiddleware:
    def __init__(self, app, prefix):
        self.app = app
        self.prefix = prefix.rstrip("/")

    def __call__(self, environ, start_response):
        if self.prefix:
            path = environ.get("PATH_INFO", "/")

            # Nur Anfragen unterhalb des konfigurierten Präfixes akzeptieren.
            if path == self.prefix:
                environ["PATH_INFO"] = "/"
            elif path.startswith(self.prefix + "/"):
                environ["PATH_INFO"] = path[len(self.prefix):]
            else:
                start_response(
                    "404 Not Found",
                    [("Content-Type", "text/plain; charset=utf-8")],
                )
                return [b"Not Found"]

            # Damit url_for() und Flask den externen Pfad berücksichtigen.
            environ["SCRIPT_NAME"] = self.prefix

        return self.app(environ, start_response)

flask_app = create_app()
prefix = os.environ.get("NOMNOM_URL_PREFIX", "").strip().rstrip("/")
app = PrefixMiddleware(flask_app, prefix)

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "4949"))
    https_enabled = os.environ.get("NOMNOM_HTTPS", "").strip().lower() in ("1", "true", "yes", "on")
    ssl_context = None
    if https_enabled:
        cert = os.environ.get("NOMNOM_SSL_CERT", "data/certs/cert.pem")
        key = os.environ.get("NOMNOM_SSL_KEY", "data/certs/key.pem")
        ssl_context = (cert, key) if (os.path.isfile(cert) and os.path.isfile(key)) else "adhoc"

    flask_app.run(host="0.0.0.0", port=port, threaded=True, ssl_context=ssl_context)
