// "pickCategory" modal: category selection for the grocery composer.
import { categoryBadge, svgIcon } from "../../icons.js";
import { esc } from "../../utils.js";

export function render(app, m) {
  return `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal">
            <div class="modal-head">
              ${svgIcon("layers", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <div class="icon-grid">
                ${app.store.categories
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

export function bind(app, m) {
  app.root.querySelectorAll("[data-modal-pick-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.state.compCategoryOverride = btn.dataset.modalPickCat;
      app.state.modal = null;
      app.render();
    });
  });
}
