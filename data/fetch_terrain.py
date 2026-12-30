"""City of Calgary 2 m bare-earth elevation -> data/city/terrain.bin and terrain.json.

The City publishes one 1.6 GB zip split by survey section. Only the four sections
under campus are read, using byte ranges, so the download is about 4 MB.
"""
import io
import json
import zipfile
from pathlib import Path

import numpy as np
import requests

from geo import CAMPUS, ORIGIN_ELEV, ask_first, grid_to_world

URL = (
    "https://data.calgary.ca/api/views/eink-tu9p/files/6eacea69-c7bf-487e-8c2d-f16768ffcda4"
    "?download=true&filename=dem.zip"
)
FOLDER = "Calgary_LIDAR_DEM_2022-2024_2m_split_by_ATS_Sections_csv_asc/ArcGrid_ASC_format"
SECTIONS = ["S2524025", "S3024015", "S3124015", "S3624025"]
CELL = 2.0
OUT = Path(__file__).parent / "city"


class HttpFile(io.RawIOBase):
    """Read-only remote file. The City's server needs explicit start-end byte ranges."""

    def __init__(self, url):
        ask_first(url)
        self.url, self.pos, self.session = url, 0, requests.Session()
        self.size = int(self._get(0, 0).headers["Content-Range"].split("/")[1])

    def _get(self, start, end):
        response = self.session.get(self.url, headers={"Range": f"bytes={start}-{end}"}, timeout=50)
        response.raise_for_status()
        return response

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = offset + (0, self.pos, self.size)[whence]
        return self.pos

    def readinto(self, buffer):
        if self.pos >= self.size:
            return 0
        data = self._get(self.pos, min(self.pos + len(buffer), self.size) - 1).content
        buffer[: len(data)] = data
        self.pos += len(data)
        return len(data)


def read_section(archive, name):
    """(west edge, south edge, heights with row 0 at the north, NaN where missing)."""
    with archive.open(f"{FOLDER}/DEM_LIDAR_2022-2024_2m_{name}.asc") as file:
        header = dict(file.readline().split() for _ in range(6))
        header = {key.decode().lower(): float(value) for key, value in header.items()}
        rows = np.loadtxt(file, dtype=np.float32)
    assert header["cellsize"] == CELL and rows.shape == (header["nrows"], header["ncols"])
    rows[rows == header["nodata_value"]] = np.nan
    return header["xllcorner"], header["yllcorner"], rows


def main():
    archive = zipfile.ZipFile(io.BufferedReader(HttpFile(URL), 1 << 20))
    # The City's cell edges sit on odd metres, so cell centres sit on even metres.
    east = np.arange(CAMPUS["min_e"], CAMPUS["max_e"] + CELL, CELL)
    north = np.arange(CAMPUS["max_n"], CAMPUS["min_n"] - CELL, -CELL)
    grid = np.full((len(north), len(east)), np.nan, np.float32)

    for name in SECTIONS:
        west, south, rows = read_section(archive, name)
        assert (west + CELL / 2) % CELL == 0 and (south + CELL / 2) % CELL == 0
        col = ((east - west) // CELL).astype(int)
        row = len(rows) - 1 - ((north - south) // CELL).astype(int)
        cols, rows_in = (col >= 0) & (col < rows.shape[1]), (row >= 0) & (row < rows.shape[0])
        values = rows[np.ix_(row[rows_in], col[cols])]
        target = grid[np.ix_(rows_in, cols)]
        grid[np.ix_(rows_in, cols)] = np.where(np.isnan(target), values, target)

    missing = int(np.isnan(grid).sum())
    assert missing == 0, f"{missing} of {grid.size} terrain cells have no data"

    base = float(np.floor(grid.min()))
    OUT.mkdir(exist_ok=True)
    np.round((grid - base) * 100).astype("<u2").tofile(OUT / "terrain.bin")
    x, _, z = grid_to_world(east[0], north[0])
    meta = {"cols": len(east), "rows": len(north), "cell": CELL, "x": x, "z": z, "base": base - ORIGIN_ELEV, "scale": 0.01}
    (OUT / "terrain.json").write_text(json.dumps(meta) + "\n")
    print(meta, f"{grid.min():.2f} to {grid.max():.2f} m")


if __name__ == "__main__":
    main()
