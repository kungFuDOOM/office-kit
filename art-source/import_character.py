#!/usr/bin/env python3
"""Turns a sprite sheet (and optionally a portrait) into a character of the office. See CHARACTERS.md.

    python3 art-source/import_character.py --id my-bot --sheet raw_sheet.png [--portrait raw_portrait.png] [--register]

The sheet is 6 columns (2 idle, 4 walk) by 4 rows (down, up, left, right), either on solid #FF00FF magenta at any
resolution, or an already transparent 288x192 RGBA PNG, which is only cleaned. Magenta art is sampled back onto its
pixel grid, keyed, aligned so that the feet sit on row 45 of every 48x48 cell, given a one pixel breathing bob for
the second idle frame, and limited to a small palette.

Writes public/assets/characters/<id>.png (288x192) and public/assets/portraits/<id>.png (96x96), both RGBA with
binary alpha and no metadata. Without --portrait, the bust is cut from the sheet. Needs Pillow and NumPy.
"""

import argparse
import json
import re
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image

CELL = 48
COLUMNS, ROWS = 6, 4
SHEET_W, SHEET_H = CELL * COLUMNS, CELL * ROWS
FOOT_Y = 45  # lowest foot pixel; anchorY is 46
FACINGS = ("down", "up", "left", "right")
MAX_SPRITE_W, MAX_SPRITE_H = 46, 45
MIN_SPRITE_H, SMALL_TARGET_H = 28, 40
SHEET_COLORS, PORTRAIT_COLORS = 36, 48
OUTLINE = (24, 20, 26)
ID_PATTERN = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}")


class ImportFailed(Exception):
    """A problem with the input, explained in the message."""


# Reading the source art


def load_rgba(path: Path) -> np.ndarray:
    try:
        with Image.open(path) as image:
            return np.array(image.convert("RGBA"))
    except OSError as error:
        raise ImportFailed(f"{path}: cannot read this image ({error})") from error


def is_transparent(rgba: np.ndarray) -> bool:
    return float((rgba[..., 3] < 128).mean()) > 0.2


def on_magenta(rgba: np.ndarray) -> np.ndarray:
    """RGB with transparent parts painted magenta, so that every input takes the same path."""
    rgb = rgba[..., :3].copy()
    rgb[rgba[..., 3] < 128] = (255, 0, 255)
    return rgb


def require_magenta(rgb: np.ndarray, path: Path) -> None:
    border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]]).astype(np.int16)
    r, g, b = border[:, 0], border[:, 1], border[:, 2]
    share = float(((r > 155) & (b > 145) & (g < 90)).mean())
    if share < 0.6:
        raise ImportFailed(f"{path}: the background must be solid #FF00FF magenta (or transparent)")


# Sampling onto the pixel grid


def sample_grid(rgb: np.ndarray, x0: float, y0: float, step: float, gw: int, gh: int) -> np.ndarray:
    """Reads a gw x gh pixel grid whose pixels are `step` source pixels wide, starting at (x0, y0).

    Picks the sub-pixel phase with the least variation inside the pixels, then takes the median of 3x3 samples from
    the inner core of each pixel, which skips the soft edges between them.
    """
    h, w = rgb.shape[:2]

    def take(fx: float, fy: float, ox: float, oy: float) -> np.ndarray:
        xs = np.floor(x0 + (np.arange(gw) + fx) * step + ox).astype(int)
        ys = np.floor(y0 + (np.arange(gh) + fy) * step + oy).astype(int)
        picked = rgb[np.ix_(np.clip(ys, 0, h - 1), np.clip(xs, 0, w - 1))].copy()
        picked[(ys < 0) | (ys >= h), :] = (255, 0, 255)
        picked[:, (xs < 0) | (xs >= w)] = (255, 0, 255)
        return picked

    best = (0.0, 0.0)
    if step >= 2:  # at native size there is no phase to find
        # Smallest shifts first, so that a tie keeps the grid where it is.
        shifts = [f * step for f in (0.0, -0.1, 0.1, -0.2, 0.2, -0.3, 0.3, -0.4, 0.4)]
        lowest = float("inf")
        for oy in shifts:
            for ox in shifts:
                a = take(0.35, 0.35, ox, oy).astype(np.float32)
                b = take(0.65, 0.65, ox, oy).astype(np.float32)
                c = take(0.65, 0.35, ox, oy).astype(np.float32)
                d = take(0.35, 0.65, ox, oy).astype(np.float32)
                score = float((np.abs(a - b) + np.abs(c - d)).mean())
                if score < lowest:
                    lowest, best = score, (ox, oy)

    core = (0.38, 0.50, 0.62)
    samples = [take(fx, fy, *best) for fy in core for fx in core]
    return np.median(np.stack(samples), axis=0).astype(np.uint8)


