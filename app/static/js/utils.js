// Shared frontend constants and small helpers.

export const QUICK_UNITS = ["", "g", "kg", "ml", "l"];

export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
