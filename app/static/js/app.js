import { APP_BASE_PATH, appUrl } from "./base.js";
import { formatAmount, normalizeUnit } from "./categorizer.js";
import { CATEGORY_COLOR_PALETTE, CATEGORY_PATHS, categoryBadge, svgIcon } from "./icons.js";
import { SyncStore } from "./sync.js";

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register(appUrl("sw.js"), { scope: APP_BASE_PATH }).catch(() => {});
}

const QUICK_UNITS = ["", "g", "kg", "ml", "l"];

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

class App {
  constructor() {
    this.root = document.getElementById("app");
    this.store = new SyncStore(() => this.render());

    this.state = {
      tab: "grocery", // 'grocery' | 'recipes' | 'manager'
      authMode: "login", // 'login' | 'register'
      authError: false,

      // Grocery composer
      compName: "",
      compAmount: "",
      compUnit: "",
      compSelectedItemId: null,
      compCategoryOverride: null,
      checkedCollapsed: false,

      // Recipes
      recipeSearch: "",
      activeTags: [],
      selectedRecipeId: null,
      recipeServings: null,
      doneSteps: new Set(),
      armedDeleteRecipeId: null,
      newTagInput: "",

      // Manager
      managerSubTab: "items", // 'items' | 'categories'
      itemSearch: "",
      armedDeleteItemId: null,

      // Modals
      modal: null, // { type, ... }
      toast: null, // { ok: bool }
    };

    this._toastTimer = null;
    this.store.init();
  }

  showToast(ok = true) {
    clearTimeout(this._toastTimer);
    this.state.toast = { ok };
    this.renderToastOnly();
    this._toastTimer = setTimeout(() => {
      this.state.toast = null;
      this.renderToastOnly();
    }, 1400);
  }

  renderToastOnly() {
    const existing = document.querySelector(".toast");
    if (existing) existing.remove();
    if (this.state.toast) {
      const div = document.createElement("div");
      div.className = `toast ${this.state.toast.ok ? "" : "error"}`;
      div.innerHTML = svgIcon(this.state.toast.ok ? "check" : "alert", "icon");
      document.body.appendChild(div);
    }
  }

  // -------------------------------------------------------------------------
  // Main Render (preserves active input focus if re-rendered during typing)
  // -------------------------------------------------------------------------

