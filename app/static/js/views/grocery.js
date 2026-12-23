// Grocery tab: composer, suggestions, category grouping, and row rendering/events.
import { formatAmount } from "../categorizer.js";
import { categoryBadge, svgIcon } from "../icons.js";
import { QUICK_UNITS, esc } from "../utils.js";

function getComposerSuggestions(app, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const starts = [];
  const contains = [];
  for (const item of app.store.items) {
    const n = item.name.toLowerCase();
    // Also check aliases
    const aliases = (item.aliases || []).map((a) => a.toLowerCase());
    const matchesName = n.startsWith(q) || n.includes(q);
    const matchesAlias = aliases.some((a) => a.startsWith(q) || a.includes(q));
    if (matchesName || matchesAlias) {
      if (n.startsWith(q) || aliases.some((a) => a.startsWith(q))) {
        if (!starts.includes(item)) starts.push(item);
      } else if (!contains.includes(item)) {
        contains.push(item);
      }
    }
  }
  return [...starts, ...contains].slice(0, 8);
}

function getComposerCategory(app) {
  const catMap = app.store.getCategoryMap();
  if (app.state.compSelectedItemId != null) {
    const item = app.store.items.find((i) => i.id === app.state.compSelectedItemId);
    if (item) return catMap.get(item.categoryId) || catMap.get("other");
  }
  if (app.state.compCategoryOverride) {
    return catMap.get(app.state.compCategoryOverride) || catMap.get("other");
  }
  if (app.state.compName.trim()) {
    const pred = app.store.predictCategory(app.state.compName);
    return catMap.get(pred) || catMap.get("other");
  }
  return catMap.get("other");
}

