import json
import pytest
from app import create_app


@pytest.fixture
def client(tmp_path):
    db_file = tmp_path / "test.db"
    app = create_app({"TESTING": True, "DATABASE_PATH": str(db_file)})
    with app.test_client() as c:
        yield c


def _register(client, username, password="secret"):
    return client.post("/api/auth/register", json={"username": username, "password": password})


def test_auth_isolation_and_shared_items(tmp_path):
    db_file = tmp_path / "shared.db"
    app = create_app({"TESTING": True, "DATABASE_PATH": str(db_file)})
    c1 = app.test_client()
    c2 = app.test_client()

    # Unauthenticated blocked
    assert c1.get("/api/grocery").status_code == 401

    assert _register(c1, "Haushalt A").status_code == 201
    assert _register(c1, "Haushalt A").status_code == 409
    assert _register(c2, "Haushalt B").status_code == 201

    # Household A adds Tiefkühlerbsen -> auto-categorized as frozen, shared in items
    r1 = c1.post("/api/grocery", json={"name": "Tiefkühlerbsen", "amount": 500, "unit": "g"})
    assert r1.status_code == 201
    entry = r1.get_json()["entry"]
    assert entry["categoryId"] == "frozen"
    assert entry["amount"] == 500
    assert entry["unit"] == "g"

    # Household B sees the shared item in catalog, NOT in B's grocery list
    items_b = c2.get("/api/items").get_json()["items"]
    assert any(i["name"] == "Tiefkühlerbsen" for i in items_b)
    assert c2.get("/api/grocery").get_json()["entries"] == []


def test_smart_merging_and_checked_reset(client):
    assert _register(client, "Familie").status_code == 201

    r1 = client.post("/api/grocery", json={"name": "Mehl", "amount": 200, "unit": "g"})
    assert r1.status_code == 201
    r2 = client.post("/api/grocery", json={"name": "Mehl", "amount": 500, "unit": "g"})
    assert r2.get_json()["entry"]["amount"] == 700
    assert r2.get_json()["entry"]["unit"] == "g"

    # Compatible metric unit upgrade g + kg -> kg
    r3 = client.post("/api/grocery", json={"name": "Mehl", "amount": 1, "unit": "kg"})
    assert r3.get_json()["entry"]["amount"] == 1.7
    assert r3.get_json()["entry"]["unit"] == "kg"

    # Check off, then re-add resets to new amount
    eid = r3.get_json()["entry"]["id"]
    client.patch(f"/api/grocery/{eid}", json={"checked": True})
    r4 = client.post("/api/grocery", json={"name": "Mehl", "amount": 250, "unit": "g"})
    assert r4.get_json()["entry"]["checked"] is False
    assert r4.get_json()["entry"]["amount"] == 250
    assert r4.get_json()["entry"]["unit"] == "g"


def test_recipes_batch_and_offline_sync(client):
    assert _register(client, "WG").status_code == 201

    # Create recipe via Schema.org JSON-LD
    rec_res = client.post(
        "/api/recipes",
        json={
            "@context": "https://schema.org",
            "@type": "Recipe",
            "name": "Gemüsepfanne",
            "recipeYield": "2",
            "recipeIngredient": ["200 g Brokkoli", "250 ml Sahne"],
            "recipeInstructions": [{"@type": "HowToStep", "text": "Anbraten."}],
        },
    )
    assert rec_res.status_code == 201
    recipe = rec_res.get_json()["recipe"]
    assert recipe["title"] == "Gemüsepfanne"

    # Export JSON-LD
    exp = client.get(f"/api/recipes/{recipe['id']}/export")
    assert exp.status_code == 200
    exp_json = json.loads(exp.data.decode("utf-8"))
    assert exp_json["@type"] == "Recipe"

    # Batch add selected ingredients
    batch = client.post(
        "/api/grocery/batch",
        json={"items": [{"name": "Brokkoli", "amount": 200, "unit": "g"}]},
    )
    assert batch.status_code == 201
    assert batch.get_json()["entries"][0]["categoryId"] == "produce"

    # Offline push with temporary clientItemId + custom category order + delta pull
    pull1 = client.get("/api/sync/pull?since=0").get_json()
    since_ts = pull1["serverTime"]

    push = client.post(
        "/api/sync/push",
        json={
            "ops": [
                {
                    "opId": "op-1",
                    "type": "item_upsert",
                    "ts": since_ts + 10,
                    "payload": {"clientItemId": "tmp-99", "name": "Schlagsahne"},
                },
                {
                    "opId": "op-2",
                    "type": "grocery_upsert",
                    "ts": since_ts + 20,
                    "payload": {
                        "id": "offline-g-1",
                        "itemId": "tmp-99",
                        "itemName": "Schlagsahne",
                        "amount": 200,
                        "unit": "ml",
                    },
                },
                {
                    "opId": "op-3",
                    "type": "category_order",
                    "ts": since_ts + 30,
                    "payload": {"order": ["frozen", "dairy", "produce"]},
                },
            ]
        },
    )
    assert push.status_code == 200
    push_data = push.get_json()
    assert push_data["applied"] == ["op-1", "op-2", "op-3"]
    assert "tmp-99" in push_data["itemIdMap"]

    pull2 = client.get(f"/api/sync/pull?since={since_ts}").get_json()
    assert pull2["delta"] is True
    assert any(g["id"] == "offline-g-1" and g["categoryId"] == "dairy" for g in pull2["grocery"])
    assert pull2["categories"][0]["id"] == "frozen"


