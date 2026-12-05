import json
from app.categorizer import Categorizer


def test_german_categorizer_rules():
    cat = Categorizer()
    assert cat.categorize("Tiefkühlerbsen") == "frozen"
    assert cat.categorize("TK Spinat") == "frozen"
    assert cat.categorize("Joghurt") == "dairy"
    assert cat.categorize("Milch") == "dairy"
    assert cat.categorize("Schlagsahne") == "dairy"
    assert cat.categorize("Eisbergsalat") == "produce"
    assert cat.categorize("Kirschtomaten") == "produce"
    assert cat.categorize("Kokosmilch") == "pantry"
    assert cat.categorize("Erdnussbutter") == "pantry"
    assert cat.categorize("Hafermilch") == "beverages"
    assert cat.categorize("Apfelsaft") == "beverages"
    assert cat.categorize("Tomatenmark") == "pantry"
    assert cat.categorize("Olivenöl") == "spices"
    assert cat.categorize("Kochsalz") == "spices"
    assert cat.categorize("Bauernbrot") == "bakery"
    assert cat.categorize("Hähnchenbrust") == "meat"
    assert cat.categorize("Toilettenpapier") == "household"


def test_english_and_extensible_rules(tmp_path):
    custom_rule = {
        "language": "fr",
        "version": 1,
        "rules": [
            {
                "category": "bakery",
                "priority": 100,
                "type": "word",
                "patterns": ["pain", "brioche"],
                "exclude": [],
            }
        ],
    }
    (tmp_path / "fr.json").write_text(json.dumps(custom_rule), encoding="utf-8")

    cat = Categorizer(extra_rules_dir=str(tmp_path))
    assert cat.categorize("frozen peas") == "frozen"
    assert cat.categorize("brioche") == "bakery"
    assert cat.categorize("Unbekanntes Ding XYZ") == "other"
