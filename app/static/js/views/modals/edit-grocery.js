// "editGrocery" modal: amount/unit editing for an existing grocery entry.
import { svgIcon } from "../../icons.js";
import { QUICK_UNITS, esc } from "../../utils.js";

export function render(app, m) {
  const entry = app.store.grocery.find((g) => g.id === m.entryId);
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

export function bind(app, m) {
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
  app.root.querySelectorAll("[data-mg-unit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      m.unit = btn.dataset.mgUnit;
      app.render();
    });
  });
  unitCustom?.addEventListener("input", () => {
    m.unit = unitCustom.value;
  });
  document.getElementById("mg-delete")?.addEventListener("click", async () => {
    const id = m.entryId;
    app.state.modal = null;
    await app.store.deleteGroceryEntry(id);
  });
  document.getElementById("modal-grocery-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = m.entryId;
    const amt = amtInput.value;
    const unit = m.unit;
    app.state.modal = null;
    await app.store.updateGroceryEntry(id, amt, unit);
  });
}
