"""SQLite database connection management, schema initialization, and helpers."""

import os
import sqlite3
import time
from flask import current_app, g

DEFAULT_CATEGORIES = [
    ("produce", "carrot", "#4D8B55", 10),
    ("bakery", "croissant", "#C68B45", 20),
    ("dairy", "milk", "#5B8FB9", 30),
    ("meat", "meat", "#C95D4E", 40),
    ("pantry", "jar", "#8C6239", 50),
    ("spices", "flame", "#E07A2E", 60),
    ("snacks", "cookie", "#A66D4F", 70),
    ("beverages", "bottle", "#3B8D8B", 80),
    ("frozen", "snowflake", "#4A90B8", 90),
    ("household", "sparkles", "#7A7D6B", 100),
    ("other", "box", "#8E8477", 999),
]


def now_ms() -> int:
    """Return current Unix timestamp in milliseconds."""
    return int(time.time() * 1000)


def normalize_item_name(name: str) -> str:
    """Normalize an item name for case-insensitive deduplication."""
    return " ".join(name.strip().split()).casefold()


def get_db() -> sqlite3.Connection:
    """Get or open the per-request SQLite connection."""
    if "db" not in g:
        db_path = current_app.config["DATABASE_PATH"]
        os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
        conn = sqlite3.connect(db_path, detect_types=sqlite3.PARSE_DECLTYPES, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        g.db = conn
    return g.db


def close_db(_error=None) -> None:
    """Close the per-request SQLite connection if open."""
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


def init_db(db_path: str) -> None:
    """Initialize SQLite tables and seed default categories."""
    os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
    conn = sqlite3.connect(db_path, timeout=15.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS categories (
                id TEXT PRIMARY KEY,
                icon TEXT NOT NULL,
                color TEXT NOT NULL,
                default_order INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS user_category_order (
                user_id INTEGER NOT NULL,
                category_id TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (user_id, category_id),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                name_normalized TEXT UNIQUE NOT NULL,
                category_id TEXT NOT NULL DEFAULT 'other',
                default_unit TEXT NOT NULL DEFAULT '',
                aliases TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (category_id) REFERENCES categories(id)
            );

            CREATE INDEX IF NOT EXISTS idx_items_norm ON items(name_normalized);
            CREATE INDEX IF NOT EXISTS idx_items_updated ON items(updated_at);

            CREATE TABLE IF NOT EXISTS grocery_list_entries (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                item_id INTEGER NOT NULL,
                amount REAL,
                unit TEXT NOT NULL DEFAULT '',
                checked INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0,
                recipe_id TEXT,
                recipe_name TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_grocery_user_updated
                ON grocery_list_entries(user_id, updated_at);

            CREATE TABLE IF NOT EXISTS grocery_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                entry_id TEXT NOT NULL DEFAULT '',
                item_id INTEGER,
                item_name TEXT NOT NULL,
                category_id TEXT NOT NULL DEFAULT 'other',
                action TEXT NOT NULL,
                amount REAL,
                unit TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'list',
                recipe_id TEXT,
                occurred_at INTEGER NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE SET NULL
            );

            CREATE INDEX IF NOT EXISTS idx_history_user_time
                ON grocery_history(user_id, occurred_at DESC);
            CREATE INDEX IF NOT EXISTS idx_history_user_item
                ON grocery_history(user_id, item_id, occurred_at DESC);

            CREATE TABLE IF NOT EXISTS recipes (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                data TEXT NOT NULL,
                tags TEXT NOT NULL DEFAULT '',
                cover_filename TEXT,
                is_public INTEGER NOT NULL DEFAULT 1,
                updated_at INTEGER NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_recipes_user_updated
                ON recipes(user_id, updated_at);
            """
        )

        # Lightweight schema migration for existing DBs lacking created_at
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(grocery_list_entries)").fetchall()}
        if "created_at" not in cols:
            conn.execute("ALTER TABLE grocery_list_entries ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0")
            conn.execute("UPDATE grocery_list_entries SET created_at = updated_at WHERE created_at = 0")

        # Migration for tags, cover_filename, and is_public columns on recipes
        rcols = {r["name"] for r in conn.execute("PRAGMA table_info(recipes)").fetchall()}
        if "tags" not in rcols:
            conn.execute("ALTER TABLE recipes ADD COLUMN tags TEXT NOT NULL DEFAULT ''")
        if "cover_filename" not in rcols:
            conn.execute("ALTER TABLE recipes ADD COLUMN cover_filename TEXT")
        if "is_public" not in rcols:
            conn.execute("ALTER TABLE recipes ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_recipes_public_updated ON recipes(is_public, updated_at)"
        )

        # Migration for recipe_id and recipe_name columns on grocery_list_entries
        gcols = {r["name"] for r in conn.execute("PRAGMA table_info(grocery_list_entries)").fetchall()}
        if "recipe_id" not in gcols:
            conn.execute("ALTER TABLE grocery_list_entries ADD COLUMN recipe_id TEXT")
        if "recipe_name" not in gcols:
            conn.execute("ALTER TABLE grocery_list_entries ADD COLUMN recipe_name TEXT")

        # Migration for aliases column on items
        icols = {r["name"] for r in conn.execute("PRAGMA table_info(items)").fetchall()}
        if "aliases" not in icols:
            conn.execute("ALTER TABLE items ADD COLUMN aliases TEXT NOT NULL DEFAULT ''")

        ts = now_ms()
        for cat_id, icon, color, default_order in DEFAULT_CATEGORIES:
            conn.execute(
                """
                INSERT OR IGNORE INTO categories (id, icon, color, default_order, updated_at, deleted)
                VALUES (?, ?, ?, ?, ?, 0)
                """,
                (cat_id, icon, color, default_order, ts),
            )
        conn.commit()
    finally:
        conn.close()
