// "importRecipe" modal: paste or upload Schema.org Recipe JSON-LD.
import { svgIcon } from "../../icons.js";
import { esc } from "../../utils.js";

export function render(app, m) {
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

export function bind(app, m) {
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
      const recipe = await app.store.importRecipeJson(text);
      app.state.modal = null;
      app.state.selectedRecipeId = recipe.id;
      app.state.recipeServings = recipe.servings;
      app.showToast(true);
    } catch {
      m.raw = text;
      m.error = true;
      app.render();
    }
  });
}
