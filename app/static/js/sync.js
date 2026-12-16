// Offline-first state store, outbox queue, delta sync, and SSE live listener

import { appUrl } from "./base.js";
import { ClientCategorizer, mergeAmounts, normalizeUnit } from "./categorizer.js";
import {
  clearAllStores,
  deleteRow,
  getAllStore,
  getMeta,
  putRow,
  replaceStore,
  setMeta,
} from "./db.js";

function uuid() {
  if (crypto && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function normName(name) {
  return String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
}

export class SyncStore {
  constructor(onChange) {
    this.onChange = onChange;
    this.user = null;
    this.categories = [];
    this.items = [];
    this.grocery = [];
    this.recipes = [];
    this.outbox = [];
    this.categorizer = new ClientCategorizer([]);
    this.online = navigator.onLine;
    this.syncing = false;
    this.sse = null;
    this._flushPromise = null;
    this._pullTimer = null;
  }

  emit() {
    this.onChange();
  }

  async init() {
    // Load cached state immediately from IndexedDB
    const [user, rules, categories, items, grocery, recipes, outbox] = await Promise.all([
      getMeta("user"),
      getMeta("rules"),
      getAllStore("categories"),
      getAllStore("items"),
      getAllStore("grocery"),
      getAllStore("recipes"),
      getAllStore("outbox"),
    ]);

    this.user = user;
    if (rules) this.categorizer.loadRuleSets(rules);
    this.categories = categories.sort((a, b) => a.sortOrder - b.sortOrder);
    this.items = items.filter((i) => !i.deleted);
    this.grocery = grocery.filter((g) => !g.deleted);
    this.recipes = recipes.filter((r) => !r.deleted);
    this.outbox = outbox.sort((a, b) => a.ts - b.ts);
    this.emit();

    window.addEventListener("online", () => {
      this.online = true;
      this.emit();
      this.syncNow();
      this.connectSSE();
    });

    window.addEventListener("offline", () => {
      this.online = false;
      this.disconnectSSE();
      this.emit();
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.user && navigator.onLine) {
        this.syncNow();
        this.connectSSE();
      }
    });

    await this.refreshRules();
    await this.checkAuthAndSync();
  }

  async refreshRules() {
    try {
      const res = await fetch(appUrl("api/categorizer/rules"));
      if (res.ok) {
        const data = await res.json();
        const ruleSets = data.ruleSets || [];
        this.categorizer.loadRuleSets(ruleSets);
        await setMeta("rules", ruleSets);
      }
    } catch {
      // Offline: keep cached rules
    }
  }

  async checkAuthAndSync() {
    try {
      const res = await fetch(appUrl("api/auth/me"));
      if (res.ok) {
        this.online = true;
        const data = await res.json();
        if (!data.authenticated) {
          if (this.user) {
            await clearAllStores();
            this.user = null;
            this.categories = [];
            this.items = [];
            this.grocery = [];
            this.recipes = [];
            this.outbox = [];
          }
          this.disconnectSSE();
          this.emit();
          return;
        }
        const prevUserId = this.user ? this.user.id : null;
        if (prevUserId && prevUserId !== data.user.id) {
          await clearAllStores();
          this.outbox = [];
        }
        this.user = data.user;
        await setMeta("user", this.user);
        this.emit();
        await this.syncNow();
        this.connectSSE();
      }
    } catch {
      // Offline: keep cached user & local state
      this.online = false;
      this.emit();
    }
  }

  async login(mode, username, password) {
    const endpoint = appUrl(mode === "register" ? "api/auth/register" : "api/auth/login");
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      throw new Error(String(res.status));
    }
    const data = await res.json();
    await clearAllStores();
    await this.refreshRules();
    this.user = data.user;
    this.outbox = [];
    await setMeta("user", this.user);
    await this.syncNow(true);
    this.connectSSE();
    this.emit();
  }

  async logout() {
    this.disconnectSSE();
    try {
      await fetch(appUrl("api/auth/logout"), { method: "POST" });
    } catch {
      // Ignore network errors on logout
    }
    await clearAllStores();
    this.user = null;
    this.categories = [];
    this.items = [];
    this.grocery = [];
    this.recipes = [];
    this.outbox = [];
    this.emit();
  }

  connectSSE() {
    if (!this.user || !navigator.onLine) return;
    if (this.sse) return;
    const es = new EventSource(appUrl("api/events"));
    const schedulePull = () => {
      clearTimeout(this._pullTimer);
      this._pullTimer = setTimeout(() => this.pull(), 150);
    };
    es.addEventListener("grocery_updated", schedulePull);
    es.addEventListener("items_updated", schedulePull);
    es.addEventListener("recipes_updated", schedulePull);
    es.addEventListener("categories_updated", schedulePull);
    es.onerror = () => {
      if (!navigator.onLine) {
        this.online = false;
        this.disconnectSSE();
        this.emit();
      }
    };
    this.sse = es;
  }

  disconnectSSE() {
    if (this.sse) {
      this.sse.close();
      this.sse = null;
    }
  }

  async syncNow(fullReset = false) {
    if (!this.user || !navigator.onLine) return;
    if (this._flushPromise) return this._flushPromise;

    this._flushPromise = (async () => {
      this.syncing = true;
      this.emit();
      try {
        await this.pushOutbox();
        await this.pull(fullReset);
        this.online = true;
      } catch {
        if (!navigator.onLine) this.online = false;
      } finally {
        this.syncing = false;
        this._flushPromise = null;
        this.emit();
      }
    })();

    return this._flushPromise;
  }

  async enqueue(type, payload) {
    const op = {
      opId: uuid(),
      type,
      payload,
      ts: Date.now(),
    };
    this.outbox.push(op);
    await putRow("outbox", op);
    this.emit();

    if (navigator.onLine) {
      this.syncNow();
    }
  }

  async pushOutbox() {
    if (!this.outbox.length) return;
    const batch = [...this.outbox];
    const res = await fetch(appUrl("api/sync/push"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ops: batch }),
    });
    if (res.status === 401) {
      await this.logout();
      return;
    }
    if (!res.ok) throw new Error("push_failed");
    const data = await res.json();
    const appliedSet = new Set(data.applied || []);
    const remaining = [];
    for (const op of this.outbox) {
      if (appliedSet.has(op.opId)) {
        await deleteRow("outbox", op.opId);
      } else {
        remaining.push(op);
      }
    }
    this.outbox = remaining;

    // Remap any temporary client item IDs locally
    const idMap = data.itemIdMap || {};
    if (Object.keys(idMap).length > 0) {
      for (const item of this.items) {
        if (idMap[String(item.id)]) {
          await deleteRow("items", item.id);
          item.id = idMap[String(item.id)];
          await putRow("items", item);
        }
      }
      for (const entry of this.grocery) {
        if (idMap[String(entry.itemId)]) {
          entry.itemId = idMap[String(entry.itemId)];
          await putRow("grocery", entry);
        }
      }
    }
  }

  async pull(fullReset = false) {
    if (!this.user || !navigator.onLine) return;
    const since = fullReset ? 0 : (await getMeta("lastSyncAt")) || 0;
    const res = await fetch(appUrl(`api/sync/pull?since=${since}`));
    if (res.status === 401) {
      await this.logout();
      return;
    }
    if (!res.ok) throw new Error("pull_failed");
    const data = await res.json();

    // Categories are always returned in full ordered list
    this.categories = (data.categories || []).sort((a, b) => a.sortOrder - b.sortOrder);
    await replaceStore("categories", this.categories);

    if (!data.delta) {
      this.items = (data.items || []).filter((i) => !i.deleted);
      this.grocery = (data.grocery || []).filter((g) => !g.deleted);
      this.recipes = (data.recipes || []).filter((r) => !r.deleted);
      await replaceStore("items", this.items);
      await replaceStore("grocery", this.grocery);
      await replaceStore("recipes", this.recipes);
    } else {
      // Merge deltas while preserving any still-pending local outbox items
      const pendingGroceryIds = new Set(
        this.outbox
          .filter((o) => o.type.startsWith("grocery_") && o.payload?.id)
          .map((o) => o.payload.id)
      );
      const pendingRecipeIds = new Set(
        this.outbox
          .filter((o) => o.type.startsWith("recipe_") && o.payload?.id)
          .map((o) => o.payload.id)
      );

      // Items delta
      const itemMap = new Map(this.items.map((i) => [i.id, i]));
      for (const it of data.items || []) {
        if (it.deleted) {
          itemMap.delete(it.id);
          await deleteRow("items", it.id);
        } else {
          itemMap.set(it.id, it);
          await putRow("items", it);
        }
      }
      this.items = Array.from(itemMap.values()).sort((a, b) => a.name.localeCompare(b.name));

      // Grocery delta
      const groceryMap = new Map(this.grocery.map((g) => [g.id, g]));
      for (const g of data.grocery || []) {
        if (pendingGroceryIds.has(g.id)) continue;
        if (g.deleted) {
          groceryMap.delete(g.id);
          await deleteRow("grocery", g.id);
        } else {
          groceryMap.set(g.id, g);
          await putRow("grocery", g);
        }
      }
      this.grocery = Array.from(groceryMap.values());

      // Recipes delta
      const recipeMap = new Map(this.recipes.map((r) => [r.id, r]));
      for (const r of data.recipes || []) {
        if (pendingRecipeIds.has(r.id)) continue;
        if (r.deleted) {
          recipeMap.delete(r.id);
          await deleteRow("recipes", r.id);
        } else {
          recipeMap.set(r.id, r);
          await putRow("recipes", r);
        }
      }
      this.recipes = Array.from(recipeMap.values());
    }

    await setMeta("lastSyncAt", data.serverTime || Date.now());
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Local-first mutations (apply immediately in memory + IndexedDB, then queue)
  // -------------------------------------------------------------------------

  getCategoryMap() {
    return new Map(this.categories.map((c) => [c.id, c]));
  }

  predictCategory(name) {
    return this.categorizer.categorize(name, "other");
  }

  async _resolveLocalItem(name, categoryId = null, defaultUnit = "") {
    const clean = String(name || "").trim().replace(/\s+/g, " ");
    const norm = normName(clean);
    let item = this.items.find((i) => normName(i.name) === norm);
    if (item) return item;

    // Also check aliases
    if (!item) {
      item = this.items.find((i) => {
        const aliases = i.aliases || [];
        return aliases.some(a => normName(a) === norm);
      });
    }
    if (item) return item;

    const predicted = categoryId || this.predictCategory(clean);
    const tempId = `tmp-${uuid()}`;
    item = {
      id: tempId,
      name: clean,
      categoryId: predicted,
      defaultUnit: normalizeUnit(defaultUnit),
      updatedAt: Date.now(),
      deleted: false,
    };
    this.items.push(item);
    this.items.sort((a, b) => a.name.localeCompare(b.name));
    await putRow("items", item);
    await this.enqueue("item_upsert", {
      clientItemId: tempId,
      name: clean,
      categoryId: predicted,
      defaultUnit: item.defaultUnit,
    });
    return item;
  }

  async addGroceryItem({
    itemId = null,
    name = "",
    categoryId = null,
    amount = null,
    unit = "",
    source = "list",
    recipeId = null,
    recipeName = null,
  }) {
    const cleanUnit = normalizeUnit(unit);
    let item = itemId != null ? this.items.find((i) => i.id === itemId) : null;
    if (!item) {
      if (!name.trim()) return;
      item = await this._resolveLocalItem(name, categoryId, cleanUnit);
    }

    const numAmount = amount != null && amount !== "" && !Number.isNaN(Number(amount))
      ? Math.round(Number(amount) * 10000) / 10000
      : null;

    const historyEvent = {
      action: "added",
      amount: numAmount,
      unit: cleanUnit,
      source,
      recipeId,
    };

    // Smart merge with unchecked entry of same item & compatible unit
    // Only merge if recipe_id matches exactly (both same value, including both null)
    const existingUnchecked = this.grocery.filter((g) => g.itemId === item.id && !g.checked);
    for (const row of existingUnchecked) {
      // Skip merge if recipe sources differ (including null vs non-null)
      if (row.recipeId !== recipeId) {
        continue;
      }
      const merged = mergeAmounts(row.amount, row.unit, numAmount, cleanUnit);
      if (merged.ok) {
        row.amount = merged.amount;
        row.unit = merged.unit;
        row.updatedAt = Date.now();
        row.recipeId = recipeId;
        row.recipeName = recipeName;
        await putRow("grocery", row);
        this.emit();
        await this.enqueue("grocery_patch", {
          id: row.id,
          amount: row.amount,
          unit: row.unit,
          recipeId,
          recipeName,
          historyEvent,
        });
        return row;
      }
    }

    // Or uncheck a checked entry for the same item
    const existingChecked = this.grocery.find((g) => g.itemId === item.id && g.checked);
    if (existingChecked && existingChecked.recipeId === recipeId) {
      existingChecked.checked = false;
      existingChecked.amount = numAmount;
      existingChecked.unit = cleanUnit;
      existingChecked.updatedAt = Date.now();
      existingChecked.recipeId = recipeId;
      existingChecked.recipeName = recipeName;
      await putRow("grocery", existingChecked);
      this.emit();
      await this.enqueue("grocery_patch", {
        id: existingChecked.id,
        checked: false,
        amount: existingChecked.amount,
        unit: existingChecked.unit,
        recipeId,
        recipeName,
        historyEvent,
      });
      return existingChecked;
    }

    const entry = {
      id: uuid(),
      itemId: item.id,
      itemName: item.name,
      categoryId: item.categoryId,
      amount: numAmount,
      unit: cleanUnit,
      checked: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      deleted: false,
      recipeId,
      recipeName,
    };
    this.grocery.push(entry);
    await putRow("grocery", entry);
    this.emit();
    await this.enqueue("grocery_upsert", {
      id: entry.id,
      itemId: item.id,
      itemName: item.name,
      categoryId: item.categoryId,
      amount: entry.amount,
      unit: entry.unit,
      checked: false,
      historyEvent,
      recipeId,
      recipeName,
    });
    return entry;
  }

  async addGroceryBatch(ingredients, { source = "recipe", recipeId = null, recipeName = null } = {}) {
    for (const ing of ingredients) {
      await this.addGroceryItem({
        itemId: ing.itemId ?? null,
        name: ing.name || "",
        categoryId: ing.categoryId ?? null,
        amount: ing.amount ?? null,
        unit: ing.unit || "",
        source,
        recipeId,
        recipeName,
      });
    }
  }

  async toggleGroceryChecked(entryId) {
    const entry = this.grocery.find((g) => g.id === entryId);
    if (!entry) return;
    entry.checked = !entry.checked;
    entry.updatedAt = Date.now();
    await putRow("grocery", entry);
    this.emit();
    await this.enqueue("grocery_patch", { id: entry.id, checked: entry.checked });
  }

  async updateGroceryEntry(entryId, amount, unit) {
    const entry = this.grocery.find((g) => g.id === entryId);
    if (!entry) return;
    entry.amount = amount != null && amount !== "" && !Number.isNaN(Number(amount))
      ? Math.round(Number(amount) * 10000) / 10000
      : null;
    entry.unit = normalizeUnit(unit);
    entry.updatedAt = Date.now();
    await putRow("grocery", entry);
    this.emit();
    await this.enqueue("grocery_patch", {
      id: entry.id,
      amount: entry.amount,
      unit: entry.unit,
    });
  }

  async deleteGroceryEntry(entryId) {
    this.grocery = this.grocery.filter((g) => g.id !== entryId);
    await deleteRow("grocery", entryId);
    this.emit();
    await this.enqueue("grocery_delete", { id: entryId });
  }

  async clearCheckedGrocery() {
    const checkedIds = this.grocery.filter((g) => g.checked).map((g) => g.id);
    if (!checkedIds.length) return;
    this.grocery = this.grocery.filter((g) => !g.checked);
    for (const id of checkedIds) {
      await deleteRow("grocery", id);
    }
    this.emit();
    await this.enqueue("grocery_clear_checked", {});
  }

  // Items management
  async createItem({ name, categoryId, defaultUnit }) {
    return this._resolveLocalItem(name, categoryId, defaultUnit);
  }

  async updateItem(itemId, { name, categoryId, defaultUnit }) {
    const item = this.items.find((i) => i.id === itemId);
    if (!item) return;
    item.name = String(name || item.name).trim().replace(/\s+/g, " ");
    item.categoryId = categoryId || item.categoryId;
    item.defaultUnit = normalizeUnit(defaultUnit);
    item.updatedAt = Date.now();
    await putRow("items", item);

    // Keep local grocery rows in sync with updated item name & category
    for (const g of this.grocery) {
      if (g.itemId === item.id) {
        g.itemName = item.name;
        g.categoryId = item.categoryId;
        await putRow("grocery", g);
      }
    }
    this.items.sort((a, b) => a.name.localeCompare(b.name));
    this.emit();
    await this.enqueue("item_update", {
      id: item.id,
      name: item.name,
      categoryId: item.categoryId,
      defaultUnit: item.defaultUnit,
      aliases: item.aliases || [],
    });
  }

  async deleteItem(itemId) {
    this.items = this.items.filter((i) => i.id !== itemId);
    await deleteRow("items", itemId);
    const affected = this.grocery.filter((g) => g.itemId === itemId).map((g) => g.id);
    this.grocery = this.grocery.filter((g) => g.itemId !== itemId);
    for (const gid of affected) {
      await deleteRow("grocery", gid);
    }
    this.emit();
    await this.enqueue("item_delete", { id: itemId });
  }

  // Categories & supermarket aisle order
  async reorderCategories(newOrderIds) {
    const map = this.getCategoryMap();
    const updated = [];
    newOrderIds.forEach((id, idx) => {
      const cat = map.get(id);
      if (cat) {
        cat.sortOrder = (idx + 1) * 10;
        updated.push(cat);
      }
    });
    this.categories = updated;
    await replaceStore("categories", this.categories);
    this.emit();
    await this.enqueue("category_order", { order: newOrderIds });
  }

  async saveCategory({ id = null, icon, color }) {
    if (!navigator.onLine) return;
    const url = appUrl(id ? `api/categories/${encodeURIComponent(id)}` : "api/categories");
    const method = id ? "PUT" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ icon, color }),
    });
    if (res.ok) {
      const data = await res.json();
      this.categories = (data.categories || []).sort((a, b) => a.sortOrder - b.sortOrder);
      await replaceStore("categories", this.categories);
      this.emit();
    }
  }

  // Recipes
  async saveRecipe(recipePayload) {
    const id = recipePayload.id || uuid();
    const existing = this.recipes.find((r) => r.id === id);
    if (existing && existing.userId != null && this.user && existing.userId !== this.user.id) {
      return existing;
    }
    const payloadWithId = { ...recipePayload, id, isPublic: Boolean(recipePayload.isPublic) };
    const ts = Date.now();
    // Optimistically update local store; if online, also get canonical parsed representation
    const localObj = {
      id,
      userId: this.user?.id ?? null,
      isOwner: true,
      isPublic: Boolean(recipePayload.isPublic),
      title: recipePayload.title || recipePayload.name || "",
      description: recipePayload.description || "",
      servings: Number(recipePayload.servings || 2),
      prepMinutes: recipePayload.prepMinutes ?? null,
      cookMinutes: recipePayload.cookMinutes ?? null,
      ingredients: recipePayload.ingredients || [],
      steps: recipePayload.steps || [],
      tags: recipePayload.tags || [],
      coverFilename: recipePayload.coverFilename || null,
      updatedAt: ts,
      deleted: false,
    };
    const idx = this.recipes.findIndex((r) => r.id === id);
    if (idx >= 0) this.recipes[idx] = localObj;
    else this.recipes.push(localObj);
    await putRow("recipes", localObj);
    this.emit();
    await this.enqueue("recipe_upsert", payloadWithId);
    return localObj;
  }

  async _putRecipe(recipeObj) {
    const idx = this.recipes.findIndex((r) => r.id === recipeObj.id);
    if (idx >= 0) this.recipes[idx] = recipeObj;
    else this.recipes.push(recipeObj);
    await putRow("recipes", recipeObj);
    this.emit();
  }

  async importRecipeJson(rawJson) {
    const parsed = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
    if (navigator.onLine) {
      const res = await fetch(appUrl("api/recipes"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      if (!res.ok) throw new Error("import_failed");
      const data = await res.json();
      const idx = this.recipes.findIndex((r) => r.id === data.recipe.id);
      if (idx >= 0) this.recipes[idx] = data.recipe;
      else this.recipes.push(data.recipe);
      await putRow("recipes", data.recipe);
      this.emit();
      return data.recipe;
    }
    throw new Error("offline");
  }

  async deleteRecipe(recipeId) {
    const existing = this.recipes.find((r) => r.id === recipeId);
    if (existing && existing.userId != null && this.user && existing.userId !== this.user.id) {
      return;
    }
    this.recipes = this.recipes.filter((r) => r.id !== recipeId);
    await deleteRow("recipes", recipeId);
    this.emit();
    await this.enqueue("recipe_delete", { id: recipeId });
  }
}
