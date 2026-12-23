// Modal registry: maps modal type to its render/bind module.
import * as pickCategory from "./pick-category.js";
import * as editGrocery from "./edit-grocery.js";
import * as recipeToCart from "./recipe-to-cart.js";
import * as recipeEditor from "./recipe-editor.js";
import * as importRecipe from "./import-recipe.js";
import * as itemEditor from "./item-editor.js";
import * as exportHistory from "./export-history.js";
import * as categoryEditor from "./category-editor.js";

const MODALS = {
  pickCategory,
  editGrocery,
  recipeToCart,
  recipeEditor,
  importRecipe,
  itemEditor,
  exportHistory,
  categoryEditor,
};

export function renderModal(app) {
  const m = app.state.modal;
  if (!m) return "";
  return MODALS[m.type]?.render(app, m) ?? "";
}

export function bindModalEvents(app) {
  const m = app.state.modal;
  if (!m) return;

  app.root.querySelectorAll("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target === el || el.tagName === "BUTTON") {
        app.state.modal = null;
        app.render();
      }
    });
  });

  MODALS[m.type]?.bind(app, m);
}