function renderSuggestionsHtml(app) {
  if (app.state.compSelectedItemId != null || !app.state.compName.trim()) return "";
  const matches = getComposerSuggestions(app, app.state.compName);
  if (!matches.length) return "";
  const catMap = app.store.getCategoryMap();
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

function renderGroceryRow(app, entry) {
  const qty = formatAmount(entry.amount);
  const hasQty = qty !== "" || entry.unit !== "";
  const qtyLabel = [qty, entry.unit].filter(Boolean).join(" ");
  const recipeTag = entry.recipeName
    ? `
      <span class="recipe-source-tag">${svgIcon("chef", "icon-sm")} ${esc(entry.recipeName)}</span>
    `
    : "";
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

export function renderGroceryTab(app) {
  const catMap = app.store.getCategoryMap();
  const predCat = getComposerCategory(app);

  const unchecked = app.store.grocery.filter((g) => !g.checked);
  const checked = app.store.grocery.filter((g) => g.checked);

  // Group unchecked items by household's ordered categories
  const groups = new Map();
  for (const cat of app.store.categories) {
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
              ${sorted.map((e) => renderGroceryRow(app, e)).join("")}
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
              ${svgIcon(app.state.checkedCollapsed ? "chevronRight" : "chevronDown", "icon-sm")}
              ${svgIcon("check", "icon-sm")}
              <span>${checked.length}</span>
            </button>
            <button type="button" id="btn-clear-checked" class="icon-btn">
              ${svgIcon("clearList", "icon-sm")}
            </button>
          </div>
          ${
            app.state.checkedCollapsed
              ? ""
              : `<div class="card grocery-list">${checked.map((e) => renderGroceryRow(app, e)).join("")}</div>`
          }
        </section>
      `
    : "";

  return `
      <form id="composer-form" class="card composer" autocomplete="off">
        <div class="composer-row">
          <div class="input-wrap composer-name-wrap">
            ${svgIcon("search", "icon-sm")}
            <input id="comp-name" type="text" value="${esc(app.state.compName)}">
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
            <input id="comp-amount" type="number" step="any" min="0" value="${esc(app.state.compAmount)}">
          </div>
          <div class="unit-chips">
            ${QUICK_UNITS.map(
              (u) => `
              <button type="button" class="unit-chip ${app.state.compUnit === u ? "active" : ""}" data-comp-unit="${esc(u)}">
                ${u === "" ? "—" : esc(u)}
              </button>
            `
            ).join("")}
            <input id="comp-unit-custom" class="input-wrap unit-custom" type="text" maxlength="12" value="${QUICK_UNITS.includes(app.state.compUnit) ? "" : esc(app.state.compUnit)}" placeholder="…">
          </div>
        </div>
        <div id="suggestions-slot">${renderSuggestionsHtml(app)}</div>
      </form>

      ${
        unchecked.length === 0 && checked.length === 0
          ? `<div class="card empty-state">${svgIcon("cart", "icon-lg")}</div>`
          : `${activeGroupsHtml}${checkedHtml}`
      }
    `;
}

function bindSuggestionClicks(app) {
  app.root.querySelectorAll("[data-pick-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rawId = btn.dataset.pickItem;
      const item = app.store.items.find((i) => String(i.id) === rawId);
      if (!item) return;
      app.state.compSelectedItemId = item.id;
      app.state.compName = item.name;
      app.state.compCategoryOverride = null;
      if (!app.state.compUnit && item.defaultUnit) {
        app.state.compUnit = item.defaultUnit;
      }
      app.render();
      document.getElementById("comp-amount")?.focus();
    });
  });
}

export function bindGroceryEvents(app) {
  const compName = document.getElementById("comp-name");
  const compAmount = document.getElementById("comp-amount");
  const compUnitCustom = document.getElementById("comp-unit-custom");

  compName?.addEventListener("input", () => {
    app.state.compName = compName.value;
    app.state.compSelectedItemId = null;
    const slot = document.getElementById("suggestions-slot");
    if (slot) {
      slot.innerHTML = renderSuggestionsHtml(app);
      bindSuggestionClicks(app);
    }
    const catBtn = document.getElementById("btn-comp-cat");
    if (catBtn) {
      const pred = getComposerCategory(app);
      const col = pred?.color || "#8E8477";
      catBtn.style.background = `${col}18`;
      catBtn.style.borderColor = `${col}55`;
      catBtn.style.color = col;
      catBtn.innerHTML = svgIcon(pred?.icon || "box", "icon-sm");
    }
  });

  compAmount?.addEventListener("input", () => {
    app.state.compAmount = compAmount.value;
  });

  compUnitCustom?.addEventListener("input", () => {
    app.state.compUnit = compUnitCustom.value;
    app.root.querySelectorAll("[data-comp-unit]").forEach((b) => b.classList.remove("active"));
  });

  app.root.querySelectorAll("[data-comp-unit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.state.compUnit = btn.dataset.compUnit;
      app.render();
    });
  });

  document.getElementById("btn-comp-cat")?.addEventListener("click", () => {
    const cur = getComposerCategory(app);
    app.state.modal = { type: "pickCategory", selected: cur?.id || "other", target: "composer" };
    app.render();
  });

  bindSuggestionClicks(app);

  document.getElementById("composer-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = app.state.compName.trim();
    if (!name && app.state.compSelectedItemId == null) return;
    await app.store.addGroceryItem({
      itemId: app.state.compSelectedItemId,
      name,
      categoryId: app.state.compCategoryOverride,
      amount: app.state.compAmount,
      unit: app.state.compUnit,
    });
    app.state.compName = "";
    app.state.compAmount = "";
    app.state.compUnit = "";
    app.state.compSelectedItemId = null;
    app.state.compCategoryOverride = null;
    app.render();
    document.getElementById("comp-name")?.focus();
  });

  app.root.querySelectorAll("[data-toggle-entry]").forEach((el) => {
    el.addEventListener("click", () => app.store.toggleGroceryChecked(el.dataset.toggleEntry));
  });

  app.root.querySelectorAll("[data-edit-entry]").forEach((el) => {
    el.addEventListener("click", () => {
      const entry = app.store.grocery.find((g) => g.id === el.dataset.editEntry);
      if (!entry) return;
      app.state.modal = {
        type: "editGrocery",
        entryId: entry.id,
        unit: entry.unit || "",
      };
      app.render();
    });
  });

  document.getElementById("btn-toggle-checked")?.addEventListener("click", () => {
    app.state.checkedCollapsed = !app.state.checkedCollapsed;
    app.render();
  });

  document.getElementById("btn-clear-checked")?.addEventListener("click", () => {
    app.store.clearCheckedGrocery();
  });
}
