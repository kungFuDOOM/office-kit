#!/usr/bin/env python3
"""
Paints the neutral characters of the Office Starter Kit: the owner and twelve office workers.

Every character is drawn over the same plain mannequin pose mask (pose_mask.png, 5 poses by
3 directions, 36x45 pixels each), so all of them walk the same way. Only PIL and numpy are needed.

  public/assets/characters/<name>.png   288x192, 6 columns by 4 rows of 48x48 frames
  public/assets/portraits/<name>.png    96x96

Run it from anywhere: python3 art-source/build_generic_workers.py
"""

from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parent / "public" / "assets"
MASK_PATH = HERE / "pose_mask.png"

SLOT_W, SLOT_H = 36, 45
CELL = 48
FOOT_Y = 45
OUTLINE = (38, 27, 36)

SKIN = {
    "porcelain": (253, 219, 190),
    "peach": (244, 194, 152),
    "sand": (226, 172, 122),
    "olive": (199, 148, 100),
    "amber": (171, 114, 74),
    "umber": (133, 85, 58),
    "espresso": (97, 62, 46),
}
HAIR = {
    "black": (44, 38, 46),
    "darkbrown": (76, 50, 38),
    "brown": (122, 80, 48),
    "auburn": (142, 66, 44),
    "blond": (218, 178, 100),
    "sandy": (176, 138, 90),
    "grey": (150, 148, 156),
    "white": (222, 220, 224),
}

# name: skin, hair style, hair color, outfit, main color, shirt color, pants, shoes, extras
CHARACTERS = {
    "owner": ("sand", "swept", "darkbrown", "blazer", (48, 74, 118), (186, 214, 238), (64, 62, 76), (92, 60, 44), ()),
    "worker-01": ("umber", "crop", "black", "blazer", (92, 96, 108), (240, 236, 224), (60, 62, 74), (44, 38, 44), ("glasses",)),
    "worker-02": ("porcelain", "bob", "auburn", "sweater", (64, 128, 110), (232, 228, 214), (70, 62, 60), (60, 44, 40), ()),
    "worker-03": ("olive", "ponytail", "black", "button", (214, 226, 240), (214, 226, 240), (56, 70, 104), (86, 56, 42), ()),
    "worker-04": ("peach", "curly", "brown", "hoodie", (206, 112, 72), (244, 236, 220), (74, 84, 112), (226, 222, 214), ()),
    "worker-05": ("amber", "bun", "darkbrown", "cardigan", (132, 92, 140), (244, 232, 216), (62, 54, 64), (70, 46, 40), ()),
    "worker-06": ("porcelain", "side", "blond", "vest", (78, 92, 66), (226, 232, 238), (148, 128, 98), (96, 64, 44), ("glasses",)),
    "worker-07": ("espresso", "afro", "black", "sweater", (222, 170, 62), (244, 236, 220), (66, 74, 100), (52, 40, 40), ()),
    "worker-08": ("sand", "long", "black", "blazer", (138, 52, 66), (242, 236, 228), (52, 50, 60), (40, 34, 40), ()),
    "worker-09": ("peach", "buzz", "sandy", "button", (112, 156, 112), (112, 156, 112), (90, 78, 68), (72, 50, 40), ("glasses",)),
    "worker-10": ("umber", "braids", "darkbrown", "cardigan", (60, 120, 156), (246, 240, 228), (80, 74, 88), (214, 208, 200), ()),
    "worker-11": ("olive", "side", "grey", "vest", (98, 70, 58), (188, 204, 228), (70, 70, 82), (52, 40, 40), ()),
    "worker-12": ("porcelain", "long", "white", "hoodie", (96, 104, 164), (232, 232, 242), (58, 58, 70), (200, 196, 204), ("glasses",)),
}


def shade(color, factor):
    """Darker below 1, lighter above 1."""
    if factor <= 1:
        return tuple(int(c * factor) for c in color)
    return tuple(int(c + (255 - c) * (factor - 1)) for c in color)


def ramp(color):
    return {"hi": shade(color, 1.22), "mid": color, "sh": shade(color, 0.76), "seam": shade(color, 0.58)}


def put(canvas, x, y, color):
    if 0 <= x < SLOT_W and 0 <= y < SLOT_H:
        canvas[y, x] = (*color, 255)


