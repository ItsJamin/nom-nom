"""Schema.org Recipe JSON-LD normalization, ingredient parsing, and formatting."""

import json
import re
from typing import Any


UNICODE_FRACTIONS = {
    "½": 0.5,
    "⅓": 1 / 3,
    "⅔": 2 / 3,
    "¼": 0.25,
    "¾": 0.75,
    "⅕": 0.2,
    "⅖": 0.4,
    "⅗": 0.6,
    "⅘": 0.8,
    "⅙": 1 / 6,
    "⅚": 5 / 6,
    "⅛": 0.125,
    "⅜": 0.375,
    "⅝": 0.625,
    "⅞": 0.875,
}

KNOWN_UNITS = {
    "g": "g",
    "gr": "g",
    "gramm": "g",
    "gram": "g",
    "grams": "g",
    "kg": "kg",
    "kilo": "kg",
    "kilogramm": "kg",
    "mg": "mg",
    "ml": "ml",
    "cl": "cl",
    "dl": "dl",
    "l": "l",
    "liter": "l",
    "liters": "l",
    "el": "EL",
    "esslöffel": "EL",
    "tl": "TL",
    "teelöffel": "TL",
    "tbsp": "tbsp",
    "tsp": "tsp",
    "cup": "cup",
    "cups": "cups",
    "tasse": "Tasse",
    "tassen": "Tassen",
    "prise": "Prise",
    "prisen": "Prisen",
    "stück": "Stk",
    "stk": "Stk",
    "stk.": "Stk",
    "pcs": "pcs",
    "bund": "Bund",
    "bündel": "Bund",
    "bündeln": "Bund",
    "pck": "Pck",
    "pck.": "Pck",
    "packung": "Pck",
    "packungen": "Pck",
    "pkg": "Pck",
    "dose": "Dose",
    "dosen": "Dosen",
    "glas": "Glas",
    "gläser": "Gläser",
    "becher": "Becher",
    "knolle": "Knolle",
    "knollen": "Knolle",
    "zehe": "Zehe",
    "zehen": "Zehen",
    "scheibe": "Scheibe",
    "scheiben": "Scheiben",
    "zweig": "Zweig",
    "zweige": "Zweige",
    "stängel": "Stängel",
    "oz": "oz",
    "lb": "lb",
    "lbs": "lb",
}


def _parse_number(token: str) -> float | None:
    token = token.strip()
    if not token:
        return None
    if token in UNICODE_FRACTIONS:
        return UNICODE_FRACTIONS[token]
    for sym, val in UNICODE_FRACTIONS.items():
        if token.endswith(sym) and len(token) > 1:
            prefix = token[:-1].replace(",", ".")
            try:
                return float(prefix) + val
            except ValueError:
                return None
    if "/" in token:
        parts = token.split("/", 1)
        try:
            num = float(parts[0].replace(",", "."))
            den = float(parts[1].replace(",", "."))
            if den != 0:
                return num / den
        except ValueError:
            return None
    try:
        return float(token.replace(",", "."))
    except ValueError:
        return None


def _extract_comment(text: str) -> tuple[str, str]:
    """Extract the last parenthetical phrase from text.

    Returns (comment, clean_text) where comment is the content inside the
    last pair of parentheses, or ('', text) if no parentheses are found.
    """
    m = re.match(r"^(.*)\s*\((.+)\)\s*$", text)
    if m:
        return m.group(2).strip(), m.group(1).strip()
    return "", text


def parse_ingredient_line(line: str) -> dict[str, Any]:
    """Parse an ingredient string like '250 g Mehl' or '1/2 TL Zimt' into structured parts."""
    raw = " ".join(line.strip().split())
    if not raw:
        return {"amount": None, "unit": "", "name": "", "comment": ""}

    # Match leading amount: e.g. "1 1/2", "1/2", "2-3", "250", "1,5", "½"
    m = re.match(
        r"^(\d+\s+\d+/\d+|\d+[.,]\d+|\d+/\d+|\d+\s*[-–]\s*\d+|\d+\s*[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]?|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])\s*(.*)$",
        raw,
    )
    if not m:
        comment, clean_name = _extract_comment(raw)
        return {"amount": None, "unit": "", "name": clean_name, "comment": comment}

    num_str = m.group(1).strip()
    rest = m.group(2).strip()

    # Handle mixed number like "1 1/2"
    amount: float | None = None
    if " " in num_str and "/" in num_str:
        first, frac = num_str.split(None, 1)
        a1 = _parse_number(first)
        a2 = _parse_number(frac)
        if a1 is not None and a2 is not None:
            amount = a1 + a2
    elif "-" in num_str or "–" in num_str:
        parts = re.split(r"[-–]", num_str, maxsplit=1)
        amount = _parse_number(parts[0])
    else:
        amount = _parse_number(num_str)

    if amount is None:
        return {"amount": None, "unit": "", "name": raw}

    # Check if next token is a known unit
    if not rest:
        comment, clean_name = _extract_comment(raw)
        return {"amount": None, "unit": "", "name": clean_name, "comment": comment}

    tokens = rest.split(None, 1)
    first_word = tokens[0].rstrip(",;:")
    canonical = KNOWN_UNITS.get(first_word.casefold())
    if canonical and len(tokens) > 1:
        name = tokens[1].strip()
        comment, clean_name = _extract_comment(name)
        return {
            "amount": round(amount, 4),
            "unit": canonical,
            "name": clean_name,
            "comment": comment,
        }

    name = rest
    comment, clean_name = _extract_comment(name)
    return {
        "amount": round(amount, 4),
        "unit": "",
        "name": clean_name,
        "comment": comment,
    }


