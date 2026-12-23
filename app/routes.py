"""REST API, SSE event stream, and offline sync routes for NomNom."""

import csv
import io
import json
import queue
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from flask import (
    Blueprint,
    Response,
    current_app,
    jsonify,
    make_response,
    request,
    send_from_directory,
    stream_with_context,
)
from werkzeug.utils import secure_filename

from .auth import (
    SESSION_COOKIE_NAME,
    create_session,
    delete_session,
    get_current_user,
    hash_password,
    login_required,
    verify_password,
)
from .db import get_db, normalize_item_name, now_ms
from .recipes import normalize_recipe_jsonld, recipe_row_to_api
from .sync import broker, merge_amounts, normalize_unit


bp = Blueprint("api", __name__)

COVER_DIR_NAME = "recipe_imgs"
ALLOWED_COVER_EXTENSIONS = {"png", "jpg", "jpeg", "webp"}
COVER_MAX_SIZE = 5 * 1024 * 1024  # 5MB


def _cover_dir(db_path: str) -> Path:
    """Get the path to the recipe cover images directory."""
    data_dir = Path(db_path).parent / "static" / "covers"
    data_dir.mkdir(parents=True, exist_ok=True)
    return data_dir


def _cover_path(cover_filename: str, db_path: str) -> Path:
    return _cover_dir(db_path) / secure_filename(cover_filename)


def _categorizer():
    return current_app.config["CATEGORIZER"]


def _fetch_categories_for_user(db: sqlite3.Connection, user_id: int) -> list[dict[str, Any]]:
    rows = db.execute(
        """
        SELECT c.id, c.icon, c.color, c.default_order,
               COALESCE(uco.sort_order, c.default_order) AS sort_order,
               c.updated_at, c.deleted
        FROM categories c
        LEFT JOIN user_category_order uco
          ON uco.category_id = c.id AND uco.user_id = ?
        WHERE c.deleted = 0
        ORDER BY sort_order ASC, c.default_order ASC, c.id ASC
        """,
        (user_id,),
    ).fetchall()
    return [
        {
            "id": r["id"],
            "icon": r["icon"],
            "color": r["color"],
            "sortOrder": r["sort_order"],
            "updatedAt": r["updated_at"],
            "deleted": bool(r["deleted"]),
        }
        for r in rows
    ]


def _item_row_to_dict(r: sqlite3.Row) -> dict[str, Any]:
    raw_aliases = r["aliases"] if "aliases" in r.keys() else ""
    aliases = [a.strip() for a in str(raw_aliases).split(",") if a.strip()] if raw_aliases else []
    return {
        "id": r["id"],
        "name": r["name"],
        "categoryId": r["category_id"],
        "defaultUnit": r["default_unit"],
        "updatedAt": r["updated_at"],
        "deleted": bool(r["deleted"]),
        "aliases": aliases,
    }


def _grocery_row_to_dict(r: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": r["id"],
        "itemId": r["item_id"],
        "itemName": r["item_name"],
        "categoryId": r["category_id"],
        "amount": r["amount"],
        "unit": r["unit"],
        "checked": bool(r["checked"]),
        "createdAt": r["created_at"],
        "updatedAt": r["updated_at"],
        "deleted": bool(r["deleted"]),
        "recipeId": r["recipe_id"] if "recipe_id" in r.keys() else None,
        "recipeName": r["recipe_name"] if "recipe_name" in r.keys() else None,
    }


