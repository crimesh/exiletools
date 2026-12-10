#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=11", "zstandard>=0.23"]
# ///
"""Decode PoB's passive tree art into files a webview can read.

PoB ships zstd DDS texture arrays and plain PNG connector strips; browsers read neither. Each array
becomes one WebP grid and the renderer reads `atlas.json` for the slice offsets.

Usage: tree.py <pob-tree-dir> <out-dir> [only-stem,...]
"""

import io
import json
import math
import sys
from pathlib import Path

import zstandard
from PIL import Image

# The 35 class plates are 1500x1500 paintings and the canvas draws one class at a time.
PLATES = "ascendancy-background_1500_1500_BC7"
PLATE_DIR = "plates"
CONNECTOR_DIR = "connectors"
# `BGTreeActive` carries the class marker, rotated toward the start node. `BGTree` is it painted
# out.
CENTRE = {"background_1024_1024_BC7": ["Background2"], "ascendancy-background_4000_4000_BC7": ["BGTree", "BGTreeActive"]}

# Dark low-contrast paintings: 88 holds the gradients at a quarter of lossless (mastery 21 MB ->
# 5.6 MB, icons 8.4 MB -> 2.1 MB). Method 6 is 20x slower for 1%.
WEBP = {"quality": 88, "method": 4}
# Full-screen art, banding would show.
WEBP_ART = {"quality": 92, "method": 4}

HEADER = 148  # DDS magic + DDS_HEADER + DDS_HEADER_DXT10
BLOCK_BYTES = {28: 4, 71: 8, 98: 16}  # RGBA8, BC1, BC7
BLOCK_DIM = {28: 1, 71: 4, 98: 4}


def u32(dds: bytes, offset: int) -> int:
    return int.from_bytes(dds[offset : offset + 4], "little")


def decode(dds: bytes) -> tuple[int, int, list[Image.Image]]:
    """One DDS texture array as (width, height, per-slice images), top mip only."""
    if len(dds) < HEADER or dds[:4] != b"DDS ":
        raise ValueError("not a DDS file")
    if dds[84:88] != b"DX10":
        raise ValueError(f"only DX10 headers are supported, got {dds[84:88]!r}")

    height, width, mips = u32(dds, 12), u32(dds, 16), u32(dds, 28)
    dxgi, array_size = u32(dds, 128), u32(dds, 140)
    if dxgi not in BLOCK_BYTES:
        raise ValueError(f"unsupported DXGI format {dxgi}")
    block, dim = BLOCK_BYTES[dxgi], BLOCK_DIM[dxgi]

    # Each slice carries its full mip chain, so the stride to the next slice's mip 0 is the chain.
    chain, top = 0, 0
    mw, mh = width, height
    for level in range(max(mips, 1)):
        size = math.ceil(mw / dim) * math.ceil(mh / dim) * block
        chain += size
        if level == 0:
            top = size
        mw, mh = max(mw // 2, 1), max(mh // 2, 1)

    data = dds[HEADER:]
    images = []
    for i in range(array_size):
        single = bytearray(dds[:HEADER])
        single[140:144] = (1).to_bytes(4, "little")  # arraySize = 1, Pillow reads one slice
        start = i * chain
        if start + top > len(data):
            raise ValueError("truncated texture array")
        image = Image.open(io.BytesIO(bytes(single) + data[start : start + top]))
        image.load()
        # BC1 has no alpha, so force opaque rather than trust what the decoder leaves.
        images.append(image.convert("RGB").convert("RGBA") if dxgi == 71 else image.convert("RGBA"))
    return width, height, images


def save_webp(image: Image.Image, path: Path, **options) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, **options)


def main() -> int:
    if len(sys.argv) not in (3, 4):
        print("usage: tree.py <pob-tree-dir> <out-dir> [only-stem,...]", file=sys.stderr)
        return 2
    src, dst = Path(sys.argv[1]), Path(sys.argv[2])
    only = sys.argv[3].split(",") if len(sys.argv) == 4 else None
    dst.mkdir(parents=True, exist_ok=True)
    # Drop sheets from an older run, which were PNGs and are now read by nothing.
    for stale in dst.glob("*.png"):
        stale.unlink()

    tree = json.loads((src / "tree.json").read_text())
    coords, assets = tree["ddsCoords"], tree["assets"]
    zstd = zstandard.ZstdDecompressor()
    sheets = {}
    art = {}
    for file, entries in coords.items():
        stem = file.removesuffix(".zst").removesuffix(".dds")
        if only is not None and not any(stem.startswith(prefix) for prefix in only):
            continue
        try:
            width, height, images = decode(zstd.decompress((src / file).read_bytes()))
        except (ValueError, OSError) as error:
            # An atlas we cannot decode is skipped: the renderer falls back to shapes.
            print(f"skip {file}: {error}", file=sys.stderr)
            continue

        if stem in CENTRE:
            for name in CENTRE[stem]:
                index = entries.get(name)
                # ddsCoords numbers slices from 1, like tree.json everywhere else.
                if not isinstance(index, int) or index > len(images):
                    continue
                path = f"centre/{name}.webp"
                save_webp(images[index - 1], dst / path, **WEBP_ART)
                art[name] = {"file": path}
            continue

        if stem == PLATES:
            # One file per plate: the canvas draws one class and ascendancy, never all 35.
            for name, index in entries.items():
                if not isinstance(index, int) or index > len(images):
                    continue
                path = f"{PLATE_DIR}/{name}.webp"
                save_webp(images[index - 1], dst / path, **WEBP_ART)
                art[name] = {"file": path}
            print(f"{stem}: {len(images)} plates, one file each")
            continue

        # A grid, not one long strip: 354 icons side by side would be a 45k-pixel-wide texture.
        slices = len(images)
        cols = math.ceil(math.sqrt(slices))
        rows = math.ceil(slices / cols)
        sheet = Image.new("RGBA", (cols * width, rows * height))
        for i, image in enumerate(images):
            sheet.paste(image, ((i % cols) * width, (i // cols) * height))
        save_webp(sheet, dst / f"{stem}.webp", **WEBP)

        sheets[stem] = {
            "file": f"{stem}.webp",
            "cellWidth": width,
            "cellHeight": height,
            "cols": cols,
            "slices": slices,
            "index": {name: n for name, n in entries.items() if isinstance(n, int)},
        }
        print(f"{stem}: {slices} slices of {width}x{height}")

    # Plain PNGs, one per name. CharacterPlanned is the same shapes for PoB's compare mode.
    connectors = {}
    for name, spec in assets.items():
        file = spec[0]
        if not file.startswith(("Character_", "CharacterAscendancy_")):
            continue
        path = f"{CONNECTOR_DIR}/{name}.webp"
        with Image.open(src / file) as image:
            save_webp(image.convert("RGBA"), dst / path, **WEBP)
            connectors[name] = {"file": path, "width": image.width, "height": image.height}
    print(f"connectors: {len(connectors)}")

    atlas = {"sheets": sheets, "art": art, "connectors": connectors}
    (dst / "atlas.json").write_text(json.dumps(atlas, sort_keys=True, separators=(",", ":")))
    print(f"atlas.json: {len(sheets)} sheets, {len(art)} art files, {len(connectors)} connectors")
    return 0


if __name__ == "__main__":
    sys.exit(main())