def format_amount(amount: float | int | None) -> str:
    """Format numeric amount concisely without trailing .0."""
    if amount is None:
        return ""
    rounded = round(float(amount), 2)
    if rounded.is_integer():
        return str(int(rounded))
    return f"{rounded:g}"


def format_ingredient_line(amount: float | None, unit: str, name: str, comment: str = "") -> str:
    """Build a Schema.org recipeIngredient string from structured parts."""
    clean_name = " ".join(name.strip().split())
    clean_unit = unit.strip()
    if clean_unit in ("×", "x"):
        clean_unit = ""
    parts = []
    if amount is not None:
        parts.append(format_amount(amount))
    if clean_unit:
        parts.append(clean_unit)
    if clean_name:
        parts.append(clean_name)
    result = " ".join(parts)
    if comment:
        result += f" ({comment})"
    return result


def minutes_to_iso_duration(minutes: int | float | None) -> str:
    """Convert integer minutes to ISO-8601 duration (e.g. PT25M)."""
    if minutes is None:
        return ""
    mins = max(0, int(round(float(minutes))))
    if mins == 0:
        return ""
    hours, rem = divmod(mins, 60)
    if hours and rem:
        return f"PT{hours}H{rem}M"
    if hours:
        return f"PT{hours}H"
    return f"PT{rem}M"


def iso_duration_to_minutes(duration: Any) -> int | None:
    """Parse an ISO-8601 duration string like PT1H30M into total minutes."""
    if duration is None:
        return None
    if isinstance(duration, (int, float)):
        return int(duration)
    s = str(duration).strip().upper()
    if not s:
        return None
    if s.isdigit():
        return int(s)
    m = re.match(r"^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$", s)
    if not m:
        return None
    days = int(m.group(1) or 0)
    hours = int(m.group(2) or 0)
    mins = int(m.group(3) or 0)
    total = days * 1440 + hours * 60 + mins
    return total if total > 0 else None


def _extract_recipe_object(payload: Any) -> dict[str, Any]:
    """Extract a Recipe object from raw JSON, JSON-LD @graph, or list wrapper."""
    if isinstance(payload, str):
        payload = json.loads(payload)
    if isinstance(payload, list):
        for item in payload:
            if isinstance(item, dict):
                return _extract_recipe_object(item)
        return {}
    if not isinstance(payload, dict):
        return {}
    if "@graph" in payload and isinstance(payload["@graph"], list):
        for node in payload["@graph"]:
            if isinstance(node, dict):
                node_type = node.get("@type")
                if node_type == "Recipe" or (isinstance(node_type, list) and "Recipe" in node_type):
                    return node
    return payload


def _parse_yield(val: Any) -> int:
    if isinstance(val, list) and val:
        val = val[0]
    if isinstance(val, (int, float)) and val > 0:
        return int(round(val))
    if isinstance(val, str):
        m = re.search(r"\d+", val)
        if m:
            num = int(m.group(0))
            if num > 0:
                return num
    return 2


def _normalize_instructions(raw_instructions: Any) -> list[dict[str, str]]:
    steps: list[dict[str, str]] = []
    if not raw_instructions:
        return steps
    if isinstance(raw_instructions, str):
        for line in raw_instructions.splitlines():
            text = line.strip()
            if text:
                steps.append({"@type": "HowToStep", "text": text})
        return steps
    if isinstance(raw_instructions, list):
        for item in raw_instructions:
            if isinstance(item, str):
                text = item.strip()
                if text:
                    steps.append({"@type": "HowToStep", "text": text})
            elif isinstance(item, dict):
                item_type = item.get("@type", "")
                if item_type == "HowToSection" and isinstance(item.get("itemListElement"), list):
                    steps.extend(_normalize_instructions(item["itemListElement"]))
                else:
                    text = str(item.get("text") or item.get("name") or "").strip()
                    if text:
                        steps.append({"@type": "HowToStep", "text": text})
    return steps


