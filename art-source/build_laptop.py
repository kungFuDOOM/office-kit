#!/usr/bin/env python3
"""Procedural pixel-art generator for Office laptop UI assets.

Generates:
  - public/assets/laptop/frame.png (96x96 RGBA, CSS 9-slice with 24px slices)
  - public/assets/laptop/base.png  (384x48 RGBA, open laptop keyboard deck)
  - public/assets/laptop/icon.png  (32x32 RGBA, HUD laptop button icon)
"""

from __future__ import annotations

import struct
from pathlib import Path
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "public" / "assets" / "laptop"

Color = tuple[int, int, int, int]


def rgba(hex_str: str, alpha: int = 255) -> Color:
    h = hex_str.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), alpha)


def mix(c1: Color, c2: Color, t: float) -> Color:
    return (
        int(round(c1[0] + (c2[0] - c1[0]) * t)),
        int(round(c1[1] + (c2[1] - c1[1]) * t)),
        int(round(c1[2] + (c2[2] - c1[2]) * t)),
        255,
    )


# ---------------------------------------------------------------------------
# Shared cozy brushed-aluminum & dark-slate palette
# ---------------------------------------------------------------------------

TRANSPARENT: Color = (0, 0, 0, 0)

# Outlines and deep seams
OUT_TECH = rgba("#141b26")
SEAM_DARK = rgba("#1c2533")

# Brushed aluminum chassis & outer bezel rim
ALU_SPEC = rgba("#d9e2ec")
ALU_BRIGHT = rgba("#bcc8d8")
ALU_LIGHT = rgba("#9aa9bd")
ALU_MID_HI = rgba("#8696ab")
ALU_MID = rgba("#738399")
ALU_MID_LO = rgba("#5f6f85")
ALU_SHADE = rgba("#4d5b70")

# Matte dark inner bezel and keycaps
BEZEL_HI = rgba("#364357")
BEZEL_LIFT = rgba("#2c3749")
BEZEL_BASE = rgba("#263040")
BEZEL_DEEP = rgba("#1f2836")
WELL_DARK = rgba("#1a2230")

# Screen glow (icon)
SCR_DARK = rgba("#17253a")
SCR_DEEP = rgba("#1d4ed8")
SCR_BLUE = rgba("#2563eb")
SCR_CYAN = rgba("#38bdf8")
SCR_LIGHT = rgba("#7dd3fc")
SCR_GLINT = rgba("#fff6d6")

# Cozy office accents
GOLD = rgba("#f2b84b")
GOLD_HI = rgba("#fff6d6")
MINT = rgba("#4ade80")
MINT_HI = rgba("#bbf7d0")
CORAL = rgba("#f97316")


# ---------------------------------------------------------------------------
# Drawing primitives (strict binary alpha)
# ---------------------------------------------------------------------------

def new_img(w: int, h: int, bg: Color = TRANSPARENT) -> Image.Image:
    return Image.new("RGBA", (w, h), bg)


def set_px(img: Image.Image, x: int, y: int, color: Color) -> None:
    if 0 <= x < img.width and 0 <= y < img.height:
        img.putpixel((x, y), color)


def fill_rect(img: Image.Image, x: int, y: int, w: int, h: int, color: Color) -> None:
    if w <= 0 or h <= 0:
        return
    px = img.load()
    x0 = max(0, x)
    y0 = max(0, y)
    x1 = min(img.width, x + w)
    y1 = min(img.height, y + h)
    for yy in range(y0, y1):
        for xx in range(x0, x1):
            px[xx, yy] = color


def hline(img: Image.Image, x: int, y: int, w: int, color: Color) -> None:
    fill_rect(img, x, y, w, 1, color)


def vline(img: Image.Image, x: int, y: int, h: int, color: Color) -> None:
    fill_rect(img, x, y, 1, h, color)


def save_clean_png(img: Image.Image, path: Path) -> None:
    """Save RGBA PNG with strict binary alpha and zero metadata chunks."""
    clean = Image.new("RGBA", img.size, (0, 0, 0, 0))
    src = img.convert("RGBA").load()
    dst = clean.load()
    w, h = clean.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = src[x, y]
            if a < 128:
                dst[x, y] = (0, 0, 0, 0)
            else:
                dst[x, y] = (r, g, b, 255)
    path.parent.mkdir(parents=True, exist_ok=True)
    clean.save(path, format="PNG", optimize=True)


def list_png_chunks(path: Path) -> list[str]:
    """Read PNG chunk type identifiers directly from disk."""
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"Not a valid PNG: {path}"
    pos = 8
    chunks: list[str] = []
    while pos < len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        ctype = data[pos + 4:pos + 8].decode("ascii")
        chunks.append(ctype)
        pos += 12 + length
    return chunks


# ---------------------------------------------------------------------------
# 1. Laptop screen frame (96x96 RGBA, CSS 9-slice with 24px slices)
# ---------------------------------------------------------------------------

