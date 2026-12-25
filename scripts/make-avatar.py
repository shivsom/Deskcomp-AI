"""Restyles VRoid's AvatarSample_B into Cai Lin and shrinks it for desktop use.

VRoid allows this model to be altered and redistributed. Changes: grown-up
proportions, full-length dark outfit with gold trim, no hair clips, and
textures at half size so she takes about a quarter of the video memory.

    python scripts/make-avatar.py AvatarSample_B.vrm src/public/avatar/cai-lin.vrm
"""

import io
import json
import struct
import sys

import numpy as np
from PIL import Image

PLUM = np.array([44, 24, 62], np.float32)
INK = np.array([24, 18, 34], np.float32)
GOLD = np.array([214, 168, 84], np.float32)


def read_glb(path):
    data = open(path, "rb").read()
    size = struct.unpack("<I", data[12:16])[0]
    return json.loads(data[20 : 20 + size]), bytearray(data[28 + size :])


def write_glb(path, doc, chunks):
    body = bytearray()
    for view, chunk in zip(doc["bufferViews"], chunks):
        body += b"\0" * (-len(body) % 4)
        view["byteOffset"], view["byteLength"] = len(body), len(chunk)
        body += chunk
    body += b"\0" * (-len(body) % 4)
    doc["buffers"] = [{"byteLength": len(body)}]
    head = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()
    head += b" " * (-len(head) % 4)
    total = 28 + len(head) + len(body)
    with open(path, "wb") as out:
        out.write(struct.pack("<4sII", b"glTF", 2, total))
        out.write(struct.pack("<I4s", len(head), b"JSON") + head)
        out.write(struct.pack("<I4s", len(body), b"BIN\0") + body)


def light(rgb):
    return rgb.mean(axis=2, keepdims=True) / 255


def tint(pixels, dark, bright, amount=1.0):
    """Recolours by brightness, so folds and shading survive."""
    rgb = pixels[..., :3]
    shade = light(rgb)
    pixels[..., :3] = rgb * (1 - amount) + (dark * (1 - shade) + bright * shade) * amount


def box(pixels, x0, y0, x1, y1):
    height, width = pixels.shape[:2]
    return pixels[int(y0 * height) : int(y1 * height), int(x0 * width) : int(x1 * width)]


def restyle(name, pixels):
    rgb = pixels[..., :3]
    if name == "F00_000_00_Body_00":
        # Fill the midriff and print so the top reads as one dark bodysuit.
        torso = box(pixels, 0.24, 0.10, 0.762, 0.60)
        warm = (torso[..., 0] - torso[..., 2]) > 25
        loud = torso[..., :3].max(axis=2) - torso[..., :3].min(axis=2) > 90
        upper = np.zeros(warm.shape, bool)
        upper[: int(0.17 * warm.shape[0])] = True
        skin = np.median(torso[..., :3][warm & upper & ~loud], axis=0)
        torso[..., :3][loud & upper & (torso[..., 2] > 110) & (torso[..., 2] > torso[..., 1] * 1.15)] = skin
        cloth = ~upper | ~warm & (torso[..., :3].max(axis=2) < 60)
        torso[..., :3][cloth] = INK
        # Opaque tights: legs sit in the lower half of both side strips.
        for x0, x1 in ((0.0, 0.24), (0.762, 1.0)):
            legs = box(pixels, x0, 0.495, x1, 1.0)
            tint(legs, INK * 0.5, PLUM * 1.1)
    elif name == "F00_008_01_Tops_01":
        white = light(rgb)[..., 0] > 0.55
        tint(pixels, INK * 0.6, PLUM * 2.1)
        sleeves = np.zeros(white.shape, bool)
        sleeves[: int(0.22 * white.shape[0])] = True
        pixels[..., :3][white & ~sleeves] = GOLD
    elif name == "F00_001_01_Bottoms_01":
        tint(pixels, INK * 0.4, PLUM * 1.9)
        belt = box(pixels, 0, 0.33, 1, 0.385)
        tint(belt, GOLD * 0.35, GOLD * 2.2)
    elif name == "F00_006_01_Shoes_01":
        tint(pixels, INK * 0.4, PLUM * 1.3)
    elif name == "F00_000_00_EyeHighlight_00":
        # Drop the star sparkles and keep the round catchlight.
        columns = np.arange(pixels.shape[1]) / pixels.shape[1]
        rows = np.arange(pixels.shape[0])[:, None] / pixels.shape[0]
        keep = ((np.abs(columns - 0.485) < 0.035) | (np.abs(columns - 1.0) < 0.035)) & (rows > 0.45) & (rows < 0.6)
        pixels[..., 3] *= keep
    elif name == "F00_000_Hair_00_03":
        pixels[..., 3] = 0
    elif name == "F00_000_Hair_00_05":
        tint(pixels, GOLD * 0.35, GOLD * 1.15)
    elif name == "F00_000_Hair_00_06":
        tint(pixels, INK * 0.5, PLUM * 1.6)
    return pixels


