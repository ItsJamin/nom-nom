// Client-side declarative rule evaluator & metric unit merging

function normalize(text) {
  return String(text || "").trim().replace(/\s+/g, " ").toLowerCase();
}

export class ClientCategorizer {
  constructor(ruleSets = []) {
    this.compiled = [];
    this.loadRuleSets(ruleSets);
  }

  loadRuleSets(ruleSets) {
    this.compiled = [];
    for (const rs of ruleSets || []) {
      for (const rule of rs.rules || []) {
        const patterns = (rule.patterns || []).map(normalize).filter(Boolean);
        const exclude = (rule.exclude || []).map(normalize).filter(Boolean);
        if (!patterns.length) continue;
        this.compiled.push({
          category: rule.category || "other",
          priority: Number(rule.priority ?? 50),
          type: rule.type || "contains",
          patterns,
          exclude,
        });
      }
    }
  }

  categorize(itemName, fallback = "other") {
    const norm = normalize(itemName);
    if (!norm) return fallback;
    const words = norm.split(/[\s\-/,()]+/).filter(Boolean);
    let bestPriority = -Infinity;
    let bestLen = -1;
    let bestCategory = fallback;

    for (const rule of this.compiled) {
      if (rule.exclude.some((ex) => norm.includes(ex))) continue;
      for (const pat of rule.patterns) {
        let matched = false;
        if (rule.type === "exact") {
          matched = norm === pat;
        } else if (rule.type === "word") {
          matched = words.includes(pat);
        } else if (rule.type === "prefix") {
          matched = norm.startsWith(pat) || words.some((w) => w.startsWith(pat));
        } else if (rule.type === "suffix") {
          matched = norm.endsWith(pat) || words.some((w) => w.endsWith(pat));
        } else {
          matched = norm.includes(pat);
        }
        if (matched) {
          if (
            rule.priority > bestPriority ||
            (rule.priority === bestPriority && pat.length > bestLen)
          ) {
            bestPriority = rule.priority;
            bestLen = pat.length;
            bestCategory = rule.category;
          }
        }
      }
    }
    return bestCategory;
  }
}

const MASS = { mg: 0.001, g: 1, kg: 1000 };
const VOL = { ml: 1, cl: 10, dl: 100, l: 1000 };

export function normalizeUnit(u) {
  const s = String(u || "").trim();
  return s === "×" || s === "x" || s === "X" ? "" : s;
}

export function mergeAmounts(amountA, unitA, amountB, unitB) {
  const ua = normalizeUnit(unitA);
  const ub = normalizeUnit(unitB);
  const uac = ua.toLowerCase();
  const ubc = ub.toLowerCase();

  if (uac === ubc) {
    if (amountA == null && amountB == null) {
      return { ok: true, amount: null, unit: ua || ub };
    }
    const total = Number(amountA || 0) + Number(amountB || 0);
    return { ok: true, amount: Math.round(total * 10000) / 10000, unit: ua || ub };
  }

  if (uac in MASS && ubc in MASS) {
    if (amountA == null || amountB == null) return { ok: false };
    const totalG = Number(amountA) * MASS[uac] + Number(amountB) * MASS[ubc];
    if (totalG >= 1000) {
      return { ok: true, amount: Math.round((totalG / 1000) * 1000) / 1000, unit: "kg" };
    }
    return { ok: true, amount: Math.round(totalG * 100) / 100, unit: "g" };
  }

  if (uac in VOL && ubc in VOL) {
    if (amountA == null || amountB == null) return { ok: false };
    const totalMl = Number(amountA) * VOL[uac] + Number(amountB) * VOL[ubc];
    if (totalMl >= 1000) {
      return { ok: true, amount: Math.round((totalMl / 1000) * 1000) / 1000, unit: "l" };
    }
    return { ok: true, amount: Math.round(totalMl * 100) / 100, unit: "ml" };
  }

  if (ua === "" && amountA == null) return { ok: true, amount: amountB, unit: ub };
  if (ub === "" && amountB == null) return { ok: true, amount: amountA, unit: ua };

  return { ok: false };
}

export function formatAmount(val) {
  if (val == null || val === "") return "";
  const num = Math.round(Number(val) * 100) / 100;
  if (Number.isNaN(num)) return "";
  return Number.isInteger(num) ? String(num) : String(num);
}
