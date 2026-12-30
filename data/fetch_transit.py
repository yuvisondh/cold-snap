"""Calgary Transit timetable (GTFS) -> data/city/transit.json.

Keeps every route that stops on campus, with its whole stop list so a rider can start
anywhere on it, and route lines clipped to the campus rectangle in world metres.

Trips that take the same number of minutes between stops share one "profile", which turns
a 120 MB timetable into a few hundred kilobytes:
  patterns[i]  one route, direction, line and stop list. "at" is metres along the line.
  profiles     minutes between departures ("gaps"), plus minutes spent waiting at a stop ("waits").
  trips        for one pattern and service: first departure in minutes after midnight and trip
               numbers, both stored as the difference from the one before. Where the line starts on
               campus, "after" is the trip the same bus arrives with, so it can be shown waiting.
"""
import csv
import io
import json
import re
import sys
import time
import zipfile
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path

import requests

from geo import CAMPUS, ask_first, grid_to_world, lonlat_to_world

URL = "https://data.calgary.ca/download/npk7-z3bj/application%2Fx-zip-compressed"
ZIP = Path(__file__).parent / "raw" / "gtfs" / "static.zip"
OUT = Path(__file__).parent / "city" / "transit.json"
RED, BLUE = "201", "202"
# Lines continue this far past the rectangle, so a 100 m train leaves the scene whole.
MARGIN = 150.0
# The feed leaves colours empty. These are our own choice, close to what the signs use.
LOOKS = {RED: ("Red Line", "#c8202f", "#ffffff"), "303": ("MAX Orange", "#e8731a", "#111111")}
BUS_LOOK = ("#2f4f6f", "#ffffff")

SIDES = {"NB": "northbound", "SB": "southbound", "EB": "eastbound", "WB": "westbound"}
COMPASS = {"N": "north", "S": "south", "E": "east", "W": "west"}
WORDS = {
    "AV": "Avenue", "BV": "Boulevard", "CI": "Circle", "CR": "Crescent", "DR": "Drive", "GA": "Gate",
    "LN": "Lane", "PL": "Place", "RD": "Road", "SQ": "Square", "ST": "Street", "TR": "Trail", "WY": "Way", "Stn": "Station", "LRT": "CTrain", "BOW": "Bow",
}


def clean_stop(name, train):
    name = re.sub(r"\s+", " ", name).strip()
    side, _, rest = name.partition(" ")
    side = SIDES.get(side)
    rest = rest if side else name
    if train:
        rest = re.sub(r"\(Free Fare Zone\)|\bCTrain\b|\b(Station|Staion|Stn)\b", "", rest)
        rest = re.sub(r"\s*/\s*", " / ", rest)
        return re.sub(r"\s+", " ", rest).strip() + " Station"
    rest = re.sub(r"\s*@\s*", " at ", rest)
    rest = re.sub(r"at ([NSEW])\. (?:of|OF) ", lambda m: COMPASS[m[1]] + " of ", rest)
    rest = re.sub(r"\(?\b([NSEW]B)\)?$", lambda m: f"({SIDES[m[1]]})", rest)
    rest = re.sub(r"\w+", lambda m: WORDS.get(m[0], m[0]), rest).removeprefix(" at ")
    return f"{rest} ({side})" if side else rest


def clean_headsign(sign):
    small = {"VIA": "via", "ST": "Street", "OF": "of", "MAX": "MAX", "N": "N", "NW": "NW"}
    return " ".join(small.get(w) or "-".join(p.capitalize() for p in w.split("-")) for w in sign.split())


def clip(points, box):
    """Pieces of a line inside (min x, min z, max x, max z), each with its distance along the line."""
    parts, along = [], 0.0
    for a, b in zip(points, points[1:]):
        dx, dz = b[0] - a[0], b[1] - a[1]
        length = (dx * dx + dz * dz) ** 0.5
        enter, leave = 0.0, 1.0
        for start, step, low, high in ((a[0], dx, box[0], box[2]), (a[1], dz, box[1], box[3])):
            if step == 0:
                if not low <= start <= high:
                    leave = -1.0
                continue
            near, far = sorted(((low - start) / step, (high - start) / step))
            enter, leave = max(enter, near), min(leave, far)
        if length and enter < leave:
            p, q = ([a[0] + dx * k, a[1] + dz * k] for k in (enter, leave))
            if enter > 0 or not parts or parts[-1]["points"][-1] != p:
                parts.append({"from": along + length * enter, "points": [p]})
            parts[-1]["points"].append(q)
        along += length
    return parts


def lengths(points):
    total = [0.0]
    for a, b in zip(points, points[1:]):
        total.append(total[-1] + ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) ** 0.5)
    return total