  render() {
    const activeId = document.activeElement?.id || null;
    const selStart = document.activeElement?.selectionStart ?? null;
    const selEnd = document.activeElement?.selectionEnd ?? null;

    if (!this.store.user) {
      this.root.innerHTML = this.renderAuth();
      this.bindAuthEvents();
    } else {
      this.root.innerHTML = `
        ${this.renderTopbar()}
        <main class="main">
          ${this.renderCurrentTab()}
        </main>
        ${this.renderMobileNav()}
        ${this.renderModal()}
      `;
      this.bindAppEvents();
    }

    this.renderToastOnly();

    if (activeId) {
      const el = document.getElementById(activeId);
      if (el) {
        el.focus();
        if (selStart !== null && typeof el.setSelectionRange === "function") {
          try {
            el.setSelectionRange(selStart, selEnd);
          } catch {
            // ignore for non-text inputs
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Auth View
  // -------------------------------------------------------------------------

  renderAuth() {
    const mode = this.state.authMode;
    return `
      <div class="auth-shell">
        <form id="auth-form" class="card auth-card">
          <div class="auth-logo">
            <img src="${appUrl("static/icons/icon.svg")}" alt="NomNom">
          </div>
          <div class="auth-mode-tabs">
            <button type="button" class="auth-mode-btn ${mode === "login" ? "active" : ""}" data-auth-mode="login">
              ${svgIcon("login", "icon")}
            </button>
            <button type="button" class="auth-mode-btn ${mode === "register" ? "active" : ""}" data-auth-mode="register">
              ${svgIcon("userPlus", "icon")}
            </button>
          </div>
          <div class="input-wrap">
            ${svgIcon("user", "icon")}
            <input id="auth-user" type="text" autocomplete="username" required minlength="2" maxlength="64">
          </div>
          <div class="input-wrap">
            ${svgIcon("key", "icon")}
            <input id="auth-pass" type="password" autocomplete="${mode === "register" ? "new-password" : "current-password"}" required minlength="4">
          </div>
          ${this.state.authError ? `<div class="auth-error">${svgIcon("alert", "icon")}</div>` : ""}
          <button type="submit" class="btn btn-green">
            ${svgIcon(mode === "register" ? "userPlus" : "login", "icon")}
            ${svgIcon("check", "icon")}
          </button>
        </form>
      </div>
    `;
  }

  bindAuthEvents() {
    this.root.querySelectorAll("[data-auth-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.authMode = btn.dataset.authMode;
        this.state.authError = false;
        this.render();
      });
    });

    const form = document.getElementById("auth-form");
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const username = document.getElementById("auth-user").value.trim();
      const password = document.getElementById("auth-pass").value;
      try {
        this.state.authError = false;
        await this.store.login(this.state.authMode, username, password);
      } catch {
        this.state.authError = true;
        this.render();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Navigation & Header
  // -------------------------------------------------------------------------

  renderNavButtons() {
    const tabs = [
      ["grocery", "cart"],
      ["recipes", "chef"],
      ["manager", "tags"],
    ];
    return tabs
      .map(
        ([id, icon]) => `
        <button type="button" class="nav-btn ${this.state.tab === id ? "active" : ""}" data-tab="${id}">
          ${svgIcon(icon, "icon")}
        </button>
      `
      )
      .join("");
  }

  renderTopbar() {
    const pending = this.store.outbox.length;
    const statusCls = !this.store.online ? "offline" : this.store.syncing ? "syncing" : "";
    const statusIcon = !this.store.online ? "wifiOff" : this.store.syncing ? "refresh" : "cloudCheck";
    return `
      <header class="topbar">
        <div class="topbar-inner">
          <div class="brand">
            <img class="brand-mark" src="${appUrl("static/icons/icon.svg")}" alt="NomNom">
            <span>NomNom</span>
          </div>
          <nav class="desktop-nav">
            ${this.renderNavButtons()}
          </nav>
          <div class="topbar-actions">
            <button type="button" id="btn-sync" class="status-pill ${statusCls}">
              <span class="status-dot"></span>
              ${svgIcon(statusIcon, "icon-sm")}
              ${pending > 0 ? `<span>${pending}</span>` : ""}
            </button>
            <div class="status-pill" title="${esc(this.store.user.username)}">
              ${svgIcon("user", "icon-sm")}
              <span>${esc(this.store.user.username)}</span>
            </div>
            <button type="button" id="btn-logout" class="icon-btn">
              ${svgIcon("logout", "icon-sm")}
            </button>
          </div>
        </div>
      </header>
    `;
  }

  renderMobileNav() {
    return `<nav class="mobile-nav">${this.renderNavButtons()}</nav>`;
  }

  renderCurrentTab() {
    if (this.state.tab === "recipes") return this.renderRecipesTab();
    if (this.state.tab === "manager") return this.renderManagerTab();
    return this.renderGroceryTab();
  }

  // -------------------------------------------------------------------------
  // Tab 1: Grocery Shopping List
  // -------------------------------------------------------------------------

  getComposerSuggestions(query) {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const starts = [];
    const contains = [];
    for (const item of this.store.items) {
      const n = item.name.toLowerCase();
      // Also check aliases
      const aliases = (item.aliases || []).map(a => a.toLowerCase());
      const matchesName = n.startsWith(q) || n.includes(q);
      const matchesAlias = aliases.some(a => a.startsWith(q) || a.includes(q));
      if (matchesName || matchesAlias) {
        if (n.startsWith(q) || aliases.some(a => a.startsWith(q))) {
          if (!starts.includes(item)) starts.push(item);
        } else if (!contains.includes(item)) {
          contains.push(item);
        }
      }
    }
    return [...starts, ...contains].slice(0, 8);
  }

  getComposerCategory() {
    const catMap = this.store.getCategoryMap();
    if (this.state.compSelectedItemId != null) {
      const item = this.store.items.find((i) => i.id === this.state.compSelectedItemId);
      if (item) return catMap.get(item.categoryId) || catMap.get("other");
    }
    if (this.state.compCategoryOverride) {
      return catMap.get(this.state.compCategoryOverride) || catMap.get("other");
    }
    if (this.state.compName.trim()) {
      const pred = this.store.predictCategory(this.state.compName);
      return catMap.get(pred) || catMap.get("other");
    }
    return catMap.get("other");
  }

  renderSuggestionsHtml() {
    if (this.state.compSelectedItemId != null || !this.state.compName.trim()) return "";
    const matches = this.getComposerSuggestions(this.state.compName);
    if (!matches.length) return "";
    const catMap = this.store.getCategoryMap();
    return `
      <div class="suggestions">
        ${matches
          .map(
            (m) => `
          <button type="button" class="suggestion-item" data-pick-item="${esc(m.id)}">
            <span class="suggestion-left">
              ${categoryBadge(catMap.get(m.categoryId), true)}
              <span class="suggestion-name">${esc(m.name)}</span>
            </span>
            ${m.defaultUnit ? `<span class="unit-tag">${esc(m.defaultUnit)}</span>` : ""}
          </button>
        `
          )
          .join("")}
      </div>
    `;
  }

  renderGroceryTab() {
    const catMap = this.store.getCategoryMap();
    const predCat = this.getComposerCategory();

    const unchecked = this.store.grocery.filter((g) => !g.checked);
    const checked = this.store.grocery.filter((g) => g.checked);

    // Group unchecked items by household's ordered categories
    const groups = new Map();
    for (const cat of this.store.categories) {
      groups.set(cat.id, []);
    }
    for (const entry of unchecked) {
      const cid = groups.has(entry.categoryId) ? entry.categoryId : "other";
      if (!groups.has(cid)) groups.set(cid, []);
      groups.get(cid).push(entry);
    }

    const activeGroupsHtml = Array.from(groups.entries())
      .filter(([, entries]) => entries.length > 0)
      .map(([catId, entries]) => {
        const cat = catMap.get(catId) || { icon: "box", color: "#8E8477" };
        const sorted = [...entries].sort((a, b) => a.itemName.localeCompare(b.itemName));
        return `
          <section class="cat-group">
            <div class="cat-group-header">
              ${categoryBadge(cat, true)}
              <span class="count-pill">${sorted.length}</span>
            </div>
            <div class="card grocery-list">
              ${sorted.map((e) => this.renderGroceryRow(e)).join("")}
            </div>
          </section>
        `;
      })
      .join("");

    const checkedHtml = checked.length
      ? `
        <section class="checked-section">
          <div class="checked-header">
            <button type="button" id="btn-toggle-checked" class="btn-soft" style="height:34px;padding:0 10px;border-radius:9px;">
              ${svgIcon(this.state.checkedCollapsed ? "chevronRight" : "chevronDown", "icon-sm")}
              ${svgIcon("check", "icon-sm")}
              <span>${checked.length}</span>
            </button>
            <button type="button" id="btn-clear-checked" class="icon-btn">
              ${svgIcon("clearList", "icon-sm")}
            </button>
          </div>
          ${
            this.state.checkedCollapsed
              ? ""
              : `<div class="card grocery-list">${checked.map((e) => this.renderGroceryRow(e)).join("")}</div>`
          }
        </section>
      `
      : "";

    return `
      <form id="composer-form" class="card composer" autocomplete="off">
        <div class="composer-row">
          <div class="input-wrap composer-name-wrap">
            ${svgIcon("search", "icon-sm")}
            <input id="comp-name" type="text" value="${esc(this.state.compName)}">
          </div>
          <button type="button" id="btn-comp-cat" class="cat-badge-btn" style="background:${(predCat?.color || "#8E8477")}18;border-color:${(predCat?.color || "#8E8477")}55;color:${predCat?.color || "#8E8477"}">
            ${svgIcon(predCat?.icon || "box", "icon-sm")}
          </button>
          <button type="submit" class="icon-btn primary">
            ${svgIcon("plus", "icon")}
          </button>
        </div>
        <div class="composer-meta-row">
          <div class="input-wrap amount-input-wrap" style="min-height:36px;">
            ${svgIcon("hash", "icon-sm")}
            <input id="comp-amount" type="number" step="any" min="0" value="${esc(this.state.compAmount)}">
          </div>
          <div class="unit-chips">
            ${QUICK_UNITS.map(
              (u) => `
              <button type="button" class="unit-chip ${this.state.compUnit === u ? "active" : ""}" data-comp-unit="${esc(u)}">
                ${u === "" ? "—" : esc(u)}
              </button>
            `
            ).join("")}
            <input id="comp-unit-custom" class="input-wrap unit-custom" type="text" maxlength="12" value="${QUICK_UNITS.includes(this.state.compUnit) ? "" : esc(this.state.compUnit)}" placeholder="…">
          </div>
        </div>
        <div id="suggestions-slot">${this.renderSuggestionsHtml()}</div>
      </form>

      ${
        unchecked.length === 0 && checked.length === 0
          ? `<div class="card empty-state">${svgIcon("cart", "icon-lg")}</div>`
          : `${activeGroupsHtml}${checkedHtml}`
      }
    `;
  }

  renderGroceryRow(entry) {
    const qty = formatAmount(entry.amount);
    const hasQty = qty !== "" || entry.unit !== "";
    const qtyLabel = [qty, entry.unit].filter(Boolean).join(" ");
    const recipeTag = entry.recipeName ? `
      <span class="recipe-source-tag">${svgIcon("chef", "icon-sm")} ${esc(entry.recipeName)}</span>
    ` : "";
    return `
      <div class="grocery-row ${entry.checked ? "checked" : ""}">
        <button type="button" class="check-circle" data-toggle-entry="${esc(entry.id)}">
          ${svgIcon("check", "icon-sm")}
        </button>
        <div class="grocery-name-wrap">
          <div class="grocery-name" data-toggle-entry="${esc(entry.id)}">${esc(entry.itemName)}</div>
          ${recipeTag}
        </div>
        <button type="button" class="qty-pill ${hasQty ? "" : "empty"}" data-edit-entry="${esc(entry.id)}">
          ${hasQty ? esc(qtyLabel) : svgIcon("edit", "icon-sm")}
        </button>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 2: Recipes
  // -------------------------------------------------------------------------

  isRecipeOwner(recipe) {
    if (!recipe) return false;
    if (recipe.userId != null && this.store.user?.id != null) {
      return recipe.userId === this.store.user.id;
    }
    return recipe.isOwner !== false;
  }

  getAllTags() {
    const tagCounts = new Map();
    for (const r of this.store.recipes) {
      for (const t of (r.tags || [])) {
        tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
    }
    return Array.from(tagCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }));
  }

  getFilteredRecipes() {
    const q = this.state.recipeSearch.trim().toLowerCase();
    let filtered = this.store.recipes;
    if (this.state.activeTags.length > 0) {
      filtered = filtered.filter((r) =>
        this.state.activeTags.every((at) => (r.tags || []).includes(at))
      );
    }
    if (q) {
      filtered = filtered.filter((r) => r.title.toLowerCase().includes(q));
    }
    return filtered.sort((a, b) => a.title.localeCompare(b.title));
  }

  renderRecipesTab() {
    if (this.state.selectedRecipeId) {
      const recipe = this.store.recipes.find((r) => r.id === this.state.selectedRecipeId);
      if (recipe) return this.renderRecipeDetail(recipe);
      this.state.selectedRecipeId = null;
    }

    const filtered = this.getFilteredRecipes();
    const allTags = this.getAllTags();

    return `
      <div class="toolbar">
        <div class="input-wrap">
          ${svgIcon("search", "icon-sm")}
          <input id="recipe-search" type="search" value="${esc(this.state.recipeSearch)}">
        </div>
        <button type="button" id="btn-import-recipe" class="icon-btn">
          ${svgIcon("upload", "icon-sm")}
        </button>
        <button type="button" id="btn-export-recipes-all" class="icon-btn" title="Export all recipes">
          ${svgIcon("download", "icon-sm")}
        </button>
        <button type="button" id="btn-new-recipe" class="icon-btn primary">
          ${svgIcon("plus", "icon")}
        </button>
      </div>
      ${
        allTags.length > 0
          ? `<div class="tag-filter-bar">
              ${allTags.map((t) => {
                const active = this.state.activeTags.includes(t.tag);
                return `
                  <button type="button" class="tag-chip tag-filter ${active ? "active" : ""}" data-tag-filter="${esc(t.tag)}">
                    ${esc(t.tag)}
                    <span class="tag-chip-count">${t.count}</span>
                    ${active ? svgIcon("x", "icon-sm") : ""}
                  </button>
                `;
              }).join("")}
              ${this.state.activeTags.length > 0 ? `<button type="button" class="tag-chip tag-filter-clear" data-clear-tags>${svgIcon("x", "icon-sm")}</button>` : ""}
            </div>`
          : ""
      }
      ${
        filtered.length === 0
          ? `<div class="card empty-state">${svgIcon("chef", "icon-lg")}</div>`
          : `
          <div class="recipe-grid">
            ${filtered
              .map((r) => {
                const totalMin = (r.prepMinutes || 0) + (r.cookMinutes || 0);
                const coverUrl = r.coverFilename ? appUrl(`api/covers/${encodeURIComponent(r.coverFilename)}`) : null;
                const tagsHtml = (r.tags || []).slice(0, 2).map(t => `<span class="tag-chip tag-recipe">${esc(t)}</span>`).join("");
                const sharedBadge = !this.isRecipeOwner(r)
                  ? `<span class="recipe-shared-badge">${svgIcon("users", "icon-sm")}</span>`
                  : "";
                return `
                  <button type="button" class="card recipe-card ${coverUrl ? "has-cover" : ""}" data-open-recipe="${esc(r.id)}">
                    ${coverUrl ? `<div class="recipe-card-cover" style="background-image: url('${coverUrl}')">${sharedBadge}</div>` : `<div class="recipe-card-cover recipe-card-cover-empty">${svgIcon("chef", "icon-lg")}${sharedBadge}</div>`}
                    <div class="recipe-card-content">
                      <div class="recipe-card-title">${esc(r.title)}</div>
                      <div class="recipe-card-tags">${tagsHtml}</div>
                      <div class="recipe-meta">
                        <span class="meta-badge">${svgIcon("utensils", "icon-sm")} ${r.servings || 2}</span>
                        ${totalMin > 0 ? `<span class="meta-badge">${svgIcon("clock", "icon-sm")} ${totalMin}′</span>` : ""}
                        <span class="meta-badge">${svgIcon("list", "icon-sm")} ${(r.ingredients || []).length}</span>
                      </div>
                    </div>
                  </button>
                `;
              })
              .join("")}
          </div>
        `
      }
    `;
  }

  renderRecipeDetail(recipe) {
    const baseServings = Math.max(1, recipe.servings || 2);
    const activeServings = this.state.recipeServings ?? baseServings;
    const scale = activeServings / baseServings;
    const armed = this.state.armedDeleteRecipeId === recipe.id;
    const totalMin = (recipe.prepMinutes || 0) + (recipe.cookMinutes || 0);
    const coverUrl = recipe.coverFilename ? appUrl(`api/covers/${encodeURIComponent(recipe.coverFilename)}`) : null;
    const hasSteps = (recipe.steps || []).length > 0;
    const catMap = this.store.getCategoryMap();
    const isOwner = this.isRecipeOwner(recipe);

    const headerHtml = `
      <div class="detail-header">
        <button type="button" id="btn-recipe-back" class="icon-btn">
          ${svgIcon("arrowLeft", "icon")}
        </button>
        <div class="detail-actions">
          ${!isOwner ? `<span class="meta-badge recipe-shared-pill">${svgIcon("users", "icon-sm")}</span>` : ""}
          <a href="${appUrl(`api/recipes/${encodeURIComponent(recipe.id)}/export`)}" class="icon-btn" download>
            ${svgIcon("download", "icon-sm")}
          </a>
          ${
            isOwner
              ? `
                <button type="button" id="btn-recipe-edit" class="icon-btn">
                  ${svgIcon("edit", "icon-sm")}
                </button>
                <button type="button" id="btn-recipe-delete" class="icon-btn ${armed ? "danger-armed" : ""}">
                  ${svgIcon(armed ? "check" : "trash", "icon-sm")}
                </button>
              `
              : ""
          }
        </div>
      </div>
    `;

    const coverHtml = coverUrl ? `
      <div class="recipe-cover-hero" style="background-image: url('${coverUrl}')">
        <div class="recipe-cover-overlay"></div>
        <div class="recipe-cover-hero-content">
          <h1 class="cover-title">${esc(recipe.title)}</h1>
          ${recipe.description ? `<p class="cover-desc">${esc(recipe.description)}</p>` : ""}
        </div>
      </div>
    ` : "";

    const titleDescHtml = coverUrl ? "" : `
      <h2 class="detail-title">${esc(recipe.title)}</h2>
      ${recipe.description ? `<p class="detail-desc">${esc(recipe.description)}</p>` : ""}
    `;

    const timeHtml = `
      <div class="recipe-meta" style="margin-bottom:14px;">
        ${recipe.prepMinutes ? `<span class="meta-badge">${svgIcon("clock", "icon-sm")} ${recipe.prepMinutes}′</span>` : ""}
        ${recipe.cookMinutes ? `<span class="meta-badge">${svgIcon("flame", "icon-sm")} ${recipe.cookMinutes}′</span>` : ""}
        ${!recipe.prepMinutes && !recipe.cookMinutes && totalMin ? `<span class="meta-badge">${svgIcon("clock", "icon-sm")} ${totalMin}′</span>` : ""}
      </div>
    `;

    const tagsHtml = (recipe.tags || []).length > 0 ? `
      <div class="recipe-tags-detail">
        ${(recipe.tags || []).map(t => `<span class="tag-chip tag-recipe">${esc(t)}</span>`).join("")}
      </div>
    ` : "";

    const servingsHtml = `
      <div class="servings-bar">
        <div class="stepper">
          ${svgIcon("utensils", "icon-sm")}
          <button type="button" id="btn-serv-minus" class="icon-btn" style="width:34px;height:34px;">
            ${svgIcon("minus", "icon-sm")}
          </button>
          <span class="stepper-val">${activeServings}</span>
          <button type="button" id="btn-serv-plus" class="icon-btn" style="width:34px;height:34px;">
            ${svgIcon("plus", "icon-sm")}
          </button>
        </div>
        <button type="button" id="btn-recipe-to-cart" class="btn btn-orange">
          ${svgIcon("cartPlus", "icon")}
        </button>
      </div>
    `;

    const ingredientsHtml = `
      <div class="ing-list">
        ${(recipe.ingredients || [])
          .map((ing) => {
            const scaledAmt = ing.amount != null ? formatAmount(ing.amount * scale) : "";
            const qtyText = [scaledAmt, ing.unit].filter(Boolean).join(" ");
            const matched = this.store.items.find(
              (i) => i.name.toLowerCase() === ing.name.toLowerCase()
            );
            const cat = catMap.get(
              matched ? matched.categoryId : this.store.predictCategory(ing.name)
            );
            return `
              <div class="ing-item">
                ${categoryBadge(cat, true)}
                ${qtyText ? `<span class="qty-pill">${esc(qtyText)}</span>` : ""}
                <span>${esc(ing.name)}</span>
                ${ing.comment ? `<span class="ing-comment">${esc(ing.comment)}</span>` : ""}
              </div>
            `;
          })
          .join("")}
      </div>
    `;

    const stepsHtml = (recipe.steps || []).length > 0 ? `
      <div class="step-list">
        ${recipe.steps
          .map((step, idx) => {
            const done = this.state.doneSteps.has(idx);
            return `
              <div class="step-item ${done ? "done" : ""}" data-toggle-step="${idx}">
                <span class="step-num">${done ? svgIcon("check", "icon-sm") : idx + 1}</span>
                <div>${esc(step)}</div>
              </div>
            `;
          })
          .join("")}
      </div>
    ` : "";

    // Two-column layout for wide screens with steps
    if (hasSteps) {
      return `
        <div class="detail-layout two-col">
          <div class="detail-layout-left">
            ${headerHtml}
            ${coverHtml}
            <div class="card detail-card">
              ${titleDescHtml}
              ${timeHtml}
              ${tagsHtml}
              ${servingsHtml}
              ${ingredientsHtml}
            </div>
          </div>
          <div class="detail-layout-right">
            <div class="card detail-card">
              ${stepsHtml}
            </div>
          </div>
        </div>
      `;
    }

    // Single column layout (no steps)
    return `
      ${headerHtml}
      ${coverHtml}
      <div class="card detail-card">
        ${titleDescHtml}
        ${timeHtml}
        ${tagsHtml}
        ${servingsHtml}
        ${ingredientsHtml}
      </div>
      ${stepsHtml}
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 3: Items & Categories Manager
  // -------------------------------------------------------------------------

  renderManagerTab() {
    const sub = this.state.managerSubTab;
    return `
      <div class="manager-tabs">
        <button type="button" class="auth-mode-btn ${sub === "items" ? "active" : ""}" data-manager-sub="items">
          ${svgIcon("tag", "icon")}
        </button>
        <button type="button" class="auth-mode-btn ${sub === "categories" ? "active" : ""}" data-manager-sub="categories">
          ${svgIcon("layers", "icon")}
        </button>
      </div>
      ${sub === "items" ? this.renderItemsManager() : this.renderCategoriesManager()}
    `;
  }

  renderItemsManager() {
    const q = this.state.itemSearch.trim().toLowerCase();
    const catMap = this.store.getCategoryMap();
    const filtered = this.store.items
      .filter((i) => !q || i.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));

    return `
      <div class="toolbar">
        <div class="input-wrap">
          ${svgIcon("search", "icon-sm")}
          <input id="item-search" type="search" value="${esc(this.state.itemSearch)}">
        </div>
        <!--<button type="button" id="btn-export-history" class="icon-btn">
          ${svgIcon("download", "icon-sm")}
        </button>-->
        <button type="button" id="btn-new-item" class="icon-btn primary">
          ${svgIcon("plus", "icon")}
        </button>
      </div>
      ${
        filtered.length === 0
          ? `<div class="card empty-state">${svgIcon("tag", "icon-lg")}</div>`
          : `
          <div class="card grocery-list">
            ${filtered
              .map((item) => {
                const armed = this.state.armedDeleteItemId === item.id;
                return `
                  <div class="manager-row">
                    <div class="manager-row-main">
                      ${categoryBadge(catMap.get(item.categoryId), true)}
                      <span class="manager-row-name">${esc(item.name)}</span>
                      ${item.defaultUnit ? `<span class="unit-tag">${esc(item.defaultUnit)}</span>` : ""}
                    </div>
                    <button type="button" class="icon-btn" data-edit-item="${esc(item.id)}">
                      ${svgIcon("edit", "icon-sm")}
                    </button>
                    <button type="button" class="icon-btn ${armed ? "danger-armed" : ""}" data-delete-item="${esc(item.id)}">
                      ${svgIcon(armed ? "check" : "trash", "icon-sm")}
                    </button>
                  </div>
                `;
              })
              .join("")}
          </div>
        `
      }
    `;
  }

  renderCategoriesManager() {
    const cats = this.store.categories;
    return `
      <div class="toolbar" style="justify-content:flex-end;">
        <button type="button" id="btn-new-cat" class="icon-btn primary">
          ${svgIcon("plus", "icon")}
        </button>
      </div>
      <div class="card grocery-list">
        ${cats
          .map(
            (cat, idx) => `
          <div class="manager-row">
            <div class="manager-row-main">
              <span class="count-pill">${idx + 1}</span>
              ${categoryBadge(cat, false)}
            </div>
            <button type="button" class="icon-btn" data-cat-up="${idx}" ${idx === 0 ? "disabled" : ""}>
              ${svgIcon("arrowUp", "icon-sm")}
            </button>
            <button type="button" class="icon-btn" data-cat-down="${idx}" ${idx === cats.length - 1 ? "disabled" : ""}>
              ${svgIcon("arrowDown", "icon-sm")}
            </button>
            <button type="button" class="icon-btn" data-edit-cat="${esc(cat.id)}">
              ${svgIcon("edit", "icon-sm")}
            </button>
          </div>
        `
          )
          .join("")}
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // Modals
  // -------------------------------------------------------------------------

  renderModal() {
    const m = this.state.modal;
    if (!m) return "";

    if (m.type === "pickCategory") {
      return `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal">
            <div class="modal-head">
              ${svgIcon("layers", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <div class="icon-grid">
                ${this.store.categories
                  .map(
                    (c) => `
                  <button type="button" class="pick-tile ${m.selected === c.id ? "selected" : ""}" data-modal-pick-cat="${esc(c.id)}">
                    ${categoryBadge(c, false)}
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>
          </div>
        </div>
      `;
    }

    if (m.type === "editGrocery") {
      const entry = this.store.grocery.find((g) => g.id === m.entryId);
      if (!entry) return "";
      return `
        <div class="modal-backdrop" data-close-modal="1">
          <form id="modal-grocery-form" class="modal">
            <div class="modal-head">
              <strong>${esc(entry.itemName)}</strong>
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <div class="stepper" style="justify-content:center;">
                <button type="button" id="mg-minus" class="icon-btn">${svgIcon("minus", "icon")}</button>
                <div class="input-wrap" style="width:110px;">
                  ${svgIcon("hash", "icon-sm")}
                  <input id="mg-amount" type="number" step="any" min="0" value="${entry.amount ?? ""}">
                </div>
                <button type="button" id="mg-plus" class="icon-btn">${svgIcon("plus", "icon")}</button>
              </div>
              <div class="unit-chips" style="justify-content:center;">
                ${QUICK_UNITS.map(
                  (u) => `
                  <button type="button" class="unit-chip ${m.unit === u ? "active" : ""}" data-mg-unit="${esc(u)}">
                    ${u === "" ? "—" : esc(u)}
                  </button>
                `
                ).join("")}
                <input id="mg-unit-custom" class="input-wrap unit-custom" type="text" maxlength="12" value="${QUICK_UNITS.includes(m.unit) ? "" : esc(m.unit)}" placeholder="…">
              </div>
            </div>
            <div class="modal-foot" style="justify-content:space-between;">
              <button type="button" id="mg-delete" class="btn btn-danger">
                ${svgIcon("trash", "icon-sm")}
              </button>
              <button type="submit" class="btn btn-green">
                ${svgIcon("check", "icon")}
              </button>
            </div>
          </form>
        </div>
      `;
    }

    if (m.type === "recipeToCart") {
      const catMap = this.store.getCategoryMap();
      const recipeName = m.recipeTitle || "";
      return `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal">
            <div class="modal-head">
              ${svgIcon("cartPlus", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              ${recipeName ? `
              <label class="recipe-purpose-check" style="display:flex;align-items:center;gap:8px;padding:8px 0;">
                <input type="checkbox" id="rtc-recipe-purpose" checked style="width:18px;height:18px;accent-color:var(--green);">
                ${svgIcon("chef", "icon-sm")}
                <span style="font-size:0.85rem;color:var(--text-muted);"><strong>${esc(recipeName)}</strong></span>
              </label>` : ""}
                ${m.items
                  .map((ing, idx) => {
                    const qtyText = [formatAmount(ing.amount), ing.unit].filter(Boolean).join(" ");
                    const cat = catMap.get(ing.categoryId);
                    return `
                      <label class="ing-item" style="cursor:pointer;">
                        <input type="checkbox" data-rtc-check="${idx}" ${ing.selected ? "checked" : ""} style="width:20px;height:20px;accent-color:var(--green);">
                        ${categoryBadge(cat, true)}
                        ${qtyText ? `<span class="qty-pill">${esc(qtyText)}</span>` : ""}
                        <span style="flex:1;">${esc(ing.name)}</span>
                        <span class="recipe-source-tag rtc-source-tag" style="display:none;">${svgIcon("chef", "icon-sm")} ${esc(recipeName)}</span>
                      </label>
                    `;
                  })
                  .join("")}
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-soft" data-close-modal="1">${svgIcon("x", "icon")}</button>
              <button type="button" id="btn-rtc-confirm" class="btn btn-green">
                ${svgIcon("cartPlus", "icon")}
                ${svgIcon("check", "icon")}
              </button>
            </div>
          </div>
        </div>
      `;
    }

    if (m.type === "recipeEditor") {
      const d = m.draft;
      return `
        <div class="modal-backdrop" data-close-modal="1">
          <form id="modal-recipe-form" class="modal modal-wide">
            <div class="modal-head">
              ${svgIcon("chef", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <div class="input-wrap">
                ${svgIcon("book", "icon-sm")}
                <input id="re-title" type="text" required value="${esc(d.title)}">
              </div>
              <div class="textarea-block">
                <div class="textarea-block-head">
                  ${svgIcon("alignLeft", "icon-sm")}
                </div>
                <textarea id="re-desc" class="auto-textarea" rows="3">${esc(d.description)}</textarea>
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
                <div class="input-wrap">
                  ${svgIcon("utensils", "icon-sm")}
                  <input id="re-servings" type="number" min="1" value="${d.servings}">
                </div>
                <div class="input-wrap">
                  ${svgIcon("clock", "icon-sm")}
                  <input id="re-prep" type="number" min="0" value="${d.prepMinutes ?? ""}">
                </div>
                <div class="input-wrap">
                  ${svgIcon("flame", "icon-sm")}
                  <input id="re-cook" type="number" min="0" value="${d.cookMinutes ?? ""}">
                </div>
              </div>

              <div class="visibility-tabs">
                <button type="button" class="auth-mode-btn ${!d.isPublic ? "active" : ""}" data-re-public="0">
                  ${svgIcon("lock", "icon-sm")}
                </button>
                <button type="button" class="auth-mode-btn ${d.isPublic ? "active active-public" : ""}" data-re-public="1">
                  ${svgIcon("globe", "icon-sm")}
                </button>
              </div>

              <div class="recipe-meta" style="margin-bottom:12px;">
                ${(d.tags || []).length > 0 ? `
                <div class="recipe-editor-tags">
                  ${(d.tags || []).map((t, idx) => `
                    <span class="tag-chip tag-recipe tag-removeable">
                      ${esc(t)}
                      <button type="button" class="tag-remove-btn" data-re-del-tag="${idx}">${svgIcon("x", "icon-sm")}</button>
                    </span>
                  `).join("")}
                </div>` : ""}
                <div class="recipe-tags-input-row">
                  <div class="input-wrap tag-input-wrap">
                    ${svgIcon("tag", "icon-sm")}
                    <input id="re-tag-input" type="text" list="recipe-tag-datalist">
                  </div>
                  <button type="button" id="re-add-tag" class="icon-btn" style="width:34px;height:34px;">
                    ${svgIcon("plus", "icon-sm")}
                  </button>
                </div>
                <datalist id="recipe-tag-datalist">
                  ${this.getAllTags().map(t => `<option value="${esc(t.tag)}">`).join("")}
                </datalist>
              </div>

              <div class="recipe-meta" style="margin-bottom:12px;">
                ${d.coverFilename ? `
                <div class="recipe-editor-cover-info" style="display:flex;align-items:center;gap:6px;">
                  ${svgIcon("image", "icon-sm")}
                  <span style="font-size:0.85rem;color:var(--text-muted);word-break:break-all;">${esc(d.coverFilename)}</span>
                  <label class="icon-btn" for="re-cover-upload" style="width:28px;height:28px;">
                    ${svgIcon("edit", "icon-sm")}
                  </label>
                  <button type="button" id="re-remove-cover" class="icon-btn" style="width:28px;height:28px;">
                    ${svgIcon("trash", "icon-sm")}
                  </button>
                  <input type="file" accept="image/png,image/jpeg,image/webp" id="re-cover-upload" style="display:none;">
                </div>` : `
                <label class="cover-upload-zone" for="re-cover-upload-new">
                  ${svgIcon("camera", "icon-lg")}
                  <input type="file" accept="image/png,image/jpeg,image/webp" id="re-cover-upload-new" style="display:none;">
                </label>`}
              </div>

              <div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px;">
                ${svgIcon("cart", "icon-sm")}
                <button type="button" id="re-add-ing" class="icon-btn" style="width:32px;height:32px;">${svgIcon("plus", "icon-sm")}</button>
              </div>
              <div id="re-ing-list" style="display:flex;flex-direction:column;gap:6px;">
                ${d.ingredients
                  .map(
                    (ing, idx) => `
                  <div class="editor-row">
                    <div class="input-wrap amount-box" style="min-height:38px;">
                      <input data-re-ing-amt="${idx}" type="number" step="any" min="0" value="${ing.amount ?? ""}">
                    </div>
                    <div class="input-wrap unit-box" style="min-height:38px;">
                      <input data-re-ing-unit="${idx}" type="text" value="${esc(ing.unit || "")}">
                    </div>
                    <div class="input-wrap name-box" style="min-height:38px;">
                      <input data-re-ing-name="${idx}" list="shared-items-dl" type="text" value="${esc(ing.name || "")}">
                    </div>
                    <div class="input-wrap comment-box" style="min-height:38px;flex:0.5;">
                      ${svgIcon("lightbulb", "icon-sm")}
                      <input data-re-ing-comment="${idx}" type="text" value="${esc(ing.comment || "")}">
                    </div>
                    <button type="button" class="icon-btn" style="width:34px;height:34px;" data-re-del-ing="${idx}">${svgIcon("x", "icon-sm")}</button>
                  </div>
                `
                  )
                  .join("")}
              </div>
              <datalist id="shared-items-dl">
                ${this.store.items.map((i) => `<option value="${esc(i.name)}">`).join("")}
              </datalist>

              <div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px;">
                ${svgIcon("list", "icon-sm")}
                <button type="button" id="re-add-step" class="icon-btn" style="width:32px;height:32px;">${svgIcon("plus", "icon-sm")}</button>
              </div>
              <div id="re-step-list" style="display:flex;flex-direction:column;gap:8px;">
                ${d.steps
                  .map(
                    (step, idx) => `
                  <div class="step-editor-card">
                    <div class="step-editor-head">
                      <span class="step-num" style="width:26px;height:26px;font-size:0.8rem;">${idx + 1}</span>
                      <div class="step-editor-actions">
                        <button type="button" class="icon-btn" style="width:30px;height:30px;" data-re-step-up="${idx}" ${idx === 0 ? "disabled" : ""}>${svgIcon("arrowUp", "icon-sm")}</button>
                        <button type="button" class="icon-btn" style="width:30px;height:30px;" data-re-step-down="${idx}" ${idx === d.steps.length - 1 ? "disabled" : ""}>${svgIcon("arrowDown", "icon-sm")}</button>
                        <button type="button" class="icon-btn" style="width:30px;height:30px;" data-re-del-step="${idx}">${svgIcon("x", "icon-sm")}</button>
                      </div>
                    </div>
                    <textarea class="auto-textarea step-textarea" data-re-step="${idx}" rows="3">${esc(step)}</textarea>
                  </div>
                `
                  )
                  .join("")}
              </div>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-soft" data-close-modal="1">${svgIcon("x", "icon")}</button>
              <button type="submit" class="btn btn-green">${svgIcon("check", "icon")}</button>
            </div>
          </form>
        </div>
      `;
    }

    if (m.type === "importRecipe") {
      return `
        <div class="modal-backdrop" data-close-modal="1">
          <form id="modal-import-form" class="modal">
            <div class="modal-head">
              ${svgIcon("code", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <label class="btn btn-soft" style="cursor:pointer;">
                ${svgIcon("upload", "icon-sm")}
                <input id="import-file" type="file" accept=".json,application/json" style="display:none;">
              </label>
              <div class="input-wrap">
                <textarea id="import-json-text" rows="8" style="font-family:monospace;font-size:0.85rem;">${esc(m.raw || "")}</textarea>
              </div>
              ${m.error ? `<div class="auth-error">${svgIcon("alert", "icon")}</div>` : ""}
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-soft" data-close-modal="1">${svgIcon("x", "icon")}</button>
              <button type="submit" class="btn btn-green">${svgIcon("check", "icon")}</button>
            </div>
          </form>
        </div>
      `;
    }

    if (m.type === "itemEditor") {
      const d = m.draft;
      return `
        <div class="modal-backdrop" data-close-modal="1">
          <form id="modal-item-form" class="modal">
            <div class="modal-head">
              ${svgIcon("tag", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <div style="display:flex;gap:8px;">
                <div class="input-wrap" style="flex:1;">
                  ${svgIcon("tag", "icon-sm")}
                  <input id="ie-name" type="text" required value="${esc(d.name)}">
                </div>
                <button type="button" id="ie-magic" class="icon-btn accent">${svgIcon("wand", "icon-sm")}</button>
              </div>
              <div class="input-wrap">
                ${svgIcon("hash", "icon-sm")}
                <input id="ie-unit" type="text" maxlength="12" value="${esc(d.defaultUnit || "")}">
              </div>
              ${(d.aliases || []).length > 0 ? `
              <div class="item-aliases-section">
                <div class="item-alias-tags">
                  ${(d.aliases || []).map((a, idx) => `
                    <span class="tag-chip tag-alias tag-removeable">
                      ${esc(a)}
                      <button type="button" class="tag-remove-btn" data-ie-del-alias="${idx}">${svgIcon("x", "icon-sm")}</button>
                    </span>
                  `).join("")}
                </div>
                <div class="item-alias-input-row">
                  <div class="input-wrap tag-input-wrap">
                    ${svgIcon("tags", "icon-sm")}
                    <input id="ie-alias-input" type="text" placeholder="">
                  </div>
                  <button type="button" id="ie-add-alias" class="icon-btn" style="width:34px;height:34px;">
                    ${svgIcon("plus", "icon-sm")}
                  </button>
                </div>
              </div>` : `
              <div class="item-alias-input-row">
                <div class="input-wrap tag-input-wrap">
                  ${svgIcon("tags", "icon-sm")}
                  <input id="ie-alias-input" type="text" placeholder="">
                </div>
                <button type="button" id="ie-add-alias" class="icon-btn" style="width:34px;height:34px;">
                  ${svgIcon("plus", "icon-sm")}
                </button>
              </div>`}
              <div class="icon-grid">
                ${this.store.categories
                  .map(
                    (c) => `
                  <button type="button" class="pick-tile ${d.categoryId === c.id ? "selected" : ""}" data-ie-cat="${esc(c.id)}">
                    ${categoryBadge(c, false)}
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-soft" data-close-modal="1">${svgIcon("x", "icon")}</button>
              <button type="submit" class="btn btn-green">${svgIcon("check", "icon")}</button>
            </div>
          </form>
        </div>
      `;
    }

    if (m.type === "exportHistory") {
      return `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal">
            <div class="modal-head">
              ${svgIcon("clock", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                <a href="${appUrl("api/history/export?format=json")}" class="btn btn-soft" style="height:64px;text-decoration:none;" download>
                  ${svgIcon("code", "icon-lg")}
                </a>
                <a href="${appUrl("api/history/export?format=csv")}" class="btn btn-soft" style="height:64px;text-decoration:none;" download>
                  ${svgIcon("list", "icon-lg")}
                </a>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    if (m.type === "categoryEditor") {
      const d = m.draft;
      return `
        <div class="modal-backdrop" data-close-modal="1">
          <form id="modal-cat-form" class="modal">
            <div class="modal-head">
              ${categoryBadge({ icon: d.icon, color: d.color }, false)}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <div class="icon-grid">
                ${Object.keys(CATEGORY_PATHS)
                  .map(
                    (ik) => `
                  <button type="button" class="pick-tile ${d.icon === ik ? "selected" : ""}" data-ce-icon="${esc(ik)}" style="color:${d.color};">
                    ${svgIcon(ik, "icon")}
                  </button>
                `
                  )
                  .join("")}
              </div>
              <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;padding:8px 0;">
                ${CATEGORY_COLOR_PALETTE.map(
                  (col) => `
                  <button type="button" class="color-swatch ${d.color === col ? "selected" : ""}" style="background:${col};" data-ce-color="${col}"></button>
                `
                ).join("")}
              </div>
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-soft" data-close-modal="1">${svgIcon("x", "icon")}</button>
              <button type="submit" class="btn btn-green">${svgIcon("check", "icon")}</button>
            </div>
          </form>
        </div>
      `;
    }

    return "";
  }

  // -------------------------------------------------------------------------
  // Event Binding
  // -------------------------------------------------------------------------

  bindAppEvents() {
    // Tabs
    this.root.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.tab = btn.dataset.tab;
        this.state.selectedRecipeId = null;
        this.state.armedDeleteRecipeId = null;
        this.state.armedDeleteItemId = null;
        this.render();
      });
    });

    document.getElementById("btn-sync")?.addEventListener("click", () => this.store.syncNow());
    document.getElementById("btn-logout")?.addEventListener("click", () => this.store.logout());

    // Grocery Tab
    this.bindGroceryEvents();
    // Recipes Tab
    this.bindRecipeEvents();
    // Manager Tab
    this.bindManagerEvents();
    // Modal
    this.bindModalEvents();
  }

  bindGroceryEvents() {
    const compName = document.getElementById("comp-name");
    const compAmount = document.getElementById("comp-amount");
    const compUnitCustom = document.getElementById("comp-unit-custom");

    compName?.addEventListener("input", () => {
      this.state.compName = compName.value;
      this.state.compSelectedItemId = null;
      const slot = document.getElementById("suggestions-slot");
      if (slot) {
        slot.innerHTML = this.renderSuggestionsHtml();
        this.bindSuggestionClicks();
      }
      const catBtn = document.getElementById("btn-comp-cat");
      if (catBtn) {
        const pred = this.getComposerCategory();
        const col = pred?.color || "#8E8477";
        catBtn.style.background = `${col}18`;
        catBtn.style.borderColor = `${col}55`;
        catBtn.style.color = col;
        catBtn.innerHTML = svgIcon(pred?.icon || "box", "icon-sm");
      }
    });

    compAmount?.addEventListener("input", () => {
      this.state.compAmount = compAmount.value;
    });

    compUnitCustom?.addEventListener("input", () => {
      this.state.compUnit = compUnitCustom.value;
      this.root.querySelectorAll("[data-comp-unit]").forEach((b) => b.classList.remove("active"));
    });

    this.root.querySelectorAll("[data-comp-unit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.compUnit = btn.dataset.compUnit;
        this.render();
      });
    });

    document.getElementById("btn-comp-cat")?.addEventListener("click", () => {
      const cur = this.getComposerCategory();
      this.state.modal = { type: "pickCategory", selected: cur?.id || "other", target: "composer" };
      this.render();
    });

    this.bindSuggestionClicks();

    document.getElementById("composer-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = this.state.compName.trim();
      if (!name && this.state.compSelectedItemId == null) return;
      await this.store.addGroceryItem({
        itemId: this.state.compSelectedItemId,
        name,
        categoryId: this.state.compCategoryOverride,
        amount: this.state.compAmount,
        unit: this.state.compUnit,
      });
      this.state.compName = "";
      this.state.compAmount = "";
      this.state.compUnit = "";
      this.state.compSelectedItemId = null;
      this.state.compCategoryOverride = null;
      this.render();
      document.getElementById("comp-name")?.focus();
    });

    this.root.querySelectorAll("[data-toggle-entry]").forEach((el) => {
      el.addEventListener("click", () => this.store.toggleGroceryChecked(el.dataset.toggleEntry));
    });

    this.root.querySelectorAll("[data-edit-entry]").forEach((el) => {
      el.addEventListener("click", () => {
        const entry = this.store.grocery.find((g) => g.id === el.dataset.editEntry);
        if (!entry) return;
        this.state.modal = {
          type: "editGrocery",
          entryId: entry.id,
          unit: entry.unit || "",
        };
        this.render();
      });
    });

    document.getElementById("btn-toggle-checked")?.addEventListener("click", () => {
      this.state.checkedCollapsed = !this.state.checkedCollapsed;
      this.render();
    });

    document.getElementById("btn-clear-checked")?.addEventListener("click", () => {
      this.store.clearCheckedGrocery();
    });
  }

  bindSuggestionClicks() {
    this.root.querySelectorAll("[data-pick-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rawId = btn.dataset.pickItem;
        const item = this.store.items.find((i) => String(i.id) === rawId);
        if (!item) return;
        this.state.compSelectedItemId = item.id;
        this.state.compName = item.name;
        this.state.compCategoryOverride = null;
        if (!this.state.compUnit && item.defaultUnit) {
          this.state.compUnit = item.defaultUnit;
        }
        this.render();
        document.getElementById("comp-amount")?.focus();
      });
    });
  }

  bindRecipeEvents() {
    const rSearch = document.getElementById("recipe-search");
    rSearch?.addEventListener("input", () => {
      this.state.recipeSearch = rSearch.value;
      this.render();
    });

    // Tag filter chips
    this.root.querySelectorAll("[data-tag-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tag = btn.dataset.tagFilter;
        const idx = this.state.activeTags.indexOf(tag);
        if (idx >= 0) {
          this.state.activeTags.splice(idx, 1);
        } else {
          this.state.activeTags.push(tag);
        }
        this.render();
      });
    });

    // Clear all tag filters
    this.root.querySelectorAll("[data-clear-tags]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.activeTags = [];
        this.render();
      });
    });

    document.getElementById("btn-new-recipe")?.addEventListener("click", () => {
      this.state.modal = {
        type: "recipeEditor",
        draft: {
          id: null,
          title: "",
          description: "",
          servings: 2,
          prepMinutes: "",
          cookMinutes: "",
          ingredients: [{ amount: "", unit: "", name: "", comment: "" }],
          steps: [""],
          tags: [],
          isPublic: true,
        },
      };
      this.render();
    });

    document.getElementById("btn-export-recipes-all")?.addEventListener("click", () => {
      const link = document.createElement("a");
      link.href = appUrl("api/recipes/export-all");
      link.download = "nomnom-recipes-all.json";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    });

    this.root.querySelectorAll("[data-open-recipe]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const recipe = this.store.recipes.find((r) => r.id === btn.dataset.openRecipe);
        this.state.selectedRecipeId = btn.dataset.openRecipe;
        this.state.recipeServings = recipe ? recipe.servings || 2 : 2;
        this.state.doneSteps = new Set();
        this.state.armedDeleteRecipeId = null;
        this.render();
      });
    });

    document.getElementById("btn-recipe-back")?.addEventListener("click", () => {
      this.state.selectedRecipeId = null;
      this.state.armedDeleteRecipeId = null;
      this.render();
    });

    document.getElementById("btn-serv-minus")?.addEventListener("click", () => {
      this.state.recipeServings = Math.max(1, (this.state.recipeServings || 2) - 1);
      this.render();
    });

    document.getElementById("btn-serv-plus")?.addEventListener("click", () => {
      this.state.recipeServings = (this.state.recipeServings || 2) + 1;
      this.render();
    });

    document.getElementById("btn-recipe-edit")?.addEventListener("click", () => {
      const r = this.store.recipes.find((x) => x.id === this.state.selectedRecipeId);
      if (!r || !this.isRecipeOwner(r)) return;
      this.state.modal = {
        type: "recipeEditor",
        draft: {
          id: r.id,
          title: r.title,
          description: r.description || "",
          servings: r.servings || 2,
          prepMinutes: r.prepMinutes ?? "",
          cookMinutes: r.cookMinutes ?? "",
          ingredients: (r.ingredients || []).length
            ? r.ingredients.map((i) => ({ ...i }))
            : [{ amount: "", unit: "", name: "", comment: "" }],
          steps: (r.steps || []).length ? [...r.steps] : [""],
          tags: [...(r.tags || [])],
          coverFilename: r.coverFilename || null,
          isPublic: Boolean(r.isPublic),
        },
      };
      this.render();
    });

    document.getElementById("btn-recipe-delete")?.addEventListener("click", async () => {
      const rid = this.state.selectedRecipeId;
      const r = this.store.recipes.find((x) => x.id === rid);
      if (!rid || !r || !this.isRecipeOwner(r)) return;
      if (this.state.armedDeleteRecipeId !== rid) {
        this.state.armedDeleteRecipeId = rid;
        this.render();
        return;
      }
      this.state.armedDeleteRecipeId = null;
      this.state.selectedRecipeId = null;
      await this.store.deleteRecipe(rid);
      this.showToast(true);
    });

    document.getElementById("btn-recipe-to-cart")?.addEventListener("click", () => {
      const r = this.store.recipes.find((x) => x.id === this.state.selectedRecipeId);
      if (!r) return;
      const base = Math.max(1, r.servings || 2);
      const scale = (this.state.recipeServings ?? base) / base;
      const items = (r.ingredients || []).map((ing) => {
        const matched = this.store.items.find(
          (i) => i.name.toLowerCase() === ing.name.toLowerCase()
        );
        return {
          itemId: matched ? matched.id : null,
          name: ing.name,
          amount: ing.amount != null ? Math.round(ing.amount * scale * 100) / 100 : null,
          unit: ing.unit || "",
          categoryId: matched ? matched.categoryId : this.store.predictCategory(ing.name),
          selected: true,
        };
      });
      this.state.modal = { type: "recipeToCart", recipeId: r.id, recipeTitle: r.title, items };
      this.render();
    });

    this.root.querySelectorAll("[data-toggle-step]").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = Number(el.dataset.toggleStep);
        if (this.state.doneSteps.has(idx)) this.state.doneSteps.delete(idx);
        else this.state.doneSteps.add(idx);
        this.render();
      });
    });
  }

  bindManagerEvents() {
    this.root.querySelectorAll("[data-manager-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.managerSubTab = btn.dataset.managerSub;
        this.state.armedDeleteItemId = null;
        this.render();
      });
    });

    const iSearch = document.getElementById("item-search");
    iSearch?.addEventListener("input", () => {
      this.state.itemSearch = iSearch.value;
      this.render();
    });

    document.getElementById("btn-export-history")?.addEventListener("click", () => {
      this.state.modal = { type: "exportHistory" };
      this.render();
    });

    document.getElementById("btn-new-item")?.addEventListener("click", () => {
      this.state.modal = {
        type: "itemEditor",
        draft: { id: null, name: "", categoryId: "other", defaultUnit: "" },
      };
      this.render();
    });

    this.root.querySelectorAll("[data-edit-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = this.store.items.find((i) => String(i.id) === btn.dataset.editItem);
        if (!item) return;
        this.state.modal = {
          type: "itemEditor",
          draft: { ...item },
        };
        this.render();
      });
    });

    this.root.querySelectorAll("[data-delete-item]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const raw = btn.dataset.deleteItem;
        const item = this.store.items.find((i) => String(i.id) === raw);
        if (!item) return;
        if (this.state.armedDeleteItemId !== item.id) {
          this.state.armedDeleteItemId = item.id;
          this.render();
          return;
        }
        this.state.armedDeleteItemId = null;
        await this.store.deleteItem(item.id);
        this.showToast(true);
      });
    });

    this.root.querySelectorAll("[data-cat-up]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.catUp);
        if (idx <= 0) return;
        const ids = this.store.categories.map((c) => c.id);
        [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
        this.store.reorderCategories(ids);
      });
    });

    this.root.querySelectorAll("[data-cat-down]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.catDown);
        const ids = this.store.categories.map((c) => c.id);
        if (idx >= ids.length - 1) return;
        [ids[idx], ids[idx + 1]] = [ids[idx + 1], ids[idx]];
        this.store.reorderCategories(ids);
      });
    });

    document.getElementById("btn-new-cat")?.addEventListener("click", () => {
      this.state.modal = {
        type: "categoryEditor",
        draft: { id: null, icon: "box", color: CATEGORY_COLOR_PALETTE[0] },
      };
      this.render();
    });

    this.root.querySelectorAll("[data-edit-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cat = this.store.categories.find((c) => c.id === btn.dataset.editCat);
        if (!cat) return;
        this.state.modal = {
          type: "categoryEditor",
          draft: { id: cat.id, icon: cat.icon, color: cat.color },
        };
        this.render();
      });
    });
  }

  async _updateRecipeTags(recipeId, tags) {
    const recipe = this.store.recipes.find((r) => r.id === recipeId);
    if (!recipe) return;
    const newRecipe = { ...recipe, tags };
    const idx = this.store.recipes.findIndex((r) => r.id === recipeId);
    if (idx >= 0) {
      this.store.recipes[idx] = newRecipe;
    }
    // Sync to server
    if (navigator.onLine) {
      try {
        const res = await fetch(appUrl(`api/recipes/${encodeURIComponent(recipeId)}`), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...JSON.parse(recipe.jsonld || "{}"), tags }),
        });
        if (res.ok) {
          await this.store.syncNow();
        }
      } catch {
        // Keep local tags even if sync fails
      }
    }
  }

  _syncRecipeDraftFromDom() {
    const d = this.state.modal?.draft;
    if (!d) return;
    d.title = document.getElementById("re-title")?.value ?? d.title;
    d.description = document.getElementById("re-desc")?.value ?? d.description;
    d.servings = Number(document.getElementById("re-servings")?.value || 2);
    d.prepMinutes = document.getElementById("re-prep")?.value ?? "";
    d.cookMinutes = document.getElementById("re-cook")?.value ?? "";

    d.ingredients = d.ingredients.map((ing, idx) => ({
      amount: document.querySelector(`[data-re-ing-amt="${idx}"]`)?.value ?? ing.amount,
      unit: document.querySelector(`[data-re-ing-unit="${idx}"]`)?.value ?? ing.unit,
      name: document.querySelector(`[data-re-ing-name="${idx}"]`)?.value ?? ing.name,
      comment: document.querySelector(`[data-re-ing-comment="${idx}"]`)?.value ?? ing.comment,
    }));

    d.steps = d.steps.map(
      (step, idx) => document.querySelector(`[data-re-step="${idx}"]`)?.value ?? step
    );
  }

  bindModalEvents() {
    const m = this.state.modal;
    if (!m) return;

    this.root.querySelectorAll("[data-close-modal]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target === el || el.tagName === "BUTTON") {
          this.state.modal = null;
          this.render();
        }
      });
    });

    if (m.type === "pickCategory") {
      this.root.querySelectorAll("[data-modal-pick-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.state.compCategoryOverride = btn.dataset.modalPickCat;
          this.state.modal = null;
          this.render();
        });
      });
    }

    if (m.type === "editGrocery") {
      const amtInput = document.getElementById("mg-amount");
      const unitCustom = document.getElementById("mg-unit-custom");
      document.getElementById("mg-minus")?.addEventListener("click", () => {
        const cur = Number(amtInput.value || 1);
        amtInput.value = String(Math.max(0, Math.round((cur - 1) * 100) / 100));
      });
      document.getElementById("mg-plus")?.addEventListener("click", () => {
        const cur = Number(amtInput.value || 0);
        amtInput.value = String(Math.round((cur + 1) * 100) / 100);
      });
      this.root.querySelectorAll("[data-mg-unit]").forEach((btn) => {
        btn.addEventListener("click", () => {
          m.unit = btn.dataset.mgUnit;
          this.render();
        });
      });
      unitCustom?.addEventListener("input", () => {
        m.unit = unitCustom.value;
      });
      document.getElementById("mg-delete")?.addEventListener("click", async () => {
        const id = m.entryId;
        this.state.modal = null;
        await this.store.deleteGroceryEntry(id);
      });
      document.getElementById("modal-grocery-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const id = m.entryId;
        const amt = amtInput.value;
        const unit = m.unit;
        this.state.modal = null;
        await this.store.updateGroceryEntry(id, amt, unit);
      });
    }

    if (m.type === "recipeToCart") {
      const purposeCheckbox = document.getElementById("rtc-recipe-purpose");
      const updateSourceTagVisibility = () => {
        const show = purposeCheckbox ? purposeCheckbox.checked : false;
        this.root.querySelectorAll(".rtc-source-tag").forEach((tag) => {
          tag.style.display = show ? "inline-flex" : "none";
        });
      };
      if (purposeCheckbox) {
        purposeCheckbox.addEventListener("change", updateSourceTagVisibility);
        updateSourceTagVisibility();
      }
      this.root.querySelectorAll("[data-rtc-check]").forEach((cb) => {
        cb.addEventListener("change", () => {
          m.items[Number(cb.dataset.rtcCheck)].selected = cb.checked;
        });
      });
      document.getElementById("btn-rtc-confirm")?.addEventListener("click", async () => {
        const chosen = m.items.filter((i) => i.selected && i.name.trim());
        const recipeId = m.recipeId || null;
        const purposeCheckbox = document.getElementById("rtc-recipe-purpose");
        const withRecipeName = purposeCheckbox ? purposeCheckbox.checked : false;
        this.state.modal = null;
        await this.store.addGroceryBatch(chosen, { source: "recipe", recipeId, recipeName: withRecipeName ? m.recipeTitle : null });
        this.showToast(true);
      });
    }

    if (m.type === "recipeEditor") {
      const resizeArea = (el) => {
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
      };
      this.root.querySelectorAll(".auto-textarea").forEach((ta) => {
        resizeArea(ta);
        ta.addEventListener("input", () => resizeArea(ta));
      });

      this.root.querySelectorAll("[data-re-public]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this._syncRecipeDraftFromDom();
          m.draft.isPublic = btn.dataset.rePublic === "1";
          this.render();
        });
      });

      document.getElementById("re-add-ing")?.addEventListener("click", () => {
        this._syncRecipeDraftFromDom();
        m.draft.ingredients.push({ amount: "", unit: "", name: "", comment: "" });
        this.render();
      });
      this.root.querySelectorAll("[data-re-del-ing]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this._syncRecipeDraftFromDom();
          m.draft.ingredients.splice(Number(btn.dataset.reDelIng), 1);
          if (!m.draft.ingredients.length) m.draft.ingredients.push({ amount: "", unit: "", name: "", comment: "" });
          this.render();
        });
      });
      document.getElementById("re-add-step")?.addEventListener("click", () => {
        this._syncRecipeDraftFromDom();
        m.draft.steps.push("");
        this.render();
      });
      this.root.querySelectorAll("[data-re-step-up]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this._syncRecipeDraftFromDom();
          const idx = Number(btn.dataset.reStepUp);
          if (idx > 0) {
            [m.draft.steps[idx - 1], m.draft.steps[idx]] = [m.draft.steps[idx], m.draft.steps[idx - 1]];
            this.render();
          }
        });
      });
      this.root.querySelectorAll("[data-re-step-down]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this._syncRecipeDraftFromDom();
          const idx = Number(btn.dataset.reStepDown);
          if (idx < m.draft.steps.length - 1) {
            [m.draft.steps[idx], m.draft.steps[idx + 1]] = [m.draft.steps[idx + 1], m.draft.steps[idx]];
            this.render();
          }
        });
      });
      this.root.querySelectorAll("[data-re-del-step]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this._syncRecipeDraftFromDom();
          m.draft.steps.splice(Number(btn.dataset.reDelStep), 1);
          if (!m.draft.steps.length) m.draft.steps.push("");
          this.render();
        });
      });

      // Recipe editor tag management
      const reTagInput = document.getElementById("re-tag-input");
      const reAddTag = document.getElementById("re-add-tag");
      const handleEditorTagAdd = () => {
        const val = (reTagInput?.value || "").trim();
        if (!val || !m.draft.tags) return;
        if (m.draft.tags.includes(val)) return;
        m.draft.tags.push(val);
        reTagInput.value = "";
        this.render();
      };
      reAddTag?.addEventListener("click", handleEditorTagAdd);
      reTagInput?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          handleEditorTagAdd();
        }
      });

      this.root.querySelectorAll("[data-re-del-tag]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this._syncRecipeDraftFromDom();
          const idx = Number(btn.dataset.reDelTag);
          m.draft.tags.splice(idx, 1);
          this.render();
        });
      });

      // Recipe editor cover upload
      const reCoverUpload = document.getElementById("re-cover-upload");
      const reCoverUploadNew = document.getElementById("re-cover-upload-new");
      const reRemoveCover = document.getElementById("re-remove-cover");
      const handleEditorCoverUpload = async (fileInput) => {
        const file = fileInput?.files?.[0];
        if (!file) return;
        const rid = m.draft.id;
        if (!rid) return;
        const formData = new FormData();
        formData.append("cover", file);
        try {
          const res = await fetch(appUrl(`api/recipes/${encodeURIComponent(rid)}/cover`), {
            method: "POST",
            body: formData,
          });
          if (res.ok) {
            const data = await res.json();
            m.draft.coverFilename = data.recipe.coverFilename;
            this.render();
            this.showToast(true);
          }
        } catch {
          this.showToast(false);
        }
      };
      reCoverUpload?.addEventListener("change", () => handleEditorCoverUpload(reCoverUpload));
      reCoverUploadNew?.addEventListener("change", () => handleEditorCoverUpload(reCoverUploadNew));
      reRemoveCover?.addEventListener("click", async () => {
        const rid = m.draft.id;
        if (!rid) return;
        try {
          const res = await fetch(appUrl(`api/recipes/${encodeURIComponent(rid)}/cover`), {
            method: "DELETE",
          });
          if (res.ok) {
            m.draft.coverFilename = null;
            this.render();
            this.showToast(true);
          }
        } catch {
          this.showToast(false);
        }
      });

      document.getElementById("modal-recipe-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        this._syncRecipeDraftFromDom();
        const d = m.draft;
        if (!d.title.trim()) return;
        const payload = {
          id: d.id,
          title: d.title.trim(),
          description: d.description.trim(),
          servings: Math.max(1, Number(d.servings || 2)),
          prepMinutes: d.prepMinutes !== "" ? Number(d.prepMinutes) : null,
          cookMinutes: d.cookMinutes !== "" ? Number(d.cookMinutes) : null,
          ingredients: d.ingredients
            .filter((i) => i.name.trim())
            .map((i) => ({
              amount: i.amount !== "" && i.amount != null ? Number(i.amount) : null,
              unit: normalizeUnit(i.unit),
              name: i.name.trim(),
              comment: i.comment?.trim() || "",
            })),
          steps: d.steps.map((s) => s.trim()).filter(Boolean),
          tags: d.tags || [],
          coverFilename: d.coverFilename || null,
          isPublic: Boolean(d.isPublic),
        };
        this.state.modal = null;
        const saved = await this.store.saveRecipe(payload);
        this.state.selectedRecipeId = saved.id;
        this.state.recipeServings = saved.servings;
        this.showToast(true);
      });
    }

    if (m.type === "importRecipe") {
      document.getElementById("import-file")?.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const text = await file.text();
        m.raw = text;
        const ta = document.getElementById("import-json-text");
        if (ta) ta.value = text;
      });
      document.getElementById("modal-import-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const text = document.getElementById("import-json-text").value;
        try {
          m.error = false;
          const recipe = await this.store.importRecipeJson(text);
          this.state.modal = null;
          this.state.selectedRecipeId = recipe.id;
          this.state.recipeServings = recipe.servings;
          this.showToast(true);
        } catch {
          m.raw = text;
          m.error = true;
          this.render();
        }
      });
    }

    if (m.type === "itemEditor") {
      const nameEl = document.getElementById("ie-name");
      const unitEl = document.getElementById("ie-unit");
      nameEl?.addEventListener("input", () => {
        m.draft.name = nameEl.value;
      });
      unitEl?.addEventListener("input", () => {
        m.draft.defaultUnit = unitEl.value;
      });
      document.getElementById("ie-magic")?.addEventListener("click", () => {
        m.draft.name = nameEl?.value ?? m.draft.name;
        m.draft.categoryId = this.store.predictCategory(m.draft.name);
        this.render();
      });
      this.root.querySelectorAll("[data-ie-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          m.draft.name = nameEl?.value ?? m.draft.name;
          m.draft.defaultUnit = unitEl?.value ?? m.draft.defaultUnit;
          m.draft.categoryId = btn.dataset.ieCat;
          this.render();
        });
      });

      // Item alias management
      const ieAliasInput = document.getElementById("ie-alias-input");
      const ieAddAlias = document.getElementById("ie-add-alias");
      const handleAliasAdd = () => {
        const val = (ieAliasInput?.value || "").trim();
        if (!val || !m.draft.aliases) return;
        if (m.draft.aliases.includes(val)) return;
        m.draft.aliases.push(val);
        ieAliasInput.value = "";
        this.render();
      };
      ieAddAlias?.addEventListener("click", handleAliasAdd);
      ieAliasInput?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          handleAliasAdd();
        }
      });
      this.root.querySelectorAll("[data-ie-del-alias]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.ieDelAlias);
          m.draft.aliases.splice(idx, 1);
          this.render();
        });
      });

      document.getElementById("modal-item-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        m.draft.name = nameEl.value.trim();
        m.draft.defaultUnit = unitEl.value.trim();
        if (!m.draft.name) return;
        const draft = m.draft;
        this.state.modal = null;
        if (draft.id != null) {
          await this.store.updateItem(draft.id, draft);
        } else {
          await this.store.createItem(draft);
        }
        this.showToast(true);
      });
    }

    if (m.type === "categoryEditor") {
      this.root.querySelectorAll("[data-ce-icon]").forEach((btn) => {
        btn.addEventListener("click", () => {
          m.draft.icon = btn.dataset.ceIcon;
          this.render();
        });
      });
      this.root.querySelectorAll("[data-ce-color]").forEach((btn) => {
        btn.addEventListener("click", () => {
          m.draft.color = btn.dataset.ceColor;
          this.render();
        });
      });
      document.getElementById("modal-cat-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const draft = m.draft;
        this.state.modal = null;
        await this.store.saveCategory(draft);
        this.showToast(true);
      });
    }
  }
}

new App();
