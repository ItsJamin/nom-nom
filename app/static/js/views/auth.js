// Login/register view.
import { appUrl } from "../base.js";
import { svgIcon } from "../icons.js";

export function renderAuth(app) {
  const mode = app.state.authMode;
  return `
      <div class="auth-shell">
        <form id="auth-form" class="card auth-card">
          <div class="auth-logo">
            <img src="${appUrl("static/icons/icon.svg")}" alt="NomNom">
          </div>
          <div class="auth-mode-tabs">
            <button type="button" class="auth-mode-btn ${mode === "login" ? "active" : ""}" data-auth-mode="login">
              ${svgIcon("login", "icon")}
            </button>
            <button type="button" class="auth-mode-btn ${mode === "register" ? "active" : ""}" data-auth-mode="register">
              ${svgIcon("userPlus", "icon")}
            </button>
          </div>
          <div class="input-wrap">
            ${svgIcon("user", "icon")}
            <input id="auth-user" type="text" autocomplete="username" required minlength="2" maxlength="64">
          </div>
          <div class="input-wrap">
            ${svgIcon("key", "icon")}
            <input id="auth-pass" type="password" autocomplete="${mode === "register" ? "new-password" : "current-password"}" required minlength="4">
          </div>
          ${app.state.authError ? `<div class="auth-error">${svgIcon("alert", "icon")}</div>` : ""}
          <button type="submit" class="btn btn-green">
            ${svgIcon(mode === "register" ? "userPlus" : "login", "icon")}
            ${svgIcon("check", "icon")}
          </button>
        </form>
      </div>
    `;
}

export function bindAuthEvents(app) {
  app.root.querySelectorAll("[data-auth-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      app.state.authMode = btn.dataset.authMode;
      app.state.authError = false;
      app.render();
    });
  });

  const form = document.getElementById("auth-form");
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = document.getElementById("auth-user").value.trim();
    const password = document.getElementById("auth-pass").value;
    try {
      app.state.authError = false;
      await app.store.login(app.state.authMode, username, password);
    } catch {
      app.state.authError = true;
      app.render();
    }
  });
}
