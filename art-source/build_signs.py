#!/usr/bin/env python3
"""Paints the wooden room signs, public/assets/props/sign_<room>.png (108x46)."""

from pathlib import Path

from PIL import Image, ImageDraw

PROPS = Path(__file__).resolve().parent.parent / "public" / "assets" / "props"

SIGNS = {"coding": "CODING", "media": "MEDIA", "ops": "OPS", "lead": "LEAD", "server": "SERVERS"}

# 5x7 capitals, only the ones the signs use.
FONT = {
    "A": "01110 10001 10001 11111 10001 10001 10001",
    "C": "01111 10000 10000 10000 10000 10000 01111",
    "D": "11110 10001 10001 10001 10001 10001 11110",
    "E": "11111 10000 10000 11110 10000 10000 11111",
    "G": "01111 10000 10000 10111 10001 10001 01110",
    "I": "11111 00100 00100 00100 00100 00100 11111",
    "L": "10000 10000 10000 10000 10000 10000 11111",
    "M": "10001 11011 10101 10101 10001 10001 10001",
    "N": "10001 11001 10101 10101 10011 10001 10001",
    "O": "01110 10001 10001 10001 10001 10001 01110",
    "P": "11110 10001 10001 11110 10000 10000 10000",
    "R": "11110 10001 10001 11110 10100 10010 10001",
    "S": "01111 10000 10000 01110 00001 00001 11110",
    "V": "10001 10001 10001 10001 10001 01010 00100",
}

EDGE = (62, 32, 20, 255)
WOOD = (184, 112, 58, 255)
WOOD_HI = (214, 146, 82, 255)
BOARD = (92, 52, 34, 255)
INK = (250, 236, 204, 255)
INK_SHADE = (150, 110, 80, 255)
SHADOW = (0, 0, 0, 70)


def sign(text):
    image = Image.new("RGBA", (108, 46), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    for x in (8, 93):
        draw.rectangle((x, 34, x + 7, 43), fill=WOOD, outline=EDGE)
        draw.rectangle((x, 44, x + 7, 45), fill=SHADOW)
    draw.rectangle((2, 1, 105, 36), fill=WOOD, outline=EDGE)
    draw.line((4, 3, 103, 3), fill=WOOD_HI)
    draw.rectangle((7, 6, 100, 31), fill=BOARD, outline=EDGE)
    width = len(text) * 12 - 2
    left = 54 - width // 2
    for dx, color in ((1, INK_SHADE), (0, INK)):
        for i, letter in enumerate(text):
            for row, bits in enumerate(FONT[letter].split()):
                for col, bit in enumerate(bits):
                    if bit == "1":
                        x, y = left + i * 12 + col * 2 + dx, 12 + row * 2 + dx
                        draw.rectangle((x, y, x + 1, y + 1), fill=color)
    return image


def main():
    for name, text in SIGNS.items():
        sign(text).save(PROPS / f"sign_{name}.png", optimize=True)
    print(f"Wrote {len(SIGNS)} signs.")


if __name__ == "__main__":
    main()