def read_pose(mask, row, col):
    slot = mask[row * SLOT_H:(row + 1) * SLOT_H, col * SLOT_W:(col + 1) * SLOT_W]

    def is_color(rgb):
        return (slot[..., 0] == rgb[0]) & (slot[..., 1] == rgb[1]) & (slot[..., 2] == rgb[2])

    bg = is_color((255, 0, 255))
    line = is_color((18, 18, 22))
    grey = is_color((156, 160, 166))
    light = is_color((216, 220, 227))
    dark = is_color((94, 98, 107))
    near_bg = np.roll(bg, 1, 0) | np.roll(bg, -1, 0) | np.roll(bg, 1, 1) | np.roll(bg, -1, 1)
    rows = np.arange(SLOT_H)[:, None]
    return {
        "edge": line & near_bg,
        "inner": line & ~near_bg,
        "grey": grey,
        "far": dark,
        "fill": light | dark | (grey & (rows >= 22)),
        "head": (grey & (rows <= 21)),
    }


# ---------------------------------------------------------------------------
# Body
# ---------------------------------------------------------------------------

def paint_body(canvas, pose, direction, col, look):
    skin, _, _, outfit, main, shirt, pants, shoes, _ = look
    skin_c = ramp(SKIN[skin])
    main_c, shirt_c, pants_c, shoe_c = ramp(main), ramp(shirt), ramp(pants), ramp(shoes)
    # A vest has shirt sleeves.
    sleeve = shirt_c if outfit == "vest" else main_c
    rows = np.arange(SLOT_H)[:, None]
    body = (pose["fill"] | pose["inner"]) & (rows >= 21)

    for y, x in zip(*np.where(pose["edge"] & (rows >= 21))):
        put(canvas, x, y, OUTLINE)

    bottom = {}
    for x in range(SLOT_W):
        ys = np.where(body[31:, x])[0]
        if len(ys):
            bottom[x] = 31 + int(ys.max())

    for y, x in zip(*np.where(body)):
        seam = bool(pose["inner"][y, x])
        far = bool(pose["far"][y, x])
        waist = bool(pose["grey"][y, x]) and y >= 26
        front = direction != "right"
        limit = 31 if front else 30
        if y <= limit:
            if front and (x <= 13 or x >= 22):
                ys = np.where(pose["fill"][21:33, x])[0]
                arm_end = 21 + int(ys.max()) if len(ys) else 30
                if seam:
                    color = sleeve["seam"]
                elif y >= arm_end - 1 and y >= 28:
                    color = skin_c["sh"] if far or y == arm_end else skin_c["mid"]
                elif far:
                    color = sleeve["sh"]
                else:
                    color = sleeve["hi"] if y <= 23 else sleeve["mid"]
            elif seam:
                color = main_c["seam"]
            elif front:
                if waist:
                    color = main_c["sh"]
                elif x in (14, 21):
                    color = main_c["sh"]
                else:
                    color = main_c["hi"] if y <= 23 else main_c["mid"]
            else:
                hand = (
                    (col in (0, 2, 4) and y in (29, 30) and x in (17, 18, 19))
                    or (col == 1 and y in (29, 30) and x in (15, 16, 17))
                    or (col == 3 and y >= 28 and x >= 21)
                )
                if far:
                    color = skin_c["sh"] if y >= 25 and x >= 21 else sleeve["sh"]
                elif hand:
                    color = skin_c["mid"]
                elif waist:
                    color = main_c["sh"]
                elif y <= 23:
                    color = main_c["hi"]
                else:
                    color = main_c["sh"] if x <= 14 else main_c["mid"]
                    if outfit == "vest" and 16 <= x <= 18:
                        color = shirt_c["sh"]
        else:
            low = bottom.get(x, 40)
            if seam:
                color = shoe_c["sh"] if y >= low - 2 and low >= 36 else pants_c["seam"]
            elif y >= low - 1 and low >= 36:
                color = shoe_c["sh"] if far else (shoe_c["hi"] if y == low - 1 else shoe_c["mid"])
            elif far:
                color = pants_c["sh"]
            else:
                color = pants_c["hi"] if y <= 35 and x in (15, 16, 19, 20) else pants_c["mid"]
        put(canvas, x, y, color)

    paint_outfit(canvas, pose, direction, outfit, main_c, shirt_c, skin_c)


