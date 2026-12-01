# Fluent Emoji SVGs

Microsoft Fluent Emoji (Color style) SVGs, one file per emoji. Any emoji with a file here is drawn
from that file everywhere icons are shown (lists, panes, dropdowns, map markers, POS markers, the
timeline measurement marker). Any emoji without a file is drawn with the operating system's
emoji font.

The files are MIT licensed by Microsoft (see `LICENSE` in this folder). Keep `LICENSE` with the
files; no visible credit is required in the app.

## Generating the files

Do not edit the SVGs by hand. They are written by `npm run emoji:generate-fluent-svgs`
(`scripts/generate-fluent-emoji-svgs.mjs`) from the `@iconify-json/fluent-emoji` package (Color
style), using the code point map from `@iconify-json/fluent-emoji-flat` (the Color package has
none; both use the same icon names). Rerun it after upgrading either package and commit the
result. The script deletes the old SVGs first.

## File names

`<code points>.svg`: the lowercase hex code points joined by `-`, with every `fe0f` removed (the
Fluent set's naming), for example `1f680.svg`, `2764.svg`, `1f9d1-200d-1f680.svg`,
`1f44d-1f3fb.svg`. Icon values are stored as emoji-mart "unified" strings, which can include
`fe0f` (`2764-fe0f`); the lookup ignores case and retries without `fe0f`, so both forms match.

## Coverage

3,139 files, including all five skin tones. Of the picker's 1,870 default emojis, 1,570 have
a Fluent emoji SVG. Missing, and therefore drawn with the system font:

- All country flags (Windows 11 shows these as two letters, e.g. "US").
- Kiss, Couple with Heart, Holding Hands, every Family emoji, and Backhand Index Pointing Right.

## How it is loaded

`src/utils/emojis.ts` lists this folder with `import.meta.glob` at build time, so the app knows
which files exist and never requests a missing one. Each SVG is emitted as its own hashed file
(`?no-inline`), so browsers download only the emojis they display and cache them.

- HTML: `EmojiRenderer` renders an `<img>` (alt = the emoji character) and falls back to system font text
  if the file fails to load.
- Map: `renderEmojiToCanvas` draws the SVG into the marker canvas with the same drop shadow as
  the system font glyph, then `MapProvider` repaints the map.

## Known limitation

The emoji picker (emoji-mart) still shows the system font. emoji-mart can only show
non-native emojis from one spritesheet laid out to its own grid, not from individual SVG files.
