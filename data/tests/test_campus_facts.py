"""Passport facts and services point at real places and name a public source."""
import json
from pathlib import Path

ROOT = Path(__file__).parents[2]
PLACES = {p["id"] for p in json.loads((ROOT / "data/campus/places.json").read_text())}
FACTS = json.loads((ROOT / "data/campus/facts.json").read_text())
SERVICES = json.loads((ROOT / "data/campus/services.json").read_text())
TYPES = {"food", "library", "health", "shop", "sport", "culture", "childcare", "service"}


def test_facts():
    assert set(FACTS) <= PLACES
    for place, facts in FACTS.items():
        assert 1 <= len(facts) <= 2, place
        for fact in facts:
            assert set(fact) == {"text", "source"} and fact["source"].startswith("https://"), place
            assert 10 < len(fact["text"]) <= 110 and fact["text"].endswith("."), fact["text"]


def test_services():
    assert set(SERVICES) <= PLACES
    for place, services in SERVICES.items():
        for service in services:
            assert set(service) == {"type", "name", "source"} and service["source"].startswith("https://"), place
            assert service["type"] in TYPES and service["name"], place