def paint_outfit(canvas, pose, direction, outfit, main, shirt, skin):
    """Collars, lapels, buttons and pockets on the torso."""

    def on(x, y, color):
        if pose["fill"][y, x] or pose["inner"][y, x]:
            put(canvas, x, y, color)

    if direction == "up":
        if outfit == "hoodie":
            for y, x0, x1 in ((22, 15, 20), (23, 15, 20), (24, 16, 19), (25, 17, 18)):
                for x in range(x0, x1 + 1):
                    on(x, y, main["sh"])
        else:
            for x in range(16, 20):
                on(x, 22, shirt["sh"])
        return

    if direction == "right":
        if outfit in ("blazer", "cardigan", "vest"):
            for y in range(22, 27):
                on(20, y, shirt["mid"])
                on(19, y, main["seam"])
        elif outfit == "hoodie":
            for x in range(13, 16):
                on(x, 22, main["sh"])
                on(x, 23, main["sh"])
        elif outfit == "button":
            on(19, 22, shirt["hi"])
            on(20, 22, shirt["hi"])
        else:
            on(18, 22, shirt["mid"])
            on(19, 22, shirt["mid"])
        return

    # Facing the camera: a bit of neck on every outfit.
    on(17, 22, skin["sh"])
    on(18, 22, skin["sh"])
    if outfit == "blazer":
        for y, half in ((22, 2), (23, 2), (24, 1), (25, 1), (26, 0)):
            for x in range(17 - half, 19 + half):
                if y > 22 or x not in (17, 18):
                    on(x, y, shirt["mid"])
            on(16 - half, y, main["seam"])
            on(19 + half, y, main["seam"])
        on(18, 28, main["hi"])
    elif outfit == "cardigan":
        for y in range(23, 31):
            for x in (16, 17, 18, 19):
                on(x, y, shirt["mid"] if x in (17, 18) else main["hi"])
        for y in (25, 28):
            on(19, y, main["seam"])
    elif outfit == "vest":
        for y, half in ((22, 2), (23, 2), (24, 1), (25, 0)):
            for x in range(17 - half, 19 + half):
                if y > 22 or x not in (17, 18):
                    on(x, y, shirt["mid"])
        on(17, 27, main["hi"])
        on(17, 29, main["hi"])
    elif outfit == "button":
        for x in (15, 16, 19, 20):
            on(x, 22, shirt["hi"])
        on(16, 23, shirt["sh"])
        on(19, 23, shirt["sh"])
        for y in (24, 26, 28):
            on(18, y, shirt["seam"])
        for y in range(25, 28):
            on(20, y, shirt["sh"])
    elif outfit == "hoodie":
        for x in (15, 16, 19, 20):
            on(x, 22, main["sh"])
        for y in (23, 24, 25):
            on(16, y, shirt["hi"])
            on(19, y, shirt["hi"])
        for x in range(15, 21):
            on(x, 28, main["sh"])
    else:
        for x in (16, 19):
            on(x, 22, shirt["mid"])
        for x in (17, 18):
            on(x, 23, shirt["mid"])
        for x in range(14, 22):
            on(x, 30, main["sh"])


# ---------------------------------------------------------------------------
# Head
# ---------------------------------------------------------------------------