def build_frame() -> Image.Image:
    w, h = 96, 96
    slice_px = 24
    img = new_img(w, h, TRANSPARENT)
    px = img.load()

    # Exact pixel profiles from outer edge (d=0) to inner screen edge (d=23).
    # Top/left catch warm top-left light; bottom/right carry shaded brushed aluminum.
    top_profile: list[Color] = [
        OUT_TECH,    # 0  outer outline
        OUT_TECH,    # 1  outer outline
        ALU_SPEC,    # 2  outer aluminum specular chamfer
        ALU_BRIGHT,  # 3  brushed aluminum upper face
        ALU_LIGHT,   # 4  brushed aluminum mid face
        ALU_MID,     # 5  brushed aluminum inner bevel
        OUT_TECH,    # 6  crisp dark seam into matte bezel
        BEZEL_HI,    # 7  matte bezel upper bevel
        BEZEL_LIFT,  # 8  matte bezel top sheen
        BEZEL_LIFT,  # 9
        BEZEL_BASE,  # 10 matte dark slate core
        BEZEL_BASE,  # 11
        BEZEL_BASE,  # 12
        BEZEL_BASE,  # 13
        BEZEL_BASE,  # 14
        BEZEL_BASE,  # 15
        BEZEL_DEEP,  # 16 subtle shade toward screen recess
        BEZEL_DEEP,  # 17
        BEZEL_DEEP,  # 18
        SEAM_DARK,   # 19 inner bezel groove
        WELL_DARK,   # 20 recessed inner wall (top shadow)
        WELL_DARK,   # 21
        OUT_TECH,    # 22 inner screen lip
        OUT_TECH,    # 23 inner screen lip (meets transparent window at 24)
    ]

    left_profile: list[Color] = [
        OUT_TECH,    # 0
        OUT_TECH,    # 1
        ALU_SPEC,    # 2
        ALU_BRIGHT,  # 3
        ALU_LIGHT,   # 4
        ALU_MID,     # 5
        OUT_TECH,    # 6
        BEZEL_HI,    # 7
        BEZEL_LIFT,  # 8
        BEZEL_LIFT,  # 9
        BEZEL_BASE,  # 10
        BEZEL_BASE,  # 11
        BEZEL_BASE,  # 12
        BEZEL_BASE,  # 13
        BEZEL_BASE,  # 14
        BEZEL_BASE,  # 15
        BEZEL_DEEP,  # 16
        BEZEL_DEEP,  # 17
        BEZEL_DEEP,  # 18
        SEAM_DARK,   # 19
        WELL_DARK,   # 20
        WELL_DARK,   # 21
        OUT_TECH,    # 22
        OUT_TECH,    # 23
    ]

    right_profile: list[Color] = [
        OUT_TECH,    # 0
        OUT_TECH,    # 1
        ALU_LIGHT,   # 2  right rim catches soft fill light
        ALU_MID,     # 3
        ALU_MID_LO,  # 4
        ALU_SHADE,   # 5
        OUT_TECH,    # 6
        SEAM_DARK,   # 7  shaded right bezel outer edge
        BEZEL_DEEP,  # 8
        BEZEL_BASE,  # 9
        BEZEL_BASE,  # 10
        BEZEL_BASE,  # 11
        BEZEL_BASE,  # 12
        BEZEL_BASE,  # 13
        BEZEL_BASE,  # 14
        BEZEL_BASE,  # 15
        BEZEL_LIFT,  # 16 subtle light catch before inner screen lip
        BEZEL_LIFT,  # 17
        BEZEL_BASE,  # 18
        SEAM_DARK,   # 19
        BEZEL_HI,    # 20 recessed inner lip catches light on right/bottom
        BEZEL_LIFT,  # 21
        OUT_TECH,    # 22
        OUT_TECH,    # 23
    ]

    bottom_profile: list[Color] = [
        OUT_TECH,    # 0  outer outline (meets base.png hinge bar)
        OUT_TECH,    # 1
        ALU_MID,     # 2  bottom aluminum rim
        ALU_MID_LO,  # 3
        ALU_SHADE,   # 4
        BEZEL_HI,    # 5  transition into bottom bezel chin
        OUT_TECH,    # 6
        SEAM_DARK,   # 7
        BEZEL_DEEP,  # 8
        BEZEL_BASE,  # 9
        BEZEL_BASE,  # 10
        BEZEL_BASE,  # 11
        BEZEL_BASE,  # 12
        BEZEL_BASE,  # 13
        BEZEL_BASE,  # 14
        BEZEL_BASE,  # 15
        BEZEL_LIFT,  # 16
        BEZEL_LIFT,  # 17
        BEZEL_BASE,  # 18
        SEAM_DARK,   # 19
        BEZEL_HI,    # 20 recessed inner lip catches top-left light
        BEZEL_LIFT,  # 21
        OUT_TECH,    # 22
        OUT_TECH,    # 23
    ]

    assert all(len(p) == slice_px for p in (top_profile, left_profile, right_profile, bottom_profile))

    # Fill rectangular mitered bezel around the 48x48 transparent center (24..71)
    for y in range(h):
        for x in range(w):
            if slice_px <= x < w - slice_px and slice_px <= y < h - slice_px:
                continue
            dt = y
            db = h - 1 - y
            dl = x
            dr = w - 1 - x
            dmin = min(dt, db, dl, dr)

            # Diagonal miters inside the four 24x24 corners
            if dt == dmin and dt <= dl and dt <= dr:
                c = top_profile[dt]
            elif dl == dmin and dl < db:
                c = left_profile[dl]
            elif dr == dmin and dr < db:
                c = right_profile[dr]
            else:
                c = bottom_profile[db]
            px[x, y] = c

    # Round top outer corners smoothly (5px step curve) with concentric dark outline
    # and brushed aluminum rim inside the top 24x24 corner slices.
    top_corner_cut = {
        0: 5,
        1: 3,
        2: 2,
        3: 1,
        4: 1,
    }
    for cy, cut in top_corner_cut.items():
        for cx in range(cut):
            px[cx, cy] = TRANSPARENT
            px[w - 1 - cx, cy] = TRANSPARENT

    # Clean concentric pixel-art top corner curves (left side, mirrored to right with fill lighting)
    # 2px dark outer outline
    top_outline_pts = [
        (5, 0), (6, 0),
        (3, 1), (4, 1), (5, 1), (6, 1),
        (2, 2), (3, 2), (4, 2),
        (1, 3), (2, 3), (3, 3),
        (1, 4), (2, 4),
        (0, 5), (1, 5),
        (0, 6), (1, 6),
    ]
    for ox, oy in top_outline_pts:
        px[ox, oy] = OUT_TECH
        px[w - 1 - ox, oy] = OUT_TECH

    # Outer aluminum specular bevel band along top rounded curve
    for rx, ry in ((5, 2), (6, 2), (4, 3), (5, 3), (3, 4), (4, 4), (2, 5), (3, 5), (2, 6)):
        px[rx, ry] = ALU_SPEC
        px[w - 1 - rx, ry] = ALU_LIGHT

    # Mid aluminum bevel band along curve
    for rx, ry in ((6, 3), (5, 4), (4, 5), (3, 6)):
        px[rx, ry] = ALU_BRIGHT
        px[w - 1 - rx, ry] = ALU_MID

    for rx, ry in ((6, 4), (5, 5), (4, 6)):
        px[rx, ry] = ALU_LIGHT
        px[w - 1 - rx, ry] = ALU_MID_LO

    for rx, ry in ((6, 5), (5, 6)):
        px[rx, ry] = ALU_MID
        px[w - 1 - rx, ry] = ALU_SHADE

    # Clean rounded inner seam at d=6
    px[6, 6] = OUT_TECH
    px[w - 7, 6] = OUT_TECH
    px[7, 6] = OUT_TECH
    px[w - 8, 6] = OUT_TECH
    px[6, 7] = OUT_TECH
    px[w - 7, 7] = OUT_TECH
    px[7, 7] = BEZEL_HI
    px[w - 8, 7] = SEAM_DARK

    # Bottom outer corners: crisp 3px bevel notch so the screen lid sits cleanly above base.png
    bot_corner_cut = {
        0: 3,  # y=95
        1: 2,  # y=94
        2: 1,  # y=93
    }
    for dy, cut in bot_corner_cut.items():
        cy = h - 1 - dy
        for cx in range(cut):
            px[cx, cy] = TRANSPARENT
            px[w - 1 - cx, cy] = TRANSPARENT

    bot_outline_pts = [
        (3, 0), (4, 0),
        (2, 1), (3, 1), (4, 1),
        (1, 2), (2, 2), (3, 2),
        (0, 3), (1, 3), (2, 3),
        (0, 4), (1, 4),
    ]
    for ox, dy in bot_outline_pts:
        oy = h - 1 - dy
        px[ox, oy] = OUT_TECH
        px[w - 1 - ox, oy] = OUT_TECH

    # Keep aluminum bevel neat at bottom notches
    px[2, h - 5] = ALU_SPEC
    px[3, h - 4] = ALU_LIGHT
    px[4, h - 3] = ALU_MID
    px[3, h - 5] = ALU_BRIGHT
    px[4, h - 4] = ALU_MID
    px[w - 3, h - 5] = ALU_LIGHT
    px[w - 4, h - 4] = ALU_MID
    px[w - 5, h - 3] = ALU_MID_LO
    px[w - 4, h - 5] = ALU_MID
    px[w - 5, h - 4] = ALU_SHADE

    # Subtle recessed rubber bumper pads strictly inside the four 24x24 corner slices
    for bx, by in ((11, 11), (w - 14, 11), (11, h - 14), (w - 14, h - 14)):
        fill_rect(img, bx, by, 3, 3, SEAM_DARK)
        set_px(img, bx + 1, by + 1, WELL_DARK)
        set_px(img, bx + 1, by, BEZEL_HI)

    # Compact, symmetric webcam module centered on top middle edge at x=45..50 (y=9..17)
    # Keeping x=24..43 and x=52..71 strictly uniform (x=44 and x=51 also match bezel)
    # so horizontal CSS 9-slice stretch stays sleek and never looks overly wide.
    # Outer recessed pill housing (6px wide, symmetric around x=47.5)
    hline(img, 46, 9, 4, SEAM_DARK)
    hline(img, 45, 10, 6, OUT_TECH)
    fill_rect(img, 45, 11, 6, 5, OUT_TECH)
    hline(img, 45, 16, 6, OUT_TECH)
    hline(img, 46, 17, 4, BEZEL_HI)

    # Centered camera lens ring & glass (x=46..49, y=11..15)
    fill_rect(img, 46, 11, 4, 5, WELL_DARK)
    set_px(img, 46, 11, BEZEL_HI)
    set_px(img, 49, 11, BEZEL_HI)
    set_px(img, 46, 15, BEZEL_HI)
    set_px(img, 49, 15, BEZEL_HI)
    set_px(img, 47, 11, BEZEL_HI)
    set_px(img, 48, 11, BEZEL_HI)
    set_px(img, 47, 15, BEZEL_HI)
    set_px(img, 48, 15, BEZEL_HI)

    # Tall 2x3 dark optical lens (x=47..48, y=12..14) with bright cyan glint
    fill_rect(img, 47, 12, 2, 3, SCR_DARK)
    set_px(img, 47, 12, SCR_LIGHT)  # 1px sky-cyan specular glint
    set_px(img, 48, 13, SCR_BLUE)
    set_px(img, 47, 14, SCR_DEEP)

    # Flanking mic pinhole (left, x=45) and 1px mint-green camera LED (right, x=50)
    set_px(img, 45, 13, BEZEL_HI)
    set_px(img, 50, 13, MINT)

    return img


