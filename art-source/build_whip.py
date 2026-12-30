#!/usr/bin/env python3
"""
Procedural pixel art for the office whip.

  public/assets/whip/player.png              the owner swinging, 4x4 grid of 128x128 frames
  public/assets/whip/player-worker-NN.png    the same for each worker look, in case the owner picks one
  public/assets/whip/spark.png               4x1 grid of 32x32 frames
  public/assets/whip/overlays.png            2x6 grid of 32x32 frames
  public/assets/whip/button.png              64x64 icon

The layout is described in public/assets/whip/whip.json. Run build_generic_workers.py first.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Iterable, Sequence

from PIL import Image, ImageDraw

from build_generic_workers import CHARACTERS, OUTLINE, SKIN, shade

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "public/assets/whip"

# Shared pixel-art palette (hard-edged binary alpha 0 or 255).
TRANSPARENT = (0, 0, 0, 0)

# Player colors, replaced per character by use_look()
CHAR_OUTLINE = (24, 20, 26, 255)
SUIT_DARK = (48, 42, 56, 255)
SUIT_MID = (65, 60, 67, 255)
SUIT_LIGHT = (90, 84, 94, 255)
CUFF_GOLD = (241, 162, 45, 255)
CUFF_SHADE = (206, 120, 32, 255)
SKIN_LIGHT = (252, 203, 160, 255)
SKIN_MID = (244, 166, 127, 255)
SKIN_SHADE = (224, 134, 102, 255)

# Whip leather, wood, gold, and cartoon VFX palette
OUTLINE_BROWN = (42, 23, 14, 255)
INK = (58, 36, 24, 255)
HANDLE_DARK = (86, 44, 20, 255)
HANDLE_WOOD = (126, 70, 34, 255)
HANDLE_LIGHT = (168, 104, 56, 255)
LEATHER_DARK = (91, 51, 27, 255)
LEATHER_MID = (143, 90, 51, 255)
LEATHER_LIGHT = (201, 141, 84, 255)
LEATHER_HI = (234, 188, 130, 255)

WHITE = (255, 255, 255, 255)
CREAM = (255, 247, 226, 255)
PARCHMENT = (251, 238, 207, 255)
PARCHMENT_SHADE = (232, 206, 152, 255)
GOLD_BRIGHT = (255, 230, 122, 255)
GOLD = (242, 184, 75, 255)
GOLD_DARK = (196, 126, 30, 255)
VERMILION = (217, 84, 43, 255)
RED_BRIGHT = (236, 68, 54, 255)
RED_DARK = (162, 36, 32, 255)

SWOOSH_CREAM = (255, 245, 210, 255)
SWOOSH_GOLD = (246, 202, 102, 255)

BLUE_ZZZ_LIGHT = (168, 222, 255, 255)
BLUE_ZZZ = (76, 156, 238, 255)
BLUE_ZZZ_DARK = (42, 94, 176, 255)

CYAN_LIGHT = (182, 248, 255, 255)
CYAN_GLOW = (118, 228, 250, 255)
CYAN_MID = (56, 182, 222, 255)
CYAN_DARK = (32, 120, 168, 255)

PHONE_DARK = (42, 46, 60, 255)
PHONE_BODY = (66, 74, 94, 255)
PHONE_LIGHT = (112, 124, 150, 255)

MUG_CREAM = (252, 242, 220, 255)
MUG_MID = (222, 198, 162, 255)
MUG_TERRA = (196, 98, 56, 255)
MUG_TERRA_DARK = (146, 66, 36, 255)
COFFEE_DARK = (86, 48, 26, 255)


Color = tuple[int, int, int, int]
Point = tuple[float, float]


def save_clean_png(img: Image.Image, path: Path) -> None:
    """Save RGBA PNG with binary alpha enforced and no metadata chunks."""
    rgba = img.convert("RGBA")
    px = rgba.load()
    w, h = rgba.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 128:
                px[x, y] = (0, 0, 0, 0)
            elif a != 255:
                px[x, y] = (r, g, b, 255)
    path.parent.mkdir(parents=True, exist_ok=True)
    rgba.save(path, format="PNG", optimize=True)


def set_px(img: Image.Image, x: int, y: int, color: Color) -> None:
    w, h = img.size
    if 0 <= x < w and 0 <= y < h:
        img.putpixel((x, y), color)


def fill_disc(img: Image.Image, cx: float, cy: float, radius: float, color: Color) -> None:
    w, h = img.size
    r_ceil = int(math.ceil(radius + 0.5))
    ix, iy = int(round(cx)), int(round(cy))
    r2 = radius * radius
    px = img.load()
    for y in range(max(0, iy - r_ceil), min(h, iy + r_ceil + 1)):
        dy = y - cy
        for x in range(max(0, ix - r_ceil), min(w, ix + r_ceil + 1)):
            dx = x - cx
            if dx * dx + dy * dy <= r2:
                px[x, y] = color


def fill_rect(img: Image.Image, x0: int, y0: int, x1: int, y1: int, color: Color) -> None:
    w, h = img.size
    px = img.load()
    for y in range(max(0, y0), min(h, y1 + 1)):
        for x in range(max(0, x0), min(w, x1 + 1)):
            px[x, y] = color


def draw_line_px(img: Image.Image, p0: Point, p1: Point, radius: float, color: Color) -> None:
    dist = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    steps = max(1, int(math.ceil(dist * 2.5)))
    for i in range(steps + 1):
        t = i / steps
        x = p0[0] + (p1[0] - p0[0]) * t
        y = p0[1] + (p1[1] - p0[1]) * t
        if radius <= 0.65:
            set_px(img, int(round(x)), int(round(y)), color)
        else:
            fill_disc(img, x, y, radius, color)


def add_outline(img: Image.Image, color: Color, diagonal: bool = False) -> Image.Image:
    """Return a copy of img with a 1px exterior outline around opaque pixels."""
    w, h = img.size
    src = img.load()
    out = img.copy()
    dst = out.load()
    offsets = [(-1, 0), (1, 0), (0, -1), (0, 1)]
    if diagonal:
        offsets += [(-1, -1), (1, -1), (-1, 1), (1, 1)]
    for y in range(h):
        for x in range(w):
            if src[x, y][3] == 0:
                for dx, dy in offsets:
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and src[nx, ny][3] > 0:
                        dst[x, y] = color
                        break
    return out


def eval_cubic(p0: Point, p1: Point, p2: Point, p3: Point, t: float) -> Point:
    u = 1.0 - t
    x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0]
    y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]
    return (x, y)


def sample_spline(segments: Sequence[tuple[Point, Point, Point, Point]], samples_per_seg: int = 80) -> list[Point]:
    pts: list[Point] = []
    for idx, (p0, p1, p2, p3) in enumerate(segments):
        start = 0 if idx == 0 else 1
        for i in range(start, samples_per_seg + 1):
            pts.append(eval_cubic(p0, p1, p2, p3, i / samples_per_seg))
    return pts


def draw_starburst(
    img: Image.Image,
    cx: float,
    cy: float,
    outer_r: float,
    inner_r: float,
    points: int = 8,
    angle_offset: float = 0.0,
    outer_color: Color = VERMILION,
    mid_color: Color = GOLD_BRIGHT,
    core_color: Color = WHITE,
    outline: Color | None = OUTLINE_BROWN,
) -> None:
    """Draw a crisp hard-edged comic starburst centered at (cx, cy)."""
    layer = Image.new("RGBA", img.size, TRANSPARENT)
    draw = ImageDraw.Draw(layer)

    def poly(r_out: float, r_in: float) -> list[tuple[int, int]]:
        verts: list[tuple[int, int]] = []
        for i in range(points * 2):
            ang = angle_offset + i * math.pi / points
            r = r_out if i % 2 == 0 else r_in
            verts.append((int(round(cx + math.cos(ang) * r)), int(round(cy + math.sin(ang) * r))))
        return verts

    draw.polygon(poly(outer_r, inner_r), fill=outer_color)
    if outer_r >= 4.0:
        draw.polygon(poly(outer_r * 0.72, inner_r * 0.8), fill=mid_color)
    if outer_r >= 3.0:
        fill_disc(layer, cx, cy, max(1.0, inner_r * 0.62), core_color)
    if outline is not None:
        layer = add_outline(layer, outline, diagonal=False)
    img.alpha_composite(layer)


def draw_swoosh(
    img: Image.Image,
    segments: Sequence[tuple[Point, Point, Point, Point]],
    color_main: Color = SWOOSH_CREAM,
    color_tail: Color = SWOOSH_GOLD,
    outline: bool = True,
) -> None:
    """Draw a crisp pixel-art motion swoosh arc."""
    pts = sample_spline(segments, samples_per_seg=48)
    layer = Image.new("RGBA", img.size, TRANSPARENT)
    n = len(pts)
    for i, (x, y) in enumerate(pts):
        t = i / max(1, n - 1)
        # Taper thin at both ends, slightly thicker in the middle
        col = color_main if 0.25 <= t <= 0.85 else color_tail
        if 0.35 <= t <= 0.75:
            fill_disc(layer, x, y, 0.9, col)
        else:
            set_px(layer, int(round(x)), int(round(y)), col)
    if outline:
        # Lightly outline swoosh so it reads cleanly against bright wooden floors
        layer = add_outline(layer, INK, diagonal=False)
    img.alpha_composite(layer)


def draw_whip_layer(
    size: tuple[int, int],
    handle_start: Point,
    handle_end: Point,
    lash_segments: Sequence[tuple[Point, Point, Point, Point]],
    base_radius: float = 2.0,
    tip_radius: float = 0.65,
    crack_star: bool = False,
    crack_radius: float = 6.5,
    outline_color: Color = OUTLINE_BROWN,
    outline_thickness: int = 1,
    pommel_extend: float = 2.5,
) -> Image.Image:
    """Draw a complete shaded, outlined bullwhip (handle + ferrule + tapered lash)."""
    layer = Image.new("RGBA", size, TRANSPARENT)

    # Direction vector along handle from grip to ferrule
    hx = handle_end[0] - handle_start[0]
    hy = handle_end[1] - handle_start[1]
    hlen = max(0.001, math.hypot(hx, hy))
    ux, uy = hx / hlen, hy / hlen

    # Back pommel extending slightly past the fist
    pommel = (handle_start[0] - ux * pommel_extend, handle_start[1] - uy * pommel_extend)

    # Sample lash spline
    pts = sample_spline(lash_segments, samples_per_seg=70)
    n = len(pts)

    # Compute cumulative arc length for even tapering and braid highlights
    arc = [0.0]
    for i in range(1, n):
        arc.append(arc[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    total_len = max(1.0, arc[-1])

    # 1. Base shadow/dark pass for lash (slightly offset down-right)
    for i, (x, y) in enumerate(pts):
        t = arc[i] / total_len
        r = base_radius * ((1.0 - t) ** 0.72) + tip_radius * (t ** 0.72)
        if r > 0.75:
            fill_disc(layer, x + 0.35, y + 0.45, r, LEATHER_DARK)
        else:
            set_px(layer, int(round(x)), int(round(y)), LEATHER_DARK)

    # 2. Main leather fill pass
    for i, (x, y) in enumerate(pts):
        t = arc[i] / total_len
        r = base_radius * ((1.0 - t) ** 0.72) + tip_radius * (t ** 0.72)
        if r > 0.85:
            fill_disc(layer, x, y, r * 0.88, LEATHER_MID)
        else:
            set_px(layer, int(round(x)), int(round(y)), LEATHER_MID)

    # 3. Top-left leather highlight & braided sheen notches
    for i, (x, y) in enumerate(pts):
        t = arc[i] / total_len
        r = base_radius * ((1.0 - t) ** 0.72) + tip_radius * (t ** 0.72)
        if t < 0.88:
            hi_r = max(0.4, r * 0.48)
            col = LEATHER_HI if (int(arc[i]) % 6 in (1, 2) and t < 0.65) else LEATHER_LIGHT
            if hi_r > 0.75:
                fill_disc(layer, x - 0.5, y - 0.55, hi_r, col)
            else:
                set_px(layer, int(round(x - 0.35)), int(round(y - 0.35)), col)

    # 4. Small red/gold cracker tassel at the tip (when not exploding in crack star)
    tip = pts[-1]
    if not crack_star:
        fill_disc(layer, tip[0], tip[1], max(0.9, tip_radius + 0.35), VERMILION)
        set_px(layer, int(round(tip[0])), int(round(tip[1])), GOLD_BRIGHT)

    # 5. Wooden handle + pommel + gold ferrule
    handle_r = max(1.6, base_radius * 0.92)
    draw_line_px(layer, pommel, handle_end, handle_r, HANDLE_DARK)
    draw_line_px(layer, (pommel[0] - 0.25, pommel[1] - 0.25), (handle_end[0] - 0.25, handle_end[1] - 0.25), handle_r * 0.75, HANDLE_WOOD)
    draw_line_px(layer, (pommel[0] - 0.5, pommel[1] - 0.5), (handle_end[0] - 0.5, handle_end[1] - 0.5), max(0.5, handle_r * 0.35), HANDLE_LIGHT)
    # Brass pommel cap
    fill_disc(layer, pommel[0], pommel[1], handle_r * 0.9, GOLD_DARK)
    fill_disc(layer, pommel[0] - 0.3, pommel[1] - 0.3, handle_r * 0.55, GOLD_BRIGHT)
    # Gold ferrule where handle meets leather
    fill_disc(layer, handle_end[0], handle_end[1], handle_r * 0.98, GOLD_DARK)
    fill_disc(layer, handle_end[0] - 0.3, handle_end[1] - 0.35, handle_r * 0.62, GOLD_BRIGHT)

    # 6. Outline pass
    outlined = layer
    for _ in range(outline_thickness):
        outlined = add_outline(outlined, outline_color, diagonal=(outline_thickness > 1))

    # 7. Crack starburst on top of tip if requested
    if crack_star:
        draw_starburst(
            outlined,
            tip[0],
            tip[1],
            outer_r=crack_radius,
            inner_r=crack_radius * 0.42,
            points=8,
            angle_offset=0.2,
            outer_color=VERMILION,
            mid_color=GOLD_BRIGHT,
            core_color=WHITE,
            outline=outline_color,
        )

    return outlined


def draw_arm_and_fist(
    img: Image.Image,
    shoulder: Point,
    elbow: Point,
    hand: Point,
    sleeve_r: float = 2.0,
    hand_r: float = 2.1,
) -> None:
    """Draw a sleeve, shirt cuff and fist on a clean layer."""
    layer = Image.new("RGBA", img.size, TRANSPARENT)

    # Sleeve from shoulder -> elbow -> wrist (80% toward hand)
    wx = elbow[0] + (hand[0] - elbow[0]) * 0.72
    wy = elbow[1] + (hand[1] - elbow[1]) * 0.72
    wrist = (wx, wy)

    # Dark base sleeve
    draw_line_px(layer, shoulder, elbow, sleeve_r, SUIT_DARK)
    draw_line_px(layer, elbow, wrist, sleeve_r * 0.92, SUIT_DARK)
    # Mid charcoal fill
    draw_line_px(layer, (shoulder[0] - 0.25, shoulder[1] - 0.3), (elbow[0] - 0.25, elbow[1] - 0.3), sleeve_r * 0.72, SUIT_MID)
    draw_line_px(layer, (elbow[0] - 0.25, elbow[1] - 0.3), (wrist[0] - 0.25, wrist[1] - 0.3), sleeve_r * 0.68, SUIT_MID)
    # Subtle top-left highlight
    draw_line_px(layer, (shoulder[0] - 0.5, shoulder[1] - 0.6), (elbow[0] - 0.5, elbow[1] - 0.6), max(0.5, sleeve_r * 0.32), SUIT_LIGHT)

    # Gold shirt cuff at wrist
    cuff_x = elbow[0] + (hand[0] - elbow[0]) * 0.80
    cuff_y = elbow[1] + (hand[1] - elbow[1]) * 0.80
    fill_disc(layer, cuff_x, cuff_y, sleeve_r * 0.82, CUFF_SHADE)
    fill_disc(layer, cuff_x - 0.3, cuff_y - 0.3, sleeve_r * 0.55, CUFF_GOLD)

    # Fist gripping whip handle
    fill_disc(layer, hand[0], hand[1], hand_r, SKIN_SHADE)
    fill_disc(layer, hand[0] - 0.25, hand[1] - 0.3, hand_r * 0.78, SKIN_MID)
    fill_disc(layer, hand[0] - 0.55, hand[1] - 0.55, hand_r * 0.45, SKIN_LIGHT)

    outlined = add_outline(layer, CHAR_OUTLINE, diagonal=False)
    img.alpha_composite(outlined)


def draw_fist_cap(img: Image.Image, hand: Point, hand_r: float = 2.0) -> None:
    """Draw the front knuckles of the fist wrapping over the whip handle."""
    layer = Image.new("RGBA", img.size, TRANSPARENT)
    fill_disc(layer, hand[0], hand[1], hand_r * 0.82, SKIN_MID)
    fill_disc(layer, hand[0] - 0.35, hand[1] - 0.4, hand_r * 0.48, SKIN_LIGHT)
    outlined = add_outline(layer, CHAR_OUTLINE, diagonal=False)
    img.alpha_composite(outlined)


def extract_base_cell(sheet: Image.Image, col: int, row: int) -> Image.Image:
    return sheet.crop((col * 48, row * 48, (col + 1) * 48, (row + 1) * 48)).copy()


def erase_rect(img: Image.Image, x0: int, y0: int, x1: int, y1: int) -> None:
    fill_rect(img, x0, y0, x1, y1, TRANSPARENT)


def clean_down_right_arm(cell48: Image.Image) -> Image.Image:
    """Remove character's right arm (viewer's left) from a 48x48 down cell, preserving torso outline."""
    out = cell48.copy()
    px = out.load()
    # Character's right arm hangs at x=15..19, y=24..35; torso edge starts at x=20
    for y in range(25, 36):
        for x in range(14, 20):
            px[x, y] = TRANSPARENT
    # Ensure clean charcoal outline on the left edge of the torso (x=20, y=25..34)
    for y in range(25, 35):
        if px[21, y][3] > 0 and px[20, y][3] == 0:
            px[20, y] = CHAR_OUTLINE
    # Patch shoulder corner cleanly at (19, 25..27)
    for y in (25, 26, 27):
        px[20, y] = SUIT_DARK
        px[19, y] = CHAR_OUTLINE
    return out


def clean_up_right_arm(cell48: Image.Image) -> Image.Image:
    """Remove character's right arm (viewer's right) from a 48x48 up cell, preserving back torso."""
    out = cell48.copy()
    px = out.load()
    # Character's right arm hangs at x=29..34, y=25..36
    for y in range(25, 37):
        for x in range(29, 36):
            px[x, y] = TRANSPARENT
    # Clean outline along right side of back torso (x=28..29)
    for y in range(25, 35):
        if px[28, y][3] > 0:
            px[29, y] = CHAR_OUTLINE
    return out


def clean_right_near_arm(cell48: Image.Image, col: int) -> Image.Image:
    """Cover/remove the near arm from a 48x48 right-facing cell so a reposed whip arm sits cleanly."""
    out = cell48.copy()
    px = out.load()
    if col in (0, 1):
        # Idle right: near arm hangs at x=19..26, y=28..37 over the side of the jacket.
        # Repaint the jacket torso cleanly across y=27..35, x=20..26, and remove hanging cuff/hand at y=34..37.
        for y in range(28, 34):
            for x in range(20, 26):
                if px[x, y][3] > 0:
                    # Keep gold front shirt stripe (x>=26), fill jacket mid/dark cleanly
                    px[x, y] = SUIT_MID if x in (21, 22, 23, 24) else SUIT_DARK
        # Remove the cuff/hand protruding forward at y=34..37, x=23..28
        for y in range(34, 38):
            for x in range(25, 29):
                px[x, y] = TRANSPARENT
        # Keep waist/hips continuous at x=21..25, y=34..36
        for y in (34, 35):
            for x in range(21, 25):
                px[x, y] = SUIT_MID if x in (22, 23) else SUIT_DARK
            px[20, y] = CHAR_OUTLINE
            px[25, y] = CHAR_OUTLINE
        px[25, 36] = CHAR_OUTLINE
        px[24, 36] = SUIT_DARK
        px[23, 36] = SUIT_DARK
    elif col == 4:
        # Walk right col 4: near arm reaches forward at x=26..33, y=30..36
        for y in range(30, 37):
            for x in range(27, 34):
                px[x, y] = TRANSPARENT
        # Restore right edge of torso/hip outline at x=26..27
        for y in range(30, 36):
            if px[26, y][3] > 0:
                px[27, y] = CHAR_OUTLINE
        for y in range(28, 35):
            for x in range(21, 26):
                if px[x, y][3] > 0:
                    px[x, y] = SUIT_MID if x in (22, 23, 24) else SUIT_DARK
    elif col == 2:
        # Walk right col 2: far arm is raised at x=28..32, y=25..30; near arm hangs at x=19..24, y=33..37
        for y in range(25, 31):
            for x in range(28, 34):
                px[x, y] = TRANSPARENT
        for y in range(34, 38):
            for x in range(19, 24):
                px[x, y] = SUIT_DARK if x == 23 else TRANSPARENT
        for y in range(28, 35):
            for x in range(20, 26):
                if px[x, y][3] > 0:
                    px[x, y] = SUIT_MID if x in (21, 22, 23, 24) else SUIT_DARK
    return out


def paste_body(canvas: Image.Image, cell48: Image.Image, dx: int = 0, dy: int = 0) -> None:
    """Paste a 48x48 base frame onto a 128x128 cell with anchor (24,46) -> (64,88)."""
    canvas.alpha_composite(cell48, (40 + dx, 42 + dy))


def use_look(name: str) -> None:
    """Colors the drawn arm like the character it belongs to."""
    global CHAR_OUTLINE, SUIT_DARK, SUIT_MID, SUIT_LIGHT, CUFF_GOLD, CUFF_SHADE, SKIN_LIGHT, SKIN_MID, SKIN_SHADE
    skin, _, _, outfit, main_color, shirt, _, _, _ = CHARACTERS[name]
    sleeve = shirt if outfit == "vest" else main_color
    CHAR_OUTLINE = (*OUTLINE, 255)
    SUIT_DARK = (*shade(sleeve, 0.76), 255)
    SUIT_MID = (*sleeve, 255)
    SUIT_LIGHT = (*shade(sleeve, 1.22), 255)
    CUFF_GOLD = (*shirt, 255)
    CUFF_SHADE = (*shade(shirt, 0.76), 255)
    SKIN_LIGHT = (*shade(SKIN[skin], 1.18), 255)
    SKIN_MID = (*SKIN[skin], 255)
    SKIN_SHADE = (*shade(SKIN[skin], 0.82), 255)


def build_player_sheet(name: str) -> Image.Image:
    """The whip swing of one character (512x512, 4x4 grid of 128x128 frames)."""
    use_look(name)
    base_sheet = Image.open(REPO_ROOT / f"public/assets/characters/{name}.png").convert("RGBA")
    out = Image.new("RGBA", (512, 512), TRANSPARENT)

    def place(col: int, row: int, frame: Image.Image) -> None:
        out.paste(frame, (col * 128, row * 128))

    # =========================================================================
    # ROW 0: DOWN (facing camera)
    # Anchor (64, 88). Body x=56..73, head y=50..66, torso y=67..77, feet y=87.
    # Character's right shoulder is at (58, 68).
    # =========================================================================

    # DOWN Col 0: Windup - arm raised high-left, coiled leather loop behind shoulder
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_down_right_arm(extract_base_cell(base_sheet, 0, 0))
    hand = (49.0, 58.0)
    h_end = (44.0, 53.0)
    whip_back = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (35.0, 44.0), (24.0, 52.0), (27.0, 65.0)),
            ((27.0, 65.0), (30.0, 77.0), (46.0, 77.0), (44.0, 67.0)),
        ],
        base_radius=2.1,
        tip_radius=0.75,
    )
    f.alpha_composite(whip_back)
    paste_body(f, body, dx=0, dy=0)
    draw_arm_and_fist(f, shoulder=(58.0, 68.0), elbow=(52.0, 65.0), hand=hand)
    place(0, 0, f)

    # DOWN Col 1: Swing - sweeping wide from left across the front bottom with swoosh
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_down_right_arm(extract_base_cell(base_sheet, 2, 0))
    paste_body(f, body, dx=0, dy=0)
    hand = (55.0, 78.0)
    h_end = (50.0, 84.0)
    # Swoosh trailing behind the whipping arc
    draw_swoosh(
        f,
        [
            ((34.0, 82.0), (32.0, 104.0), (54.0, 118.0), (82.0, 114.0)),
        ],
    )
    draw_swoosh(
        f,
        [
            ((40.0, 89.0), (42.0, 102.0), (58.0, 110.0), (76.0, 107.0)),
        ],
        color_main=SWOOSH_GOLD,
        color_tail=GOLD_DARK,
        outline=False,
    )
    whip_swing = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (40.0, 96.0), (44.0, 111.0), (66.0, 113.0)),
            ((66.0, 113.0), (82.0, 114.0), (94.0, 105.0), (96.0, 94.0)),
        ],
        base_radius=2.15,
        tip_radius=0.75,
    )
    draw_arm_and_fist(f, shoulder=(58.0, 68.0), elbow=(53.0, 73.0), hand=hand)
    f.alpha_composite(whip_swing)
    draw_fist_cap(f, hand)
    place(1, 0, f)

    # DOWN Col 2: Crack (crackFrame: 2) - dramatic forward-downward S-lash + bright crack pop
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_down_right_arm(extract_base_cell(base_sheet, 4, 0))
    paste_body(f, body, dx=0, dy=0)
    hand = (59.0, 80.0)
    h_end = (57.0, 87.0)
    # Kinetic trailing swoosh sweeping from the left-swing into the downward snap
    draw_swoosh(
        f,
        [
            ((40.0, 90.0), (38.0, 104.0), (46.0, 115.0), (57.0, 118.0)),
        ],
    )
    draw_swoosh(
        f,
        [
            ((45.0, 96.0), (45.0, 105.0), (50.0, 111.0), (57.0, 114.0)),
        ],
        color_main=SWOOSH_GOLD,
        color_tail=GOLD_DARK,
        outline=False,
    )
    whip_crack = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (45.0, 94.0), (48.0, 101.0), (64.0, 102.0)),
            ((64.0, 102.0), (78.0, 103.0), (74.0, 111.0), (62.0, 116.0)),
        ],
        base_radius=2.2,
        tip_radius=0.75,
        crack_star=True,
        crack_radius=7.2,
    )
    draw_arm_and_fist(f, shoulder=(58.0, 68.0), elbow=(56.0, 74.0), hand=hand)
    f.alpha_composite(whip_crack)
    draw_fist_cap(f, hand)
    place(2, 0, f)

    # DOWN Col 3: Recovery - arm easing back, whip curling loosely below
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_down_right_arm(extract_base_cell(base_sheet, 1, 0))
    paste_body(f, body, dx=0, dy=0)
    hand = (54.0, 77.0)
    h_end = (51.0, 83.0)
    whip_rec = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (46.0, 93.0), (49.0, 102.0), (59.0, 101.0)),
            ((59.0, 101.0), (67.0, 100.0), (68.0, 93.0), (60.0, 92.0)),
        ],
        base_radius=2.0,
        tip_radius=0.75,
    )
    draw_arm_and_fist(f, shoulder=(58.0, 68.0), elbow=(55.0, 72.0), hand=hand)
    f.alpha_composite(whip_rec)
    draw_fist_cap(f, hand)
    place(3, 0, f)

    # =========================================================================
    # ROW 1: UP (facing away from camera)
    # Character's right shoulder is on viewer's right at (70, 68).
    # Head top is y=51; whip soars up to y=10..48 cleanly behind head/shoulders!
    # =========================================================================

    # UP Col 0: Windup - arm pulled out right, whip coiled out right/back
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_up_right_arm(extract_base_cell(base_sheet, 0, 1))
    hand = (79.0, 60.0)
    h_end = (84.0, 56.0)
    whip_up0 = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (95.0, 49.0), (103.0, 59.0), (98.0, 72.0)),
            ((98.0, 72.0), (93.0, 82.0), (80.0, 80.0), (82.0, 70.0)),
        ],
        base_radius=2.1,
        tip_radius=0.75,
    )
    paste_body(f, body, dx=0, dy=0)
    f.alpha_composite(whip_up0)
    draw_arm_and_fist(f, shoulder=(70.0, 68.0), elbow=(76.0, 65.0), hand=hand)
    place(0, 1, f)

    # UP Col 1: Swing - arm swinging high right, huge overhead arc sweeping left
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_up_right_arm(extract_base_cell(base_sheet, 2, 1))
    hand = (77.0, 56.0)
    h_end = (81.0, 49.0)
    draw_swoosh(
        f,
        [
            ((90.0, 38.0), (82.0, 16.0), (54.0, 12.0), (36.0, 26.0)),
        ],
    )
    draw_swoosh(
        f,
        [
            ((84.0, 40.0), (76.0, 24.0), (56.0, 21.0), (42.0, 30.0)),
        ],
        color_main=SWOOSH_GOLD,
        color_tail=GOLD_DARK,
        outline=False,
    )
    whip_up1 = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (88.0, 34.0), (78.0, 18.0), (58.0, 20.0)),
            ((58.0, 20.0), (44.0, 21.0), (36.0, 31.0), (39.0, 42.0)),
        ],
        base_radius=2.15,
        tip_radius=0.75,
    )
    # Whip and extended upper arm sit behind head/hair while shoulder connects cleanly
    f.alpha_composite(whip_up1)
    draw_arm_and_fist(f, shoulder=(70.0, 68.0), elbow=(77.0, 63.0), hand=hand)
    paste_body(f, body, dx=0, dy=0)
    place(1, 1, f)

    # UP Col 2: Crack (crackFrame: 2) - bold vertical S-lash shooting high above head + pop
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_up_right_arm(extract_base_cell(base_sheet, 4, 1))
    hand = (75.0, 55.0)
    h_end = (76.0, 48.0)
    # Trailing swoosh curving from the overhead swing into the upward snap
    draw_swoosh(
        f,
        [
            ((43.0, 33.0), (41.0, 20.0), (49.0, 12.0), (59.0, 10.0)),
        ],
    )
    draw_swoosh(
        f,
        [
            ((48.0, 29.0), (47.0, 20.0), (53.0, 15.0), (60.0, 13.0)),
        ],
        color_main=SWOOSH_GOLD,
        color_tail=GOLD_DARK,
        outline=False,
    )
    whip_up2 = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (84.0, 39.0), (80.0, 30.0), (64.0, 28.0)),
            ((64.0, 28.0), (49.0, 26.0), (52.0, 17.0), (64.0, 12.0)),
        ],
        base_radius=2.2,
        tip_radius=0.75,
        crack_star=True,
        crack_radius=7.2,
    )
    f.alpha_composite(whip_up2)
    draw_arm_and_fist(f, shoulder=(70.0, 68.0), elbow=(76.0, 62.0), hand=hand)
    paste_body(f, body, dx=0, dy=0)
    place(2, 1, f)

    # UP Col 3: Recovery - arm lowering, whip curling loosely up-right
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_up_right_arm(extract_base_cell(base_sheet, 1, 1))
    hand = (77.0, 72.0)
    h_end = (82.0, 67.0)
    whip_up3 = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (92.0, 58.0), (93.0, 46.0), (83.0, 44.0)),
            ((83.0, 44.0), (76.0, 43.0), (76.0, 52.0), (83.0, 54.0)),
        ],
        base_radius=2.0,
        tip_radius=0.75,
    )
    f.alpha_composite(whip_up3)
    paste_body(f, body, dx=0, dy=0)
    draw_arm_and_fist(f, shoulder=(70.0, 68.0), elbow=(74.0, 70.0), hand=hand)
    place(3, 1, f)

    # =========================================================================
    # ROW 3: RIGHT (facing right) and ROW 2: LEFT (exact horizontal mirror)
    # Shoulder is around (62, 69). Feet anchored at (64, 88).
    # =========================================================================
    right_frames: list[Image.Image] = []

    # RIGHT Col 0: Windup - arm drawn back & up behind head, leather coiled behind
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_right_near_arm(extract_base_cell(base_sheet, 0, 3), col=0)
    hand = (51.0, 60.0)
    h_end = (46.0, 55.0)
    whip_r0 = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (35.0, 44.0), (22.0, 50.0), (24.0, 64.0)),
            ((24.0, 64.0), (26.0, 76.0), (43.0, 77.0), (42.0, 67.0)),
        ],
        base_radius=2.1,
        tip_radius=0.75,
    )
    paste_body(f, body, dx=0, dy=0)
    f.alpha_composite(whip_r0)
    draw_arm_and_fist(f, shoulder=(62.0, 69.0), elbow=(55.0, 67.0), hand=hand)
    right_frames.append(f)

    # RIGHT Col 1: Swing - dynamic overhead-forward arc with swoosh
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_right_near_arm(extract_base_cell(base_sheet, 2, 3), col=2)
    paste_body(f, body, dx=0, dy=0)
    hand = (73.0, 62.0)
    h_end = (79.0, 56.0)
    draw_swoosh(
        f,
        [
            ((66.0, 40.0), (88.0, 34.0), (112.0, 48.0), (116.0, 72.0)),
        ],
    )
    draw_swoosh(
        f,
        [
            ((74.0, 45.0), (92.0, 42.0), (106.0, 54.0), (108.0, 72.0)),
        ],
        color_main=SWOOSH_GOLD,
        color_tail=GOLD_DARK,
        outline=False,
    )
    whip_r1 = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (92.0, 44.0), (108.0, 48.0), (110.0, 66.0)),
            ((110.0, 66.0), (111.0, 78.0), (98.0, 84.0), (90.0, 77.0)),
        ],
        base_radius=2.15,
        tip_radius=0.75,
    )
    draw_arm_and_fist(f, shoulder=(62.0, 69.0), elbow=(67.0, 63.0), hand=hand)
    f.alpha_composite(whip_r1)
    draw_fist_cap(f, hand)
    right_frames.append(f)

    # RIGHT Col 2: Crack (crackFrame: 2) - full forward lunge + long S-curve lash + pop
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_right_near_arm(extract_base_cell(base_sheet, 4, 3), col=4)
    paste_body(f, body, dx=0, dy=0)
    hand = (76.0, 69.0)
    h_end = (83.0, 68.0)
    # Overhead-downward snap swoosh trailing from the Col 1 overhead arc
    draw_swoosh(
        f,
        [
            ((82.0, 51.0), (98.0, 47.0), (111.0, 53.0), (116.0, 62.0)),
        ],
    )
    draw_swoosh(
        f,
        [
            ((87.0, 56.0), (99.0, 53.0), (108.0, 57.0), (113.0, 63.0)),
        ],
        color_main=SWOOSH_GOLD,
        color_tail=GOLD_DARK,
        outline=False,
    )
    whip_r2 = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (93.0, 56.0), (100.0, 62.0), (103.0, 72.0)),
            ((103.0, 72.0), (106.0, 81.0), (112.0, 75.0), (116.0, 67.0)),
        ],
        base_radius=2.2,
        tip_radius=0.75,
        crack_star=True,
        crack_radius=7.2,
    )
    draw_arm_and_fist(f, shoulder=(62.0, 69.0), elbow=(69.0, 70.0), hand=hand)
    f.alpha_composite(whip_r2)
    draw_fist_cap(f, hand)
    right_frames.append(f)

    # RIGHT Col 3: Recovery - arm lowering, slack whip looping down-right
    f = Image.new("RGBA", (128, 128), TRANSPARENT)
    body = clean_right_near_arm(extract_base_cell(base_sheet, 1, 3), col=1)
    paste_body(f, body, dx=0, dy=0)
    hand = (71.0, 75.0)
    h_end = (77.0, 78.0)
    whip_r3 = draw_whip_layer(
        (128, 128),
        handle_start=hand,
        handle_end=h_end,
        lash_segments=[
            (h_end, (86.0, 85.0), (98.0, 86.0), (100.0, 77.0)),
            ((100.0, 77.0), (101.0, 70.0), (92.0, 69.0), (90.0, 76.0)),
        ],
        base_radius=2.0,
        tip_radius=0.75,
    )
    draw_arm_and_fist(f, shoulder=(62.0, 69.0), elbow=(67.0, 73.0), hand=hand)
    f.alpha_composite(whip_r3)
    draw_fist_cap(f, hand)
    right_frames.append(f)

    for col, frame in enumerate(right_frames):
        place(col, 3, frame)
        place(col, 2, frame.transpose(Image.Transpose.FLIP_LEFT_RIGHT))

    return out


def build_spark_sheet() -> Image.Image:
    """Build public/assets/whip/spark.png (128x32, 4 frames of 32x32, anchor (16,16))."""
    out = Image.new("RGBA", (128, 32), TRANSPARENT)

    # Frame 0: Tight white-hot ignition star with diagonal glint ticks
    f0 = Image.new("RGBA", (32, 32), TRANSPARENT)
    draw_starburst(
        f0,
        16.0,
        16.0,
        outer_r=8.5,
        inner_r=3.2,
        points=4,
        angle_offset=0.0,
        outer_color=GOLD,
        mid_color=GOLD_BRIGHT,
        core_color=WHITE,
        outline=OUTLINE_BROWN,
    )
    # Diagonal mini glints
    glints = Image.new("RGBA", (32, 32), TRANSPARENT)
    for dx, dy in [(-5, -5), (5, -5), (-5, 5), (5, 5)]:
        set_px(glints, 16 + dx, 16 + dy, GOLD_BRIGHT)
        set_px(glints, 16 + int(dx * 1.4), 16 + int(dy * 1.4), VERMILION)
    f0.alpha_composite(add_outline(glints, OUTLINE_BROWN, diagonal=False))
    out.paste(f0, (0, 0))

    # Frame 1: Full comic 8-point starburst crack flash
    f1 = Image.new("RGBA", (32, 32), TRANSPARENT)
    draw_starburst(
        f1,
        16.0,
        16.0,
        outer_r=13.5,
        inner_r=5.2,
        points=8,
        angle_offset=math.pi / 8,
        outer_color=VERMILION,
        mid_color=GOLD_BRIGHT,
        core_color=WHITE,
        outline=OUTLINE_BROWN,
    )
    out.paste(f1, (32, 0))

    # Frame 2: Expanding broken shockwave ring + flying diagonal spark streaks
    f2 = Image.new("RGBA", (32, 32), TRANSPARENT)
    ring = Image.new("RGBA", (32, 32), TRANSPARENT)
    # Broken shockwave arcs at radius ~8
    for deg in range(0, 360, 4):
        if (deg % 90) in range(18, 72):
            rad = math.radians(deg)
            x = 16.0 + math.cos(rad) * 7.8
            y = 16.0 + math.sin(rad) * 7.8
            fill_disc(ring, x, y, 0.95, CREAM if (deg // 90) % 2 == 0 else GOLD_BRIGHT)
    # 6 flying diagonal spark streaks
    for deg in (20, 75, 138, 200, 255, 318):
        rad = math.radians(deg)
        p0 = (16.0 + math.cos(rad) * 9.5, 16.0 + math.sin(rad) * 9.5)
        p1 = (16.0 + math.cos(rad) * 13.5, 16.0 + math.sin(rad) * 13.5)
        draw_line_px(ring, p0, p1, 0.9, GOLD_BRIGHT)
        set_px(ring, int(round(p1[0])), int(round(p1[1])), VERMILION)
    # Small residual center cross
    for dx, dy in [(0, 0), (-1, 0), (1, 0), (0, -1), (0, 1)]:
        set_px(ring, 16 + dx, 16 + dy, WHITE if (dx, dy) == (0, 0) else GOLD_BRIGHT)
    f2.alpha_composite(add_outline(ring, OUTLINE_BROWN, diagonal=False))
    out.paste(f2, (64, 0))

    # Frame 3: Fading embers and tiny comic snap dots
    f3 = Image.new("RGBA", (32, 32), TRANSPARENT)
    embers = Image.new("RGBA", (32, 32), TRANSPARENT)
    # Tiny cross glints
    for cx, cy, col in [(7, 9, GOLD_BRIGHT), (24, 8, WHITE), (25, 22, GOLD_BRIGHT), (8, 24, CREAM)]:
        set_px(embers, cx, cy, WHITE)
        for dx, dy in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
            set_px(embers, cx + dx, cy + dy, col)
    # Tiny vermilion ember dots
    for cx, cy in [(16, 4), (27, 15), (15, 27), (4, 17), (12, 12), (21, 19)]:
        set_px(embers, cx, cy, VERMILION)
    f3.alpha_composite(add_outline(embers, OUTLINE_BROWN, diagonal=False))
    out.paste(f3, (96, 0))

    return out


def draw_pixel_z(
    img: Image.Image,
    x: int,
    y: int,
    w: int,
    h: int,
    thickness: int,
    fill_top: Color,
    fill_bot: Color,
    outline: Color = INK,
) -> None:
    """Draw a chunky outlined pixel letter Z inside box (x..x+w-1, y..y+h-1)."""
    layer = Image.new("RGBA", img.size, TRANSPARENT)
    # Top bar
    fill_rect(layer, x, y, x + w - 1, y + thickness - 1, fill_top)
    # Bottom bar
    fill_rect(layer, x, y + h - thickness, x + w - 1, y + h - 1, fill_bot)
    # Diagonal bar from top-right to bottom-left
    steps = max(h, w) * 2
    for i in range(steps + 1):
        t = i / max(1, steps)
        px_x = int(round((x + w - 1) - t * (w - 1)))
        px_y = int(round(y + t * (h - 1)))
        col = fill_top if t < 0.45 else fill_bot
        fill_rect(layer, px_x - (thickness // 2), px_y, px_x + ((thickness - 1) // 2), px_y + thickness - 1, col)
    # Specular highlight along top edge
    fill_rect(layer, x, y, x + w - 1, y, WHITE)
    img.alpha_composite(add_outline(layer, outline, diagonal=False))


def draw_comic_bubble(img: Image.Image, x0: int, y0: int, x1: int, y1: int, tail_x: int) -> None:
    """Draw a cream comic speech bubble matching renderer.ts drawMarker style."""
    layer = Image.new("RGBA", img.size, TRANSPARENT)
    # Rounded rectangle interior
    fill_rect(layer, x0 + 2, y0, x1 - 2, y1, CREAM)
    fill_rect(layer, x0, y0 + 2, x1, y1 - 2, CREAM)
    fill_rect(layer, x0 + 1, y0 + 1, x1 - 1, y1 - 1, CREAM)
    # Bottom warm parchment shading inside bubble
    fill_rect(layer, x0 + 2, y1 - 2, x1 - 2, y1, PARCHMENT_SHADE)
    fill_rect(layer, x0 + 1, y1 - 2, x1 - 1, y1 - 1, PARCHMENT_SHADE)
    # Bottom pointer tail
    fill_rect(layer, tail_x - 2, y1 + 1, tail_x + 1, y1 + 2, PARCHMENT_SHADE)
    fill_rect(layer, tail_x - 1, y1 + 3, tail_x, y1 + 4, PARCHMENT_SHADE)
    img.alpha_composite(add_outline(layer, INK, diagonal=False))


def build_overlays_sheet() -> Image.Image:
    """Build public/assets/whip/overlays.png (64x192, 2x6 grid of 32x32, anchor (16,32))."""
    out = Image.new("RGBA", (64, 192), TRANSPARENT)

    def place(col: int, row: int, frame: Image.Image) -> None:
        out.paste(frame, (col * 32, row * 32))

    # -------------------------------------------------------------------------
    # ROW 0: zzz (sleeping)
    # -------------------------------------------------------------------------
    for col in (0, 1):
        f = Image.new("RGBA", (32, 32), TRANSPARENT)
        if col == 0:
            draw_pixel_z(f, 5, 22, 5, 6, 1, BLUE_ZZZ_LIGHT, BLUE_ZZZ)
            draw_pixel_z(f, 12, 14, 7, 8, 2, BLUE_ZZZ_LIGHT, BLUE_ZZZ)
            draw_pixel_z(f, 20, 4, 8, 9, 2, BLUE_ZZZ_LIGHT, BLUE_ZZZ_DARK)
        else:
            draw_pixel_z(f, 6, 20, 6, 6, 1, BLUE_ZZZ_LIGHT, BLUE_ZZZ)
            draw_pixel_z(f, 13, 11, 7, 8, 2, BLUE_ZZZ_LIGHT, BLUE_ZZZ)
            draw_pixel_z(f, 21, 3, 7, 8, 2, WHITE, BLUE_ZZZ)
        place(col, 0, f)

    # -------------------------------------------------------------------------
    # ROW 1: phone (doomscrolling on smartphone)
    # -------------------------------------------------------------------------
    for col in (0, 1):
        f = Image.new("RGBA", (32, 32), TRANSPARENT)
        dy = 0 if col == 0 else -1
        phone = Image.new("RGBA", (32, 32), TRANSPARENT)
        # Chunky smartphone silhouette (x=9..22, y=7..28)
        fill_rect(phone, 10, 7 + dy, 21, 28 + dy, PHONE_BODY)
        fill_rect(phone, 9, 8 + dy, 22, 27 + dy, PHONE_BODY)
        # Rim highlights and bottom shade
        fill_rect(phone, 10, 7 + dy, 21, 7 + dy, PHONE_LIGHT)
        fill_rect(phone, 9, 8 + dy, 9, 26 + dy, PHONE_LIGHT)
        fill_rect(phone, 22, 9 + dy, 22, 27 + dy, PHONE_DARK)
        fill_rect(phone, 10, 28 + dy, 21, 28 + dy, PHONE_DARK)
        # Glowing cyan screen (x=11..20, y=10..24)
        fill_rect(phone, 11, 10 + dy, 20, 24 + dy, CYAN_MID)
        fill_rect(phone, 11, 10 + dy, 20, 19 + dy, CYAN_GLOW)
        fill_rect(phone, 11, 10 + dy, 16, 14 + dy, CYAN_LIGHT)
        # Top speaker slit & bottom home pill
        fill_rect(phone, 14, 8 + dy, 17, 8 + dy, PHONE_DARK)
        fill_rect(phone, 14, 26 + dy, 17, 26 + dy, PHONE_LIGHT)
        # Scrolling chat/feed bars on screen
        scroll = 0 if col == 0 else -2
        bars = [
            (12, 12 + scroll, 18, WHITE),
            (12, 15 + scroll, 19, CYAN_DARK),
            (12, 18 + scroll, 17, WHITE),
            (12, 21 + scroll, 19, CYAN_DARK),
        ]
        for bx0, by, bx1, bcol in bars:
            if 10 <= by <= 23:
                fill_rect(phone, bx0, by + dy, bx1, by + 1 + dy, bcol)
        f.alpha_composite(add_outline(phone, INK, diagonal=False))

        # Notification ping badge top-right + screen glow rays on left
        badge = Image.new("RGBA", (32, 32), TRANSPARENT)
        by = 6 if col == 0 else 4
        fill_disc(badge, 23.0, float(by + 2), 3.0, RED_BRIGHT)
        fill_disc(badge, 22.4, float(by + 1.4), 1.3, WHITE)
        # Screen glow rays
        if col == 0:
            draw_line_px(badge, (5, 13), (7, 14), 0.6, GOLD_BRIGHT)
            draw_line_px(badge, (4, 18), (7, 18), 0.6, GOLD_BRIGHT)
            draw_line_px(badge, (5, 23), (7, 22), 0.6, GOLD_BRIGHT)
        else:
            draw_line_px(badge, (4, 11), (6, 13), 0.6, WHITE)
            draw_line_px(badge, (3, 17), (6, 17), 0.6, GOLD_BRIGHT)
            draw_line_px(badge, (4, 23), (6, 21), 0.6, WHITE)
        f.alpha_composite(add_outline(badge, INK, diagonal=False))
        place(col, 1, f)

    # -------------------------------------------------------------------------
    # ROW 2: slacking (comic thought bubble with steaming coffee mug)
    # -------------------------------------------------------------------------
    for col in (0, 1):
        f = Image.new("RGBA", (32, 32), TRANSPARENT)
        dy = 0 if col == 0 else -1
        draw_comic_bubble(f, 4, 4 + dy, 27, 24 + dy, tail_x=16)

        # Chunky coffee mug inside bubble (x=10..20, y=13..22)
        mug = Image.new("RGBA", (32, 32), TRANSPARENT)
        fill_rect(mug, 10, 14 + dy, 19, 21 + dy, MUG_TERRA)
        fill_rect(mug, 11, 22 + dy, 18, 22 + dy, MUG_TERRA_DARK)
        fill_rect(mug, 17, 14 + dy, 19, 21 + dy, MUG_TERRA_DARK)
        # Mug cream rim & coffee liquid
        fill_rect(mug, 10, 13 + dy, 19, 13 + dy, MUG_CREAM)
        fill_rect(mug, 11, 14 + dy, 18, 14 + dy, COFFEE_DARK)
        # Specular shine stripe on left side of mug
        fill_rect(mug, 11, 16 + dy, 12, 20 + dy, GOLD_BRIGHT)
        # Mug handle on right
        fill_rect(mug, 20, 15 + dy, 22, 16 + dy, MUG_TERRA)
        fill_rect(mug, 22, 16 + dy, 22, 19 + dy, MUG_TERRA_DARK)
        fill_rect(mug, 20, 19 + dy, 22, 20 + dy, MUG_TERRA_DARK)
        f.alpha_composite(add_outline(mug, INK, diagonal=False))

        # Animated rising coffee steam wisps above mug (y=6..11) in clear mocha-brown
        if col == 0:
            steam_pts = [(13, 11), (12, 10), (13, 9), (14, 8), (13, 7), (17, 11), (18, 10), (17, 9), (16, 8), (17, 7)]
        else:
            steam_pts = [(13, 11), (14, 10), (13, 9), (12, 8), (13, 6), (17, 11), (16, 10), (17, 9), (18, 8), (17, 6)]
        for sx, sy in steam_pts:
            set_px(f, sx, sy + dy, LEATHER_MID)
            set_px(f, sx + 1, sy + dy, LEATHER_LIGHT)
        place(col, 2, f)

    # -------------------------------------------------------------------------
    # ROW 3: startled (bold comic exclamation ! with shock ticks)
    # -------------------------------------------------------------------------
    for col in (0, 1):
        f = Image.new("RGBA", (32, 32), TRANSPARENT)
        bang = Image.new("RGBA", (32, 32), TRANSPARENT)
        if col == 0:
            # Tall leaping exclamation mark
            fill_rect(bang, 13, 5, 18, 9, VERMILION)
            fill_rect(bang, 13, 10, 18, 14, VERMILION)
            fill_rect(bang, 14, 15, 17, 19, VERMILION)
            # Inner highlight
            fill_rect(bang, 14, 6, 15, 16, GOLD_BRIGHT)
            fill_rect(bang, 14, 6, 15, 9, WHITE)
            # Bottom dot
            fill_rect(bang, 13, 23, 18, 27, VERMILION)
            fill_rect(bang, 14, 24, 15, 25, GOLD_BRIGHT)
            # Radial shock ticks
            ticks = [((6, 9), (10, 11)), ((25, 9), (21, 11)), ((5, 18), (9, 17)), ((26, 18), (22, 17)), ((9, 4), (11, 7)), ((22, 4), (20, 7))]
            for p0, p1 in ticks:
                draw_line_px(bang, p0, p1, 0.85, GOLD_BRIGHT)
        else:
            # High-intensity flashed/squashed exclamation mark
            fill_rect(bang, 12, 7, 19, 12, RED_BRIGHT)
            fill_rect(bang, 13, 13, 18, 19, RED_BRIGHT)
            fill_rect(bang, 14, 8, 17, 17, GOLD_BRIGHT)
            fill_rect(bang, 15, 9, 16, 14, WHITE)
            # Bottom dot
            fill_rect(bang, 13, 23, 18, 28, RED_BRIGHT)
            fill_rect(bang, 14, 24, 17, 26, GOLD_BRIGHT)
            # Expanded shock ticks
            ticks = [((4, 8), (8, 10)), ((27, 8), (23, 10)), ((3, 19), (8, 18)), ((28, 19), (23, 18)), ((7, 3), (10, 6)), ((24, 3), (21, 6))]
            for p0, p1 in ticks:
                draw_line_px(bang, p0, p1, 0.9, WHITE)
        f.alpha_composite(add_outline(bang, INK, diagonal=False))
        place(col, 3, f)

    # -------------------------------------------------------------------------
    # ROW 4: annoyed (classic chunky red cartoon anger cross-vein mark)
    # -------------------------------------------------------------------------
    for col in (0, 1):
        f = Image.new("RGBA", (32, 32), TRANSPARENT)
        vein = Image.new("RGBA", (32, 32), TRANSPARENT)
        cx, cy = 16, 17
        arm = 8 if col == 0 else 9
        gap = 2
        thick = 3

        def l_bracket(sx: int, sy: int) -> None:
            # Chunky 3px vibrant red arms so it pops on both light and dark floors
            for i in range(gap, arm + 1):
                for t in range(thick):
                    x_h = cx + sx * i
                    y_h = cy + sy * (gap + t)
                    x_v = cx + sx * (gap + t)
                    y_v = cy + sy * i
                    col_fill = RED_BRIGHT if t < 2 else VERMILION
                    set_px(vein, x_h, y_h, col_fill)
                    set_px(vein, x_v, y_v, col_fill)
            # Crisp inner highlight along the bend
            set_px(vein, cx + sx * (gap + 1), cy + sy * (gap + 1), WHITE if col == 1 else GOLD_BRIGHT)
            set_px(vein, cx + sx * (gap + 2), cy + sy * (gap + 1), GOLD_BRIGHT)
            set_px(vein, cx + sx * (gap + 1), cy + sy * (gap + 2), GOLD_BRIGHT)

        l_bracket(-1, -1)
        l_bracket(1, -1)
        l_bracket(-1, 1)
        l_bracket(1, 1)

        # Bold cartoon anger steam puffs at corners
        puff = 11 if col == 0 else 12
        for sx, sy in [(-1, -1), (1, -1)]:
            px0, py0 = cx + sx * puff, cy + sy * puff
            fill_rect(vein, px0, py0, px0 + 1, py0 + 1, CREAM if col == 0 else GOLD_BRIGHT)
            set_px(vein, px0, py0, WHITE)

        f.alpha_composite(add_outline(vein, OUTLINE_BROWN, diagonal=False))
        place(col, 4, f)

    # -------------------------------------------------------------------------
    # ROW 5: hustle (dynamic speed streaks + flying cyan sweat drops + zip bolt)
    # -------------------------------------------------------------------------
    for col in (0, 1):
        f = Image.new("RGBA", (32, 32), TRANSPARENT)
        hustle = Image.new("RGBA", (32, 32), TRANSPARENT)

        # Tapered curved speed streaks sweeping right
        if col == 0:
            streaks = [
                (((3.0, 14.0), (8.0, 12.0), (14.0, 11.0), (19.0, 11.0)), WHITE),
                (((2.0, 19.0), (9.0, 17.5), (15.0, 17.0), (20.0, 17.0)), GOLD_BRIGHT),
                (((5.0, 24.0), (11.0, 23.0), (15.0, 22.5), (18.0, 22.5)), WHITE),
            ]
            drops = [(24.5, 11.0, 2.7), (26.0, 21.5, 2.2)]
            bolt = (11, 5)
        else:
            streaks = [
                (((5.0, 12.0), (11.0, 10.5), (16.0, 10.0), (21.0, 10.0)), GOLD_BRIGHT),
                (((3.0, 17.5), (9.0, 16.5), (14.0, 16.0), (19.0, 16.0)), WHITE),
                (((6.0, 23.5), (12.0, 22.5), (17.0, 22.0), (21.0, 22.0)), GOLD_BRIGHT),
            ]
            drops = [(26.5, 8.5, 2.7), (23.5, 19.5, 2.2)]
            bolt = (14, 26)

        for seg, col_s in streaks:
            pts = sample_spline([seg], samples_per_seg=24)
            for idx, (x, y) in enumerate(pts):
                t = idx / max(1, len(pts) - 1)
                r = 0.55 + 0.75 * t
                if r > 0.85:
                    fill_disc(hustle, x, y, r, col_s)
                else:
                    set_px(hustle, int(round(x)), int(round(y)), col_s)

        # Flying teardrop sweat drops
        for dx, dy, r in drops:
            draw_line_px(hustle, (dx - r * 1.4, dy + r * 0.85), (dx, dy), r * 0.55, CYAN_MID)
            fill_disc(hustle, dx, dy, r, CYAN_MID)
            fill_disc(hustle, dx - 0.3, dy - 0.3, r * 0.75, CYAN_GLOW)
            fill_disc(hustle, dx - 0.7, dy - 0.8, max(0.6, r * 0.38), WHITE)

        # Crisp 4-point energy zip glint
        bx, by = bolt
        set_px(hustle, bx, by, WHITE)
        for ox, oy in [(-1, 0), (1, 0), (0, -1), (0, 1)]:
            set_px(hustle, bx + ox, by + oy, GOLD_BRIGHT)
        for ox, oy in [(-2, 0), (2, 0), (0, -2), (0, 2)]:
            set_px(hustle, bx + ox, by + oy, VERMILION)

        f.alpha_composite(add_outline(hustle, OUTLINE_BROWN, diagonal=False))
        place(col, 5, f)

    return out


def build_button_icon() -> Image.Image:
    """Build public/assets/whip/button.png (64x64 transparent chunky pixel whip icon)."""
    # Positioned inside a circular safe area so neither pommel nor starburst touches
    # the edge of a round mobile touch button over parchment, wood, or green.
    handle_start = (15.0, 49.0)
    handle_end = (26.0, 38.0)

    whip = draw_whip_layer(
        (64, 64),
        handle_start=handle_start,
        handle_end=handle_end,
        lash_segments=[
            (handle_end, (36.0, 27.0), (24.0, 15.0), (17.0, 26.0)),
            ((17.0, 26.0), (11.0, 35.0), (26.0, 46.0), (39.0, 37.0)),
            ((39.0, 37.0), (47.0, 31.0), (42.0, 22.0), (47.0, 17.0)),
        ],
        base_radius=3.2,
        tip_radius=1.35,
        crack_star=False,
        outline_color=OUTLINE_BROWN,
        outline_thickness=2,
        pommel_extend=2.6,
    )

    # Perpendicular leather grip bands crossing the wooden handle
    px = whip.load()
    for t in (0.28, 0.54, 0.78):
        gx = handle_start[0] + (handle_end[0] - handle_start[0]) * t
        gy = handle_start[1] + (handle_end[1] - handle_start[1]) * t
        for s in (-2.0, -1.0, 0.0, 1.0, 2.0):
            wx = int(round(gx + s * 0.7))
            wy = int(round(gy + s * 0.7))
            if 0 <= wx < 64 and 0 <= wy < 64 and px[wx, wy][3] > 0 and px[wx, wy] != OUTLINE_BROWN:
                px[wx, wy] = HANDLE_DARK

    # Bold comic motion swoosh behind the snapping top loop
    swoosh = Image.new("RGBA", (64, 64), TRANSPARENT)
    draw_swoosh(
        swoosh,
        [
            ((23.0, 13.0), (32.0, 9.0), (40.0, 10.0), (44.0, 13.0)),
        ],
        color_main=CREAM,
        color_tail=GOLD_BRIGHT,
        outline=True,
    )
    out = Image.new("RGBA", (64, 64), TRANSPARENT)
    out.alpha_composite(swoosh)
    out.alpha_composite(whip)

    # Bright 8-point comic crack star at the upper-right tip (47, 17)
    draw_starburst(
        out,
        47.0,
        17.0,
        outer_r=10.0,
        inner_r=4.2,
        points=8,
        angle_offset=0.22,
        outer_color=VERMILION,
        mid_color=GOLD_BRIGHT,
        core_color=WHITE,
        outline=OUTLINE_BROWN,
    )
    return out


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name in CHARACTERS:
        file = "player.png" if name == "owner" else f"player-{name}.png"
        save_clean_png(build_player_sheet(name), OUT_DIR / file)
    save_clean_png(build_spark_sheet(), OUT_DIR / "spark.png")
    save_clean_png(build_overlays_sheet(), OUT_DIR / "overlays.png")
    save_clean_png(build_button_icon(), OUT_DIR / "button.png")
    print("Generated the whip assets.")


if __name__ == "__main__":
    main()
