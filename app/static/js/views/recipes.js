// Recipes tab: list, filters, detail view, servings scaling, and events.
import { appUrl } from "../base.js";
import { formatAmount } from "../categorizer.js";
import { categoryBadge, svgIcon } from "../icons.js";
import { esc } from "../utils.js";

export function isRecipeOwner(app, recipe) {
  if (!recipe) return false;
  if (recipe.userId != null && app.store.user?.id != null) {
    return recipe.userId === app.store.user.id;
  }
  return recipe.isOwner !== false;
}

export function getAllTags(app) {
  const tagCounts = new Map();
  for (const r of app.store.recipes) {
    for (const t of r.tags || []) {
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
  }
  return Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ tag, count }));
}

function getFilteredRecipes(app) {
  const q = app.state.recipeSearch.trim().toLowerCase();
  let filtered = app.store.recipes;
  if (app.state.activeTags.length > 0) {
    filtered = filtered.filter((r) =>
      app.state.activeTags.every((at) => (r.tags || []).includes(at))
    );
  }
  if (q) {
    filtered = filtered.filter((r) => r.title.toLowerCase().includes(q));
  }
  return filtered.sort((a, b) => a.title.localeCompare(b.title));
}

export function renderRecipesTab(app) {
  if (app.state.selectedRecipeId) {
    const recipe = app.store.recipes.find((r) => r.id === app.state.selectedRecipeId);
    if (recipe) return renderRecipeDetail(app, recipe);
    app.state.selectedRecipeId = null;
  }

  const filtered = getFilteredRecipes(app);
  const allTags = getAllTags(app);

  return `
      <div class="toolbar">
        <div class="input-wrap">
          ${svgIcon("search", "icon-sm")}
          <input id="recipe-search" type="search" value="${esc(app.state.recipeSearch)}">
        </div>
        <button type="button" id="btn-import-recipe" class="icon-btn">
          ${svgIcon("upload", "icon-sm")}
        </button>
        <button type="button" id="btn-export-recipes-all" class="icon-btn" title="Export all recipes">
          ${svgIcon("download", "icon-sm")}
        </button>
        <button type="button" id="btn-new-recipe" class="icon-btn primary">
          ${svgIcon("plus", "icon")}
        </button>
      </div>
      ${
        allTags.length > 0
          ? `<div class="tag-filter-bar">
              ${allTags
                .map((t) => {
                  const active = app.state.activeTags.includes(t.tag);
                  return `
                  <button type="button" class="tag-chip tag-filter ${active ? "active" : ""}" data-tag-filter="${esc(t.tag)}">
                    ${esc(t.tag)}
                    <span class="tag-chip-count">${t.count}</span>
                    ${active ? svgIcon("x", "icon-sm") : ""}
                  </button>
                `;
                })
                .join("")}
              ${app.state.activeTags.length > 0 ? `<button type="button" class="tag-chip tag-filter-clear" data-clear-tags>${svgIcon("x", "icon-sm")}</button>` : ""}
            </div>`
          : ""
      }
      ${
        filtered.length === 0
          ? `<div class="card empty-state">${svgIcon("chef", "icon-lg")}</div>`
          : `
          <div class="recipe-grid">
            ${filtered
              .map((r) => {
                const totalMin = (r.prepMinutes || 0) + (r.cookMinutes || 0);
                const coverUrl = r.coverFilename
                  ? appUrl(`api/covers/${encodeURIComponent(r.coverFilename)}`)
                  : null;
                const tagsHtml = (r.tags || [])
                  .slice(0, 2)
                  .map((t) => `<span class="tag-chip tag-recipe">${esc(t)}</span>`)
                  .join("");
                const sharedBadge = !isRecipeOwner(app, r)
                  ? `<span class="recipe-shared-badge">${svgIcon("users", "icon-sm")}</span>`
                  : "";
                return `
                  <button type="button" class="card recipe-card ${coverUrl ? "has-cover" : ""}" data-open-recipe="${esc(r.id)}">
                    ${coverUrl ? `<div class="recipe-card-cover" style="background-image: url('${coverUrl}')">${sharedBadge}</div>` : `<div class="recipe-card-cover recipe-card-cover-empty">${svgIcon("chef", "icon-lg")}${sharedBadge}</div>`}
                    <div class="recipe-card-content">
                      <div class="recipe-card-title">${esc(r.title)}</div>
                      <div class="recipe-card-tags">${tagsHtml}</div>
                      <div class="recipe-meta">
                        <span class="meta-badge">${svgIcon("utensils", "icon-sm")} ${r.servings || 2}</span>
                        ${totalMin > 0 ? `<span class="meta-badge">${svgIcon("clock", "icon-sm")} ${totalMin}′</span>` : ""}
                        <span class="meta-badge">${svgIcon("list", "icon-sm")} ${(r.ingredients || []).length}</span>
                      </div>
                    </div>
                  </button>
                `;
              })
              .join("")}
          </div>
        `
      }
    `;
}