# ---------------------------------------------------------------------------
# 2. Laptop keyboard base (384x48 RGBA)
# ---------------------------------------------------------------------------

def deck_bounds_at_y(y: int) -> tuple[int, int]:
    """Return inclusive (left_x, right_x) of the laptop base silhouette at row y."""
    w = 384
    if y <= 4:
        # Hinge bar aligns snugly beneath the bottom lid bezel (x=5..378)
        return (5, w - 6)
    if y == 5:
        return (4, w - 5)
    if y <= 35:
        # Smooth 2.5D perspective flare from x=4 at y=6 to x=1 at y=35
        t = (y - 6) / 29.0
        left = int(round(4 - 3 * t))
        return (left, w - 1 - left)
    if y <= 41:
        # Vertical front chassis lip
        return (1, w - 2)
    if y == 42:
        return (2, w - 3)
    if y == 43:
        return (3, w - 4)
    if y == 44:
        return (5, w - 6)
    # y=45..47: only rubber feet are drawn separately
    return (1, 0)


def build_base() -> Image.Image:
    w, h = 384, 48
    img = new_img(w, h, TRANSPARENT)
    px = img.load()

    # 1) Hinge bar (y=0..5)
    hx0, hx1 = deck_bounds_at_y(0)
    # Top contact shadow line directly under frame.png
    hline(img, hx0, 0, hx1 - hx0 + 1, OUT_TECH)

    # Left & right brushed aluminum hinge shoulders and center recessed dark hinge barrel
    for y in range(1, 5):
        hline(img, hx0, y, 2, OUT_TECH)
        hline(img, hx1 - 1, y, 2, OUT_TECH)
    # Row y=5 flares 1px outward to connect smoothly into the aluminum deck
    lx5, rx5 = deck_bounds_at_y(5)
    hline(img, lx5, 5, rx5 - lx5 + 1, OUT_TECH)

    # Metallic clutch shoulders
    shoulder_colors = {
        1: ALU_LIGHT,
        2: ALU_MID,
        3: ALU_MID_LO,
        4: ALU_SHADE,
    }
    for y, col in shoulder_colors.items():
        hline(img, hx0 + 2, y, 28, col)
        hline(img, hx1 - 29, y, 28, col)
    # Subtle specular highlight on clutch shoulders
    hline(img, hx0 + 3, 1, 26, ALU_SPEC)
    hline(img, hx1 - 28, 1, 26, ALU_BRIGHT)

    # Dark seam grooves separating clutch caps from center hinge cylinder
    for sx in (hx0 + 30, hx0 + 31, hx1 - 31, hx1 - 30):
        vline(img, sx, 1, 5, OUT_TECH)

    # Center cylindrical hinge barrel
    barrel_x0 = hx0 + 32
    barrel_w = (hx1 - 31) - barrel_x0
    hline(img, barrel_x0, 1, barrel_w, SEAM_DARK)
    hline(img, barrel_x0, 2, barrel_w, BEZEL_HI)
    hline(img, barrel_x0, 3, barrel_w, BEZEL_BASE)
    hline(img, barrel_x0, 4, barrel_w, WELL_DARK)
    hline(img, barrel_x0, 5, barrel_w, OUT_TECH)

    # Subtle metallic hinge pin highlights near ends of the barrel
    for px_start in (barrel_x0 + 6, barrel_x0 + barrel_w - 22):
        hline(img, px_start, 2, 16, ALU_MID)
        hline(img, px_start, 3, 16, ALU_SHADE)

    # 2) Sloped brushed-aluminum keyboard deck & palm rest (y=6..34)
    for y in range(6, 35):
        lx, rx = deck_bounds_at_y(y)
        # Subtle vertical brushed-metal gradient from hinge shadow to bright front edge
        if y == 6:
            body_col = ALU_MID
        elif y == 7:
            body_col = ALU_MID_HI
        elif y <= 24:
            body_col = ALU_LIGHT if (y % 2 == 0) else mix(ALU_LIGHT, ALU_MID_HI, 0.35)
        elif y <= 31:
            body_col = mix(ALU_LIGHT, ALU_BRIGHT, (y - 24) / 10.0)
        else:
            body_col = ALU_BRIGHT

        hline(img, lx, y, rx - lx + 1, body_col)

        # Crisp 2px outer dark outline + 1px bevel highlight/shade on sloped edges
        set_px(img, lx, y, OUT_TECH)
        set_px(img, lx + 1, y, OUT_TECH)
        set_px(img, lx + 2, y, ALU_SPEC)
        set_px(img, rx, y, OUT_TECH)
        set_px(img, rx - 1, y, OUT_TECH)
        set_px(img, rx - 2, y, ALU_SHADE)

    # Top deck highlight ridge right below hinge seam (outer shoulders)
    hline(img, 7, 6, 32, ALU_LIGHT)
    hline(img, 345, 6, 32, ALU_LIGHT)

    # 3) Left & right speaker grilles (x=14..34, x=349..369, y=9..22)
    for gx0 in (14, 349):
        gw = 20
        # Faint recessed bezel around speaker dot matrix
        hline(img, gx0, 8, gw, ALU_MID)
        hline(img, gx0, 23, gw, ALU_BRIGHT)
        for gy in range(9, 23):
            for gx in range(gx0, gx0 + gw):
                if (gx - gx0) % 2 == 0 and (gy - 9) % 2 == 0:
                    set_px(img, gx, gy, BEZEL_HI)
                elif (gx - gx0) % 2 == 1 and (gy - 9) % 2 == 1:
                    set_px(img, gx, gy, ALU_MID)

    # 4) Recessed keyboard well (x=42..341, y=7..23)
    kw_x0, kw_x1 = 42, 341
    kw_y0, kw_y1 = 7, 23
    # Recessed top/side shadow frame
    hline(img, kw_x0, kw_y0, kw_x1 - kw_x0 + 1, OUT_TECH)
    vline(img, kw_x0, kw_y0, kw_y1 - kw_y0 + 1, OUT_TECH)
    vline(img, kw_x1, kw_y0, kw_y1 - kw_y0 + 1, OUT_TECH)
    # Recessed deep dark floor so individual keycap gaps pop crisply
    fill_rect(img, kw_x0 + 1, kw_y0 + 1, kw_x1 - kw_x0 - 1, kw_y1 - kw_y0 - 1, OUT_TECH)
    # Bottom inner bevel lip (catches top light so well feels genuinely sunken)
    hline(img, kw_x0, kw_y1, kw_x1 - kw_x0 + 1, ALU_SHADE)
    hline(img, kw_x0 + 1, kw_y1 + 1, kw_x1 - kw_x0 - 1, ALU_SPEC)

    def draw_key(kx: int, ky: int, kw: int, kh: int = 3, accent: bool = False) -> None:
        if kw < 3:
            return
        top_c = ALU_LIGHT if accent else rgba("#415066")
        mid_c = ALU_SHADE if accent else BEZEL_BASE
        bot_c = BEZEL_BASE if accent else WELL_DARK
        hline(img, kx, ky, kw, top_c)
        if kh >= 2:
            hline(img, kx, ky + 1, kw, mid_c)
        if kh >= 3:
            hline(img, kx, ky + 2, kw, bot_c)
        # Subtle right-edge shade on keycap top highlight
        set_px(img, kx + kw - 1, ky, BEZEL_HI if not accent else ALU_MID)

    def draw_key_row(ky: int, widths: list[tuple[int, bool]]) -> None:
        cx = kw_x0 + 2
        for kw, acc in widths:
            draw_key(cx, ky, kw, 3, accent=acc)
            cx += kw + 1

    # Total inner usable width = 296px (x=44..339)
    # Row 0 (y=8..10): Function / Esc row (sum widths + gaps = 296)
    row0 = [(16, True)] + [(17, False)] * 14 + [(18, False)]
    # Check width: 16 + 14*17 + 18 + 15 gaps = 16 + 238 + 18 + 15 = 287 -> adjust cleanly to 296
    row0 = [(18, True)] + [(18, False)] * 13 + [(17, False)] + [(16, False)]
    # 18 + 234 + 17 + 16 + 15 = 300 -> let's compute exact fit: 16 keys -> 15 gaps -> 281 px of keys
    row0 = [(19, True)] + [(17, False)] * 13 + [(19, False), (22, False)]
    # 19 + 221 + 19 + 22 = 281; + 15 gaps = 296!
    draw_key_row(8, row0)

    # Row 1 (y=12..14): Tab + 12 QWERTY keys + Backspace (14 keys -> 13 gaps -> 283 px of keys)
    row1 = [(26, False)] + [(18, False)] * 12 + [(41, False)]
    # 26 + 216 + 41 = 283; + 13 = 296!
    draw_key_row(12, row1)

    # Row 2 (y=16..18): Caps + 11 Home row keys + Enter (13 keys -> 12 gaps -> 284 px of keys)
    row2 = [(32, False)] + [(18, False)] * 11 + [(54, True)]
    # 32 + 198 + 54 = 284; + 12 = 296!
    draw_key_row(16, row2)

    # Row 3 (y=20..22): Modifiers + wide Spacebar + Modifiers + Arrow cluster
    # Left mods: 22 + 1 + 18 + 1 + 22 = 64 -> x=44..107
    # Spacebar: x=109..236 (128px wide, centered around x=173..210)
    # Wait: let's center spacebar around canvas center x=192!
    # Well spans x=44..339 (center 191.5).
    # Spacebar x=132..251 (120px wide, symmetric around 191.5!)
    # Left of spacebar (x=44..130, 87px): 4 keys -> 3 gaps -> 84px: 22, 20, 20, 22
    # Right of spacebar (x=253..339, 87px): 2 mods + arrow cluster:
    #   20, 20 (x=253..293), gap at 294, then arrow cluster (x=295..339, 45px):
    #   Left (14), Up/Down split (15), Right (14) -> 14+1+15+1+14 = 45!
    row3_left = [(22, False), (20, False), (20, False), (22, False), (120, False), (20, False), (20, False)]
    cx = kw_x0 + 2
    for kw, acc in row3_left:
        draw_key(cx, 20, kw, 3, accent=acc)
        cx += kw + 1
    # Compact arrow cluster at cx=295..339
    draw_key(cx, 21, 14, 2, accent=False)       # Left arrow (half-height)
    draw_key(cx + 15, 20, 15, 1, accent=False)  # Up arrow (top half)
    draw_key(cx + 15, 22, 15, 1, accent=False)  # Down arrow (bottom half)
    draw_key(cx + 31, 21, 14, 2, accent=False)  # Right arrow (half-height)

    # 5) Centered recessed trackpad on palm rest (80x9 px: x=152..231, y=25..33)
    tp_x0, tp_y0, tp_w, tp_h = 152, 25, 80, 9
    # Outer recessed shadow/highlight frame
    hline(img, tp_x0, tp_y0, tp_w, ALU_SHADE)
    vline(img, tp_x0, tp_y0, tp_h, ALU_SHADE)
    vline(img, tp_x0 + tp_w - 1, tp_y0, tp_h, ALU_MID)
    hline(img, tp_x0, tp_y0 + tp_h - 1, tp_w, ALU_SPEC)
    # Crisp dark inset hairline on top/left
    hline(img, tp_x0 + 1, tp_y0 + 1, tp_w - 2, SEAM_DARK)
    vline(img, tp_x0 + 1, tp_y0 + 1, tp_h - 2, SEAM_DARK)
    # Smooth matte glass touchpad interior
    for ty in range(tp_y0 + 2, tp_y0 + tp_h - 1):
        t = (ty - (tp_y0 + 2)) / max(1, (tp_h - 4))
        tcol = mix(ALU_MID_LO, ALU_MID, t)
        hline(img, tp_x0 + 2, ty, tp_w - 3, tcol)
    # Subtle center click-button divider tick at bottom of trackpad
    vline(img, 191, tp_y0 + tp_h - 3, 2, ALU_SHADE)
    vline(img, 192, tp_y0 + tp_h - 3, 2, ALU_MID_HI)

    # 6) Front chassis lip (y=35..44)
    # y=35: bright top specular chamfer along the front lip
    lx, rx = deck_bounds_at_y(35)
    hline(img, lx, 35, rx - lx + 1, ALU_SPEC)
    set_px(img, lx, 35, OUT_TECH)
    set_px(img, lx + 1, 35, OUT_TECH)
    set_px(img, rx, 35, OUT_TECH)
    set_px(img, rx - 1, 35, OUT_TECH)

    # y=36..41: vertical brushed-aluminum front wall
    front_face = {
        36: ALU_LIGHT,
        37: ALU_MID_HI,
        38: ALU_MID,
        39: ALU_MID,
        40: ALU_MID_LO,
        41: ALU_SHADE,
    }
    for y, col in front_face.items():
        lx, rx = deck_bounds_at_y(y)
        hline(img, lx, y, rx - lx + 1, col)
        set_px(img, lx, y, OUT_TECH)
        set_px(img, lx + 1, y, OUT_TECH)
        set_px(img, lx + 2, y, ALU_BRIGHT if y <= 38 else ALU_MID)
        set_px(img, rx, y, OUT_TECH)
        set_px(img, rx - 1, y, OUT_TECH)
        set_px(img, rx - 2, y, BEZEL_HI)

    # Centered thumb-lift notch (x=166..217, width 52px, y=35..39)
    nx0, nx1 = 166, 217
    hline(img, nx0, 35, nx1 - nx0 + 1, OUT_TECH)
    hline(img, nx0 + 1, 36, nx1 - nx0 - 1, WELL_DARK)
    hline(img, nx0 + 2, 37, nx1 - nx0 - 3, WELL_DARK)
    hline(img, nx0 + 3, 38, nx1 - nx0 - 5, SEAM_DARK)
    # Notch angled side edges and lower rim bevel
    set_px(img, nx0, 36, OUT_TECH)
    set_px(img, nx1, 36, OUT_TECH)
    set_px(img, nx0 + 1, 37, OUT_TECH)
    set_px(img, nx1 - 1, 37, OUT_TECH)
    set_px(img, nx0 + 2, 38, OUT_TECH)
    set_px(img, nx1 - 2, 38, OUT_TECH)
    hline(img, nx0 + 3, 39, nx1 - nx0 - 5, ALU_LIGHT)

    # Left front subtle dark slot accent (SD/vent hint) for visual balance
    fill_rect(img, 28, 38, 16, 2, SEAM_DARK)
    hline(img, 29, 38, 14, WELL_DARK)
    hline(img, 29, 40, 14, ALU_LIGHT)

    # Right front cozy status LEDs (warm gold power LED + mint-green activity LED)
    # Power LED (x=338..342, y=37..40)
    fill_rect(img, 338, 37, 5, 4, OUT_TECH)
    fill_rect(img, 339, 38, 3, 2, GOLD)
    set_px(img, 340, 38, GOLD_HI)
    # Activity LED (x=348..352, y=37..40)
    fill_rect(img, 348, 37, 5, 4, OUT_TECH)
    fill_rect(img, 349, 38, 3, 2, MINT)
    set_px(img, 350, 38, MINT_HI)

    # y=42: dark under-bevel
    lx, rx = deck_bounds_at_y(42)
    hline(img, lx, 42, rx - lx + 1, BEZEL_HI)
    hline(img, lx, 42, 3, OUT_TECH)
    hline(img, rx - 2, 42, 3, OUT_TECH)

    # y=43..44: crisp 2px bottom chassis outline with beveled corners
    lx, rx = deck_bounds_at_y(43)
    hline(img, lx, 43, rx - lx + 1, OUT_TECH)
    lx, rx = deck_bounds_at_y(44)
    hline(img, lx, 44, rx - lx + 1, OUT_TECH)

    # 7) Low-profile dark rubber feet at far bottom corners (y=45..46)
    for fx0 in (18, 338):
        fw = 28
        hline(img, fx0, 45, fw, BEZEL_BASE)
        set_px(img, fx0, 45, OUT_TECH)
        set_px(img, fx0 + fw - 1, 45, OUT_TECH)
        hline(img, fx0 + 1, 46, fw - 2, OUT_TECH)

    return img