def locate(points, stops, feed):
    """Metres along the line for each stop. The feed's own distances only guide the search, because
    after downtown the northbound Red Line is 880 m out."""
    total, found = lengths(points), []
    for i, (x, z) in enumerate(stops):
        last = found[-1] if found else 0.0
        guess = last + (feed[i] - feed[i - 1] if i else 0.0)
        best = (float("inf"), last)
        for j, (a, b) in enumerate(zip(points, points[1:])):
            length = total[j + 1] - total[j]
            if not length or total[j + 1] < last or total[j] > guess + 1500:
                continue
            k = ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / length**2
            at = total[j] + length * min(1.0, max(0.0, (last - total[j]) / length, k))
            k = (at - total[j]) / length
            off = ((a[0] + (b[0] - a[0]) * k - x) ** 2 + (a[1] + (b[1] - a[1]) * k - z) ** 2) ** 0.5
            best = min(best, (off + 0.02 * abs(at - guess), at))
        found.append(best[1])
    return found


def service_days(calendar, exceptions):
    """ISO date -> sorted service ids, for every day the feed covers."""
    def day(text):
        return date(int(text[:4]), int(text[4:6]), int(text[6:]))

    first, last = min(day(r["start_date"]) for r in calendar), max(day(r["end_date"]) for r in calendar)
    names = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
    changes = defaultdict(dict)
    for row in exceptions:
        changes[day(row["date"])][row["service_id"]] = row["exception_type"] == "1"
    days = {}
    for n in range((last - first).days + 1):
        today = first + timedelta(n)
        running = {
            r["service_id"]: day(r["start_date"]) <= today <= day(r["end_date"]) and r[names[today.weekday()]] == "1"
            for r in calendar
        } | changes[today]
        days[today.isoformat()] = sorted(s for s, on in running.items() if on)
    return days


def minutes(text):
    hour, minute, _ = text.split(":")
    return int(hour) * 60 + int(minute)


def differences(values):
    return [b - a for a, b in zip([0, *values], values)]


def download():
    # Without the switch a kept timetable is good enough, however old.
    if ZIP.exists() and ("--download" not in sys.argv or time.time() - ZIP.stat().st_mtime < 86400):
        return
    ask_first(URL)
    response = requests.get(URL, timeout=120)
    response.raise_for_status()
    ZIP.parent.mkdir(parents=True, exist_ok=True)
    ZIP.write_bytes(response.content)


