// "recipeToCart" modal: choose recipe ingredients to add to the grocery list.
import { formatAmount } from "../../categorizer.js";
import { categoryBadge, svgIcon } from "../../icons.js";
import { esc } from "../../utils.js";

export function render(app, m) {
  const catMap = app.store.getCategoryMap();
  const recipeName = m.recipeTitle || "";
  return `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal">
            <div class="modal-head">
              ${svgIcon("cartPlus", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              ${
                recipeName
                  ? `
              <label class="recipe-purpose-check" style="display:flex;align-items:center;gap:8px;padding:8px 0;">
                <input type="checkbox" id="rtc-recipe-purpose" checked style="width:18px;height:18px;accent-color:var(--green);">
                ${svgIcon("chef", "icon-sm")}
                <span style="font-size:0.85rem;color:var(--text-muted);"><strong>${esc(recipeName)}</strong></span>
              </label>`
                  : ""
              }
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

export function bind(app, m) {
  const purposeCheckbox = document.getElementById("rtc-recipe-purpose");
  const updateSourceTagVisibility = () => {
    const show = purposeCheckbox ? purposeCheckbox.checked : false;
    app.root.querySelectorAll(".rtc-source-tag").forEach((tag) => {
      tag.style.display = show ? "inline-flex" : "none";
    });
  };
  if (purposeCheckbox) {
    purposeCheckbox.addEventListener("change", updateSourceTagVisibility);
    updateSourceTagVisibility();
  }
  app.root.querySelectorAll("[data-rtc-check]").forEach((cb) => {
    cb.addEventListener("change", () => {
      m.items[Number(cb.dataset.rtcCheck)].selected = cb.checked;
    });
  });
  document.getElementById("btn-rtc-confirm")?.addEventListener("click", async () => {
    const chosen = m.items.filter((i) => i.selected && i.name.trim());
    const recipeId = m.recipeId || null;
    const purposeCheckbox = document.getElementById("rtc-recipe-purpose");
    const withRecipeName = purposeCheckbox ? purposeCheckbox.checked : false;
    app.state.modal = null;
    await app.store.addGroceryBatch(chosen, {
      source: "recipe",
      recipeId,
      recipeName: withRecipeName ? m.recipeTitle : null,
    });
    app.showToast(true);
  });
}