def hair_pixels(style, direction, x0, x1, top):
    """The hair of one head, as a dict of pixel to tone. x0..x1 and top are the box of the bare head."""
    px = {}

    def span(y, a, b, tone="mid"):
        for x in range(a, b + 1):
            px[(x, y)] = tone

    width = x1 - x0
    # How far down the fringe, the sides and the back reach.
    fringe, side, back = {
        "crop": (2, 4, 8), "bob": (3, 11, 11), "ponytail": (3, 6, 9), "curly": (3, 7, 9),
        "bun": (2, 6, 8), "side": (3, 5, 9), "afro": (3, 8, 10), "long": (3, 15, 15),
        "buzz": (1, 3, 6), "braids": (2, 14, 14), "swept": (3, 5, 8),
    }[style]

    lift = 0 if style == "buzz" else 1
    if lift:
        span(top - 1, x0 + 2, x1 - 2)
    span(top, x0 + 1, x1 - 1)

    if direction == "up":
        for y in range(top + 1, top + back + 1):
            inset = 0 if y < top + back else 1
            span(y, x0 + inset, x1 - inset)
    elif direction == "down":
        for y in range(top + 1, top + fringe):
            span(y, x0, x1)
        for y in range(top + fringe, top + side + 1):
            span(y, x0 - (1 if side > 9 else 0), x0 + 1)
            span(y, x1 - 1, x1 + (1 if side > 9 else 0))
        if style in ("side", "swept"):
            span(top + fringe, x0 + 2, x0 + width // 2)
        elif style in ("bob", "long", "curly", "ponytail"):
            span(top + fringe, x0 + 2, x0 + 3)
            span(top + fringe, x1 - 3, x1 - 2)
    else:  # facing right: the back of the head is on the left
        for y in range(top + 1, top + fringe):
            span(y, x0, x1 - 1)
        for y in range(top + fringe, top + back + 1):
            span(y, x0, x0 + width // 3 + (2 if y < top + 5 else 0))
        if side > 9:
            for y in range(top + 5, top + side + 1):
                span(y, x0 - 1, x0 + width // 2 - 1)

    mid = (x0 + x1) // 2
    if style == "curly":
        for x in range(x0 + 1, x1, 3):
            px[(x, top - 2)] = "mid"
            px[(x + 1, top + 1)] = "hi"
        for y in range(top + 2, top + side, 2):
            px[(x0 - 1, y)] = "mid"
            if direction != "right":
                px[(x1 + 1, y)] = "mid"
    elif style == "afro":
        span(top - 3, x0 + 3, x1 - 3)
        span(top - 2, x0 + 1, x1 - 1)
        span(top - 1, x0, x1)
        for y in range(top, top + 7):
            px[(x0 - 1, y)] = px[(x0 - 2, y)] = "mid"
            if direction != "right":
                px[(x1 + 1, y)] = px[(x1 + 2, y)] = "mid"
    elif style == "bun":
        at = x0 + 2 if direction == "right" else mid - 1
        span(top - 4, at, at + 2)
        span(top - 3, at - 1, at + 3, "hi")
        span(top - 2, at - 1, at + 3)
    elif style == "ponytail":
        if direction == "right":
            for i, y in enumerate(range(top + 3, top + 14)):
                span(y, x0 - 3 + (i > 7), x0 - 1 if i < 8 else x0, "sh" if i % 4 == 3 else "mid")
        elif direction == "up":
            for y in range(top + back, top + back + 7):
                span(y, mid - 1, mid + 2, "hi" if y == top + back else "mid")
        else:
            for y in range(top + 4, top + 11):
                span(y, x1 + 1, x1 + 2)
    elif style == "braids":
        for y in range(top + 6, top + side + 1):
            tone = "hi" if y % 2 else "sh"
            if direction == "right":
                span(y, x0, x0 + 2, tone)
            else:
                span(y, x0 - 1, x0 + 1, tone)
                span(y, x1 - 1, x1 + 1, tone)
    elif style == "swept":
        span(top - 2, mid - 2, x1 - 2, "hi")
    elif style == "side":
        for y in range(top, top + fringe):
            px[(x0 + 4, y)] = "sh"

    if style != "braids":
        for x in range(x0 + 2, mid + 2):
            if (x, top + 1) in px and px[(x, top + 1)] == "mid":
                px[(x, top + 1)] = "hi"
    return px


def paint_head(canvas, pose, direction, look):
    skin, style, hair, _, _, _, _, _, extras = look
    skin_c = ramp(SKIN[skin])
    head = pose["head"] | (pose["inner"] & (np.arange(SLOT_H)[:, None] <= 20))
    ys, xs = np.where(pose["head"])
    x0, x1, top, bottom = int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max())

    for y, x in zip(*np.where(pose["edge"] & (np.arange(SLOT_H)[:, None] <= 21))):
        put(canvas, x, y, OUTLINE)
    for y, x in zip(*np.where(head)):
        put(canvas, x, y, skin_c["sh"] if x >= x1 - 1 and direction != "up" else skin_c["mid"])

    eyes = [(int(x), int(y)) for y, x in zip(*np.where(pose["inner"])) if top + 3 <= y <= bottom - 3]
    if direction != "up":
        for x, y in eyes:
            put(canvas, x, y, (42, 30, 40))
        if eyes:
            low = max(y for _, y in eyes)
            left, right = min(x for x, _ in eyes), max(x for x, _ in eyes)
            if direction == "down":
                put(canvas, left - 1, low + 1, (232, 138, 124))
                put(canvas, right + 1, low + 1, (232, 138, 124))
                put(canvas, (left + right) // 2, low + 2, shade(SKIN[skin], 0.78))
            else:
                put(canvas, right - 1, low + 1, (232, 138, 124))

    base = HAIR[hair]
    tones = {"hi": shade(base, 1.24), "mid": base, "sh": shade(base, 0.72)}
    px = hair_pixels(style, direction, x0, x1, top)
    for (x, y), tone in px.items():
        put(canvas, x, y, tones[tone])
    # Outline every hair pixel that touches the empty background.
    for x, y in px:
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < SLOT_W and 0 <= ny < SLOT_H and canvas[ny, nx, 3] == 0:
                put(canvas, nx, ny, OUTLINE)

    if "glasses" in extras and direction != "up" and eyes:
        # A small rim around each eye, and a bridge between them.
        frame = (122, 132, 160)
        row = min(y for _, y in eyes)
        columns = sorted({x for x, _ in eyes})
        for x in columns:
            for dx, dy in ((0, -1), (-1, 0), (1, 0), (-1, 1), (1, 1), (0, 2)):
                if (x + dx, row + dy) not in eyes:
                    put(canvas, x + dx, row + dy, frame)
        for x in range(columns[0] + 2, columns[-1] - 1):
            put(canvas, x, row, frame)


# ---------------------------------------------------------------------------
# Sheets
# ---------------------------------------------------------------------------

def paint_slot(mask, look, row, col):
    direction = ["down", "right", "up"][row]
    pose = read_pose(mask, row, col)
    canvas = np.zeros((SLOT_H, SLOT_W, 4), dtype=np.uint8)
    paint_body(canvas, pose, direction, col, look)
    paint_head(canvas, pose, direction, look)
    return canvas


def place_in_cell(slot, row_foot_y, center_x):
    """Centers a slot in a 48x48 cell with the feet on a fixed line."""
    ys, xs = np.where(slot[..., 3] > 0)
    crop = slot[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    height, width = crop.shape[:2]
    y = int(ys.min()) + FOOT_Y - row_foot_y
    if y + height - 1 < FOOT_Y - 1:
        y = FOOT_Y - height
    x = int(xs.min()) + CELL // 2 - center_x
    y = max(0, min(CELL - height, y))
    x = max(0, min(CELL - width, x))
    cell = np.zeros((CELL, CELL, 4), dtype=np.uint8)
    cell[y:y + height, x:x + width] = crop
    return cell


def breathe(cell):
    """The upper body sinks by one pixel while the legs stay put."""
    ys, _ = np.where(cell[..., 3] > 0)
    split = int(ys.min()) + int(round((ys.max() - ys.min() + 1) * 0.74))
    out = np.zeros_like(cell)
    out[split:] = cell[split:]
    upper = cell[:split - 1]
    solid = upper[..., 3] > 0
    out[1:split][solid] = upper[solid]
    return out


def build_sheet(mask, look):
    rows = {}
    for row, direction in enumerate(["down", "right", "up"]):
        slots = [paint_slot(mask, look, row, col) for col in range(5)]
        foot = max(int(np.where(s[..., 3] > 0)[0].max()) for s in slots)
        cells = []
        for col, slot in enumerate(slots):
            # The head of the mask is the steadiest thing to center on.
            _, head_x = np.where(read_pose(mask, row, col)["head"])
            center = int(round(float(head_x.mean())))
            cells.append(place_in_cell(slot, foot, center))
        rows[direction] = [cells[0], breathe(cells[0]), *cells[1:]]
    rows["left"] = [np.fliplr(cell) for cell in rows["right"]]
    sheet = np.zeros((CELL * 4, CELL * 6, 4), dtype=np.uint8)
    for r, direction in enumerate(["down", "up", "left", "right"]):
        for c, cell in enumerate(rows[direction]):
            sheet[r * CELL:(r + 1) * CELL, c * CELL:(c + 1) * CELL] = cell
    return Image.fromarray(sheet, "RGBA")


def build_portrait(sheet):
    """Head and shoulders of the first frame, three times as large."""
    cell = sheet.crop((0, 0, CELL, CELL))
    box = cell.getbbox()
    top = max(0, box[1] - 1)
    bust = cell.crop((8, top, 40, min(CELL, top + 24)))
    frame = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    frame.paste(bust, (0, 32 - bust.height))
    return frame.resize((96, 96), Image.Resampling.NEAREST)


def main():
    mask = np.array(Image.open(MASK_PATH).convert("RGB"))
    for folder in ("characters", "portraits"):
        (ASSETS / folder).mkdir(parents=True, exist_ok=True)
    for name, look in CHARACTERS.items():
        sheet = build_sheet(mask, look)
        sheet.save(ASSETS / "characters" / f"{name}.png", optimize=True)
        build_portrait(sheet).save(ASSETS / "portraits" / f"{name}.png", optimize=True)
    for name in CHARACTERS:
        for folder, size in (("characters", (288, 192)), ("portraits", (96, 96))):
            with Image.open(ASSETS / folder / f"{name}.png") as image:
                assert image.mode == "RGBA" and image.size == size and image.getbbox(), f"bad {folder}/{name}"
    print(f"Wrote and checked {len(CHARACTERS)} sheets and {len(CHARACTERS)} portraits.")


if __name__ == "__main__":
    main()
