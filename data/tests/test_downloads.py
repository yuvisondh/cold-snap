"""No script asks a server on its own: a missing kept file stops it, and only --download lets it ask."""
import re
import sys
from pathlib import Path

import pytest
import requests

DATA = Path(__file__).parents[1]
sys.path.insert(0, str(DATA))
import fetch_buildings  # noqa: E402
import fetch_distance  # noqa: E402
import fetch_dressing  # noqa: E402
import fetch_paths  # noqa: E402
import fetch_streets  # noqa: E402
import fetch_surfaces  # noqa: E402
import fetch_terrain  # noqa: E402
import fetch_transit  # noqa: E402
import fetch_trees  # noqa: E402

URL = "https://example.org/map"
ASKS = {
    "buildings": fetch_buildings.fetch,
    "distance, a table": lambda: fetch_distance.download(URL, "table", {}),
    "distance, a picture": lambda: fetch_distance.window(URL, "picture", (0, 0, 1, 1)),
    "dressing": fetch_dressing.elements,
    "paths": fetch_paths.fetch,
    "streets": lambda: fetch_streets.city("a-table"),
    "surfaces": fetch_surfaces.fetch,
    "terrain": lambda: fetch_terrain.HttpFile(URL),
    "transit": fetch_transit.download,
    "trees": lambda: fetch_trees.get(URL),
    "trees of the map": lambda: fetch_trees.osm_trees((0, 0, 1, 1)),
}


class Asked(Exception):
    pass


@pytest.fixture(autouse=True)
def nothing_kept(monkeypatch, tmp_path):
    """Empty folders in place of data/raw, and a server that only notes that it was asked."""
    def asked(*_, **__):
        raise Asked

    monkeypatch.setattr(requests.Session, "request", asked)
    monkeypatch.setattr(fetch_distance.rasterio, "open", asked)
    for module in (fetch_distance, fetch_dressing, fetch_paths, fetch_streets):
        monkeypatch.setattr(module, "RAW", tmp_path / module.__name__)
    monkeypatch.setattr(fetch_transit, "ZIP", tmp_path / "static.zip")


@pytest.mark.parametrize("name", ASKS)
def test_a_missing_file_stops_the_script(name, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["build.py"])
    with pytest.raises(SystemExit, match="--download"):
        ASKS[name]()


@pytest.mark.parametrize("name", ASKS)
def test_the_switch_lets_it_ask(name, monkeypatch):
    monkeypatch.setattr(sys, "argv", ["build.py", "--download"])
    with pytest.raises(Asked):
        ASKS[name]()


def test_an_old_timetable_is_used_without_the_switch(monkeypatch):
    fetch_transit.ZIP.write_bytes(b"")
    monkeypatch.setattr(fetch_transit.time, "time", lambda: 9e9)
    monkeypatch.setattr(sys, "argv", ["build.py"])
    fetch_transit.download()


def test_every_request_in_data_asks_first():
    for path in DATA.glob("*.py"):
        if path.name != "geo.py":
            text = path.read_text()
            requested = re.findall(r"requests\.(?:get|post|request|Session)\(|rasterio\.open\(url|urlopen\(|urlretrieve\(", text)
            assert len(requested) == text.count("ask_first(url)") + text.count("ask_first(URL)") + text.count("ask_first(OVERPASS)"), path.name