def main():
    download()
    archive = zipfile.ZipFile(ZIP)

    def table(name):
        return csv.DictReader(io.TextIOWrapper(archive.open(name + ".txt"), "utf-8-sig"))

    west, _, south = grid_to_world(CAMPUS["min_e"], CAMPUS["min_n"])
    east, _, north = grid_to_world(CAMPUS["max_e"], CAMPUS["max_n"])

    def world(row, kind):
        x, _, z = lonlat_to_world(float(row[f"{kind}_lon"]), float(row[f"{kind}_lat"]))
        return x, z

    stops = {row["stop_id"]: row for row in table("stops")}
    places = {stop: world(row, "stop") for stop, row in stops.items()}
    campus = {s for s, (x, z) in places.items() if west <= x <= east and north <= z <= south}

    trips = {row["trip_id"]: row for row in table("trips")}
    route_of = {trip: row["route_id"].split("-")[0] for trip, row in trips.items()}
    calls = defaultdict(list)
    for row in table("stop_times"):
        calls[row["trip_id"]].append(row)

    days = service_days(list(table("calendar")), list(table("calendar_dates")))
    services = sorted({s for running in days.values() for s in running})

    patterns, groups = {}, defaultdict(list)
    blue = defaultdict(Counter)
    shifts = defaultdict(list)
    for trip, rows in calls.items():
        rows.sort(key=lambda r: int(r["stop_sequence"]))
        shifts[trips[trip]["service_id"], trips[trip]["block_id"]].append((minutes(rows[0]["departure_time"]), trip))
    previous = {b[1]: a[1] for shift in shifts.values() for a, b in zip(sorted(shift), sorted(shift)[1:])}
    for trip, rows in calls.items():
        ids = [r["stop_id"] for r in rows]
        leave = [minutes(r["departure_time"]) for r in rows]
        info = trips[trip]
        if route_of[trip] == BLUE:
            sign = clean_headsign(info["trip_headsign"])
            halls = [i for i, s in enumerate(ids) if "City Hall" in stops[s]["stop_name"]]
            for i, s in enumerate(ids[: halls[0]] if halls else []):
                blue[s, sign][leave[halls[0]] - leave[i]] += 1
        if not campus.intersection(ids) or info["service_id"] not in services:
            continue
        # Live predictions name stops by their position in the trip, so there may be no gaps.
        assert [int(r["stop_sequence"]) for r in rows] == list(range(1, len(rows) + 1)), trip
        key = (route_of[trip], int(info["direction_id"]), info["shape_id"], info["trip_headsign"], tuple(ids))
        pattern = patterns.setdefault(key, {"dist": [1000 * float(r["shape_dist_traveled"]) for r in rows], "profiles": {}})
        waits = {i: leave[i] - minutes(r["arrival_time"]) for i, r in enumerate(rows) if r["arrival_time"] != r["departure_time"] and i}
        profile = (tuple(b - a for a, b in zip(leave, leave[1:])), tuple(waits.items()))
        number = pattern["profiles"].setdefault(profile, len(pattern["profiles"]))
        groups[key, info["service_id"]].append((leave[0], int(trip), number))

    keys = sorted(patterns, key=lambda k: (int(k[0]), k[1:4]))
    wanted, lines = {k[2] for k in keys}, defaultdict(list)
    for row in table("shapes"):
        if row["shape_id"] in wanted:
            lines[row["shape_id"]].append((int(row["shape_pt_sequence"]), world(row, "shape_pt")))
    box = (west - MARGIN, north - MARGIN, east + MARGIN, south + MARGIN)
    shapes, whole = {}, {}
    for shape, rows in lines.items():
        rows.sort()
        points = whole[shape] = [p for _, p in rows]
        shapes[shape] = [
            {"from": round(part["from"], 1), "points": [[round(x, 1), round(z, 1)] for x, z in part["points"]]}
            for part in clip(points, box)
        ]

    def arriving_with(trip, stop):
        """The same bus's trip before this one, if that ended on campus beside this one's first stop."""
        before = previous.get(str(trip))
        if not before:
            return 0
        (x, z), (u, v) = places[stop], places[calls[before][-1]["stop_id"]]
        return int(before) if abs(x - u) + abs(z - v) < 60 else 0

    names = {row["route_id"].split("-")[0]: row["route_long_name"] for row in table("routes")}
    routes = {}
    for route in dict.fromkeys(k[0] for k in keys):
        name, colour, text = LOOKS.get(route, (names[route], *BUS_LOOK))
        routes[route] = {"name": name, "colour": colour, "text": text}

    used = dict.fromkeys(s for k in keys for s in k[4])
    trains = {s for k in keys if k[0] == RED for s in k[4]}
    result = {
        "from": min(days), "to": max(days),
        "routes": routes,
        "stops": {
            s: {"name": clean_stop(stops[s]["stop_name"], s in trains), "at": [round(v, 1) for v in places[s]]}
            | ({"campus": 1} if s in campus else {}) | ({"train": 1} if s in trains else {})
            for s in used
        },
        # Blue Line riders change at City Hall. "minutes" is the usual ride to get there.
        "blue": {
            s: {"name": clean_stop(stops[s]["stop_name"], True), "at": [round(v, 1) for v in places[s]],
                "headsign": sign, "minutes": times.most_common(1)[0][0]}
            for (s, sign), times in blue.items() if s not in trains
        },
        "shapes": shapes,
        "patterns": [
            {
                "route": k[0], "direction": k[1], "headsign": clean_headsign(k[3]), "shape": k[2], "stops": list(k[4]),
                "at": [round(m) for m in locate(whole[k[2]], [places[s] for s in k[4]], patterns[k]["dist"])],
                "profiles": [{"gaps": list(gaps)} | ({"waits": dict(waits)} if waits else {}) for gaps, waits in patterns[k]["profiles"]],
            }
            for k in keys
        ],
        "dates": {day: [services.index(s) for s in running] for day, running in days.items()},
        "trips": [],
    }
    for (key, service), rows in sorted(groups.items(), key=lambda g: (keys.index(g[0][0]), g[0][1])):
        rows.sort()
        starts, ids, profiles = zip(*rows)
        result["trips"].append({
            "pattern": keys.index(key), "service": services.index(service),
            "starts": differences(starts), "ids": differences(ids), "profiles": list(profiles),
        } | ({"after": [arriving_with(trip, key[4][0]) for trip in ids]} if key[4][0] in campus else {}))
    OUT.write_text(json.dumps(result, separators=(",", ":")) + "\n")
    print(f"{result['from']} to {result['to']}: {len(routes)} routes, {len(campus)} campus stops, "
          f"{sum(map(len, groups.values()))} trips, {OUT.stat().st_size / 1000:.0f} kB")


if __name__ == "__main__":
    main()
