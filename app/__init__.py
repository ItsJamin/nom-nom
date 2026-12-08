"""Flask application factory for NomNom."""

import os
from flask import Flask
from werkzeug.middleware.proxy_fix import ProxyFix

from .categorizer import Categorizer
from .db import close_db, init_db
from .routes import bp


def normalize_base_path(raw: str | None) -> str:
    """Normalize an optional URL subpath prefix to '' or '/prefix' without trailing slash."""
    val = (raw or "").strip()
    if not val or val == "/":
        return ""
    return "/" + val.strip("/")


class _BasePathMiddleware:
    """Support reverse proxies both when they keep and when they strip a subpath prefix."""

    def __init__(self, app, base_path: str) -> None:
        self.app = app
        self.base_path = base_path

    def __call__(self, environ, start_response):
        if self.base_path:
            path = environ.get("PATH_INFO", "")
            if path == self.base_path or path.startswith(self.base_path + "/"):
                stripped = path[len(self.base_path) :]
                environ["PATH_INFO"] = stripped if stripped else "/"
                environ["SCRIPT_NAME"] = self.base_path
            elif not environ.get("SCRIPT_NAME"):
                environ["SCRIPT_NAME"] = self.base_path
        return self.app(environ, start_response)


def create_app(test_config: dict | None = None) -> Flask:
    """Create and configure the NomNom Flask application."""
    app = Flask(__name__, static_folder="static", static_url_path="/static")

    default_db_path = os.environ.get(
        "NOMNOM_DB_PATH",
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "nomnom.db"),
    )
    extra_rules_dir = os.environ.get("NOMNOM_RULES_DIR")
    raw_prefix = (
        test_config.get("BASE_PATH")
        if test_config and "BASE_PATH" in test_config
        else os.environ.get("NOMNOM_URL_PREFIX") or os.environ.get("NOMNOM_BASE_PATH")
    )
    base_path = normalize_base_path(raw_prefix)

    allow_user_creation = os.environ.get("NOMNOM_ALLOW_USER_CREATION", "true").lower() not in (
        "false",
        "0",
        "no",
    )

    app.config.from_mapping(
        DATABASE_PATH=default_db_path,
        CATEGORIZER=Categorizer(extra_rules_dir=extra_rules_dir),
        BASE_PATH=base_path,
        ALLOW_USER_CREATION=allow_user_creation,
    )

    if test_config:
        app.config.update(test_config)

    init_db(app.config["DATABASE_PATH"])
    app.teardown_appcontext(close_db)
    app.register_blueprint(bp)

    # Apply ProxyFix first (reads X-Forwarded-Prefix/Proto/Host/For), then explicit NOMNOM_BASE_PATH
    proxied = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)
    app.wsgi_app = _BasePathMiddleware(proxied, normalize_base_path(app.config["BASE_PATH"]))

    return app