# Keying and cleaning


def dilate4(mask: np.ndarray) -> np.ndarray:
    out = np.zeros_like(mask)
    out[1:, :] |= mask[:-1, :]
    out[:-1, :] |= mask[1:, :]
    out[:, 1:] |= mask[:, :-1]
    out[:, :-1] |= mask[:, 1:]
    return out


def components(mask: np.ndarray) -> list[list[tuple[int, int]]]:
    """8-connected groups of set pixels."""
    h, w = mask.shape
    seen = np.zeros_like(mask)
    found = []
    for start_y, start_x in zip(*np.nonzero(mask)):
        if seen[start_y, start_x]:
            continue
        seen[start_y, start_x] = True
        points = [(int(start_y), int(start_x))]
        index = 0
        while index < len(points):
            cy, cx = points[index]
            index += 1
            for ny in range(max(0, cy - 1), min(h, cy + 2)):
                for nx in range(max(0, cx - 1), min(w, cx + 2)):
                    if mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        points.append((ny, nx))
        found.append(points)
    return found


def key_and_clean(rgb: np.ndarray, keep_bottom_touch: bool = False) -> np.ndarray:
    """Removes the magenta background, its fringe, dark spill, and detached specks and watermarks."""
    h, w = rgb.shape[:2]
    r, g, b = (rgb[..., i].astype(np.int16) for i in range(3))
    # Flood filled from the border; loose enough for soft backgrounds without eating plum or violet.
    soft = (r > 155) & (b > 145) & (g < 65) & (np.abs(r - b) < 65)
    # Strict, for holes enclosed by the figure, such as the gap between an arm and the body.
    pure = (r > 215) & (b > 210) & (g < 45) & (np.abs(r - b) < 40)
    open_ = soft | pure

    bg = np.zeros((h, w), dtype=bool)
    bg[0, :], bg[-1, :], bg[:, 0], bg[:, -1] = open_[0, :], open_[-1, :], open_[:, 0], open_[:, -1]
    queue = deque(zip(*np.nonzero(bg)))
    while queue:
        cy, cx = queue.popleft()
        for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
            if 0 <= ny < h and 0 <= nx < w and open_[ny, nx] and not bg[ny, nx]:
                bg[ny, nx] = True
                queue.append((ny, nx))
    bg |= pure

    for _ in range(2):  # magenta tinted halo
        fringe = (r > 110) & (b > 100) & (g < np.minimum(r, b) - 28) & (np.abs(r - b) < 65)
        bg |= ~bg & dilate4(bg) & fringe

    clean = rgb.copy()
    spill = (r < 115) & (b < 115) & (g < 48) & (r > g + 16) & (b > g + 16)
    clean[~bg & dilate4(bg) & spill] = OUTLINE

    rgba = np.dstack([clean, np.where(bg, 0, 255).astype(np.uint8)])

    groups = components(~bg)
    if not groups:
        return rgba
    largest = max(len(points) for points in groups)
    margin = max(6, min(h, w) // 6)
    for points in groups:
        area = len(points)
        if area == largest:
            continue
        on_border = any(
            x in (0, w - 1) or y == 0 or (y == h - 1 and not keep_bottom_touch) for y, x in points
        )
        in_corner = all((x < margin or x >= w - margin) and (y < margin or y >= h - margin) for y, x in points)
        if (
            area <= 3
            or (on_border and area < max(35, largest * 0.15))
            or (in_corner and area < max(40, largest * 0.10))
        ):
            for y, x in points:
                rgba[y, x] = 0
    return rgba


def finish(rgba: np.ndarray, colors: int) -> np.ndarray:
    """Binary alpha, black under transparency, and at most `colors` colors."""
    mask = rgba[..., 3] >= 128
    out = np.zeros_like(rgba)
    out[mask, :3] = rgba[mask, :3]
    out[mask, 3] = 255
    pixels = out[mask][:, :3]
    if len(pixels) and len(np.unique(pixels, axis=0)) > colors:
        strip = Image.fromarray(pixels.reshape(1, -1, 3))
        reduced = strip.quantize(colors=colors, method=Image.Quantize.MAXCOVERAGE, dither=Image.Dither.NONE)
        out[mask, :3] = np.array(reduced.convert("RGB"))[0]
    return out


def crop_tight(rgba: np.ndarray) -> np.ndarray:
    ys, xs = np.nonzero(rgba[..., 3])
    if len(ys) == 0:
        return rgba[:0, :0]
    return rgba[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1].copy()


# Finding the 24 sprites


def bands(line: np.ndarray) -> list[tuple[int, int]]:
    """Runs of True as (start, end), end excluded."""
    edges = np.flatnonzero(np.diff(np.concatenate([[0], line.astype(np.int8), [0]])))
    return [(int(a), int(b)) for a, b in zip(edges[::2], edges[1::2])]


def equal_parts(length: int, count: int) -> list[tuple[int, int]]:
    return [(round(i * length / count), round((i + 1) * length / count)) for i in range(count)]


def find_slots(fg: np.ndarray) -> list[list[tuple[int, int, int, int]]]:
    """(x0, y0, x1, y1) of every sprite, by the gaps between them, or else by equal cells."""
    h, w = fg.shape
    rows = bands(fg.any(axis=1))
    if len(rows) != ROWS:
        print(f"note: found {len(rows)} rows of art instead of {ROWS}, cutting equal cells", file=sys.stderr)
        rows = equal_parts(h, ROWS)
    slots = []
    for number, (y0, y1) in enumerate(rows):
        columns = bands(fg[y0:y1].any(axis=0))
        if len(columns) != COLUMNS:
            print(f"note: row {number + 1} has {len(columns)} shapes, cutting equal cells", file=sys.stderr)
            columns = equal_parts(w, COLUMNS)
        row = []
        for column, (x0, x1) in enumerate(columns):
            ys, xs = np.nonzero(fg[y0:y1, x0:x1])
            if len(ys) == 0:
                raise ImportFailed(f"the sheet has no sprite in row {number + 1}, column {column + 1}")
            row.append((x0 + int(xs.min()), y0 + int(ys.min()), x0 + int(xs.max()) + 1, y0 + int(ys.max()) + 1))
        slots.append(row)
    return slots


def extract_sprites(rgb: np.ndarray, height: int | None) -> list[list[np.ndarray]]:
    h, w = rgb.shape[:2]
    # Source pixels per game pixel if the sheet fills the image as asked for in the prompt.
    layout = max(1.0, min(w / SHEET_W, h / SHEET_H))
    coarse_w, coarse_h = round(w / layout), round(h / layout)
    coarse = key_and_clean(sample_grid(rgb, 0, 0, layout, coarse_w, coarse_h))
    slots = find_slots(coarse[..., 3] > 0)

    boxes = [box for row in slots for box in row]
    tallest = max(y1 - y0 for _, y0, _, y1 in boxes)
    widest = max(x1 - x0 for x0, _, x1, _ in boxes)
    scale = 1.0  # size of a sprite pixel in coarse pixels
    if height:
        scale = tallest / height
    elif tallest < MIN_SPRITE_H:
        scale = tallest / SMALL_TARGET_H
        print(f"note: the sprites are small in their cells, enlarging them to {SMALL_TARGET_H}px", file=sys.stderr)
    fit = max(scale, tallest / MAX_SPRITE_H, widest / MAX_SPRITE_W)
    if fit > scale:
        print("note: shrinking the sprites to fit the 48x48 cell", file=sys.stderr)
        scale = fit
    step = max(1.0, layout * scale)

    sprites = []
    for row in slots:
        cut = []
        for x0, y0, x1, y1 in row:
            # A margin of two game pixels around the coarse box, kept on the same grid.
            gw = int(np.ceil((x1 - x0) * layout / step)) + 4
            gh = int(np.ceil((y1 - y0) * layout / step)) + 4
            sampled = sample_grid(rgb, x0 * layout - 2 * step, y0 * layout - 2 * step, step, gw, gh)
            sprite = crop_tight(key_and_clean(sampled))[:CELL, :CELL]
            if not sprite.size:
                raise ImportFailed("a sprite vanished while cleaning; check the background and the sprite size")
            cut.append(sprite)
        sprites.append(cut)
    return sprites


# Building the sheet


def place(sprite: np.ndarray, dx: int = 0) -> np.ndarray:
    """A 48x48 cell with the feet on FOOT_Y and the head and torso centred on x = 24."""
    h, w = sprite.shape[:2]
    _, xs = np.nonzero(sprite[: max(4, round(h * 0.65)), :, 3])
    centre = int(round(float(np.median(xs)))) if len(xs) else w // 2
    x = max(0, min(CELL - w, CELL // 2 - centre + dx))
    y = max(0, min(CELL - h, FOOT_Y - h + 1))
    cell = np.zeros((CELL, CELL, 4), dtype=np.uint8)
    cell[y : y + h, x : x + w] = sprite
    return cell


def place_like(sprite: np.ndarray, reference: np.ndarray) -> np.ndarray:
    """Places within one pixel of the usual spot, wherever the head matches the reference best, to stop jitter."""
    ys, _ = np.nonzero(reference[..., 3])
    band = slice(int(ys.min()), int(ys.min()) + 14)
    wanted_alpha = reference[band, :, 3] > 0
    wanted_rgb = reference[band, :, :3].astype(np.int32)

    def score(dx: int) -> float:
        cell = place(sprite, dx)
        alpha = cell[band, :, 3] > 0
        if alpha.shape != wanted_alpha.shape:
            return float("inf")
        both = wanted_alpha & alpha
        color = np.abs(wanted_rgb[both] - cell[band, :, :3].astype(np.int32)[both]).mean() if both.any() else 255.0
        return int((wanted_alpha ^ alpha).sum()) * 120 + float(color) * 4 + abs(dx) * 0.5

    return place(sprite, min((0, -1, 1), key=score))


def idle_bob(cell: np.ndarray, split: float = 0.74) -> np.ndarray:
    """The second idle frame: the upper body one pixel lower, the feet where they were."""
    ys, _ = np.nonzero(cell[..., 3])
    cut = int(ys.min()) + int(round((int(ys.max()) - int(ys.min()) + 1) * split))
    out = np.zeros_like(cell)
    out[cut:] = cell[cut:]
    upper = cell[:cut]
    end = min(CELL, cut + 1)
    mask = upper[: end - 1, :, 3] > 0
    out[1:end][mask] = upper[: end - 1][mask]
    return out


def build_sheet(path: Path, height: int | None) -> np.ndarray:
    source = load_rgba(path)
    if source.shape[:2] == (SHEET_H, SHEET_W) and is_transparent(source):
        # Finished pixel art: keep every pixel where its artist put it.
        return finish(source, SHEET_COLORS)
    rgb = on_magenta(source)
    require_magenta(rgb, path)

    sheet = np.zeros((SHEET_H, SHEET_W, 4), dtype=np.uint8)
    for row, sprites in enumerate(extract_sprites(rgb, height)):
        first = place(sprites[0])
        # Column 1 of the source is replaced by the breathing frame, which never flickers.
        cells = [first, idle_bob(first)] + [place_like(sprite, first) for sprite in sprites[2:]]
        for column, cell in enumerate(cells):
            sheet[row * CELL : (row + 1) * CELL, column * CELL : (column + 1) * CELL] = cell
    return finish(sheet, SHEET_COLORS)


# Portraits


def build_portrait(path: Path, grid: int) -> np.ndarray:
    source = load_rgba(path)
    if source.shape[:2] == (96, 96) and is_transparent(source):
        return finish(source, PORTRAIT_COLORS)
    rgb = on_magenta(source)
    require_magenta(rgb, path)

    h, w = rgb.shape[:2]
    side = max(h, w)
    square = np.full((side, side, 3), (255, 0, 255), dtype=np.uint8)
    square[side - h :, (side - w) // 2 : (side - w) // 2 + w] = rgb
    bust = crop_tight(key_and_clean(sample_grid(square, 0, 0, side / grid, grid, grid), keep_bottom_touch=True))
    if not bust.size:
        raise ImportFailed(f"{path}: nothing left after removing the background")

    canvas = np.zeros((grid, grid, 4), dtype=np.uint8)
    bh, bw = bust.shape[:2]
    canvas[grid - bh :, (grid - bw) // 2 : (grid - bw) // 2 + bw] = bust
    canvas = finish(canvas, PORTRAIT_COLORS)
    zoom = 96 // grid
    return canvas.repeat(zoom, axis=0).repeat(zoom, axis=1)


def portrait_from_sheet(sheet: np.ndarray) -> np.ndarray:
    """Head and shoulders of the first down facing frame, three times as large."""
    figure = crop_tight(sheet[:CELL, :CELL])
    if not figure.size:
        raise ImportFailed("the first frame of the sheet is empty, so no portrait can be cut from it")
    h, w = figure.shape[:2]
    bust_h = max(1, min(32, round(h * 0.66)))
    _, xs = np.nonzero(figure[:bust_h, :, 3])
    bust_w = min(32, w)
    left = max(0, min(w - bust_w, int(round(float(np.median(xs)))) - bust_w // 2))
    bust = figure[:bust_h, left : left + bust_w]

    canvas = np.zeros((32, 32, 4), dtype=np.uint8)
    canvas[32 - bust_h :, (32 - bust_w) // 2 : (32 - bust_w) // 2 + bust_w] = bust
    return canvas.repeat(3, axis=0).repeat(3, axis=1)


# Writing


def save_png(rgba: np.ndarray, path: Path) -> None:
    """A fresh image from the pixels alone, so no metadata of the source survives."""
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba).save(path, format="PNG", optimize=True)


def character_entry(sprite_id: str) -> dict:
    columns = {"idle": (0, 1), "walk": (2, 3, 4, 5)}
    return {
        "sheet": f"assets/characters/{sprite_id}.png",
        "portrait": f"assets/portraits/{sprite_id}.png",
        "frameWidth": CELL,
        "frameHeight": CELL,
        "anchorX": 24,
        "anchorY": 46,
        "animations": {
            name: {facing: [[column, row] for column in frames] for row, facing in enumerate(FACINGS)}
            for name, frames in columns.items()
        },
    }


def read_json(path: Path, kind: type):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ImportFailed(f"{path}: cannot read this file ({error})") from error
    if not isinstance(data, kind):
        raise ImportFailed(f"{path}: unexpected content")
    return data


def is_stock(sprite_id: str) -> bool:
    return sprite_id == "owner" or re.fullmatch(r"worker-(0[1-9]|1[0-2])", sprite_id) is not None


def registration(root: Path, sprite_id: str) -> list[tuple[Path, str]]:
    """The new content of the two files that make the game and the config know a sprite."""
    world_path = root / "public" / "assets" / "world.json"
    world = read_json(world_path, dict)
    if not isinstance(world.get("characters"), dict):
        raise ImportFailed(f"{world_path}: has no characters")
    world["characters"][sprite_id] = character_entry(sprite_id)
    writes = [(world_path, json.dumps(world, indent=1) + "\n")]

    if not is_stock(sprite_id):
        list_path = root / "src" / "config" / "custom-sprites.json"
        names = read_json(list_path, list) if list_path.is_file() else []
        if sprite_id not in names:
            writes.append((list_path, json.dumps([*names, sprite_id], indent=1) + "\n"))
    return writes


def main() -> int:
    parser = argparse.ArgumentParser(description="Import a character sprite sheet and portrait into the office.")
    parser.add_argument("--id", required=True, help="sprite id: lower case letters, digits, - or _")
    parser.add_argument("--sheet", required=True, type=Path, help="6x4 sheet on magenta, or transparent 288x192")
    parser.add_argument("--portrait", type=Path, help="bust on magenta, or transparent 96x96")
    parser.add_argument("--register", action="store_true", help="add the sprite to the game")
    parser.add_argument("--repo-root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--height", type=int, help="force the height of the figure in pixels, 20 to 45")
    parser.add_argument("--portrait-grid", type=int, choices=(48, 96), default=48, help="pixel grid of the portrait")
    args = parser.parse_args()

    if not ID_PATTERN.fullmatch(args.id):
        parser.error("--id takes lower case letters, digits, - or _, at most 32")
    if args.height is not None and not 20 <= args.height <= MAX_SPRITE_H:
        parser.error(f"--height must be between 20 and {MAX_SPRITE_H}")

    root = args.repo_root.resolve()
    assets = root / "public" / "assets"
    try:
        # Everything is prepared first, so a failure leaves the repo as it was.
        sheet = build_sheet(args.sheet, args.height)
        portrait = build_portrait(args.portrait, args.portrait_grid) if args.portrait else portrait_from_sheet(sheet)
        writes = registration(root, args.id) if args.register else []

        sheet_path = assets / "characters" / f"{args.id}.png"
        portrait_path = assets / "portraits" / f"{args.id}.png"
        save_png(sheet, sheet_path)
        save_png(portrait, portrait_path)
        print(f"wrote {sheet_path}")
        print(f"wrote {portrait_path}" + ("" if args.portrait else " (cut from the sheet)"))
        for path, content in writes:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
            print(f"updated {path}")
    except (ImportFailed, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