function renderRecipeDetail(app, recipe) {
  const baseServings = Math.max(1, recipe.servings || 2);
  const activeServings = app.state.recipeServings ?? baseServings;
  const scale = activeServings / baseServings;
  const armed = app.state.armedDeleteRecipeId === recipe.id;
  const totalMin = (recipe.prepMinutes || 0) + (recipe.cookMinutes || 0);
  const coverUrl = recipe.coverFilename
    ? appUrl(`api/covers/${encodeURIComponent(recipe.coverFilename)}`)
    : null;
  const hasSteps = (recipe.steps || []).length > 0;
  const catMap = app.store.getCategoryMap();
  const isOwner = isRecipeOwner(app, recipe);

  const headerHtml = `
      <div class="detail-header">
        <button type="button" id="btn-recipe-back" class="icon-btn">
          ${svgIcon("arrowLeft", "icon")}
        </button>
        <div class="detail-actions">
          ${!isOwner ? `<span class="meta-badge recipe-shared-pill">${svgIcon("users", "icon-sm")}</span>` : ""}
          <a href="${appUrl(`api/recipes/${encodeURIComponent(recipe.id)}/export`)}" class="icon-btn" download>
            ${svgIcon("download", "icon-sm")}
          </a>
          ${
            isOwner
              ? `
                <button type="button" id="btn-recipe-edit" class="icon-btn">
                  ${svgIcon("edit", "icon-sm")}
                </button>
                <button type="button" id="btn-recipe-delete" class="icon-btn ${armed ? "danger-armed" : ""}">
                  ${svgIcon(armed ? "check" : "trash", "icon-sm")}
                </button>
              `
              : ""
          }
        </div>
      </div>
    `;

  const coverHtml = coverUrl
    ? `
      <div class="recipe-cover-hero" style="background-image: url('${coverUrl}')">
        <div class="recipe-cover-overlay"></div>
        <div class="recipe-cover-hero-content">
          <h1 class="cover-title">${esc(recipe.title)}</h1>
          ${recipe.description ? `<p class="cover-desc">${esc(recipe.description)}</p>` : ""}
        </div>
      </div>
    `
    : "";

  const titleDescHtml = coverUrl
    ? ""
    : `
      <h2 class="detail-title">${esc(recipe.title)}</h2>
      ${recipe.description ? `<p class="detail-desc">${esc(recipe.description)}</p>` : ""}
    `;

  const timeHtml = `
      <div class="recipe-meta" style="margin-bottom:14px;">
        ${recipe.prepMinutes ? `<span class="meta-badge">${svgIcon("clock", "icon-sm")} ${recipe.prepMinutes}′</span>` : ""}
        ${recipe.cookMinutes ? `<span class="meta-badge">${svgIcon("flame", "icon-sm")} ${recipe.cookMinutes}′</span>` : ""}
        ${!recipe.prepMinutes && !recipe.cookMinutes && totalMin ? `<span class="meta-badge">${svgIcon("clock", "icon-sm")} ${totalMin}′</span>` : ""}
      </div>
    `;

  const tagsHtml =
    (recipe.tags || []).length > 0
      ? `
      <div class="recipe-tags-detail">
        ${(recipe.tags || []).map((t) => `<span class="tag-chip tag-recipe">${esc(t)}</span>`).join("")}
      </div>
    `
      : "";

  const servingsHtml = `
      <div class="servings-bar">
        <div class="stepper">
          ${svgIcon("utensils", "icon-sm")}
          <button type="button" id="btn-serv-minus" class="icon-btn" style="width:34px;height:34px;">
            ${svgIcon("minus", "icon-sm")}
          </button>
          <span class="stepper-val">${activeServings}</span>
          <button type="button" id="btn-serv-plus" class="icon-btn" style="width:34px;height:34px;">
            ${svgIcon("plus", "icon-sm")}
          </button>
        </div>
        <button type="button" id="btn-recipe-to-cart" class="btn btn-orange">
          ${svgIcon("cartPlus", "icon")}
        </button>
      </div>
    `;

  const ingredientsHtml = `
      <div class="ing-list">
        ${(recipe.ingredients || [])
          .map((ing) => {
            const scaledAmt = ing.amount != null ? formatAmount(ing.amount * scale) : "";
            const qtyText = [scaledAmt, ing.unit].filter(Boolean).join(" ");
            const matched = app.store.items.find(
              (i) => i.name.toLowerCase() === ing.name.toLowerCase()
            );
            const cat = catMap.get(
              matched ? matched.categoryId : app.store.predictCategory(ing.name)
            );
            return `
              <div class="ing-item">
                ${categoryBadge(cat, true)}
                ${qtyText ? `<span class="qty-pill">${esc(qtyText)}</span>` : ""}
                <span>${esc(ing.name)}</span>
                ${ing.comment ? `<span class="ing-comment">${esc(ing.comment)}</span>` : ""}
              </div>
            `;
          })
          .join("")}
      </div>
    `;

  const stepsHtml =
    (recipe.steps || []).length > 0
      ? `
      <div class="step-list">
        ${recipe.steps
          .map((step, idx) => {
            const done = app.state.doneSteps.has(idx);
            return `
              <div class="step-item ${done ? "done" : ""}" data-toggle-step="${idx}">
                <span class="step-num">${done ? svgIcon("check", "icon-sm") : idx + 1}</span>
                <div>${esc(step)}</div>
              </div>
            `;
          })
          .join("")}
      </div>
    `
      : "";

  // Two-column layout for wide screens with steps
  if (hasSteps) {
    return `
        <div class="detail-layout two-col">
          <div class="detail-layout-left">
            ${headerHtml}
            ${coverHtml}
            <div class="card detail-card">
              ${titleDescHtml}
              ${timeHtml}
              ${tagsHtml}
              ${servingsHtml}
              ${ingredientsHtml}
            </div>
          </div>
          <div class="detail-layout-right">
            <div class="card detail-card">
              ${stepsHtml}
            </div>
          </div>
        </div>
      `;
  }

  // Single column layout (no steps)
  return `
      ${headerHtml}
      ${coverHtml}
      <div class="card detail-card">
        ${titleDescHtml}
        ${timeHtml}
        ${tagsHtml}
        ${servingsHtml}
        ${ingredientsHtml}
      </div>
      ${stepsHtml}
    `;
}