def normalize_recipe_jsonld(payload: Any) -> dict[str, Any]:
    """Normalize either Schema.org Recipe JSON-LD or editor JSON into canonical JSON-LD."""
    raw = _extract_recipe_object(payload)
    title = str(raw.get("name") or raw.get("title") or "").strip()
    description = str(raw.get("description") or "").strip()

    # Servings / recipeYield
    if "servings" in raw and raw["servings"] is not None:
        servings = _parse_yield(raw["servings"])
    else:
        servings = _parse_yield(raw.get("recipeYield"))

    # Times
    if "prepMinutes" in raw:
        prep_time = minutes_to_iso_duration(raw.get("prepMinutes"))
    else:
        prep_time = minutes_to_iso_duration(iso_duration_to_minutes(raw.get("prepTime")))

    if "cookMinutes" in raw:
        cook_time = minutes_to_iso_duration(raw.get("cookMinutes"))
    else:
        cook_time = minutes_to_iso_duration(iso_duration_to_minutes(raw.get("cookTime")))

    # Ingredients: prefer structured array if provided from editor, else Schema.org recipeIngredient
    recipe_ingredients: list[str] = []
    if isinstance(raw.get("ingredients"), list):
        for ing in raw["ingredients"]:
            if isinstance(ing, str):
                s = ing.strip()
                if s:
                    recipe_ingredients.append(s)
            elif isinstance(ing, dict):
                name = str(ing.get("name") or "").strip()
                if not name:
                    continue
                amt = ing.get("amount")
                if amt is not None and amt != "":
                    try:
                        amt = float(amt)
                    except (ValueError, TypeError):
                        amt = None
                else:
                    amt = None
                unit = str(ing.get("unit") or "").strip()
                comment = str(ing.get("comment") or "").strip()
                recipe_ingredients.append(format_ingredient_line(amt, unit, name, comment))
    elif isinstance(raw.get("recipeIngredient"), list):
        for ing in raw["recipeIngredient"]:
            s = " ".join(str(ing).strip().split())
            if s:
                recipe_ingredients.append(s)

    # Instructions
    if "steps" in raw and isinstance(raw["steps"], list):
        instructions = _normalize_instructions(raw["steps"])
    else:
        instructions = _normalize_instructions(raw.get("recipeInstructions"))

    doc: dict[str, Any] = {
        "@context": "https://schema.org",
        "@type": "Recipe",
        "name": title,
        "recipeYield": str(servings),
        "recipeIngredient": recipe_ingredients,
        "recipeInstructions": instructions,
    }
    if description:
        doc["description"] = description
    if prep_time:
        doc["prepTime"] = prep_time
    if cook_time:
        doc["cookTime"] = cook_time

    return doc


def recipe_row_to_api(row: Any, current_user_id: int | None = None) -> dict[str, Any]:
    """Convert a SQLite recipe row into an API dictionary with both JSON-LD and parsed view fields."""
    doc = json.loads(row["data"])
    parsed_ingredients = [parse_ingredient_line(line) for line in doc.get("recipeIngredient", [])]
    steps = [step.get("text", "") for step in doc.get("recipeInstructions", []) if isinstance(step, dict)]
    raw_tags = ""
    if "tags" in row.keys():
        raw_tags = str(row["tags"] or "").strip()
    tags = [t.strip() for t in raw_tags.split(",") if t.strip()] if raw_tags else []
    cover_filename = None
    if "cover_filename" in row.keys():
        cover_filename = row["cover_filename"]
    user_id = row["user_id"] if "user_id" in row.keys() else None
    is_public = bool(row["is_public"]) if "is_public" in row.keys() else False
    is_owner = (user_id == current_user_id) if (current_user_id is not None and user_id is not None) else True
    return {
        "id": row["id"],
        "userId": user_id,
        "isOwner": is_owner,
        "isPublic": is_public,
        "title": row["title"],
        "description": doc.get("description", ""),
        "servings": _parse_yield(doc.get("recipeYield")),
        "prepMinutes": iso_duration_to_minutes(doc.get("prepTime")),
        "cookMinutes": iso_duration_to_minutes(doc.get("cookTime")),
        "ingredients": parsed_ingredients,
        "steps": steps,
        "tags": tags,
        "coverFilename": cover_filename,
        "jsonld": doc,
        "updatedAt": row["updated_at"],
        "deleted": bool(row["deleted"]),
    }
