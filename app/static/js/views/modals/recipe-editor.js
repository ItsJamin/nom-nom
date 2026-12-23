// "recipeEditor" modal: create/edit recipe metadata, tags, cover, ingredients, steps.
import { appUrl } from "../../base.js";
import { normalizeUnit } from "../../categorizer.js";
import { svgIcon } from "../../icons.js";
import { esc } from "../../utils.js";
import { getAllTags } from "../recipes.js";

function syncRecipeDraftFromDom(app) {
  const d = app.state.modal?.draft;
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

export function render(app, m) {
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
                ${
                  (d.tags || []).length > 0
                    ? `
                <div class="recipe-editor-tags">
                  ${(d.tags || [])
                    .map(
                      (t, idx) => `
                    <span class="tag-chip tag-recipe tag-removeable">
                      ${esc(t)}
                      <button type="button" class="tag-remove-btn" data-re-del-tag="${idx}">${svgIcon("x", "icon-sm")}</button>
                    </span>
                  `
                    )
                    .join("")}
                </div>`
                    : ""
                }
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
                  ${getAllTags(app)
                    .map((t) => `<option value="${esc(t.tag)}">`)
                    .join("")}
                </datalist>
              </div>

              <div class="recipe-meta" style="margin-bottom:12px;">
                ${
                  d.coverFilename
                    ? `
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
                </div>`
                    : `
                <label class="cover-upload-zone" for="re-cover-upload-new">
                  ${svgIcon("camera", "icon-lg")}
                  <input type="file" accept="image/png,image/jpeg,image/webp" id="re-cover-upload-new" style="display:none;">
                </label>`
                }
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
                ${app.store.items.map((i) => `<option value="${esc(i.name)}">`).join("")}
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

export function bind(app, m) {
  const resizeArea = (el) => {
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };
  app.root.querySelectorAll(".auto-textarea").forEach((ta) => {
    resizeArea(ta);
    ta.addEventListener("input", () => resizeArea(ta));
  });

  app.root.querySelectorAll("[data-re-public]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncRecipeDraftFromDom(app);
      m.draft.isPublic = btn.dataset.rePublic === "1";
      app.render();
    });
  });

  document.getElementById("re-add-ing")?.addEventListener("click", () => {
    syncRecipeDraftFromDom(app);
    m.draft.ingredients.push({ amount: "", unit: "", name: "", comment: "" });
    app.render();
  });
  app.root.querySelectorAll("[data-re-del-ing]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncRecipeDraftFromDom(app);
      m.draft.ingredients.splice(Number(btn.dataset.reDelIng), 1);
      if (!m.draft.ingredients.length) {
        m.draft.ingredients.push({ amount: "", unit: "", name: "", comment: "" });
      }
      app.render();
    });
  });
  document.getElementById("re-add-step")?.addEventListener("click", () => {
    syncRecipeDraftFromDom(app);
    m.draft.steps.push("");
    app.render();
  });
  app.root.querySelectorAll("[data-re-step-up]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncRecipeDraftFromDom(app);
      const idx = Number(btn.dataset.reStepUp);
      if (idx > 0) {
        [m.draft.steps[idx - 1], m.draft.steps[idx]] = [m.draft.steps[idx], m.draft.steps[idx - 1]];
        app.render();
      }
    });
  });
  app.root.querySelectorAll("[data-re-step-down]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncRecipeDraftFromDom(app);
      const idx = Number(btn.dataset.reStepDown);
      if (idx < m.draft.steps.length - 1) {
        [m.draft.steps[idx], m.draft.steps[idx + 1]] = [m.draft.steps[idx + 1], m.draft.steps[idx]];
        app.render();
      }
    });
  });
  app.root.querySelectorAll("[data-re-del-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncRecipeDraftFromDom(app);
      m.draft.steps.splice(Number(btn.dataset.reDelStep), 1);
      if (!m.draft.steps.length) m.draft.steps.push("");
      app.render();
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
    app.render();
  };
  reAddTag?.addEventListener("click", handleEditorTagAdd);
  reTagInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleEditorTagAdd();
    }
  });

  app.root.querySelectorAll("[data-re-del-tag]").forEach((btn) => {
    btn.addEventListener("click", () => {
      syncRecipeDraftFromDom(app);
      const idx = Number(btn.dataset.reDelTag);
      m.draft.tags.splice(idx, 1);
      app.render();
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
        app.render();
        app.showToast(true);
      }
    } catch {
      app.showToast(false);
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
        app.render();
        app.showToast(true);
      }
    } catch {
      app.showToast(false);
    }
  });

  document.getElementById("modal-recipe-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    syncRecipeDraftFromDom(app);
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
    app.state.modal = null;
    const saved = await app.store.saveRecipe(payload);
    app.state.selectedRecipeId = saved.id;
    app.state.recipeServings = saved.servings;
    app.showToast(true);
  });
}
