"""Cuts the short pieces of three recordings that recorded.bin holds, one byte a sample (mu-law).

    uv run --python 3.13 --with-requirements data/requirements.txt python web/src/sound/cut.py <folder>

The folder holds doors.wav, hall.wav and breath.wav, the sounds named in ASSETS.md. They are not in this repository.
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
# Seconds in the recordings.
SHUT = (21.36, 21.85)  # two hits and the air behind them
LATCH = (19.955, 20.065)
OUT = [(2.025, 2.35), (2.68, 2.995), (3.335, 3.745), (4.315, 4.635), (1.39, 1.665), (8.88, 9.16)]
IN = [(1.665, 2.025), (2.35, 2.68), (3.04, 3.335), (5.855, 6.165), (8.52, 8.88), (9.16, 9.605)]
TALK = [(16.2, 22.6), (71.8, 74.4)]


def read(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path)) as w:
        x = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, w.getnchannels())
        return x.mean(1) / 32768, w.getframerate()


def passed(x: np.ndarray, rate: int, low: float, high: float) -> np.ndarray:
    """Takes away what is below `low` Hz, and softens what is above `high`."""
    spectrum, hz = np.fft.rfft(x), np.fft.rfftfreq(len(x), 1 / rate)
    return np.fft.irfft(spectrum / np.sqrt(1 + (low / np.maximum(hz, 1)) ** 8) / np.sqrt(1 + (hz / high) ** 4), len(x))


def at_rate(x: np.ndarray, rate: int, to: int) -> np.ndarray:
    n = round(len(x) * to / rate)
    return np.fft.irfft(np.fft.rfft(x)[: n // 2 + 1], n) * n / len(x)


def cut(x: np.ndarray, rate: int, span: tuple[float, float], to: int, edge: float) -> np.ndarray:
    pad = 0.05
    first, last = round((span[0] - pad) * rate), round((span[1] + pad) * rate)
    y = at_rate(x[first:last], rate, to)[round(pad * to) : round(pad * to) + round((span[1] - span[0]) * to)]
    ramp = np.minimum(np.minimum(np.arange(len(y)), np.arange(len(y))[::-1]) / (edge * to), 1)
    return y * (0.5 - 0.5 * np.cos(np.pi * ramp))


def crowd(x: np.ndarray, rate: int, to: int = 8000, length: int = 2**16) -> np.ndarray:
    """Real people talk in the hall, so nobody may be followed or recognised, in the file either: some twenty short
    pieces lie over each other at any time, each at another pitch and every second one backwards."""
    random = np.random.default_rng(3)
    pieces = [at_rate(x[round(a * rate) : round(b * rate)], rate, to) for a, b in TALK]
    out = np.zeros(length)
    for i in range(200):
        source = pieces[0 if random.random() < 0.75 else 1]
        n, speed = int(random.uniform(0.9, 1.5) * to), random.uniform(0.86, 1.16)
        start = random.uniform(0, len(source) - n * speed - 1)
        piece = np.interp(start + np.arange(n) * speed, np.arange(len(source)), source) * np.sin(np.pi * np.arange(n) / n)
        piece = piece[::-1] if i % 2 else piece
        out[(int(random.integers(length)) + np.arange(n)) % length] += piece / np.sqrt(np.mean(piece**2)) * random.uniform(0.7, 1)
    return out


def main(folder: Path) -> None:
    doors, rate = read(folder / "doors.wav")
    breath, breath_rate = read(folder / "breath.wav")
    hall, hall_rate = read(folder / "hall.wav")
    breath = passed(breath, breath_rate, 150, 9000)
    parts = {
        "shut": (32000, [cut(passed(doors, rate, 60, 16000), rate, SHUT, 32000, 0.004)]),
        "latch": (32000, [cut(passed(doors, rate, 320, 16000), rate, LATCH, 32000, 0.004)]),
        "out": (16000, [cut(breath, breath_rate, span, 16000, 0.02) for span in OUT]),
        "in": (16000, [cut(breath, breath_rate, span, 16000, 0.02) for span in IN]),
        "hall": (8000, [crowd(passed(hall, hall_rate, 190, 2000), hall_rate)]),
    }
    data = b""
    for _, sounds in parts.values():
        for x in sounds:
            x = x / np.abs(x).max()
            data += np.round(np.sign(x) * np.log1p(255 * np.abs(x)) / np.log(256) * 127).astype(np.int8).tobytes()
    (HERE / "recorded.bin").write_bytes(data)
    index = {name: {"rate": to, "lengths": [len(x) for x in sounds]} for name, (to, sounds) in parts.items()}
    (HERE / "recorded.json").write_text(json.dumps(index) + "\n")
    print(len(data), "bytes")


main(Path(sys.argv[1]))
