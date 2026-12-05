"""Rule-based, extensible item category recognizer.

Loads declarative JSON rule files (e.g. German, English, or user-supplied
rule files via NOMNOM_RULES_DIR) and classifies grocery item names into
supermarket categories deterministically.
"""

import json
import os
import re
from typing import Any

BUILTIN_RULES_DIR = os.path.join(os.path.dirname(__file__), "rules")


def _normalize(text: str) -> str:
    return " ".join(text.strip().split()).casefold()


def _load_rule_files(extra_dir: str | None = None) -> list[dict[str, Any]]:
    """Load all *.json rule files from built-in and optional custom directories."""
    directories = [BUILTIN_RULES_DIR]
    if extra_dir and os.path.isdir(extra_dir):
        directories.append(extra_dir)

    rule_sets: list[dict[str, Any]] = []
    for directory in directories:
        for filename in sorted(os.listdir(directory)):
            if not filename.endswith(".json"):
                continue
            path = os.path.join(directory, filename)
            if not os.path.isfile(path):
                continue
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict) and isinstance(data.get("rules"), list):
                rule_sets.append(data)
    return rule_sets


class Categorizer:
    """Evaluates declarative categorization rules against item names."""

    def __init__(self, extra_rules_dir: str | None = None):
        self.rule_sets = _load_rule_files(extra_rules_dir)
        self.compiled_rules: list[dict[str, Any]] = []
        for rs in self.rule_sets:
            lang = rs.get("language", "unknown")
            for rule in rs.get("rules", []):
                category = rule.get("category", "other")
                priority = int(rule.get("priority", 50))
                match_type = rule.get("type", "contains")
                patterns = [_normalize(p) for p in rule.get("patterns", []) if p and p.strip()]
                excludes = [_normalize(e) for e in rule.get("exclude", []) if e and e.strip()]
                if patterns:
                    self.compiled_rules.append(
                        {
                            "language": lang,
                            "category": category,
                            "priority": priority,
                            "type": match_type,
                            "patterns": patterns,
                            "exclude": excludes,
                        }
                    )

    def export_rules_payload(self) -> dict[str, Any]:
        """Return raw rules payload so the offline frontend uses identical rules."""
        return {"ruleSets": self.rule_sets}

    def categorize(self, item_name: str, fallback: str = "other") -> str:
        """Return the highest-scoring category ID for an item name."""
        norm = _normalize(item_name)
        if not norm:
            return fallback

        words = [w for w in re.split(r"[\s\-/,()]+", norm) if w]
        best_score: tuple[int, int] | None = None
        best_category = fallback

        for rule in self.compiled_rules:
            if any(ex in norm for ex in rule["exclude"]):
                continue

            match_type = rule["type"]
            priority = rule["priority"]

            for pat in rule["patterns"]:
                matched = False
                if match_type == "exact":
                    matched = norm == pat
                elif match_type == "word":
                    matched = pat in words
                elif match_type == "prefix":
                    matched = norm.startswith(pat) or any(w.startswith(pat) for w in words)
                elif match_type == "suffix":
                    matched = norm.endswith(pat) or any(w.endswith(pat) for w in words)
                elif match_type == "contains":
                    matched = pat in norm

                if matched:
                    score = (priority, len(pat))
                    if best_score is None or score > best_score:
                        best_score = score
                        best_category = rule["category"]

        return best_category