def test_pwa_and_static_endpoints(client):
    assert client.get("/health").get_json() == {"status": "ok"}
    assert client.get("/").status_code == 200
    assert client.get("/manifest.webmanifest").status_code == 200
    sw = client.get("/sw.js")
    assert sw.status_code == 200
    assert sw.headers.get("Service-Worker-Allowed") == "/"
    rules = client.get("/api/categorizer/rules").get_json()
    assert len(rules["ruleSets"]) >= 2


def test_history_tracking_and_export(client):
    assert _register(client, "AnalyseHaushalt").status_code == 201

    # 1. Direct add -> merge -> check -> uncheck -> delete
    r1 = client.post("/api/grocery", json={"name": "Milch", "amount": 1, "unit": "l"})
    assert r1.status_code == 201
    entry_id = r1.get_json()["entry"]["id"]
    assert r1.get_json()["entry"]["createdAt"] > 0

    client.post("/api/grocery", json={"name": "Milch", "amount": 500, "unit": "ml"})
    client.patch(f"/api/grocery/{entry_id}", json={"checked": True})
    client.delete(f"/api/grocery/{entry_id}")

    # 2. Batch add from recipe + offline sync push event with custom timestamp
    client.post(
        "/api/grocery/batch",
        json={
            "source": "recipe",
            "recipeId": "rec-123",
            "items": [{"name": "Mehl", "amount": 250, "unit": "g"}],
        },
    )
    client.post(
        "/api/sync/push",
        json={
            "ops": [
                {
                    "opId": "hist-op-1",
                    "type": "grocery_upsert",
                    "ts": 1700000000000,
                    "payload": {
                        "id": "offline-hist-1",
                        "itemName": "Milch",
                        "amount": 1,
                        "unit": "l",
                        "historyEvent": {
                            "action": "added",
                            "amount": 1,
                            "unit": "l",
                            "source": "list",
                        },
                    },
                }
            ]
        },
    )

    hist = client.get("/api/history").get_json()
    actions = [e["action"] for e in hist["events"]]
    assert "added" in actions
    assert "checked" in actions
    assert "removed" in actions
    assert any(e["source"] == "recipe" and e["recipeId"] == "rec-123" for e in hist["events"])
    assert any(e["occurredAt"] == 1700000000000 and e["itemName"] == "Milch" for e in hist["events"])

    # Summary aggregates add frequency per item + unit
    milch_l = next(s for s in hist["summary"] if s["itemName"] == "Milch" and s["unit"] == "l")
    assert milch_l["addCount"] == 2
    assert milch_l["totalAmount"] == 2.0

    # Export JSON
    exp_json = client.get("/api/history/export?format=json")
    assert exp_json.status_code == 200
    parsed = json.loads(exp_json.data.decode("utf-8"))
    assert parsed["household"] == "AnalyseHaushalt"
    assert len(parsed["events"]) == len(hist["events"])

    # Export CSV
    exp_csv = client.get("/api/history/export?format=csv")
    assert exp_csv.status_code == 200
    csv_text = exp_csv.data.decode("utf-8")
    assert "occurredAt,occurredAtIso,action,itemId,itemName" in csv_text
    assert "Milch" in csv_text


