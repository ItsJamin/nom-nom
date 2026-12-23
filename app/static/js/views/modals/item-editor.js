// "itemEditor" modal: create/edit a catalog item (name, unit, aliases, category).
import { categoryBadge, svgIcon } from "../../icons.js";
import { esc } from "../../utils.js";

export function render(app, m) {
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
              ${
                (d.aliases || []).length > 0
                  ? `
              <div class="item-aliases-section">
                <div class="item-alias-tags">
                  ${(d.aliases || [])
                    .map(
                      (a, idx) => `
                    <span class="tag-chip tag-alias tag-removeable">
                      ${esc(a)}
                      <button type="button" class="tag-remove-btn" data-ie-del-alias="${idx}">${svgIcon("x", "icon-sm")}</button>
                    </span>
                  `
                    )
                    .join("")}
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
              </div>`
                  : `
              <div class="item-alias-input-row">
                <div class="input-wrap tag-input-wrap">
                  ${svgIcon("tags", "icon-sm")}
                  <input id="ie-alias-input" type="text" placeholder="">
                </div>
                <button type="button" id="ie-add-alias" class="icon-btn" style="width:34px;height:34px;">
                  ${svgIcon("plus", "icon-sm")}
                </button>
              </div>`
              }
              <div class="icon-grid">
                ${app.store.categories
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

export function bind(app, m) {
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
    m.draft.categoryId = app.store.predictCategory(m.draft.name);
    app.render();
  });
  app.root.querySelectorAll("[data-ie-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      m.draft.name = nameEl?.value ?? m.draft.name;
      m.draft.defaultUnit = unitEl?.value ?? m.draft.defaultUnit;
      m.draft.categoryId = btn.dataset.ieCat;
      app.render();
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
    app.render();
  };
  ieAddAlias?.addEventListener("click", handleAliasAdd);
  ieAliasInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAliasAdd();
    }
  });
  app.root.querySelectorAll("[data-ie-del-alias]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.ieDelAlias);
      m.draft.aliases.splice(idx, 1);
      app.render();
    });
  });

  document.getElementById("modal-item-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    m.draft.name = nameEl.value.trim();
    m.draft.defaultUnit = unitEl.value.trim();
    if (!m.draft.name) return;
    const draft = m.draft;
    app.state.modal = null;
    if (draft.id != null) {
      await app.store.updateItem(draft.id, draft);
    } else {
      await app.store.createItem(draft);
    }
    app.showToast(true);
  });
}
