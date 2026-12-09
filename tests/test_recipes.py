from app.recipes import (
    format_ingredient_line,
    iso_duration_to_minutes,
    normalize_recipe_jsonld,
    parse_ingredient_line,
)


def test_parse_ingredient_lines():
    assert parse_ingredient_line("250 g Mehl") == {"amount": 250.0, "unit": "g", "name": "Mehl", "comment": ""}
    assert parse_ingredient_line("1/2 TL Zimt") == {"amount": 0.5, "unit": "TL", "name": "Zimt", "comment": ""}
    assert parse_ingredient_line("½ l Milch") == {"amount": 0.5, "unit": "l", "name": "Milch", "comment": ""}
    assert parse_ingredient_line("3 Eier") == {"amount": 3.0, "unit": "", "name": "Eier", "comment": ""}
    assert parse_ingredient_line("Salz") == {"amount": None, "unit": "", "name": "Salz", "comment": ""}
    assert parse_ingredient_line("250 g Mehl (Type 405)") == {"amount": 250.0, "unit": "g", "name": "Mehl", "comment": "Type 405"}
    assert parse_ingredient_line("1 Bund Pfefferminze (frisch)") == {"amount": 1.0, "unit": "Bund", "name": "Pfefferminze", "comment": "frisch"}
    assert parse_ingredient_line("500 ml Sahne (für die Sauce)") == {"amount": 500.0, "unit": "ml", "name": "Sahne", "comment": "für die Sauce"}


def test_format_ingredient_line():
    assert format_ingredient_line(250, "g", "Mehl") == "250 g Mehl"
    assert format_ingredient_line(250, "g", "Mehl", "Type 405") == "250 g Mehl (Type 405)"
    assert format_ingredient_line(1, "Bund", "Pfefferminze", "frisch") == "1 Bund Pfefferminze (frisch)"
    assert format_ingredient_line(3, "", "Eier") == "3 Eier"
    assert format_ingredient_line(None, "", "Salz", "nach Geschmack") == "Salz (nach Geschmack)"


def test_iso_durations():
    assert iso_duration_to_minutes("PT15M") == 15
    assert iso_duration_to_minutes("PT1H30M") == 90
    assert iso_duration_to_minutes(None) is None


def test_normalize_schema_org_graph():
    raw = {
        "@context": "https://schema.org",
        "@graph": [
            {"@type": "WebPage", "name": "Blog"},
            {
                "@type": "Recipe",
                "name": "Pfannkuchen",
                "recipeYield": "4 Portionen",
                "prepTime": "PT10M",
                "cookTime": "PT15M",
                "recipeIngredient": ["250 g Mehl", "500 ml Milch", "3 Eier"],
                "recipeInstructions": [
                    {
                        "@type": "HowToSection",
                        "itemListElement": [
                            {"@type": "HowToStep", "text": "Verrühren."},
                            {"@type": "HowToStep", "text": "Ausbacken."},
                        ],
                    }
                ],
            },
        ],
    }
    doc = normalize_recipe_jsonld(raw)
    assert doc["@type"] == "Recipe"
    assert doc["name"] == "Pfannkuchen"
    assert doc["recipeYield"] == "4"
    assert doc["prepTime"] == "PT10M"
    assert doc["cookTime"] == "PT15M"
    assert doc["recipeIngredient"] == ["250 g Mehl", "500 ml Milch", "3 Eier"]
    assert len(doc["recipeInstructions"]) == 2
    assert doc["recipeInstructions"][0]["text"] == "Verrühren."