def test_entrypoint_https_helpers(tmp_path):
    import entrypoint

    assert entrypoint._is_truthy("true") is True
    assert entrypoint._is_truthy("1") is True
    assert entrypoint._is_truthy("false") is False
    san = entrypoint._build_san_list("nomnom.local, 192.168.1.50")
    assert "DNS:localhost" in san
    assert "IP:127.0.0.1" in san
    assert "DNS:nomnom.local" in san
    assert "IP:192.168.1.50" in san


def test_subpath_reverse_proxy_prefix(tmp_path):
    # 1. Explicit NOMNOM_URL_PREFIX / BASE_PATH (handles both unstripped and stripped proxy paths)
    app = create_app(
        {
            "TESTING": True,
            "DATABASE_PATH": str(tmp_path / "prefix.db"),
            "BASE_PATH": "/example_prefix/",
        }
    )
    c = app.test_client()

    # Unstripped prefix requests
    assert c.get("/example_prefix/health").get_json() == {"status": "ok"}
    html_res = c.get("/example_prefix/")
    assert html_res.status_code == 200
    assert b'<base href="/example_prefix/">' in html_res.data

    manifest = c.get("/example_prefix/manifest.webmanifest").get_json()
    assert manifest["start_url"] == "/example_prefix/"
    assert manifest["scope"] == "/example_prefix/"
    assert manifest["icons"][0]["src"] == "/example_prefix/static/icons/icon.svg"

    sw = c.get("/example_prefix/sw.js")
    assert sw.status_code == 200
    assert sw.headers.get("Service-Worker-Allowed") == "/example_prefix/"

    assert c.get("/example_prefix/static/js/base.js").status_code == 200

    # Auth cookie scoped to prefix & works with stripped or unstripped path
    reg = c.post("/example_prefix/api/auth/register", json={"username": "ProxyUser", "password": "secret"})
    assert reg.status_code == 201
    set_cookie = reg.headers.get("Set-Cookie", "")
    assert "Path=/example_prefix/" in set_cookie

    # Unstripped request via test client (sends Path=/example_prefix/ cookie automatically)
    me_prefixed = c.get("/example_prefix/api/auth/me")
    assert me_prefixed.status_code == 200
    assert me_prefixed.get_json()["authenticated"] is True

    # Stripped prefix request (proxy removed /example_prefix before forwarding, preserving Cookie header)
    c_stripped = app.test_client(use_cookies=False)
    me_stripped = c_stripped.get("/api/auth/me", headers={"Cookie": set_cookie.split(";", 1)[0]})
    assert me_stripped.status_code == 200
    assert me_stripped.get_json()["authenticated"] is True

    # 2. Proxy without BASE_PATH config, sending X-Forwarded-Prefix header
    app2 = create_app({"TESTING": True, "DATABASE_PATH": str(tmp_path / "xfp.db")})
    c2 = app2.test_client()
    hdrs = {"X-Forwarded-Prefix": "/example_prefix", "X-Forwarded-Proto": "https"}
    idx2 = c2.get("/", headers=hdrs)
    assert b'<base href="/example_prefix/">' in idx2.data
    man2 = c2.get("/manifest.webmanifest", headers=hdrs).get_json()
    assert man2["start_url"] == "/example_prefix/"
    assert man2["scope"] == "/example_prefix/"
    sw2 = c2.get("/sw.js", headers=hdrs)
    assert sw2.headers.get("Service-Worker-Allowed") == "/example_prefix/"


