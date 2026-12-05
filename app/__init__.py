"""Flask application factory for NomNom."""

import os
from flask import Flask
from werkzeug.middleware.proxy_fix import ProxyFix

from .categorizer import Categorizer
from .db import close_db, init_db
from .routes import bp


def create_app(test_config: dict | None = None) -> Flask:
    """Create and configure the NomNom Flask application."""
    app = Flask(__name__, static_folder="static", static_url_path="/static")
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    default_db_path = os.environ.get(
        "NOMNOM_DB_PATH",
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "nomnom.db"),
    )
    extra_rules_dir = os.environ.get("NOMNOM_RULES_DIR")

    app.config.from_mapping(
        DATABASE_PATH=default_db_path,
        CATEGORIZER=Categorizer(extra_rules_dir=extra_rules_dir),
    )

    if test_config:
        app.config.update(test_config)

    init_db(app.config["DATABASE_PATH"])
    app.teardown_appcontext(close_db)
    app.register_blueprint(bp)

    return app
