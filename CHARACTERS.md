# Make your own coworkers (guide for a Grok Bot or a human)

Optional, after [SETUP.md](SETUP.md). The kit ships with an owner and twelve workers. This guide adds characters of
your own: generate the art, import it with one command, and give it to a coworker.

The art and the sprite id end up in files that anyone with the office address can download, even without the
passcode. Do not use a real person's likeness without their permission, or anything confidential. Draw original
characters, not ones from games, films or shows.

## What you need

- The repo, with `npm ci` done
- Python 3.10 or newer with Pillow and NumPy: `python3 -m pip install pillow numpy`. If pip refuses with
  "externally-managed-environment", use a virtual environment outside the repo:
  `python3 -m venv ~/office-art-venv && ~/office-art-venv/bin/pip install pillow numpy`, then run
  `~/office-art-venv/bin/python` in place of `python3` below
- Any tool that makes images (see below)

## 1. Pick the look

The office style, which every prompt below repeats:

- cozy 16-bit anime chibi pixel art
- warm RPG office palette
- crisp 1px dark outlines
- cel shading with 3 to 4 tones
- a clear silhouette
- no anti-aliasing and no blur

Write down four short descriptions and reuse them word for word in both prompts, so that the sheet and the portrait
show the same character:

| Placeholder | Example |
| --- | --- |
| `{{CHARACTER_DESCRIPTION}}` | a cheerful young botanist with warm brown skin and round glasses |
| `{{OUTFIT}}` | a sage green cardigan, cream shirt, dark trousers, brown shoes |
| `{{HAIR}}` | short curly auburn hair |
| `{{ACCESSORY}}` | a small leaf pin on the cardigan |

A large, simple accessory survives the small size. Thin details and lettering do not. Avoid bright magenta and pink
purple on the character, since the importer removes the background by that color.

## 2. Generate the sprite sheet

```text
A pixel art sprite sheet of one character: {{CHARACTER_DESCRIPTION}}.
Hair: {{HAIR}}. Outfit: {{OUTFIT}}. Accessory: {{ACCESSORY}}.

Style: cozy 16-bit anime chibi pixel art, warm RPG office palette, crisp 1px dark outlines, cel shading with 3 to 4
tones, clear silhouette, no anti-aliasing, no blur.

Layout: a strict grid of 6 columns and 4 rows, 24 full body sprites, evenly spaced, each centred in its cell with
empty background all around it. The image has a 3:2 ratio.
Row 1: facing down, toward the viewer. Row 2: facing up, seen from behind. Row 3: facing left. Row 4: facing right.
In every row, columns 1 and 2 are standing idle and columns 3 to 6 are a four frame walk cycle.

The same character, proportions and size in all 24 sprites. Flat, even lighting.
Background: solid #FF00FF bright magenta everywhere.
No floor, no shadows, no gradients, no text, no labels, no numbers, no grid lines, no borders, no watermark.
```

The exact pixel size does not matter. A 4:3 image (for example 1024x768) works too, as long as the sprites stay in their 6 by 4 layout.

## 3. Generate the portrait (optional)

Without a portrait, the importer cuts one from the sheet. A drawn one looks better. Attach the sheet as a reference
image if your tool allows it.

```text
A pixel art bust portrait for a cozy RPG dialogue box: {{CHARACTER_DESCRIPTION}}.
Hair: {{HAIR}}. Outfit: {{OUTFIT}}. Accessory: {{ACCESSORY}}.
The same hair, outfit and colors as the attached sprite sheet.

Style: cozy 16-bit anime chibi pixel art, warm RPG office palette, crisp 1px dark outlines, cel shading with 3 to 4
tones, clear silhouette, no anti-aliasing, no blur. Drawn on a 48x48 pixel grid, shown enlarged with sharp square
pixels.

Head and shoulders, facing the viewer, friendly expression, centred, filling most of a square image, with the
shoulders touching the bottom edge.
Background: solid #FF00FF bright magenta everywhere.
No frame, no text, no shadows, no gradients, no watermark.
```

## Which image tools work

