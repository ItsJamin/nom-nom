// "categoryEditor" modal: create/edit a category's icon and color.
import {
  CATEGORY_COLOR_PALETTE,
  CATEGORY_PATHS,
  categoryBadge,
  svgIcon,
} from "../../icons.js";
import { esc } from "../../utils.js";

export function render(app, m) {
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

export function bind(app, m) {
  app.root.querySelectorAll("[data-ce-icon]").forEach((btn) => {
    btn.addEventListener("click", () => {
      m.draft.icon = btn.dataset.ceIcon;
      app.render();
    });
  });
  app.root.querySelectorAll("[data-ce-color]").forEach((btn) => {
    btn.addEventListener("click", () => {
      m.draft.color = btn.dataset.ceColor;
      app.render();
    });
  });
  document.getElementById("modal-cat-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const draft = m.draft;
    app.state.modal = null;
    await app.store.saveCategory(draft);
    app.showToast(true);
  });
}