def _record_history(
    db: sqlite3.Connection,
    *,
    user_id: int,
    entry_id: str,
    item_id: int | None,
    item_name: str,
    category_id: str,
    action: str,
    amount: float | None = None,
    unit: str = "",
    source: str = "list",
    recipe_id: str | None = None,
    occurred_at: int | None = None,
) -> None:
    """Append an immutable usage/history event for analytics and export."""
    db.execute(
        """
        INSERT INTO grocery_history (
            user_id, entry_id, item_id, item_name, category_id,
            action, amount, unit, source, recipe_id, occurred_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            user_id,
            entry_id,
            item_id,
            item_name,
            category_id or "other",
            action,
            amount,
            normalize_unit(unit),
            source,
            recipe_id,
            occurred_at or now_ms(),
        ),
    )


def _ensure_category_exists(db: sqlite3.Connection, category_id: str | None) -> str:
    if not category_id:
        return "other"
    row = db.execute("SELECT id FROM categories WHERE id = ? AND deleted = 0", (category_id,)).fetchone()
    return row["id"] if row else "other"


def _resolve_or_create_item(
    db: sqlite3.Connection,
    name: str,
    category_id: str | None = None,
    default_unit: str = "",
    ts: int | None = None,
) -> tuple[dict[str, Any], bool]:
    """Find an existing shared item by normalized name or alias, or create/revive it.

    Returns (item_dict, created_or_revived).
    """
    clean_name = " ".join(name.strip().split())
    norm = normalize_item_name(clean_name)
    ts = ts or now_ms()
    unit = normalize_unit(default_unit)

    # First try by normalized name
    existing = db.execute("SELECT * FROM items WHERE name_normalized = ?", (norm,)).fetchone()
    if existing is not None:
        if existing["deleted"]:
            cat = _ensure_category_exists(
                db, category_id or _categorizer().categorize(clean_name)
            )
            db.execute(
                """
                UPDATE items
                SET name = ?, category_id = ?, default_unit = ?, updated_at = ?, deleted = 0
                WHERE id = ?
                """,
                (clean_name, cat, unit or existing["default_unit"], ts, existing["id"]),
            )
            row = db.execute("SELECT * FROM items WHERE id = ?", (existing["id"],)).fetchone()
            return _item_row_to_dict(row), True
        return _item_row_to_dict(existing), False

    # Try matching against aliases
    all_items = db.execute("SELECT * FROM items WHERE deleted = 0").fetchall()
    for item in all_items:
        raw_aliases = item["aliases"] if "aliases" in item.keys() else ""
        if raw_aliases:
            for alias in str(raw_aliases).split(","):
                if normalize_item_name(alias.strip()) == norm:
                    existing = item
                    break
            if existing:
                break

    if existing is not None:
        if existing["deleted"]:
            cat = _ensure_category_exists(
                db, category_id or _categorizer().categorize(clean_name)
            )
            db.execute(
                """
                UPDATE items
                SET name = ?, category_id = ?, default_unit = ?, updated_at = ?, deleted = 0
                WHERE id = ?
                """,
                (clean_name, cat, unit or existing["default_unit"], ts, existing["id"]),
            )
            row = db.execute("SELECT * FROM items WHERE id = ?", (existing["id"],)).fetchone()
            return _item_row_to_dict(row), True
        return _item_row_to_dict(existing), False

    resolved_cat = _ensure_category_exists(db, category_id or _categorizer().categorize(clean_name))
    cur = db.execute(
        """
        INSERT INTO items (name, name_normalized, category_id, default_unit, updated_at, deleted)
        VALUES (?, ?, ?, ?, ?, 0)
        """,
        (clean_name, norm, resolved_cat, unit, ts),
    )
    row = db.execute("SELECT * FROM items WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _item_row_to_dict(row), True


def _add_grocery_entry(
    db: sqlite3.Connection,
    user_id: int,
    item_id: int,
    amount: float | None,
    unit: str,
    entry_id: str | None = None,
    merge: bool = True,
    ts: int | None = None,
    source: str = "list",
    recipe_id: str | None = None,
    recipe_name: str | None = None,
) -> dict[str, Any]:
    ts = ts or now_ms()
    clean_unit = normalize_unit(unit)

    if merge:
        active_rows = db.execute(
            """
            SELECT g.*, i.name AS item_name, i.category_id
            FROM grocery_list_entries g
            JOIN items i ON i.id = g.item_id
            WHERE g.user_id = ? AND g.item_id = ? AND g.deleted = 0
            ORDER BY g.checked ASC, g.updated_at DESC
            """,
            (user_id, item_id),
        ).fetchall()

        # First try merging with an unchecked entry with compatible unit
        # Only merge if recipe_id matches (both same, or both null)
        for row in active_rows:
            if row["checked"] == 0:
                existing_recipe_id = row["recipe_id"] if "recipe_id" in row.keys() else None
                # Skip merge if recipe sources differ (including null vs non-null)
                if recipe_id != existing_recipe_id:
                    continue
                ok, combined_amt, combined_unit = merge_amounts(
                    row["amount"], row["unit"], amount, clean_unit
                )
                if ok:
                    db.execute(
                        """
                        UPDATE grocery_list_entries
                        SET amount = ?, unit = ?, updated_at = ?, recipe_id = ?, recipe_name = ?
                        WHERE id = ?
                        """,
                        (combined_amt, combined_unit, ts, recipe_id, recipe_name, row["id"]),
                    )
                    _record_history(
                        db,
                        user_id=user_id,
                        entry_id=row["id"],
                        item_id=item_id,
                        item_name=row["item_name"],
                        category_id=row["category_id"],
                        action="added",
                        amount=amount,
                        unit=clean_unit,
                        source=source,
                        recipe_id=recipe_id,
                        occurred_at=ts,
                    )
                    updated = db.execute(
                        """
                        SELECT g.*, i.name AS item_name, i.category_id
                        FROM grocery_list_entries g
                        JOIN items i ON i.id = g.item_id
                        WHERE g.id = ?
                        """,
                        (row["id"],),
                    ).fetchone()
                    return _grocery_row_to_dict(updated)

        # If only a checked-off entry exists for this item, uncheck and replace with new quantity
        for row in active_rows:
            if row["checked"] == 1:
                existing_recipe_id = row["recipe_id"] if "recipe_id" in row.keys() else None
                if recipe_id != existing_recipe_id:
                    continue
                db.execute(
                    """
                    UPDATE grocery_list_entries
                    SET amount = ?, unit = ?, checked = 0, updated_at = ?, recipe_id = ?, recipe_name = ?
                    WHERE id = ?
                    """,
                    (amount, clean_unit, ts, recipe_id, recipe_name, row["id"]),
                )
                _record_history(
                    db,
                    user_id=user_id,
                    entry_id=row["id"],
                    item_id=item_id,
                    item_name=row["item_name"],
                    category_id=row["category_id"],
                    action="added",
                    amount=amount,
                    unit=clean_unit,
                    source=source,
                    recipe_id=recipe_id,
                    occurred_at=ts,
                )
                updated = db.execute(
                    """
                    SELECT g.*, i.name AS item_name, i.category_id
                    FROM grocery_list_entries g
                    JOIN items i ON i.id = g.item_id
                    WHERE g.id = ?
                    """,
                    (row["id"],),
                ).fetchone()
                return _grocery_row_to_dict(updated)

    new_id = entry_id or str(uuid.uuid4())
    db.execute(
        """
        INSERT INTO grocery_list_entries (id, user_id, item_id, amount, unit, checked, created_at, updated_at, deleted, recipe_id, recipe_name)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            item_id = excluded.item_id,
            amount = excluded.amount,
            unit = excluded.unit,
            checked = 0,
            updated_at = excluded.updated_at,
            deleted = 0,
            recipe_id = excluded.recipe_id,
            recipe_name = excluded.recipe_name
        WHERE grocery_list_entries.user_id = excluded.user_id
        """,
        (new_id, user_id, item_id, amount, clean_unit, ts, ts, recipe_id, recipe_name),
    )
    row = db.execute(
        """
        SELECT g.*, i.name AS item_name, i.category_id
        FROM grocery_list_entries g
        JOIN items i ON i.id = g.item_id
        WHERE g.id = ?
        """,
        (new_id,),
    ).fetchone()
    _record_history(
        db,
        user_id=user_id,
        entry_id=new_id,
        item_id=item_id,
        item_name=row["item_name"],
        category_id=row["category_id"],
        action="added",
        amount=amount,
        unit=clean_unit,
        source=source,
        recipe_id=recipe_id,
        occurred_at=ts,
    )
    return _grocery_row_to_dict(row)


# ---------------------------------------------------------------------------
# Health & Static PWA shell
# ---------------------------------------------------------------------------


def _cookie_path() -> str:
    prefix = request.script_root.rstrip("/")
    return f"{prefix}/" if prefix else "/"


@bp.get("/health")
def health():
    return jsonify({"status": "ok"})


@bp.get("/sw.js")
def service_worker():
    resp = make_response(send_from_directory(current_app.static_folder, "sw.js"))
    resp.headers["Cache-Control"] = "no-cache"
    resp.headers["Service-Worker-Allowed"] = _cookie_path()
    return resp


@bp.get("/manifest.webmanifest")
def manifest():
    manifest_path = f"{current_app.static_folder}/manifest.webmanifest"
    with open(manifest_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    prefix = request.script_root.rstrip("/")
    if prefix:
        data["start_url"] = f"{prefix}/"
        data["scope"] = f"{prefix}/"
        for icon in data.get("icons", []):
            src = str(icon.get("src") or "").lstrip("./")
            if src and not src.startswith("/"):
                icon["src"] = f"{prefix}/{src}"
    resp = make_response(json.dumps(data, ensure_ascii=False, indent=2))
    resp.headers["Content-Type"] = "application/manifest+json; charset=utf-8"
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@bp.get("/")
def index():
    index_path = f"{current_app.static_folder}/index.html"
    prefix = request.script_root.rstrip("/")
    if not prefix:
        return send_from_directory(current_app.static_folder, "index.html")
    with open(index_path, "r", encoding="utf-8") as f:
        html = f.read()
    html = html.replace("<head>", f'<head>\n  <base href="{prefix}/">', 1)
    resp = make_response(html)
    resp.headers["Content-Type"] = "text/html; charset=utf-8"
    resp.headers["Cache-Control"] = "no-cache"
    return resp


# ---------------------------------------------------------------------------
# Authentication (Households)
# ---------------------------------------------------------------------------


@bp.get("/api/auth/me")
def auth_me():
    user = get_current_user()
    if user is None:
        return jsonify({"authenticated": False, "user": None})
    return jsonify({"authenticated": True, "user": {"id": user["id"], "username": user["username"]}})


@bp.post("/api/auth/register")
def auth_register():
    if not current_app.config.get("ALLOW_USER_CREATION", True):
        return jsonify({"error": "registration_disabled"}), 403
    data = request.get_json(silent=True) or {}
    username = " ".join(str(data.get("username") or "").strip().split())
    password = str(data.get("password") or "")
    if len(username) < 2 or len(username) > 64 or len(password) < 4:
        return jsonify({"error": "invalid_credentials"}), 400

    db = get_db()
    existing = db.execute(
        "SELECT id FROM users WHERE LOWER(username) = LOWER(?)", (username,)
    ).fetchone()
    if existing is not None:
        return jsonify({"error": "username_taken"}), 409

    pw_hash = hash_password(password)
    cur = db.execute(
        "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
        (username, pw_hash, now_ms()),
    )
    db.commit()
    user_id = cur.lastrowid
    token = create_session(user_id)

    resp = make_response(jsonify({"user": {"id": user_id, "username": username}}), 201)
    resp.set_cookie(
        SESSION_COOKIE_NAME,
        token,
        httponly=True,
        secure=request.is_secure,
        samesite="Lax",
        max_age=90 * 24 * 60 * 60,
        path=_cookie_path(),
    )
    return resp


@bp.post("/api/auth/login")
def auth_login():
    data = request.get_json(silent=True) or {}
    username = " ".join(str(data.get("username") or "").strip().split())
    password = str(data.get("password") or "")
    if not username or not password:
        return jsonify({"error": "invalid_credentials"}), 400

    db = get_db()
    row = db.execute(
        "SELECT id, username, password_hash FROM users WHERE LOWER(username) = LOWER(?)",
        (username,),
    ).fetchone()
    if row is None or not verify_password(password, row["password_hash"]):
        return jsonify({"error": "unauthorized"}), 401

    token = create_session(row["id"])
    resp = make_response(jsonify({"user": {"id": row["id"], "username": row["username"]}}))
    resp.set_cookie(
        SESSION_COOKIE_NAME,
        token,
        httponly=True,
        secure=request.is_secure,
        samesite="Lax",
        max_age=90 * 24 * 60 * 60,
        path=_cookie_path(),
    )
    return resp


@bp.post("/api/auth/logout")
def auth_logout():
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if token:
        delete_session(token)
    resp = make_response(jsonify({"ok": True}))
    resp.delete_cookie(SESSION_COOKIE_NAME, path=_cookie_path())
    return resp


# ---------------------------------------------------------------------------
# Categorizer rules & prediction
# ---------------------------------------------------------------------------


@bp.get("/api/categorizer/rules")
def get_categorizer_rules():
    return jsonify(_categorizer().export_rules_payload())


@bp.post("/api/categorizer/predict")
def predict_category():
    data = request.get_json(silent=True) or {}
    name = str(data.get("name") or "")
    return jsonify({"categoryId": _categorizer().categorize(name)})


# ---------------------------------------------------------------------------
# Categories & Household Aisle Order
# ---------------------------------------------------------------------------


@bp.get("/api/categories")
@login_required
def list_categories():
    user = get_current_user()
    db = get_db()
    return jsonify({"categories": _fetch_categories_for_user(db, user["id"])})


@bp.post("/api/categories")
@login_required
def create_category():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    icon = str(data.get("icon") or "box").strip()[:32]
    color = str(data.get("color") or "#8E8477").strip()[:16]
    cat_id = str(data.get("id") or f"cat-{uuid.uuid4().hex[:8]}").strip()

    db = get_db()
    ts = now_ms()
    max_order = db.execute("SELECT COALESCE(MAX(default_order), 100) FROM categories WHERE id != 'other'").fetchone()[0]
    db.execute(
        """
        INSERT INTO categories (id, icon, color, default_order, updated_at, deleted)
        VALUES (?, ?, ?, ?, ?, 0)
        ON CONFLICT(id) DO UPDATE SET
            icon = excluded.icon,
            color = excluded.color,
            updated_at = excluded.updated_at,
            deleted = 0
        """,
        (cat_id, icon, color, int(max_order) + 10, ts),
    )
    db.commit()
    broker.publish_all("categories_updated", {"ts": ts})
    return jsonify({"categories": _fetch_categories_for_user(db, user["id"]), "createdId": cat_id}), 201


@bp.put("/api/categories/order")
@login_required
def update_category_order():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    order = data.get("order")
    if not isinstance(order, list):
        return jsonify({"error": "invalid_order"}), 400

    db = get_db()
    ts = now_ms()
    for idx, cat_id in enumerate(order):
        sort_val = (idx + 1) * 10
        db.execute(
            """
            INSERT INTO user_category_order (user_id, category_id, sort_order, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id, category_id) DO UPDATE SET
                sort_order = excluded.sort_order,
                updated_at = excluded.updated_at
            """,
            (user["id"], str(cat_id), sort_val, ts),
        )
    db.commit()
    broker.publish_user(user["id"], "categories_updated", {"ts": ts})
    return jsonify({"categories": _fetch_categories_for_user(db, user["id"])})


@bp.put("/api/categories/<cat_id>")
@login_required
def update_category(cat_id: str):
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    db = get_db()
    row = db.execute("SELECT * FROM categories WHERE id = ? AND deleted = 0", (cat_id,)).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404

    icon = str(data.get("icon") or row["icon"]).strip()[:32]
    color = str(data.get("color") or row["color"]).strip()[:16]
    ts = now_ms()
    db.execute(
        "UPDATE categories SET icon = ?, color = ?, updated_at = ? WHERE id = ?",
        (icon, color, ts, cat_id),
    )
    db.commit()
    broker.publish_all("categories_updated", {"ts": ts})
    return jsonify({"categories": _fetch_categories_for_user(db, user["id"])})


# ---------------------------------------------------------------------------
# Shared Items Catalog
# ---------------------------------------------------------------------------


@bp.get("/api/items")
@login_required
def list_items():
    q = (request.args.get("q") or "").strip().casefold()
    db = get_db()
    if q:
        rows = db.execute(
            """
            SELECT * FROM items
            WHERE deleted = 0 AND (name_normalized LIKE ? OR aliases LIKE ?)
            ORDER BY name ASC
            LIMIT 50
            """,
            (f"%{q}%", f"%{q}%"),
        ).fetchall()
    else:
        rows = db.execute("SELECT * FROM items WHERE deleted = 0 ORDER BY name ASC").fetchall()
    return jsonify({"items": [_item_row_to_dict(r) for r in rows]})


@bp.post("/api/items")
@login_required
def create_item():
    data = request.get_json(silent=True) or {}
    name = str(data.get("name") or "").strip()
    if not name:
        return jsonify({"error": "empty_name"}), 400

    db = get_db()
    ts = now_ms()
    item, changed = _resolve_or_create_item(
        db,
        name=name,
        category_id=data.get("categoryId"),
        default_unit=str(data.get("defaultUnit") or ""),
        ts=ts,
    )
    db.commit()
    if changed:
        broker.publish_all("items_updated", {"ts": ts})
    return jsonify({"item": item}), (201 if changed else 200)


@bp.put("/api/items/<int:item_id>")
@login_required
def update_item(item_id: int):
    data = request.get_json(silent=True) or {}
    db = get_db()
    row = db.execute("SELECT * FROM items WHERE id = ? AND deleted = 0", (item_id,)).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404

    new_name = " ".join(str(data.get("name") if "name" in data else row["name"]).strip().split())
    if not new_name:
        return jsonify({"error": "empty_name"}), 400

    norm = normalize_item_name(new_name)
    conflict = db.execute(
        "SELECT id FROM items WHERE name_normalized = ? AND id != ? AND deleted = 0",
        (norm, item_id),
    ).fetchone()
    if conflict is not None:
        return jsonify({"error": "duplicate_item"}), 409

    # If a soft-deleted item occupies this normalized name, purge that tombstone
    db.execute("DELETE FROM items WHERE name_normalized = ? AND id != ? AND deleted = 1", (norm, item_id))

    cat = _ensure_category_exists(
        db, data.get("categoryId") if "categoryId" in data else row["category_id"]
    )
    unit = normalize_unit(data.get("defaultUnit") if "defaultUnit" in data else row["default_unit"])
    raw_aliases = data.get("aliases", row["aliases"])
    if isinstance(raw_aliases, list):
        aliases_str = ",".join(str(a).strip() for a in raw_aliases if str(a).strip())
    else:
        aliases_str = str(raw_aliases or "")
    ts = now_ms()
    db.execute(
        """
        UPDATE items
        SET name = ?, name_normalized = ?, category_id = ?, default_unit = ?, aliases = ?, updated_at = ?
        WHERE id = ?
        """,
        (new_name, norm, cat, unit, aliases_str, ts, item_id),
    )
    # Also touch grocery_list_entries referencing this item so delta sync picks up updated name/category
    db.execute(
        "UPDATE grocery_list_entries SET updated_at = ? WHERE item_id = ? AND deleted = 0",
        (ts, item_id),
    )
    db.commit()
    updated = db.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
    broker.publish_all("items_updated", {"ts": ts})
    broker.publish_all("grocery_updated", {"ts": ts})
    return jsonify({"item": _item_row_to_dict(updated)})


@bp.delete("/api/items/<int:item_id>")
@login_required
def delete_item(item_id: int):
    db = get_db()
    row = db.execute("SELECT * FROM items WHERE id = ? AND deleted = 0", (item_id,)).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404
    ts = now_ms()
    db.execute("UPDATE items SET deleted = 1, updated_at = ? WHERE id = ?", (ts, item_id))
    db.execute(
        "UPDATE grocery_list_entries SET deleted = 1, updated_at = ? WHERE item_id = ? AND deleted = 0",
        (ts, item_id),
    )
    db.commit()
    broker.publish_all("items_updated", {"ts": ts})
    broker.publish_all("grocery_updated", {"ts": ts})
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# Grocery Shopping List (Household-scoped)
# ---------------------------------------------------------------------------


@bp.get("/api/grocery")
@login_required
def list_grocery():
    user = get_current_user()
    db = get_db()
    rows = db.execute(
        """
        SELECT g.*, i.name AS item_name, i.category_id
        FROM grocery_list_entries g
        JOIN items i ON i.id = g.item_id
        WHERE g.user_id = ? AND g.deleted = 0 AND i.deleted = 0
        ORDER BY g.checked ASC, g.updated_at DESC
        """,
        (user["id"],),
    ).fetchall()
    return jsonify({"entries": [_grocery_row_to_dict(r) for r in rows]})


def _parse_amount(val: Any) -> float | None:
    if val is None or val == "":
        return None
    try:
        num = float(val)
        return round(num, 4)
    except (ValueError, TypeError):
        return None


@bp.post("/api/grocery")
@login_required
def add_grocery():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    db = get_db()
    ts = now_ms()
    item_changed = False

    item_id = data.get("itemId")
    if item_id is not None:
        item_row = db.execute("SELECT * FROM items WHERE id = ? AND deleted = 0", (item_id,)).fetchone()
        if item_row is None:
            return jsonify({"error": "item_not_found"}), 404
        resolved_item_id = item_row["id"]
    else:
        name = str(data.get("name") or "").strip()
        if not name:
            return jsonify({"error": "empty_name"}), 400
        item, item_changed = _resolve_or_create_item(
            db,
            name=name,
            category_id=data.get("categoryId"),
            default_unit=str(data.get("unit") or ""),
            ts=ts,
        )
        resolved_item_id = item["id"]

    entry = _add_grocery_entry(
        db,
        user_id=user["id"],
        item_id=resolved_item_id,
        amount=_parse_amount(data.get("amount")),
        unit=str(data.get("unit") or ""),
        entry_id=data.get("id"),
        merge=bool(data.get("merge", True)),
        ts=ts,
        recipe_id=str(data.get("recipeId")) or None,
        recipe_name=str(data.get("recipeName")) or None,
    )
    db.commit()
    if item_changed:
        broker.publish_all("items_updated", {"ts": ts})
    broker.publish_user(user["id"], "grocery_updated", {"ts": ts})
    return jsonify({"entry": entry}), 201


@bp.post("/api/grocery/batch")
@login_required
def add_grocery_batch():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    ingredients = data.get("items")
    if not isinstance(ingredients, list):
        return jsonify({"error": "invalid_items"}), 400

    db = get_db()
    ts = now_ms()
    any_item_created = False
    added_entries = []

    recipe_id = str(data.get("recipeId") or "") or None
    recipe_name = str(data.get("recipeName") or "") or None
    source = str(data.get("source") or ("recipe" if recipe_id else "batch"))
    for ing in ingredients:
        if not isinstance(ing, dict):
            continue
        name = str(ing.get("name") or "").strip()
        item_id = ing.get("itemId")
        if item_id is not None:
            row = db.execute("SELECT id FROM items WHERE id = ? AND deleted = 0", (item_id,)).fetchone()
            resolved_id = row["id"] if row else None
        else:
            resolved_id = None

        if resolved_id is None:
            if not name:
                continue
            item, created = _resolve_or_create_item(
                db,
                name=name,
                category_id=ing.get("categoryId"),
                default_unit=str(ing.get("unit") or ""),
                ts=ts,
            )
            resolved_id = item["id"]
            if created:
                any_item_created = True

        entry = _add_grocery_entry(
            db,
            user_id=user["id"],
            item_id=resolved_id,
            amount=_parse_amount(ing.get("amount")),
            unit=str(ing.get("unit") or ""),
            merge=True,
            ts=ts,
            source=source,
            recipe_id=recipe_id,
            recipe_name=recipe_name,
        )
        added_entries.append(entry)

    db.commit()
    if any_item_created:
        broker.publish_all("items_updated", {"ts": ts})
    broker.publish_user(user["id"], "grocery_updated", {"ts": ts})
    return jsonify({"entries": added_entries}), 201


@bp.patch("/api/grocery/<entry_id>")
@login_required
def patch_grocery(entry_id: str):
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    db = get_db()
    row = db.execute(
        """
        SELECT g.*, i.name AS item_name, i.category_id
        FROM grocery_list_entries g
        JOIN items i ON i.id = g.item_id
        WHERE g.id = ? AND g.user_id = ? AND g.deleted = 0
        """,
        (entry_id, user["id"]),
    ).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404

    amount = _parse_amount(data["amount"]) if "amount" in data else row["amount"]
    unit = normalize_unit(data["unit"]) if "unit" in data else row["unit"]
    checked = (1 if data["checked"] else 0) if "checked" in data else row["checked"]
    ts = now_ms()

    db.execute(
        """
        UPDATE grocery_list_entries
        SET amount = ?, unit = ?, checked = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
        """,
        (amount, unit, checked, ts, entry_id, user["id"]),
    )
    if checked != row["checked"]:
        _record_history(
            db,
            user_id=user["id"],
            entry_id=entry_id,
            item_id=row["item_id"],
            item_name=row["item_name"],
            category_id=row["category_id"],
            action="checked" if checked else "unchecked",
            amount=amount,
            unit=unit,
            source="list",
            occurred_at=ts,
        )
    db.commit()
    updated = db.execute(
        """
        SELECT g.*, i.name AS item_name, i.category_id
        FROM grocery_list_entries g
        JOIN items i ON i.id = g.item_id
        WHERE g.id = ?
        """,
        (entry_id,),
    ).fetchone()
    broker.publish_user(user["id"], "grocery_updated", {"ts": ts})
    return jsonify({"entry": _grocery_row_to_dict(updated)})


@bp.delete("/api/grocery/<entry_id>")
@login_required
def delete_grocery(entry_id: str):
    user = get_current_user()
    db = get_db()
    row = db.execute(
        """
        SELECT g.*, i.name AS item_name, i.category_id
        FROM grocery_list_entries g
        JOIN items i ON i.id = g.item_id
        WHERE g.id = ? AND g.user_id = ? AND g.deleted = 0
        """,
        (entry_id, user["id"]),
    ).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404
    ts = now_ms()
    db.execute(
        "UPDATE grocery_list_entries SET deleted = 1, updated_at = ? WHERE id = ? AND user_id = ?",
        (ts, entry_id, user["id"]),
    )
    _record_history(
        db,
        user_id=user["id"],
        entry_id=entry_id,
        item_id=row["item_id"],
        item_name=row["item_name"],
        category_id=row["category_id"],
        action="removed",
        amount=row["amount"],
        unit=row["unit"],
        source="list",
        occurred_at=ts,
    )
    db.commit()
    broker.publish_user(user["id"], "grocery_updated", {"ts": ts})
    return jsonify({"ok": True})


@bp.post("/api/grocery/clear-checked")
@login_required
def clear_checked_grocery():
    user = get_current_user()
    db = get_db()
    ts = now_ms()
    db.execute(
        """
        UPDATE grocery_list_entries
        SET deleted = 1, updated_at = ?
        WHERE user_id = ? AND checked = 1 AND deleted = 0
        """,
        (ts, user["id"]),
    )
    db.commit()
    broker.publish_user(user["id"], "grocery_updated", {"ts": ts})
    return jsonify({"ok": True})


# ---------------------------------------------------------------------------
# Recipes (Household-scoped, Schema.org Recipe JSON-LD)
# ---------------------------------------------------------------------------


def _parse_is_public(data: dict[str, Any], default: bool = False) -> int:
    """Parse boolean visibility flag from API payload."""
    if "isPublic" in data:
        return 1 if data.get("isPublic") else 0
    if "is_public" in data:
        return 1 if data.get("is_public") else 0
    return 1 if default else 0


def _publish_recipe_update(user_id: int, ts: int, shared: bool) -> None:
    """Broadcast recipe changes globally when public visibility may be affected."""
    if shared:
        broker.publish_all("recipes_updated", {"ts": ts})
    else:
        broker.publish_user(user_id, "recipes_updated", {"ts": ts})


@bp.get("/api/recipes")
@login_required
def list_recipes():
    user = get_current_user()
    db = get_db()
    rows = db.execute(
        """
        SELECT * FROM recipes
        WHERE (user_id = ? OR is_public = 1) AND deleted = 0
        ORDER BY title COLLATE NOCASE ASC
        """,
        (user["id"],),
    ).fetchall()
    return jsonify({"recipes": [recipe_row_to_api(r, user["id"]) for r in rows]})


@bp.post("/api/recipes")
@login_required
def create_recipe():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    try:
        doc = normalize_recipe_jsonld(data)
    except (ValueError, TypeError, json.JSONDecodeError):
        return jsonify({"error": "invalid_recipe_json"}), 400

    if not doc.get("name"):
        return jsonify({"error": "missing_title"}), 400

    recipe_id = str(data.get("id") or str(uuid.uuid4()))
    ts = now_ms()
    db = get_db()

    existing = db.execute("SELECT user_id, is_public FROM recipes WHERE id = ?", (recipe_id,)).fetchone()
    if existing is not None and existing["user_id"] != user["id"]:
        return jsonify({"error": "forbidden"}), 403

    was_public = bool(existing["is_public"]) if existing is not None else False
    is_public = _parse_is_public(data, default=was_public)

    raw_tags = data.get("tags", [])
    if isinstance(raw_tags, str):
        tags_str = raw_tags
    elif isinstance(raw_tags, list):
        tags_str = ",".join(str(t).strip() for t in raw_tags if str(t).strip())
    else:
        tags_str = ""

    db.execute(
        """
        INSERT INTO recipes (id, user_id, title, data, tags, is_public, updated_at, deleted)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
        ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            data = excluded.data,
            tags = excluded.tags,
            is_public = excluded.is_public,
            updated_at = excluded.updated_at,
            deleted = 0
        WHERE recipes.user_id = excluded.user_id
        """,
        (recipe_id, user["id"], doc["name"], json.dumps(doc, ensure_ascii=False), tags_str, is_public, ts),
    )
    db.commit()
    row = db.execute("SELECT * FROM recipes WHERE id = ?", (recipe_id,)).fetchone()
    _publish_recipe_update(user["id"], ts, was_public or bool(is_public))
    return jsonify({"recipe": recipe_row_to_api(row, user["id"])}), 201


@bp.put("/api/recipes/<recipe_id>")
@login_required
def update_recipe(recipe_id: str):
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    db = get_db()
    existing = db.execute(
        "SELECT * FROM recipes WHERE id = ? AND deleted = 0",
        (recipe_id,),
    ).fetchone()
    if existing is None:
        return jsonify({"error": "not_found"}), 404
    if existing["user_id"] != user["id"]:
        return jsonify({"error": "forbidden"}), 403

    try:
        doc = normalize_recipe_jsonld(data)
    except (ValueError, TypeError, json.JSONDecodeError):
        return jsonify({"error": "invalid_recipe_json"}), 400

    if not doc.get("name"):
        return jsonify({"error": "missing_title"}), 400

    ts = now_ms()

    raw_tags = data.get("tags", existing["tags"])
    if isinstance(raw_tags, str):
        tags_str = raw_tags
    elif isinstance(raw_tags, list):
        tags_str = ",".join(str(t).strip() for t in raw_tags if str(t).strip())
    else:
        tags_str = existing["tags"]

    was_public = bool(existing["is_public"]) if "is_public" in existing.keys() else False
    is_public = _parse_is_public(data, default=was_public)

    db.execute(
        """
        UPDATE recipes
        SET title = ?, data = ?, tags = ?, is_public = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
        """,
        (doc["name"], json.dumps(doc, ensure_ascii=False), tags_str, is_public, ts, recipe_id, user["id"]),
    )
    db.commit()
    row = db.execute("SELECT * FROM recipes WHERE id = ?", (recipe_id,)).fetchone()
    _publish_recipe_update(user["id"], ts, was_public or bool(is_public))
    return jsonify({"recipe": recipe_row_to_api(row, user["id"])})


@bp.delete("/api/recipes/<recipe_id>")
@login_required
def delete_recipe(recipe_id: str):
    user = get_current_user()
    db = get_db()
    existing = db.execute(
        "SELECT user_id, is_public FROM recipes WHERE id = ? AND deleted = 0",
        (recipe_id,),
    ).fetchone()
    if existing is None:
        return jsonify({"error": "not_found"}), 404
    if existing["user_id"] != user["id"]:
        return jsonify({"error": "forbidden"}), 403

    ts = now_ms()
    db.execute(
        """
        UPDATE recipes
        SET deleted = 1, updated_at = ?
        WHERE id = ? AND user_id = ? AND deleted = 0
        """,
        (ts, recipe_id, user["id"]),
    )
    db.commit()
    _publish_recipe_update(user["id"], ts, bool(existing["is_public"]))
    return jsonify({"ok": True})


@bp.get("/api/recipes/<recipe_id>/export")
@login_required
def export_recipe(recipe_id: str):
    user = get_current_user()
    db = get_db()
    row = db.execute(
        "SELECT * FROM recipes WHERE id = ? AND (user_id = ? OR is_public = 1) AND deleted = 0",
        (recipe_id, user["id"]),
    ).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404

    doc = json.loads(row["data"])
    raw_title = row["title"] or "recipe"
    safe_title = "".join(c if c.isalnum() or c in "-_" else "_" for c in raw_title).strip("_")[:80] or "recipe"
    resp = make_response(json.dumps(doc, ensure_ascii=False, indent=2))
    resp.headers["Content-Type"] = "application/json; charset=utf-8"
    resp.headers["Content-Disposition"] = f'attachment; filename="{safe_title}.json"'
    return resp


@bp.get("/api/recipes/export-all")
@login_required
def export_recipes_all():
    user = get_current_user()
    db = get_db()
    rows = db.execute(
        """
        SELECT * FROM recipes 
        WHERE (user_id = ? OR is_public = 1) AND deleted = 0
        """,
        (user["id"],),
    ).fetchall()
    
    recipes = []
    for r in rows:
        # We need to reconstruct the API response format
        # Since we don't have recipe_row_to_api easily accessible here without imports 
        # or if it's in recipes.py, let's check recipes.py
        from .recipes import recipe_row_to_api
        recipes.append(recipe_row_to_api(r, user["id"]))
    
    payload = {
        "household": user["username"],
        "exportedAt": datetime.now(tz=timezone.utc).isoformat(),
        "recipes": recipes
    }
    
    resp = make_response(json.dumps(payload, ensure_ascii=False, indent=2))
    resp.headers["Content-Type"] = "application/json; charset=utf-8"
    resp.headers["Content-Disposition"] = 'attachment; filename="nomnom-recipes-all.json"'
    return resp


@bp.post("/api/recipes/<recipe_id>/cover")
@login_required
def upload_cover(recipe_id: str):
    user = get_current_user()
    db = get_db()
    row = db.execute(
        "SELECT * FROM recipes WHERE id = ? AND deleted = 0",
        (recipe_id,),
    ).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404
    if row["user_id"] != user["id"]:
        return jsonify({"error": "forbidden"}), 403

    file = request.files.get("cover")
    if not file or not file.filename:
        return jsonify({"error": "no_file"}), 400

    filename = file.filename
    dot_idx = filename.rfind(".")
    if dot_idx < 0:
        return jsonify({"error": "invalid_extension"}), 400
    ext = filename[dot_idx + 1:].lower()
    if ext not in ALLOWED_COVER_EXTENSIONS:
        return jsonify({"error": "invalid_extension"}), 400

    # Limit filename length to avoid filesystem issues
    base = filename[:dot_idx]
    base = "".join(c if c.isalnum() or c in "-_" else "_" for c in base)[:100]
    safe_name = f"{base}.{ext}"

    ts = now_ms()
    cover_path = _cover_path(safe_name, str(current_app.config["DATABASE_PATH"]))

    # Delete old cover if exists
    old_filename = row["cover_filename"] if "cover_filename" in row.keys() else None
    if old_filename:
        old_path = _cover_path(old_filename, str(current_app.config["DATABASE_PATH"]))
        if old_path.exists():
            old_path.unlink()

    # Resize and compress image for fast loading
    from PIL import Image, ImageOps
    img = Image.open(file.stream)

    img = ImageOps.exif_transpose(img)

    if img.format and img.format.lower() in ("jpeg", "jpg"):
        img = img.convert("RGB")
        out_ext = "jpg"
    elif img.format and img.format.lower() == "webp":
        out_ext = "webp"
    else:
        img = img.convert("RGB")
        out_ext = "png"

    # Calculate new dimensions (max 800px on longest side)
    max_size = (800, 800)
    img.thumbnail(max_size, Image.LANCZOS)

    out_path = _cover_path(f"{base}.{out_ext}", str(current_app.config["DATABASE_PATH"]))
    safe_out_name = f"{base}.{out_ext}"

    save_kwargs = {}
    if out_ext == "jpg":
        save_kwargs["quality"] = 85
    elif out_ext == "webp":
        save_kwargs["quality"] = 80
    img.save(str(out_path), **save_kwargs)

    # Clean up original if different from resized
    if safe_out_name != safe_name and out_path.exists():
        if cover_path.exists():
            cover_path.unlink()

    db.execute(
        "UPDATE recipes SET cover_filename = ?, updated_at = ? WHERE id = ? AND user_id = ?",
        (safe_out_name, ts, recipe_id, user["id"]),
    )
    db.commit()
    _publish_recipe_update(user["id"], ts, bool(row["is_public"]))
    return jsonify({"recipe": recipe_row_to_api(db.execute("SELECT * FROM recipes WHERE id = ?", (recipe_id,)).fetchone(), user["id"])})


@bp.get("/api/recipes/<recipe_id>/cover")
@login_required
def get_cover(recipe_id: str):
    user = get_current_user()
    db = get_db()
    row = db.execute(
        "SELECT * FROM recipes WHERE id = ? AND (user_id = ? OR is_public = 1) AND deleted = 0",
        (recipe_id, user["id"]),
    ).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404
    filename = row["cover_filename"] if "cover_filename" in row.keys() else None
    if not filename:
        return jsonify({"hasCover": False})
    cover_path = _cover_path(filename, str(current_app.config["DATABASE_PATH"]))
    if not cover_path.exists():
        return jsonify({"hasCover": False})
    return jsonify({"hasCover": True, "filename": filename})


@bp.delete("/api/recipes/<recipe_id>/cover")
@login_required
def delete_cover(recipe_id: str):
    user = get_current_user()
    db = get_db()
    row = db.execute(
        "SELECT * FROM recipes WHERE id = ? AND deleted = 0",
        (recipe_id,),
    ).fetchone()
    if row is None:
        return jsonify({"error": "not_found"}), 404
    if row["user_id"] != user["id"]:
        return jsonify({"error": "forbidden"}), 403
    filename = row["cover_filename"] if "cover_filename" in row.keys() else None
    ts = now_ms()
    if filename:
        cover_path = _cover_path(filename, str(current_app.config["DATABASE_PATH"]))
        if cover_path.exists():
            cover_path.unlink()
        db.execute(
            "UPDATE recipes SET cover_filename = NULL, updated_at = ? WHERE id = ? AND user_id = ?",
            (ts, recipe_id, user["id"]),
        )
        db.commit()
        _publish_recipe_update(user["id"], ts, bool(row["is_public"]))
    return jsonify({"ok": True})


@bp.get("/api/covers/<path:filename>")
def serve_cover(filename):
    safe = secure_filename(filename)
    if not safe:
        return jsonify({"error": "invalid"}), 400
    db_path = current_app.config["DATABASE_PATH"]
    resp = make_response(send_from_directory(str(_cover_dir(db_path)), safe))
    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    resp.headers["Expires"] = "Thu, 31 Dec 2037 23:59:59 GMT"
    return resp


# ---------------------------------------------------------------------------
# Offline Sync (Pull & Push) + Real-time SSE Stream
# ---------------------------------------------------------------------------


@bp.get("/api/sync/pull")
@login_required
def sync_pull():
    user = get_current_user()
    since = request.args.get("since", default=0, type=int) or 0
    db = get_db()
    server_time = now_ms()

    categories = _fetch_categories_for_user(db, user["id"])

    if since <= 0:
        item_rows = db.execute("SELECT * FROM items WHERE deleted = 0 ORDER BY name ASC").fetchall()
        grocery_rows = db.execute(
            """
            SELECT g.*, i.name AS item_name, i.category_id
            FROM grocery_list_entries g
            JOIN items i ON i.id = g.item_id
            WHERE g.user_id = ? AND g.deleted = 0 AND i.deleted = 0
            """,
            (user["id"],),
        ).fetchall()
        recipe_rows = db.execute(
            "SELECT * FROM recipes WHERE (user_id = ? OR is_public = 1) AND deleted = 0", (user["id"],)
        ).fetchall()
        recipes_payload = [recipe_row_to_api(r, user["id"]) for r in recipe_rows]
        delta = False
    else:
        item_rows = db.execute("SELECT * FROM items WHERE updated_at >= ?", (since,)).fetchall()
        grocery_rows = db.execute(
            """
            SELECT g.*, i.name AS item_name, i.category_id
            FROM grocery_list_entries g
            JOIN items i ON i.id = g.item_id
            WHERE g.user_id = ? AND g.updated_at >= ?
            """,
            (user["id"], since),
        ).fetchall()
        recipe_rows = db.execute(
            "SELECT * FROM recipes WHERE updated_at >= ?", (since,)
        ).fetchall()
        recipes_payload = []
        for r in recipe_rows:
            if r["user_id"] == user["id"] or (r["is_public"] and not r["deleted"]):
                recipes_payload.append(recipe_row_to_api(r, user["id"]))
            else:
                recipes_payload.append(
                    {"id": r["id"], "deleted": True, "updatedAt": r["updated_at"]}
                )
        delta = True

    all_tags = sorted(
        {t for r in recipes_payload if not r.get("deleted") for t in r.get("tags", [])}
    )

    return jsonify(
        {
            "serverTime": server_time,
            "delta": delta,
            "categories": categories,
            "items": [_item_row_to_dict(r) for r in item_rows],
            "grocery": [_grocery_row_to_dict(r) for r in grocery_rows],
            "recipes": recipes_payload,
            "tags": all_tags,
        }
    )


@bp.post("/api/sync/push")
@login_required
def sync_push():
    """Apply a batch of offline-queued mutations in order."""
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    ops = data.get("ops")
    if not isinstance(ops, list):
        return jsonify({"error": "invalid_ops"}), 400

    db = get_db()
    ts = now_ms()
    item_id_map: dict[str, int] = {}
    applied: list[str] = []
    touched_items = False
    touched_grocery = False
    touched_recipes = False
    touched_public_recipes = False
    touched_categories = False

    for op in ops:
        if not isinstance(op, dict):
            continue
        op_id = str(op.get("opId") or "")
        op_type = str(op.get("type") or "")
        payload = op.get("payload") or {}
        op_ts = int(op.get("ts") or ts)

        if op_type == "item_upsert":
            name = str(payload.get("name") or "").strip()
            if name:
                item, _ = _resolve_or_create_item(
                    db,
                    name=name,
                    category_id=payload.get("categoryId"),
                    default_unit=str(payload.get("defaultUnit") or ""),
                    ts=ts,
                )
                if payload.get("clientItemId"):
                    item_id_map[str(payload["clientItemId"])] = item["id"]
                touched_items = True

        elif op_type == "item_update":
            raw_id = payload.get("id")
            real_id = item_id_map.get(str(raw_id), raw_id)
            if isinstance(real_id, int) or (isinstance(real_id, str) and real_id.isdigit()):
                iid = int(real_id)
                row = db.execute("SELECT * FROM items WHERE id = ? AND deleted = 0", (iid,)).fetchone()
                if row:
                    new_name = " ".join(str(payload.get("name") or row["name"]).strip().split())
                    if new_name:
                        norm = normalize_item_name(new_name)
                        conflict = db.execute(
                            "SELECT id FROM items WHERE name_normalized = ? AND id != ? AND deleted = 0",
                            (norm, iid),
                        ).fetchone()
                        if not conflict:
                            db.execute(
                                "DELETE FROM items WHERE name_normalized = ? AND id != ? AND deleted = 1",
                                (norm, iid),
                            )
                            cat = _ensure_category_exists(db, payload.get("categoryId") or row["category_id"])
                            unit = normalize_unit(payload.get("defaultUnit") if "defaultUnit" in payload else row["default_unit"])
                            raw_aliases = payload.get("aliases", row["aliases"])
                            if isinstance(raw_aliases, list):
                                aliases_str = ",".join(str(a).strip() for a in raw_aliases if str(a).strip())
                            else:
                                aliases_str = str(raw_aliases or "")
                            db.execute(
                                "UPDATE items SET name = ?, name_normalized = ?, category_id = ?, default_unit = ?, aliases = ?, updated_at = ? WHERE id = ?",
                                (new_name, norm, cat, unit, aliases_str, ts, iid),
                            )
                            db.execute(
                                "UPDATE grocery_list_entries SET updated_at = ? WHERE item_id = ? AND deleted = 0",
                                (ts, iid),
                            )
                            touched_items = True
                            touched_grocery = True

        elif op_type == "item_delete":
            raw_id = payload.get("id")
            real_id = item_id_map.get(str(raw_id), raw_id)
            if isinstance(real_id, int) or (isinstance(real_id, str) and real_id.isdigit()):
                iid = int(real_id)
                db.execute("UPDATE items SET deleted = 1, updated_at = ? WHERE id = ?", (ts, iid))
                db.execute("UPDATE grocery_list_entries SET deleted = 1, updated_at = ? WHERE item_id = ?", (ts, iid))
                touched_items = True
                touched_grocery = True

        elif op_type == "grocery_upsert":
            entry_id = str(payload.get("id") or uuid.uuid4())
            raw_item_id = payload.get("itemId")
            mapped_id = item_id_map.get(str(raw_item_id), raw_item_id) if raw_item_id is not None else None
            resolved_item_id: int | None = None
            if isinstance(mapped_id, int) or (isinstance(mapped_id, str) and mapped_id.isdigit()):
                row = db.execute("SELECT id FROM items WHERE id = ? AND deleted = 0", (int(mapped_id),)).fetchone()
                if row:
                    resolved_item_id = row["id"]

            if resolved_item_id is None:
                item_name = str(payload.get("itemName") or payload.get("name") or "").strip()
                if item_name:
                    item, created = _resolve_or_create_item(
                        db,
                        name=item_name,
                        category_id=payload.get("categoryId"),
                        default_unit=str(payload.get("unit") or ""),
                        ts=ts,
                    )
                    resolved_item_id = item["id"]
                    if raw_item_id is not None:
                        item_id_map[str(raw_item_id)] = resolved_item_id
                    if created:
                        touched_items = True

            if resolved_item_id is not None:
                item_meta = db.execute(
                    "SELECT name, category_id FROM items WHERE id = ?", (resolved_item_id,)
                ).fetchone()
                amt_val = _parse_amount(payload.get("amount"))
                unit_val = normalize_unit(payload.get("unit"))
                recipe_id_val = str(payload.get("recipeId")) or None if payload.get("recipeId") else None
                recipe_name_val = str(payload.get("recipeName")) or None if payload.get("recipeName") else None
                db.execute(
                    """
                    INSERT INTO grocery_list_entries (id, user_id, item_id, amount, unit, checked, created_at, updated_at, deleted, recipe_id, recipe_name)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
                    ON CONFLICT(id) DO UPDATE SET
                        item_id = excluded.item_id,
                        amount = excluded.amount,
                        unit = excluded.unit,
                        checked = excluded.checked,
                        updated_at = excluded.updated_at,
                        deleted = 0,
                        recipe_id = excluded.recipe_id,
                        recipe_name = excluded.recipe_name
                    WHERE grocery_list_entries.user_id = excluded.user_id
                    """,
                    (
                        entry_id,
                        user["id"],
                        resolved_item_id,
                        amt_val,
                        unit_val,
                        1 if payload.get("checked") else 0,
                        op_ts,
                        ts,
                        recipe_id_val,
                        recipe_name_val,
                    ),
                )
                he = payload.get("historyEvent") or {}
                _record_history(
                    db,
                    user_id=user["id"],
                    entry_id=entry_id,
                    item_id=resolved_item_id,
                    item_name=item_meta["name"] if item_meta else str(payload.get("itemName") or ""),
                    category_id=item_meta["category_id"] if item_meta else str(payload.get("categoryId") or "other"),
                    action=str(he.get("action") or "added"),
                    amount=_parse_amount(he["amount"]) if "amount" in he else amt_val,
                    unit=normalize_unit(he.get("unit")) if "unit" in he else unit_val,
                    source=str(he.get("source") or "list"),
                    recipe_id=str(he["recipeId"]) if he.get("recipeId") else None,
                    occurred_at=op_ts,
                )
                touched_grocery = True

        elif op_type == "grocery_patch":
            entry_id = str(payload.get("id") or "")
            existing = db.execute(
                """
                SELECT g.*, i.name AS item_name, i.category_id
                FROM grocery_list_entries g
                JOIN items i ON i.id = g.item_id
                WHERE g.id = ? AND g.user_id = ?
                """,
                (entry_id, user["id"]),
            ).fetchone()
            if existing:
                amount = _parse_amount(payload["amount"]) if "amount" in payload else existing["amount"]
                unit = normalize_unit(payload["unit"]) if "unit" in payload else existing["unit"]
                checked = (1 if payload["checked"] else 0) if "checked" in payload else existing["checked"]
                db.execute(
                    "UPDATE grocery_list_entries SET amount = ?, unit = ?, checked = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                    (amount, unit, checked, ts, entry_id, user["id"]),
                )
                he = payload.get("historyEvent")
                if isinstance(he, dict):
                    _record_history(
                        db,
                        user_id=user["id"],
                        entry_id=entry_id,
                        item_id=existing["item_id"],
                        item_name=existing["item_name"],
                        category_id=existing["category_id"],
                        action=str(he.get("action") or "added"),
                        amount=_parse_amount(he.get("amount")),
                        unit=normalize_unit(he.get("unit")),
                        source=str(he.get("source") or "list"),
                        recipe_id=str(he["recipeId"]) if he.get("recipeId") else None,
                        occurred_at=op_ts,
                    )
                elif checked != existing["checked"]:
                    _record_history(
                        db,
                        user_id=user["id"],
                        entry_id=entry_id,
                        item_id=existing["item_id"],
                        item_name=existing["item_name"],
                        category_id=existing["category_id"],
                        action="checked" if checked else "unchecked",
                        amount=amount,
                        unit=unit,
                        source="list",
                        occurred_at=op_ts,
                    )
                touched_grocery = True

        elif op_type == "grocery_delete":
            entry_id = str(payload.get("id") or "")
            existing = db.execute(
                """
                SELECT g.*, i.name AS item_name, i.category_id
                FROM grocery_list_entries g
                JOIN items i ON i.id = g.item_id
                WHERE g.id = ? AND g.user_id = ? AND g.deleted = 0
                """,
                (entry_id, user["id"]),
            ).fetchone()
            if existing:
                db.execute(
                    "UPDATE grocery_list_entries SET deleted = 1, updated_at = ? WHERE id = ? AND user_id = ?",
                    (ts, entry_id, user["id"]),
                )
                _record_history(
                    db,
                    user_id=user["id"],
                    entry_id=entry_id,
                    item_id=existing["item_id"],
                    item_name=existing["item_name"],
                    category_id=existing["category_id"],
                    action="removed",
                    amount=existing["amount"],
                    unit=existing["unit"],
                    source="list",
                    occurred_at=op_ts,
                )
                touched_grocery = True

        elif op_type == "grocery_clear_checked":
            db.execute(
                "UPDATE grocery_list_entries SET deleted = 1, updated_at = ? WHERE user_id = ? AND checked = 1 AND deleted = 0",
                (ts, user["id"]),
            )
            touched_grocery = True

        elif op_type == "recipe_upsert":
            recipe_id = str(payload.get("id") or uuid.uuid4())
            existing_rec = db.execute(
                "SELECT user_id, is_public FROM recipes WHERE id = ?", (recipe_id,)
            ).fetchone()
            if existing_rec is None or existing_rec["user_id"] == user["id"]:
                try:
                    doc = normalize_recipe_jsonld(payload)
                except (ValueError, TypeError, json.JSONDecodeError):
                    doc = {}
                if doc.get("name"):
                    raw_tags = payload.get("tags", [])
                    if isinstance(raw_tags, str):
                        tags_str = raw_tags
                    elif isinstance(raw_tags, list):
                        tags_str = ",".join(str(t).strip() for t in raw_tags if str(t).strip())
                    else:
                        tags_str = ""
                    cover_filename = payload.get("coverFilename") or payload.get("cover_filename")
                    if isinstance(cover_filename, str) and cover_filename:
                        cover_filename = str(cover_filename)
                    else:
                        cover_filename = None
                    was_public = bool(existing_rec["is_public"]) if existing_rec is not None else False
                    is_public = _parse_is_public(payload, default=was_public)
                    db.execute(
                        """
                        INSERT INTO recipes (id, user_id, title, data, tags, cover_filename, is_public, updated_at, deleted)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
                        ON CONFLICT(id) DO UPDATE SET
                            title = excluded.title,
                            data = excluded.data,
                            tags = excluded.tags,
                            cover_filename = excluded.cover_filename,
                            is_public = excluded.is_public,
                            updated_at = excluded.updated_at,
                            deleted = 0
                        WHERE recipes.user_id = excluded.user_id
                        """,
                        (recipe_id, user["id"], doc["name"], json.dumps(doc, ensure_ascii=False), tags_str, cover_filename, is_public, ts),
                    )
                    touched_recipes = True
                    if was_public or is_public:
                        touched_public_recipes = True

        elif op_type == "recipe_delete":
            recipe_id = str(payload.get("id") or "")
            existing_rec = db.execute(
                "SELECT is_public FROM recipes WHERE id = ? AND user_id = ? AND deleted = 0",
                (recipe_id, user["id"]),
            ).fetchone()
            cur = db.execute(
                "UPDATE recipes SET deleted = 1, updated_at = ? WHERE id = ? AND user_id = ?",
                (ts, recipe_id, user["id"]),
            )
            if cur.rowcount:
                touched_recipes = True
                if existing_rec is not None and existing_rec["is_public"]:
                    touched_public_recipes = True

        elif op_type == "category_order":
            order = payload.get("order")
            if isinstance(order, list):
                for idx, cat_id in enumerate(order):
                    db.execute(
                        """
                        INSERT INTO user_category_order (user_id, category_id, sort_order, updated_at)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(user_id, category_id) DO UPDATE SET
                            sort_order = excluded.sort_order,
                            updated_at = excluded.updated_at
                        """,
                        (user["id"], str(cat_id), (idx + 1) * 10, ts),
                    )
                touched_categories = True

        if op_id:
            applied.append(op_id)

    db.commit()
    if touched_items:
        broker.publish_all("items_updated", {"ts": ts})
    if touched_grocery:
        broker.publish_user(user["id"], "grocery_updated", {"ts": ts})
    if touched_recipes:
        _publish_recipe_update(user["id"], ts, touched_public_recipes)
    if touched_categories:
        broker.publish_user(user["id"], "categories_updated", {"ts": ts})

    return jsonify({"serverTime": ts, "applied": applied, "itemIdMap": item_id_map})


@bp.get("/api/events")
@login_required
def sse_events():
    user = get_current_user()
    user_id = user["id"]
    q = broker.subscribe(user_id)

    @stream_with_context
    def event_stream():
        try:
            yield f"event: connected\ndata: {json.dumps({'ts': now_ms()})}\n\n"
            while True:
                try:
                    msg = q.get(timeout=20)
                    yield msg
                except queue.Empty:
                    yield ": ping\n\n"
        finally:
            broker.unsubscribe(user_id, q)

    resp = Response(event_stream(), mimetype="text/event-stream")
    resp.headers["Cache-Control"] = "no-cache"
    resp.headers["X-Accel-Buffering"] = "no"
    return resp


# ---------------------------------------------------------------------------
# Usage History & Analytics Export
# ---------------------------------------------------------------------------


def _history_row_to_dict(r: sqlite3.Row) -> dict[str, Any]:
    iso = datetime.fromtimestamp(r["occurred_at"] / 1000.0, tz=timezone.utc).isoformat()
    return {
        "id": r["id"],
        "entryId": r["entry_id"],
        "itemId": r["item_id"],
        "itemName": r["item_name"],
        "categoryId": r["category_id"],
        "action": r["action"],
        "amount": r["amount"],
        "unit": r["unit"],
        "source": r["source"],
        "recipeId": r["recipe_id"],
        "occurredAt": r["occurred_at"],
        "occurredAtIso": iso,
    }


def _query_history(
    db: sqlite3.Connection,
    user_id: int,
    action: str | None = None,
    since: int | None = None,
    until: int | None = None,
    limit: int | None = None,
    offset: int = 0,
) -> list[sqlite3.Row]:
    clauses = ["user_id = ?"]
    params: list[Any] = [user_id]
    if action:
        clauses.append("action = ?")
        params.append(action)
    if since is not None:
        clauses.append("occurred_at >= ?")
        params.append(since)
    if until is not None:
        clauses.append("occurred_at <= ?")
        params.append(until)

    sql = f"SELECT * FROM grocery_history WHERE {' AND '.join(clauses)} ORDER BY occurred_at DESC, id DESC"
    if limit is not None:
        sql += " LIMIT ? OFFSET ?"
        params.extend([limit, max(0, offset)])
    return db.execute(sql, params).fetchall()


@bp.get("/api/history")
@login_required
def list_history():
    user = get_current_user()
    action = request.args.get("action") or None
    since = request.args.get("since", type=int)
    until = request.args.get("until", type=int)
    limit = min(5000, max(1, request.args.get("limit", default=500, type=int) or 500))
    offset = max(0, request.args.get("offset", default=0, type=int) or 0)

    db = get_db()
    rows = _query_history(db, user["id"], action=action, since=since, until=until, limit=limit, offset=offset)

    # Aggregate frequency summary for 'added' events
    summary_clauses = ["user_id = ?", "action = 'added'"]
    summary_params: list[Any] = [user["id"]]
    if since is not None:
        summary_clauses.append("occurred_at >= ?")
        summary_params.append(since)
    if until is not None:
        summary_clauses.append("occurred_at <= ?")
        summary_params.append(until)

    summary_rows = db.execute(
        f"""
        SELECT
            item_id,
            item_name,
            category_id,
            unit,
            COUNT(*) AS add_count,
            SUM(COALESCE(amount, 0)) AS total_amount,
            MIN(occurred_at) AS first_added_at,
            MAX(occurred_at) AS last_added_at
        FROM grocery_history
        WHERE {' AND '.join(summary_clauses)}
        GROUP BY COALESCE(CAST(item_id AS TEXT), LOWER(item_name)), unit
        ORDER BY add_count DESC, last_added_at DESC
        """,
        summary_params,
    ).fetchall()

    return jsonify(
        {
            "events": [_history_row_to_dict(r) for r in rows],
            "summary": [
                {
                    "itemId": r["item_id"],
                    "itemName": r["item_name"],
                    "categoryId": r["category_id"],
                    "unit": r["unit"],
                    "addCount": r["add_count"],
                    "totalAmount": round(r["total_amount"], 4) if r["total_amount"] else None,
                    "firstAddedAt": r["first_added_at"],
                    "lastAddedAt": r["last_added_at"],
                }
                for r in summary_rows
            ],
        }
    )


@bp.get("/api/history/export")
@login_required
def export_history():
    user = get_current_user()
    fmt = (request.args.get("format") or "json").strip().lower()
    action = request.args.get("action") or None
    since = request.args.get("since", type=int)
    until = request.args.get("until", type=int)

    db = get_db()
    rows = _query_history(db, user["id"], action=action, since=since, until=until)
    events = [_history_row_to_dict(r) for r in rows]

    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "id",
                "occurredAt",
                "occurredAtIso",
                "action",
                "itemId",
                "itemName",
                "categoryId",
                "amount",
                "unit",
                "source",
                "recipeId",
                "entryId",
            ]
        )
        for ev in events:
            writer.writerow(
                [
                    ev["id"],
                    ev["occurredAt"],
                    ev["occurredAtIso"],
                    ev["action"],
                    ev["itemId"] if ev["itemId"] is not None else "",
                    ev["itemName"],
                    ev["categoryId"],
                    ev["amount"] if ev["amount"] is not None else "",
                    ev["unit"],
                    ev["source"],
                    ev["recipeId"] or "",
                    ev["entryId"],
                ]
            )
        resp = make_response(buf.getvalue())
        resp.headers["Content-Type"] = "text/csv; charset=utf-8"
        resp.headers["Content-Disposition"] = 'attachment; filename="nomnom-history.csv"'
        return resp

    payload = {
        "household": user["username"],
        "exportedAt": datetime.now(tz=timezone.utc).isoformat(),
        "events": events,
    }
    resp = make_response(json.dumps(payload, ensure_ascii=False, indent=2))
    resp.headers["Content-Type"] = "application/json; charset=utf-8"
    resp.headers["Content-Disposition"] = 'attachment; filename="nomnom-history.json"'
    return resp