# ---------------------------------------------------------------------------
# 3. Laptop HUD icon (32x32 RGBA)
# ---------------------------------------------------------------------------

def build_icon() -> Image.Image:
    w, h = 32, 32
    img = new_img(w, h, TRANSPARENT)

    # Centered open laptop silhouette: x=3..28 (26px wide), y=5..26 (22px tall),
    # leaving >=3px horizontal and 5px vertical transparent padding on all sides.

    # 1) Screen lid outer outline (x=6..25, y=5..18) with notched top corners
    hline(img, 7, 5, 18, OUT_TECH)
    vline(img, 6, 6, 13, OUT_TECH)
    vline(img, 25, 6, 13, OUT_TECH)
    hline(img, 6, 18, 20, OUT_TECH)

    # 2) Brushed aluminum screen bezel rim (x=7..24, y=6..17)
    hline(img, 7, 6, 18, ALU_SPEC)
    vline(img, 7, 6, 12, ALU_LIGHT)
    vline(img, 24, 6, 12, ALU_MID)
    hline(img, 7, 17, 18, ALU_SHADE)
    # Corner pixel polish
    set_px(img, 7, 6, ALU_SPEC)
    set_px(img, 24, 6, ALU_LIGHT)
    # Tiny centered webcam dot on top bezel
    set_px(img, 15, 6, OUT_TECH)
    set_px(img, 16, 6, OUT_TECH)

    # 3) Dark inner screen border (x=8..23, y=7..16)
    hline(img, 8, 7, 16, OUT_TECH)
    hline(img, 8, 16, 16, OUT_TECH)
    vline(img, 8, 7, 10, OUT_TECH)
    vline(img, 23, 7, 10, OUT_TECH)

    # 4) Vivid glowing cyan screen interior (x=9..22, y=8..15 -> 14x8 px)
    # Smooth deep-blue to luminous sky-cyan diagonal glow (no harsh split box)
    for sy in range(8, 16):
        for sx in range(9, 23):
            t = ((sx - 9) / 13.0) * 0.55 + ((sy - 8) / 7.0) * 0.45
            if t < 0.28:
                c = SCR_DARK
            elif t < 0.50:
                c = SCR_DEEP
            elif t < 0.72:
                c = SCR_BLUE
            elif t < 0.88:
                c = SCR_CYAN
            else:
                c = SCR_LIGHT
            set_px(img, sx, sy, c)

    # Subtle glowing bottom-right cyan rim light & crisp diagonal glass glint
    hline(img, 14, 15, 9, SCR_LIGHT)
    vline(img, 22, 10, 6, SCR_LIGHT)
    set_px(img, 21, 8, SCR_GLINT)
    set_px(img, 20, 9, SCR_GLINT)
    set_px(img, 22, 9, SCR_LIGHT)
    set_px(img, 21, 10, SCR_LIGHT)

    # 3 high-contrast pixel code/UI bars (cream, gold+coral, mint) cleanly readable at 24px
    hline(img, 10, 9, 6, SCR_GLINT)
    hline(img, 10, 11, 5, GOLD)
    set_px(img, 16, 11, CORAL)
    hline(img, 10, 13, 8, MINT)
    # 1px dark shadow pixel right under each code bar on the brighter side for crisp contrast
    hline(img, 10, 10, 6, SCR_DARK)
    hline(img, 10, 12, 7, SCR_DARK)

    # 5) Hinge highlight strip (y=18)
    hline(img, 9, 18, 14, BEZEL_HI)

    # 6) Flared brushed-aluminum keyboard deck (y=19..22)
    # Mirrors base.png cleanly in miniature: recessed dark key strip -> palm rest + trackpad
    # y=19: x=5..26 (upper keyboard well)
    set_px(img, 5, 19, OUT_TECH)
    set_px(img, 26, 19, OUT_TECH)
    hline(img, 6, 19, 20, ALU_LIGHT)
    set_px(img, 6, 19, ALU_SPEC)
    set_px(img, 25, 19, ALU_MID)
    hline(img, 8, 19, 16, WELL_DARK)
    for kx in (9, 12, 15, 18, 21):
        set_px(img, kx, 19, BEZEL_HI)

    # y=20: x=4..27 (lower keyboard well with mini spacebar)
    set_px(img, 4, 20, OUT_TECH)
    set_px(img, 27, 20, OUT_TECH)
    hline(img, 5, 20, 22, ALU_LIGHT)
    set_px(img, 5, 20, ALU_SPEC)
    set_px(img, 26, 20, ALU_MID)
    hline(img, 7, 20, 18, WELL_DARK)
    hline(img, 8, 20, 2, BEZEL_HI)
    hline(img, 12, 20, 8, BEZEL_HI)
    hline(img, 22, 20, 2, BEZEL_HI)

    # y=21: x=4..27 (clean brushed aluminum palm rest with centered recessed trackpad)
    set_px(img, 4, 21, OUT_TECH)
    set_px(img, 27, 21, OUT_TECH)
    hline(img, 5, 21, 22, ALU_BRIGHT)
    set_px(img, 5, 21, ALU_SPEC)
    set_px(img, 26, 21, ALU_MID)
    hline(img, 13, 21, 6, ALU_SHADE)

    # y=22: x=3..28 (lower palm rest / trackpad catch)
    set_px(img, 3, 22, OUT_TECH)
    set_px(img, 28, 22, OUT_TECH)
    hline(img, 4, 22, 24, ALU_LIGHT)
    set_px(img, 4, 22, ALU_SPEC)
    set_px(img, 27, 22, ALU_SHADE)
    hline(img, 13, 22, 6, ALU_MID)

    # 7) Front chassis lip (y=23..26)
    # y=23: bright front chamfer with dark thumb notch
    set_px(img, 3, 23, OUT_TECH)
    set_px(img, 28, 23, OUT_TECH)
    hline(img, 4, 23, 24, ALU_SPEC)
    hline(img, 14, 23, 4, BEZEL_BASE)

    # y=24: shaded front vertical edge with crisp status LED
    set_px(img, 3, 24, OUT_TECH)
    set_px(img, 28, 24, OUT_TECH)
    hline(img, 4, 24, 24, ALU_MID)
    set_px(img, 4, 24, ALU_LIGHT)
    set_px(img, 27, 24, ALU_SHADE)
    hline(img, 14, 24, 4, WELL_DARK)
    set_px(img, 23, 24, GOLD)
    set_px(img, 25, 24, MINT)

    # y=25: dark lower shadow edge
    set_px(img, 3, 25, OUT_TECH)
    set_px(img, 28, 25, OUT_TECH)
    hline(img, 4, 25, 24, ALU_SHADE)
    set_px(img, 4, 25, OUT_TECH)
    set_px(img, 27, 25, OUT_TECH)

    # y=26: solid dark bottom outline
    hline(img, 4, 26, 24, OUT_TECH)

    return img


