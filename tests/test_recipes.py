from app.recipes import (
    iso_duration_to_minutes,
    normalize_recipe_jsonld,
    parse_ingredient_line,
)


def test_parse_ingredient_lines():
    assert parse_ingredient_line("250 g Mehl") == {"amount": 250.0, "unit": "g", "name": "Mehl"}
    assert parse_ingredient_line("1/2 TL Zimt") == {"amount": 0.5, "unit": "TL", "name": "Zimt"}
    assert parse_ingredient_line("½ l Milch") == {"amount": 0.5, "unit": "l", "name": "Milch"}
    assert parse_ingredient_line("3 Eier") == {"amount": 3.0, "unit": "", "name": "Eier"}
    assert parse_ingredient_line("Salz") == {"amount": None, "unit": "", "name": "Salz"}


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