The importer only cares about the picture, so use what you have: Antigravity (`agy`), Gemini or Imagen, ChatGPT or
GPT Image, Flux, PixelLab, or hand pixeling in Aseprite. Results vary between tools and between runs, so expect to
try a few times and to look at each result before importing it.

A bot can ask Antigravity in print mode to make the image and save it: put the whole prompt into `agy -p "..."` and
end it with the file to write, for example `Save the image to /home/me/art/botanist_sheet.png` (use a full path
outside the repo). Check that the file is there and open it. For the portrait, name the sheet's path in the prompt as
the reference. In one test with the prompts above, agy gave a 1248x832 sheet and a 1024x1024 portrait, and both
imported well on the first try.

The background does not have to be exactly #FF00FF. A near magenta such as RGB (255, 2, 253) is fine. Ask again only
if the importer refuses it, or if the result has a colored fringe.

If the background or the layout comes out wrong:

- Repeat "solid flat #FF00FF magenta background" at the start and the end of the prompt.
- Gradients, soft shadows and floor ellipses: ask for "flat color background, the character floats, no ground".
- Grid lines or labels: remove the word "sprite sheet" and ask for "24 separate figures arranged in 4 rows of 6",
  or paint the lines over with magenta in an image editor.
- Sprites touching each other: ask for "wide magenta gaps between the figures".
- Wrong facing in one cell: paste a good frame of the same row over it.
- A tool that cannot keep 24 frames consistent: generate one row at a time on the same background, then stack the
  four rows into one image.

In Aseprite you can skip the magenta: draw a 288x192 RGBA sheet with a transparent background. The importer keeps
your pixels where they are and only cleans them up.

## 4. Technical specs

| | Sprite sheet | Portrait |
| --- | --- | --- |
| File | `public/assets/characters/<id>.png` | `public/assets/portraits/<id>.png` |
| Size | 288x192 | 96x96 |
| Format | PNG, RGBA, alpha is only 0 or 255 | the same |
| Layout | 6 columns by 4 rows of 48x48 frames | a 48x48 pixel grid enlarged 2x, or native 96x96 |

- Rows from top to bottom: down, up, left, right.
- Columns 0 and 1 are `idle`, columns 2 to 5 are `walk`.
- The anchor is `anchorX=24`, `anchorY=46`, so the feet rest on row `y=45` of each frame.

## 5. Import

Keep the raw images outside the repo. Choose an id of lower case letters, digits, `-` or `_`, for example
`botanist`.

```sh
python3 art-source/import_character.py --id botanist \
  --sheet ~/art/botanist_sheet.png \
  --portrait ~/art/botanist_portrait.png \
  --register
```

Leave out `--portrait` to cut the bust from the sheet. The command:

- reads the art back onto its pixel grid and removes the magenta, its fringe, specks and corner watermarks
- puts the feet on the same line in every frame and centres the figure, so walking does not jitter
- makes the second idle frame itself, with a 1px breathing bob (the second column of your sheet is not used with
  magenta input)
- limits the palette and strips the PNG metadata
- with `--register`, adds or updates the sprite in `public/assets/world.json` and lists a new id in
  `src/config/custom-sprites.json`

Other options:

- `--height 40` sets how tall the figure is, from 20 to 45 pixels.
- `--portrait-grid 96` keeps more detail of a portrait that was drawn at 96x96.
- `--repo-root <dir>` imports into another checkout.

Open both PNGs and check them. If a note says it cut equal cells, the sprites were not cleanly separated, so look
closely. Running the command again with the same id replaces the character.

## 6. Give it to a coworker

In `office.config.json`, set the coworker's `sprite` to the new id. This works for `owner` too.

```json
{ "id": "ada", "name": "Ada", "role": "Lead engineer", "sprite": "botanist", "zone": "boss" }
```

Change only the `sprite` value of an existing entry. The other fields are described in [SETUP.md](SETUP.md).

Then verify:

```sh
npm run typecheck && npm test && npm run build
npm run dev        # walk up to your coworker and talk to them
```

Commit the two PNGs, `public/assets/world.json`, `src/config/custom-sprites.json` and `office.config.json` together.
Ask the owner before you push or deploy.
