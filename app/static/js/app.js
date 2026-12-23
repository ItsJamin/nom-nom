// App entry point: bootstraps the store, renders the shell, and delegates each
// view/modal to the modules under ./views/.
import { APP_BASE_PATH, appUrl } from "./base.js";
import { svgIcon } from "./icons.js";
import { SyncStore } from "./sync.js";
import { bindAuthEvents, renderAuth } from "./views/auth.js";
import {
  renderCurrentTab,
  renderMobileNav,
  renderTopbar,
} from "./views/chrome.js";
import { bindGroceryEvents } from "./views/grocery.js";
import { bindManagerEvents } from "./views/manager.js";
import { bindModalEvents, renderModal } from "./views/modals/index.js";
import { bindRecipeEvents } from "./views/recipes.js";

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register(appUrl("sw.js"), { scope: APP_BASE_PATH }).catch(() => {});
}

class App {
  constructor() {
    this.root = document.getElementById("app");
    this.store = new SyncStore(() => this.render());

    this.state = {
      tab: "grocery", // 'grocery' | 'recipes' | 'manager'
      authMode: "login", // 'login' | 'register'
      authError: false,

      // Grocery composer
      compName: "",
      compAmount: "",
      compUnit: "",
      compSelectedItemId: null,
      compCategoryOverride: null,
      checkedCollapsed: false,

      // Recipes
      recipeSearch: "",
      activeTags: [],
      selectedRecipeId: null,
      recipeServings: null,
      doneSteps: new Set(),
      armedDeleteRecipeId: null,
      newTagInput: "",

      // Manager
      managerSubTab: "items", // 'items' | 'categories'
      itemSearch: "",
      armedDeleteItemId: null,

      // Modals
      modal: null, // { type, ... }
      toast: null, // { ok: bool }
    };

    this._toastTimer = null;
    this.store.init();
  }

  showToast(ok = true) {
    clearTimeout(this._toastTimer);
    this.state.toast = { ok };
    this.renderToastOnly();
    this._toastTimer = setTimeout(() => {
      this.state.toast = null;
      this.renderToastOnly();
    }, 1400);
  }

  renderToastOnly() {
    const existing = document.querySelector(".toast");
    if (existing) existing.remove();
    if (this.state.toast) {
      const div = document.createElement("div");
      div.className = `toast ${this.state.toast.ok ? "" : "error"}`;
      div.innerHTML = svgIcon(this.state.toast.ok ? "check" : "alert", "icon");
      document.body.appendChild(div);
    }
  }

  // -------------------------------------------------------------------------
  // Main Render (preserves active input focus if re-rendered during typing)
  // -------------------------------------------------------------------------

  render() {
    const activeId = document.activeElement?.id || null;
    const selStart = document.activeElement?.selectionStart ?? null;
    const selEnd = document.activeElement?.selectionEnd ?? null;

    if (!this.store.user) {
      this.root.innerHTML = renderAuth(this);
      bindAuthEvents(this);
    } else {
      this.root.innerHTML = `
        ${renderTopbar(this)}
        <main class="main">
          ${renderCurrentTab(this)}
        </main>
        ${renderMobileNav(this)}
        ${renderModal(this)}
      `;
      this.bindAppEvents();
    }

    this.renderToastOnly();

    if (activeId) {
      const el = document.getElementById(activeId);
      if (el) {
        el.focus();
        if (selStart !== null && typeof el.setSelectionRange === "function") {
          try {
            el.setSelectionRange(selStart, selEnd);
          } catch {
            // ignore for non-text inputs
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Event Binding
  // -------------------------------------------------------------------------

  bindAppEvents() {
    // Tabs
    this.root.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.tab = btn.dataset.tab;
        this.state.selectedRecipeId = null;
        this.state.armedDeleteRecipeId = null;
        this.state.armedDeleteItemId = null;
        this.render();
      });
    });

    document.getElementById("btn-sync")?.addEventListener("click", () => this.store.syncNow());
    document.getElementById("btn-logout")?.addEventListener("click", () => this.store.logout());

    bindGroceryEvents(this);
    bindRecipeEvents(this);
    bindManagerEvents(this);
    bindModalEvents(this);
  }
}

new App();
