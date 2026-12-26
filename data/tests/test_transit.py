"""The campus timetable must match what riders see: positions, frequency, weekends, holidays, late nights."""
import json
import sys
from datetime import date, timedelta
from itertools import accumulate
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
from fetch_transit import clean_headsign, clean_stop, clip
from geo import CAMPUS, grid_to_world, lonlat_to_world

FILE = Path(__file__).parents[1] / "city" / "transit.json"
T = json.loads(FILE.read_text())
WEST, _, SOUTH = grid_to_world(CAMPUS["min_e"], CAMPUS["min_n"])
EAST, _, NORTH = grid_to_world(CAMPUS["max_e"], CAMPUS["max_n"])


def departures(stop, day):
    """Minutes after midnight of every departure at a stop on one service day, sorted."""
    services, found = T["dates"][day], []
    for group in T["trips"]:
        if group["service"] not in services:
            continue
        pattern = T["patterns"][group["pattern"]]
        if stop not in pattern["stops"]:
            continue
        index, start = pattern["stops"].index(stop), 0
        for step, profile in zip(group["starts"], group["profiles"]):
            start += step
            found.append(start + sum(pattern["profiles"][profile]["gaps"][:index]))
    return sorted(found)


def test_every_day_of_the_feed_has_service():
    first, last = date.fromisoformat(T["from"]), date.fromisoformat(T["to"])
    days = [(first + timedelta(n)).isoformat() for n in range((last - first).days + 1)]
    assert list(T["dates"]) == days and all(T["dates"].values())
    assert len(days) >= 30


@pytest.mark.parametrize("stop", ["6816", "8566"])
def test_weekday_morning_trains_come_about_every_five_minutes(stop):
    monday = next(d for d in T["dates"] if date.fromisoformat(d).weekday() == 0)
    morning = [m for m in departures(stop, monday) if 7 * 60 <= m < 9 * 60]
    gaps = [b - a for a, b in zip(morning, morning[1:])]
    assert 3 <= sum(gaps) / len(gaps) <= 7 and max(gaps) <= 12


def test_weekends_run_fewer_trains_than_weekdays():
    by_weekday = {date.fromisoformat(d).weekday(): len(departures("6816", d)) for d in list(T["dates"])[:7]}
    assert max(by_weekday[5], by_weekday[6]) < by_weekday[0]


def test_holidays_listed_in_the_feed_run_the_sunday_service():
    if "2026-12-25" not in T["dates"]:
        pytest.skip("this feed does not cover Christmas 2026")
    sunday = departures("6816", "2026-12-27")
    assert departures("6816", "2026-12-25") == departures("6816", "2026-12-26") == sunday
    assert len(sunday) < len(departures("6816", "2026-12-21"))


def test_some_trains_leave_after_midnight_on_the_same_service_day():
    assert any(m >= 24 * 60 for day in T["dates"] for m in departures("8566", day) + departures("6816", day))


def test_stops_sit_where_the_shared_grid_puts_them():
    x, _, z = lonlat_to_world(-114.122996, 51.080252)
    assert T["stops"]["6816"]["at"] == pytest.approx([x, z], abs=0.06)
    campus = [s for s in T["stops"].values() if s.get("campus")]
    assert len(campus) >= 40
    assert all(WEST <= s["at"][0] <= EAST and NORTH <= s["at"][1] <= SOUTH for s in campus)


def test_routes_pass_their_stops_in_order():
    for pattern in T["patterns"]:
        at = pattern["at"]
        assert len(at) == len(pattern["stops"]) and all(b >= a for a, b in zip(at, at[1:]))
        for profile in pattern["profiles"]:
            assert len(profile["gaps"]) == len(at) - 1 and min(profile["gaps"]) >= 0
        for stop, along in zip(pattern["stops"], at):
            if T["stops"][stop].get("campus"):
                assert distance_to_shape(pattern["shape"], along, T["stops"][stop]["at"]) < 25, (pattern["route"], stop)


def distance_to_shape(shape, along, point):
    for path in T["shapes"][shape]:
        at = path["from"]
        for a, b in zip(path["points"], path["points"][1:]):
            length = ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5
            if at <= along <= at + length + 0.5:
                k = (along - at) / max(length, 0.01)
                return ((a[0] + (b[0] - a[0]) * k - point[0]) ** 2 + (a[1] + (b[1] - a[1]) * k - point[1]) ** 2) ** 0.5
            at += length
    raise AssertionError(f"{along} m is not on the kept part of shape {shape}")


def test_red_line_crosses_the_whole_campus_rectangle():
    for shape in {p["shape"] for p in T["patterns"] if p["route"] == "201"}:
        (path,) = T["shapes"][shape]
        ends = path["points"][0], path["points"][-1]
        assert all(not (WEST < x < EAST and NORTH < z < SOUTH) for x, z in ends)


def test_all_campus_routes_and_red_line_stations_are_present():
    assert {"9", "19", "20", "90", "104", "201", "303"} <= set(T["routes"])
    stations = {s["name"] for s in T["stops"].values() if s.get("train")}
    assert len(stations) >= 25
    assert {"University Station", "Tuscany Station", "Brentwood Station", "Chinook Station", "City Hall / Bow Valley College Station"} <= stations


def test_most_buses_that_start_on_campus_are_known_to_arrive_first():
    waiting = [trip for group in T["trips"] for trip in group.get("after", [])]
    known = {total for group in T["trips"] for total in accumulate(group["ids"])}
    assert len(waiting) > 100 and sum(1 for trip in waiting if trip) > 0.8 * len(waiting)
    assert all(trip in known for trip in waiting if trip)


def test_blue_line_riders_know_where_to_go():
    assert {b["name"] for b in T["blue"].values()} >= {"Saddletowne Station", "Westbrook Station", "Whitehorn Station"}
    assert all(3 <= b["minutes"] <= 40 for b in T["blue"].values())


def test_file_stays_small():
    assert FILE.stat().st_size < 1.5e6


def test_clip_keeps_distance_along_the_line():
    line = [(-10, 0), (10, 0), (10, 20), (-10, 20)]
    parts = clip(line, (-5, -5, 5, 25))
    assert [p["from"] for p in parts] == [5, 45]
    assert parts[0]["points"] == [[-5, 0], [5, 0]] and parts[1]["points"] == [[5, 20], [-5, 20]]


def test_names_read_like_a_person_wrote_them():
    assert clean_stop("NB University CTrain Station", True) == "University Station"
    assert clean_stop("NB Erlton / Stampede CTrain Staion", True) == "Erlton / Stampede Station"
    assert clean_stop("WB 24 AV NW @ Collegiate RD", False) == "24 Avenue NW at Collegiate Road (westbound)"
    assert clean_stop("SB 31 ST NW @ S. of Brentwood Stn", False) == "31 Street NW south of Brentwood Station (southbound)"
    assert clean_stop("31st Street NW Station (EB)", False) == "31st Street NW Station (eastbound)"
    assert clean_stop("NB @ 5 ST NW Terminal", False) == "5 Street NW Terminal (northbound)"
    assert clean_headsign("69 ST STATION") == "69 Street Station"
    assert clean_headsign("VALLEY RIDGE VIA PASKAPOO SLOPES") == "Valley Ridge via Paskapoo Slopes"
    assert clean_headsign("MAX ORANGE SADDLETOWNE") == "MAX Orange Saddletowne"