# ---------------------------------------------------------------------------
# 4. Automated verification checks
# ---------------------------------------------------------------------------

def verify_saved_asset(path: Path, expected_size: tuple[int, int]) -> Image.Image:
    chunks = list_png_chunks(path)
    allowed = {"IHDR", "IDAT", "IEND"}
    extra = [c for c in chunks if c not in allowed]
    assert not extra, f"{path} has disallowed metadata chunks: {extra}"

    img = Image.open(path)
    assert img.mode == "RGBA", f"{path} mode is {img.mode}, expected RGBA"
    assert img.size == expected_size, f"{path} size is {img.size}, expected {expected_size}"
    assert img.info == {}, f"{path} has non-empty PNG info: {img.info}"

    px = img.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            a = px[x, y][3]
            assert a in (0, 255), f"{path} has non-binary alpha {a} at ({x}, {y})"
    return img


def verify_all(frame_path: Path, base_path: Path, icon_path: Path) -> None:
    # Frame checks
    frame = verify_saved_asset(frame_path, (96, 96))
    fpx = frame.load()

    # Center 48x48 window must be 100% transparent
    for y in range(24, 72):
        for x in range(24, 72):
            assert fpx[x, y][3] == 0, f"frame.png center pixel ({x},{y}) is not transparent"

    # Outer 4 corners must be transparent
    for cx, cy in ((0, 0), (95, 0), (0, 95), (95, 95)):
        assert fpx[cx, cy][3] == 0, f"frame.png outer corner ({cx},{cy}) must be transparent"

    # Strict edge-slice uniformity along stretch axes
    # Left middle (x=0..23, y=24..71)
    for y in range(25, 72):
        for x in range(0, 24):
            assert fpx[x, y] == fpx[x, 24], f"frame.png left slice non-uniform at ({x},{y})"
    # Right middle (x=72..95, y=24..71)
    for y in range(25, 72):
        for x in range(72, 96):
            assert fpx[x, y] == fpx[x, 24], f"frame.png right slice non-uniform at ({x},{y})"
    # Bottom middle (x=24..71, y=72..95)
    for x in range(25, 72):
        for y in range(72, 96):
            assert fpx[x, y] == fpx[24, y], f"frame.png bottom slice non-uniform at ({x},{y})"
    # Top middle non-webcam runs (x=24..43 and x=52..71, y=0..23)
    for x in list(range(25, 44)) + list(range(52, 72)):
        for y in range(0, 24):
            assert fpx[x, y] == fpx[24, y], f"frame.png top non-webcam slice non-uniform at ({x},{y})"

    # Webcam housing symmetry around horizontal center x=47.5
    # Every pixel inside x=44..51 differs from the base top profile symmetrically in position
    for y in range(0, 24):
        for x in range(44, 48):
            mx = 95 - x
            changed_l = fpx[x, y] != fpx[24, y]
            changed_r = fpx[mx, y] != fpx[24, y]
            assert changed_l == changed_r, (
                f"frame.png webcam footprint asymmetric at ({x},{y}) vs ({mx},{y})"
            )

    # Base checks
    base = verify_saved_asset(base_path, (384, 48))
    bpx = base.load()
    bbox = base.getbbox()
    assert bbox is not None, "base.png is empty"
    assert bbox[0] == 1 and bbox[2] == 383, f"Unexpected base.png horizontal bounds: {bbox}"
    # Outer top corners & bottom center gap between feet should be transparent
    for cx, cy in ((0, 0), (4, 0), (379, 0), (383, 0), (0, 47), (192, 46), (383, 47)):
        assert bpx[cx, cy][3] == 0, f"base.png expected transparent at ({cx},{cy})"

    # Icon checks
    icon = verify_saved_asset(icon_path, (32, 32))
    ipx = icon.load()
    ibbox = icon.getbbox()
    assert ibbox is not None, "icon.png is empty"
    left, top, right, bottom = ibbox
    assert left >= 2 and top >= 2 and (32 - right) >= 2 and (32 - bottom) >= 2, (
        f"icon.png lacks >=2px transparent margin on all sides: bbox={ibbox}"
    )
    # Check that opaque silhouette boundary pixels are dark outline
    dark_boundary = 0
    total_boundary = 0
    for y in range(32):
        for x in range(32):
            if ipx[x, y][3] == 255:
                neighbors = [
                    ipx[nx, ny][3]
                    for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1))
                    if 0 <= nx < 32 and 0 <= ny < 32
                ]
                if any(a == 0 for a in neighbors):
                    total_boundary += 1
                    if ipx[x, y] == OUT_TECH:
                        dark_boundary += 1
    assert dark_boundary == total_boundary, (
        f"icon.png silhouette outline incomplete: {dark_boundary}/{total_boundary} dark"
    )


# ---------------------------------------------------------------------------
# 5. Contact sheet renderer (CSS 9-slice mockups + scale/swatch inspection)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    frame_path = OUT_DIR / "frame.png"
    base_path = OUT_DIR / "base.png"
    icon_path = OUT_DIR / "icon.png"

    frame = build_frame()
    base = build_base()
    icon = build_icon()

    save_clean_png(frame, frame_path)
    save_clean_png(base, base_path)
    save_clean_png(icon, icon_path)

    verify_all(frame_path, base_path, icon_path)

    print("Generated and verified:")
    for p in (frame_path, base_path, icon_path):
        im = Image.open(p)
        print(f"  {p} ({im.width}x{im.height}, {im.mode}, chunks={list_png_chunks(p)})")


if __name__ == "__main__":
    main()
