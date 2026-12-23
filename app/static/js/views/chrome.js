// Topbar, navigation tabs, and tab dispatcher.
import { appUrl } from "../base.js";
import { svgIcon } from "../icons.js";
import { esc } from "../utils.js";
import { renderGroceryTab } from "./grocery.js";
import { renderRecipesTab } from "./recipes.js";
import { renderManagerTab } from "./manager.js";

const TABS = [
  ["grocery", "cart"],
  ["recipes", "chef"],
  ["manager", "tags"],
];

export function renderNavButtons(app) {
  return TABS.map(
    ([id, icon]) => `
        <button type="button" class="nav-btn ${app.state.tab === id ? "active" : ""}" data-tab="${id}">
          ${svgIcon(icon, "icon")}
        </button>
      `
  ).join("");
}

export function renderTopbar(app) {
  const pending = app.store.outbox.length;
  const statusCls = !app.store.online ? "offline" : app.store.syncing ? "syncing" : "";
  const statusIcon = !app.store.online ? "wifiOff" : app.store.syncing ? "refresh" : "cloudCheck";
  return `
      <header class="topbar">
        <div class="topbar-inner">
          <div class="brand">
            <img class="brand-mark" src="${appUrl("static/icons/icon.svg")}" alt="NomNom">
            <span>NomNom</span>
          </div>
          <nav class="desktop-nav">
            ${renderNavButtons(app)}
          </nav>
          <div class="topbar-actions">
            <button type="button" id="btn-sync" class="status-pill ${statusCls}">
              <span class="status-dot"></span>
              ${svgIcon(statusIcon, "icon-sm")}
              ${pending > 0 ? `<span>${pending}</span>` : ""}
            </button>
            <div class="status-pill" title="${esc(app.store.user.username)}">
              ${svgIcon("user", "icon-sm")}
              <span>${esc(app.store.user.username)}</span>
            </div>
            <button type="button" id="btn-logout" class="icon-btn">
              ${svgIcon("logout", "icon-sm")}
            </button>
          </div>
        </div>
      </header>
    `;
}

export function renderMobileNav(app) {
  return `<nav class="mobile-nav">${renderNavButtons(app)}</nav>`;
}

export function renderCurrentTab(app) {
  if (app.state.tab === "recipes") return renderRecipesTab(app);
  if (app.state.tab === "manager") return renderManagerTab(app);
  return renderGroceryTab(app);
}
