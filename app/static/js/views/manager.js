// Manager tab: item catalog and category management.
import { CATEGORY_COLOR_PALETTE, categoryBadge, svgIcon } from "../icons.js";
import { esc } from "../utils.js";

function renderItemsManager(app) {
  const q = app.state.itemSearch.trim().toLowerCase();
  const catMap = app.store.getCategoryMap();
  const filtered = app.store.items
    .filter((i) => !q || i.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));

  return `
      <div class="toolbar">
        <div class="input-wrap">
          ${svgIcon("search", "icon-sm")}
          <input id="item-search" type="search" value="${esc(app.state.itemSearch)}">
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
                const armed = app.state.armedDeleteItemId === item.id;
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

function renderCategoriesManager(app) {
  const cats = app.store.categories;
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

export function renderManagerTab(app) {
  const sub = app.state.managerSubTab;
  return `
      <div class="manager-tabs">
        <button type="button" class="auth-mode-btn ${sub === "items" ? "active" : ""}" data-manager-sub="items">
          ${svgIcon("tag", "icon")}
        </button>
        <button type="button" class="auth-mode-btn ${sub === "categories" ? "active" : ""}" data-manager-sub="categories">
          ${svgIcon("layers", "icon")}
        </button>
      </div>
      ${sub === "items" ? renderItemsManager(app) : renderCategoriesManager(app)}
    `;
}

export function bindManagerEvents(app) {
  app.root.querySelectorAll("[data-manager-sub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.state.managerSubTab = btn.dataset.managerSub;
      app.state.armedDeleteItemId = null;
      app.render();
    });
  });

  const iSearch = document.getElementById("item-search");
  iSearch?.addEventListener("input", () => {
    app.state.itemSearch = iSearch.value;
    app.render();
  });

  document.getElementById("btn-export-history")?.addEventListener("click", () => {
    app.state.modal = { type: "exportHistory" };
    app.render();
  });

  document.getElementById("btn-new-item")?.addEventListener("click", () => {
    app.state.modal = {
      type: "itemEditor",
      draft: { id: null, name: "", categoryId: "other", defaultUnit: "" },
    };
    app.render();
  });

  app.root.querySelectorAll("[data-edit-item]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = app.store.items.find((i) => String(i.id) === btn.dataset.editItem);
      if (!item) return;
      app.state.modal = {
        type: "itemEditor",
        draft: { ...item },
      };
      app.render();
    });
  });

  app.root.querySelectorAll("[data-delete-item]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const raw = btn.dataset.deleteItem;
      const item = app.store.items.find((i) => String(i.id) === raw);
      if (!item) return;
      if (app.state.armedDeleteItemId !== item.id) {
        app.state.armedDeleteItemId = item.id;
        app.render();
        return;
      }
      app.state.armedDeleteItemId = null;
      await app.store.deleteItem(item.id);
      app.showToast(true);
    });
  });

  app.root.querySelectorAll("[data-cat-up]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.catUp);
      if (idx <= 0) return;
      const ids = app.store.categories.map((c) => c.id);
      [ids[idx - 1], ids[idx]] = [ids[idx], ids[idx - 1]];
      app.store.reorderCategories(ids);
    });
  });

  app.root.querySelectorAll("[data-cat-down]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.catDown);
      const ids = app.store.categories.map((c) => c.id);
      if (idx >= ids.length - 1) return;
      [ids[idx], ids[idx + 1]] = [ids[idx + 1], ids[idx]];
      app.store.reorderCategories(ids);
    });
  });

  document.getElementById("btn-new-cat")?.addEventListener("click", () => {
    app.state.modal = {
      type: "categoryEditor",
      draft: { id: null, icon: "box", color: CATEGORY_COLOR_PALETTE[0] },
    };
    app.render();
  });

  app.root.querySelectorAll("[data-edit-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cat = app.store.categories.find((c) => c.id === btn.dataset.editCat);
      if (!cat) return;
      app.state.modal = {
        type: "categoryEditor",
        draft: { id: cat.id, icon: cat.icon, color: cat.color },
      };
      app.render();
    });
  });
}
