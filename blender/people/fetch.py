"""Downloads the people and motion this folder is built from into data/raw/people/ (ignored by git).

Microsoft Rocketbox, MIT, copyright (c) 2020 Microsoft. The web-sized avatar files are the CodePawl
conversion of the official library (same licence); motion comes from the official library.
    python3 blender/people/fetch.py
"""
import pathlib
import sys
import urllib.parse
import urllib.request

RAW = pathlib.Path(__file__).resolve().parents[2] / "data" / "raw" / "people"
AVATARS = "https://huggingface.co/datasets/codepawl/rocketbox-avatars-glb/resolve/91abec8e479a147148772d708371933c76f1b1c6/objects/{0}/{0}.glb"
MOTION = "https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/0943055db6ec570bcef9f2c8b41c9e5467c808f9/Assets/Animations/{0}.max.fbx"

PEOPLE = [
    "female-adult-01", "female-adult-03", "female-adult-05", "female-adult-06", "female-adult-08", "female-adult-11",
    "female-adult-12", "female-adult-15", "business-female-01",
    "male-adult-01", "male-adult-04", "male-adult-05", "male-adult-07", "male-adult-09", "male-adult-12", "male-adult-15",
    "male-adult-16", "delivery-male-01",
]
WALKS = ["walk_neutral_01", "walk_neutral_02", "walk_fast_01", "walk_slow_01", "walk_stroll_01", "run_slow_01", "run_fast_01"]
STILL = ["idle_neutral_01", "idle_breathe_02", "gestic_talk_neutral_01", "gestic_listen_neutral_01",
         "cell_phone_textmessage", "sit_chair_idle_neutral_01"]


def files():
    for name in PEOPLE:
        yield AVATARS.format(name), RAW / f"{name}.glb"
    for sex in "fm":
        for name in WALKS:
            yield MOTION.format(f"all_animations_max_motextr_xy/{sex}_{name}"), RAW / f"{sex}_{name}.fbx"
        for name in STILL:
            yield MOTION.format(f"all_animations_max_motextr_static/{sex}_{name}"), RAW / f"{sex}_{name}.fbx"


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    total = 0
    for url, path in files():
        if not path.exists():
            request = urllib.request.Request(urllib.parse.quote(url, safe=":/"), headers={"User-Agent": "cold-snap-data/1.0"})
            try:
                data = urllib.request.urlopen(request, timeout=60).read()
            except OSError as error:
                print("missing", path.name, error, file=sys.stderr)
                continue
            path.write_bytes(data)
        total += path.stat().st_size
    print(f"{total / 1e6:.1f} MB in {RAW}")


if __name__ == "__main__":
    main()