def test_public_private_recipes_and_creator_only_editing(tmp_path):
    db_file = tmp_path / "recipes_vis.db"
    app = create_app({"TESTING": True, "DATABASE_PATH": str(db_file)})
    c1 = app.test_client()
    c2 = app.test_client()

    assert _register(c1, "Alice").status_code == 201
    assert _register(c2, "Bob").status_code == 201

    # Alice creates a private recipe (default) and a public recipe
    r_priv = c1.post(
        "/api/recipes",
        json={
            "title": "Secret Soup",
            "ingredients": [{"amount": 1, "unit": "l", "name": "Wasser"}],
            "steps": ["Kochen"],
        },
    )
    assert r_priv.status_code == 201
    priv_id = r_priv.get_json()["recipe"]["id"]
    assert r_priv.get_json()["recipe"]["isPublic"] is False
    assert r_priv.get_json()["recipe"]["isOwner"] is True

    r_pub = c1.post(
        "/api/recipes",
        json={
            "title": "Public Pasta",
            "ingredients": [{"amount": 250, "unit": "g", "name": "Nudeln"}],
            "steps": ["Kochen"],
            "isPublic": True,
        },
    )
    assert r_pub.status_code == 201
    pub_id = r_pub.get_json()["recipe"]["id"]
    assert r_pub.get_json()["recipe"]["isPublic"] is True
    assert r_pub.get_json()["recipe"]["isOwner"] is True

    # Bob sees only the public recipe, marked as not owned by Bob
    bob_list = c2.get("/api/recipes").get_json()["recipes"]
    assert len(bob_list) == 1
    assert bob_list[0]["id"] == pub_id
    assert bob_list[0]["isPublic"] is True
    assert bob_list[0]["isOwner"] is False

    # Bob can export Alice's public recipe, but not her private recipe
    assert c2.get(f"/api/recipes/{pub_id}/export").status_code == 200
    assert c2.get(f"/api/recipes/{priv_id}/export").status_code == 404

    # Bob cannot edit, delete, or overwrite Alice's recipes
    assert c2.put(f"/api/recipes/{pub_id}", json={"title": "Hacked"}).status_code == 403
    assert c2.delete(f"/api/recipes/{pub_id}").status_code == 403
    assert c2.delete(f"/api/recipes/{pub_id}/cover").status_code == 403
    assert c2.post("/api/recipes", json={"id": pub_id, "title": "Hacked"}).status_code == 403

    # Bob cannot mutate Alice's recipe via sync/push either
    push_hack = c2.post(
        "/api/sync/push",
        json={
            "ops": [
                {"opId": "h1", "type": "recipe_upsert", "ts": 1000, "payload": {"id": pub_id, "title": "Hacked"}},
                {"opId": "h2", "type": "recipe_delete", "ts": 1001, "payload": {"id": pub_id}},
            ]
        },
    )
    assert push_hack.status_code == 200
    alice_pub = [r for r in c1.get("/api/recipes").get_json()["recipes"] if r["id"] == pub_id][0]
    assert alice_pub["title"] == "Public Pasta"

    # Full pull for Bob only returns public recipe; record serverTime for delta sync
    bob_pull1 = c2.get("/api/sync/pull?since=0").get_json()
    assert [r["id"] for r in bob_pull1["recipes"]] == [pub_id]
    since_ts = bob_pull1["serverTime"]

    # Alice switches Public Pasta to private -> Bob's delta pull receives a tombstone without leaking content
    upd = c1.put(
        f"/api/recipes/{pub_id}",
        json={"title": "Now Private Pasta", "isPublic": False},
    )
    assert upd.status_code == 200
    assert upd.get_json()["recipe"]["isPublic"] is False

    bob_pull2 = c2.get(f"/api/sync/pull?since={since_ts}").get_json()
    assert bob_pull2["delta"] is True
    tombstones = [r for r in bob_pull2["recipes"] if r["id"] == pub_id]
    assert len(tombstones) == 1
    assert tombstones[0]["deleted"] is True
    assert "title" not in tombstones[0]
    assert c2.get("/api/recipes").get_json()["recipes"] == []


def test_existing_db_migration_adds_is_public(tmp_path):
    import sqlite3

    db_file = tmp_path / "legacy.db"
    conn = sqlite3.connect(str(db_file))
    conn.executescript(
        """
        CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE recipes (
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            data TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            deleted INTEGER NOT NULL DEFAULT 0
        );
        INSERT INTO users (id, username, password_hash, created_at) VALUES (1, 'Legacy', 'x', 1);
        INSERT INTO recipes (id, user_id, title, data, updated_at, deleted)
        VALUES ('r-old', 1, 'Old Soup', '{"@type":"Recipe","name":"Old Soup"}', 1, 0);
        """
    )
    conn.commit()
    conn.close()

    app = create_app({"TESTING": True, "DATABASE_PATH": str(db_file)})
    c = app.test_client()
    # Log in by creating a second user and verifying only public recipes are visible
    assert _register(c, "NewUser").status_code == 201
    assert c.get("/api/recipes").get_json()["recipes"] == []

    check_conn = sqlite3.connect(str(db_file))
    cols = [r[1] for r in check_conn.execute("PRAGMA table_info(recipes)").fetchall()]
    check_conn.close()
    assert "is_public" in cols






