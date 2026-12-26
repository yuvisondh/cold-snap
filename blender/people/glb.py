"""Reads the plain glTF files made by unpack.mjs into numpy arrays."""
import io
import json
import struct

import numpy as np
from PIL import Image

KINDS = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class Glb:
    def __init__(self, path):
        data = open(path, "rb").read()
        size = struct.unpack_from("<I", data, 12)[0]
        self.json = json.loads(data[20:20 + size])
        self.bin = data[28 + size:]

    def _view(self, index):
        view = self.json["bufferViews"][index]
        start = view.get("byteOffset", 0)
        return self.bin[start:start + view["byteLength"]], view.get("byteStride")

    def accessor(self, index):
        a = self.json["accessors"][index]
        kind, width = np.dtype(KINDS[a["componentType"]]), WIDTH[a["type"]]
        data, stride = self._view(a["bufferView"])
        stride = stride or kind.itemsize * width
        raw = np.frombuffer(data, np.uint8, offset=a.get("byteOffset", 0))
        rows = np.lib.stride_tricks.as_strided(raw, (a["count"], kind.itemsize * width), (stride, 1)).copy()
        out = rows.view(kind).reshape(a["count"], width)
        if a.get("normalized"):
            out = out / np.iinfo(kind).max
        return out

    def world(self):
        """World matrix of every node, as column-vector 4x4 arrays."""
        nodes = self.json["nodes"]
        out = [None] * len(nodes)

        def local(n):
            if "matrix" in n:
                return np.array(n["matrix"]).reshape(4, 4).T
            x, y, z, w = n.get("rotation", [0, 0, 0, 1])
            r = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                          [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                          [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
            m = np.eye(4)
            m[:3, :3] = r * np.array(n.get("scale", [1, 1, 1]))
            m[:3, 3] = n.get("translation", [0, 0, 0])
            return m

        def walk(i, parent):
            out[i] = parent @ local(nodes[i])
            for c in nodes[i].get("children", []):
                walk(c, out[i])

        for i in self.json["scenes"][self.json.get("scene", 0)]["nodes"]:
            walk(i, np.eye(4))
        return out

    def image(self, texture):
        t = self.json["textures"][texture]
        source = t.get("source", t.get("extensions", {}).get("EXT_texture_webp", {}).get("source"))
        data, _ = self._view(self.json["images"][source]["bufferView"])
        return Image.open(io.BytesIO(bytes(data)))