def main(source, target):
    doc, blob = read_glb(source)
    chunks = [bytes(blob[v.get("byteOffset", 0) :][: v["byteLength"]]) for v in doc["bufferViews"]]

    for image in doc["images"]:
        picture = Image.open(io.BytesIO(chunks[image["bufferView"]]))
        name = image["name"]
        mode = "RGBA" if picture.mode in ("RGBA", "LA", "P") else "RGB"
        pixels = np.asarray(picture.convert("RGBA"), np.float32).copy()
        pixels = np.clip(restyle(name, pixels), 0, 255).astype(np.uint8)
        picture = Image.fromarray(pixels, "RGBA").convert(mode)
        limit = 128 if name == "Thumbnail" else 1024
        if name.endswith("_nml"):
            limit = 512
        picture.thumbnail((limit, limit), Image.LANCZOS)
        out = io.BytesIO()
        picture.save(out, "PNG")
        chunks[image["bufferView"]] = out.getvalue()
        image["mimeType"] = "image/png"

    # A longer skirt: stretch its vertices down from the waist.
    skirt = next(i for i, m in enumerate(doc["materials"]) if "Bottoms" in m["name"])
    for mesh in doc["meshes"]:
        for part in mesh["primitives"]:
            if part["material"] != skirt:
                continue
            accessor = doc["accessors"][part["attributes"]["POSITION"]]
            view = accessor["bufferView"]
            data = np.frombuffer(chunks[view], np.float32).reshape(-1, 3).copy()
            start = accessor.get("byteOffset", 0) // 12
            used = np.unique(index_values(doc, chunks, part["indices"])) + start
            ys = data[used, 1]
            top = ys.max()
            data[used, 1] = top - (top - ys) * SKIRT_LENGTH
            centre = data[used][:, [0, 2]].mean(axis=0)
            depth = ((top - ys) / (top - ys.min()))[:, None]
            data[used[:, None], [0, 2]] = centre + (data[used][:, [0, 2]] - centre) * (1 - 0.06 * depth)
            chunks[view] = data.tobytes()
            accessor["min"] = data[start : start + accessor["count"]].min(axis=0).tolist()
            accessor["max"] = data[start : start + accessor["count"]].max(axis=0).tolist()

    for node in doc["nodes"]:
        name = node.get("name", "")
        if name == "J_Bip_C_Head":
            node["scale"] = [0.87, 0.93, 0.87]
        elif name in ("J_Bip_L_LowerLeg", "J_Bip_R_LowerLeg", "J_Bip_L_Foot", "J_Bip_R_Foot"):
            node["translation"][1] *= 1.07
        elif name == "J_Bip_C_Hips":
            node["translation"][1] *= 1.06

    meta = doc["extensions"]["VRM"]["meta"]
    meta["title"] = "Cai Lin"
    meta["author"] = "VRoid (AvatarSample_B), restyled for AI DeskCom"
    write_glb(target, doc, chunks)


def index_values(doc, chunks, index):
    accessor = doc["accessors"][index]
    kind = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32}[accessor["componentType"]]
    data = np.frombuffer(chunks[accessor["bufferView"]], np.uint8)
    offset = accessor.get("byteOffset", 0)
    return np.frombuffer(data[offset:].tobytes(), kind, accessor["count"]).astype(np.int64)


SKIRT_LENGTH = 1.75

if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