export function bindRecipeEvents(app) {
  const rSearch = document.getElementById("recipe-search");
  rSearch?.addEventListener("input", () => {
    app.state.recipeSearch = rSearch.value;
    app.render();
  });

  // Tag filter chips
  app.root.querySelectorAll("[data-tag-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.tagFilter;
      const idx = app.state.activeTags.indexOf(tag);
      if (idx >= 0) {
        app.state.activeTags.splice(idx, 1);
      } else {
        app.state.activeTags.push(tag);
      }
      app.render();
    });
  });

  // Clear all tag filters
  app.root.querySelectorAll("[data-clear-tags]").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.state.activeTags = [];
      app.render();
    });
  });

  document.getElementById("btn-new-recipe")?.addEventListener("click", () => {
    app.state.modal = {
      type: "recipeEditor",
      draft: {
        id: null,
        title: "",
        description: "",
        servings: 2,
        prepMinutes: "",
        cookMinutes: "",
        ingredients: [{ amount: "", unit: "", name: "", comment: "" }],
        steps: [""],
        tags: [],
        isPublic: true,
      },
    };
    app.render();
  });

  document.getElementById("btn-export-recipes-all")?.addEventListener("click", () => {
    const link = document.createElement("a");
    link.href = appUrl("api/recipes/export-all");
    link.download = "nomnom-recipes-all.json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  });

  app.root.querySelectorAll("[data-open-recipe]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const recipe = app.store.recipes.find((r) => r.id === btn.dataset.openRecipe);
      app.state.selectedRecipeId = btn.dataset.openRecipe;
      app.state.recipeServings = recipe ? recipe.servings || 2 : 2;
      app.state.doneSteps = new Set();
      app.state.armedDeleteRecipeId = null;
      app.render();
    });
  });

  document.getElementById("btn-recipe-back")?.addEventListener("click", () => {
    app.state.selectedRecipeId = null;
    app.state.armedDeleteRecipeId = null;
    app.render();
  });

  document.getElementById("btn-serv-minus")?.addEventListener("click", () => {
    app.state.recipeServings = Math.max(1, (app.state.recipeServings || 2) - 1);
    app.render();
  });

  document.getElementById("btn-serv-plus")?.addEventListener("click", () => {
    app.state.recipeServings = (app.state.recipeServings || 2) + 1;
    app.render();
  });

  document.getElementById("btn-recipe-edit")?.addEventListener("click", () => {
    const r = app.store.recipes.find((x) => x.id === app.state.selectedRecipeId);
    if (!r || !isRecipeOwner(app, r)) return;
    app.state.modal = {
      type: "recipeEditor",
      draft: {
        id: r.id,
        title: r.title,
        description: r.description || "",
        servings: r.servings || 2,
        prepMinutes: r.prepMinutes ?? "",
        cookMinutes: r.cookMinutes ?? "",
        ingredients: (r.ingredients || []).length
          ? r.ingredients.map((i) => ({ ...i }))
          : [{ amount: "", unit: "", name: "", comment: "" }],
        steps: (r.steps || []).length ? [...r.steps] : [""],
        tags: [...(r.tags || [])],
        coverFilename: r.coverFilename || null,
        isPublic: Boolean(r.isPublic),
      },
    };
    app.render();
  });

  document.getElementById("btn-recipe-delete")?.addEventListener("click", async () => {
    const rid = app.state.selectedRecipeId;
    const r = app.store.recipes.find((x) => x.id === rid);
    if (!rid || !r || !isRecipeOwner(app, r)) return;
    if (app.state.armedDeleteRecipeId !== rid) {
      app.state.armedDeleteRecipeId = rid;
      app.render();
      return;
    }
    app.state.armedDeleteRecipeId = null;
    app.state.selectedRecipeId = null;
    await app.store.deleteRecipe(rid);
    app.showToast(true);
  });

  document.getElementById("btn-recipe-to-cart")?.addEventListener("click", () => {
    const r = app.store.recipes.find((x) => x.id === app.state.selectedRecipeId);
    if (!r) return;
    const base = Math.max(1, r.servings || 2);
    const scale = (app.state.recipeServings ?? base) / base;
    const items = (r.ingredients || []).map((ing) => {
      const matched = app.store.items.find(
        (i) => i.name.toLowerCase() === ing.name.toLowerCase()
      );
      return {
        itemId: matched ? matched.id : null,
        name: ing.name,
        amount: ing.amount != null ? Math.round(ing.amount * scale * 100) / 100 : null,
        unit: ing.unit || "",
        categoryId: matched ? matched.categoryId : app.store.predictCategory(ing.name),
        selected: true,
      };
    });
    app.state.modal = { type: "recipeToCart", recipeId: r.id, recipeTitle: r.title, items };
    app.render();
  });

  app.root.querySelectorAll("[data-toggle-step]").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = Number(el.dataset.toggleStep);
      if (app.state.doneSteps.has(idx)) app.state.doneSteps.delete(idx);
      else app.state.doneSteps.add(idx);
      app.render();
    });
  });
}
