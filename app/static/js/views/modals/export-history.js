// "exportHistory" modal: download usage history as JSON or CSV.
import { appUrl } from "../../base.js";
import { svgIcon } from "../../icons.js";

export function render() {
  return `
        <div class="modal-backdrop" data-close-modal="1">
          <div class="modal">
            <div class="modal-head">
              ${svgIcon("clock", "icon")}
              <button type="button" class="icon-btn" data-close-modal="1">${svgIcon("x", "icon-sm")}</button>
            </div>
            <div class="modal-body">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
                <a href="${appUrl("api/history/export?format=json")}" class="btn btn-soft" style="height:64px;text-decoration:none;" download>
                  ${svgIcon("code", "icon-lg")}
                </a>
                <a href="${appUrl("api/history/export?format=csv")}" class="btn btn-soft" style="height:64px;text-decoration:none;" download>
                  ${svgIcon("list", "icon-lg")}
                </a>
              </div>
            </div>
          </div>
        </div>
      `;
}

export function bind() {}
