# Fluent Emoji SVGs

Microsoft Fluent Emoji (Color style) SVGs, one per emoji. Any emoji with an SVG is drawn from it
everywhere icons are shown (lists, panes, dropdowns, map markers, POS markers, the timeline
measurement marker). Any value without one is drawn as `PICK_AN_ICON` (❔), the same on every
OS, and the picker does not offer it.

The SVGs are MIT licensed by Microsoft (see `LICENSE` in this folder, which the build copies next
to them). No visible credit is required in the app.

## How they are produced

The SVGs are not committed. `vitePlugin.ts` (the `aegis-fluent-emoji` plugin in
`vite.config.mts`) renders them in memory from the `@iconify-json/fluent-emoji` devDependency
(Color style), using the code point map from `@iconify-json/fluent-emoji-flat` (the Color package
has none; both use the same icon names). Rendering takes about 150 ms, once per process.

- `virtual:fluent-emoji-svgs` exports the base URL and the space-separated list of code points that
  have an SVG. `src/utils/emojis.ts` builds its lookup from it, so the app never requests a
  missing SVG.
- Dev server and Vitest: a middleware serves `/__fluent-emoji/<code points>.svg` from memory.
- Build: the SVGs are written to `assets/fluent-emoji-<hash>/<code points>.svg`, where the hash
  covers every SVG, so a package upgrade changes every URL. nginx serves them as static files with
  long-lived caching, and browsers download only the emojis they display.

To pick up new or changed emojis, upgrade either package; nothing else needs regenerating.

## Names

`<code points>.svg`: the lowercase hex code points joined by `-`, with every `fe0f` removed (the
Fluent set's naming), for example `1f680.svg`, `2764.svg`, `1f9d1-200d-1f680.svg`,
`1f44d-1f3fb.svg`. Icon values are stored as emoji-mart "unified" strings, which can include
`fe0f` (`2764-fe0f`); the lookup ignores case and retries without `fe0f`, so both forms match.

## Coverage

3,139 SVGs, including all five skin tones (the picker offers no skin tones). Of the picker's 1,870 default emojis, 1,570 have
a Fluent emoji SVG; the picker hides the other 300 (`exceptEmojis`). Missing:

- All country flags (Windows 11 shows these as two letters, e.g. "US").
- Kiss, Couple with Heart, Holding Hands, every Family emoji, and Backhand Index Pointing Right.

## Known limitation

The emoji picker (emoji-mart) still shows the system font, so on Windows 10 some offered emojis
can look wrong in the picker while rendering correctly after selection. emoji-mart can only show
non-native emojis from one spritesheet laid out to its own grid, not from individual SVG files.
