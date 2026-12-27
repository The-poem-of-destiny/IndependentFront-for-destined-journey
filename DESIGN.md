# POD UI Design Guide

This guide records owner-approved visual decisions for the IndependentFront game UI. Values here are first-iteration defaults, not immutable rules. Direct user feedback, theme identity, text clarity, and the rendered result always take priority.

## Decision workflow

- Read this guide before starting UI theme work.
- Use cross-theme defaults for the first implementation pass.
- Record a decision only after the user explicitly approves it or clearly asks to make it the new default.
- Mark decisions as cross-theme or theme-specific. Never promote a theme-specific treatment into a general rule.
- Record rejected directions only when they prevent a repeated failure.
- Update the relevant entry instead of appending contradictory rules.

## Cross-theme starting values

### Liquid glass transparency

Status: owner-approved starting standard
Scope: themes and elements that intentionally use liquid glass
Flexibility: tune per theme after browser review; do not enforce mechanically

Use 85% of the previous surface alpha when refining an existing liquid-glass treatment. For a new theme, begin with the Qinghua reference values below and adapt the surface color to the background it covers.

| Role                                  | Starting fill alpha | Starting active alpha |
| ------------------------------------- | ------------------: | --------------------: |
| Lightweight liquid-glass control      |               0.145 |                 0.238 |
| Dense or frosted control              |               0.247 |                 0.315 |
| Liquid-glass container or item ledger |               0.289 |                 0.476 |

Implementation notes:

- Borrow the hue and luminance of the immediate background.
- Treat these as fill values; borders and restrained specular edges may remain more visible to preserve shape and text clarity.
- Reduce decorative gradient alphas by the same 15% during the first pass.
- Accessibility fallbacks may use higher opacity and disable blur.
- Prefer a quieter result over adding more highlights, glow, or shadow.

### Responsive frame ownership

Status: owner-approved structural rule
Scope: every play-area theme at every desktop aspect ratio
Flexibility: materials and ornament may vary; frame ownership may not

- The live DOM region owns its border, inset, corner, divider, and junction. A
  full-viewport raster must never supply structural seams for responsive panels.
- Full-viewport artwork must be frame-free and use uniform `cover` scaling.
  Framed artwork may only be cropped inside the exact live region whose frame it
  depicts.
- Never scale a raster independently on both axes. Use `cover`, `contain`, or one
  constrained axis with the other left `auto`; absorb overflow with a matching
  surface color.
- Qinghua porcelain and Crimson rose window are the structural references: their
  ornament belongs to a live panel, while the responsive layout remains the
  single source of truth for geometry.
- Validate 1920 x 1080, 2560 x 1440, and 3840 x 2160, plus one taller and one
  wider stress viewport before handoff.

### Combat command table

Status: owner-approved structural direction
Scope: the active combat overlay across all themes
Flexibility: materials and ornament may vary by theme; the feature and interaction contract may not

- Build the combat overlay entirely from live HTML and CSS. Do not add runtime
  artwork for its frame, side plaques, initiative rail, ledger, or controls.
- Preserve the composition order: header and existing initiative projection,
  enemy roster, scrollable battle ledger, ally roster, then command dock.
- Retain the ready gate, collapse and reopen affordance, unit details, buffs,
  morale, structured commands, free-text commands, end turn, skip, and restart.
- The UI may reorganize existing `CombatView` data but must not add a
  `CombatCommand`, engine state, or combat mechanic.
- Use each theme's semantic surfaces and colors, with the primary accent limited
  to seams, active states, and restrained hierarchy cues.
- Reflow the command dock and keep the battlefield scrollable on narrow
  viewports; do not remove or merge existing actions to make them fit.

### Inline turn activity ledger

Status: owner-approved interaction contract
Scope: every play-area theme
Flexibility: materials follow the active theme; placement and information boundaries do not

- Show each Agent run inline after its player message rather than in a floating
  viewport overlay or the top bar.
- Keep the surface visible to every player and use game-language labels only.
  Agent ids, tool names, payloads, prompts, and provider reasoning remain in
  Developer Mode.
- Represent concurrent agents as independent sibling steps and tool calls as
  nested semantic actions. The narrative may stream below while later steps
  continue.
- Keep the active ledger height bounded, preserve manual expansion, and condense
  an untouched ledger when the run completes. Failed and player-cancelled runs
  remain open with an inline recovery message; only the latest attempt for the
  newest player message offers retry.
- Inherit each theme's live card material and type system. Do not introduce a
  monospace console treatment, decorative blur, or a new runtime asset.

### Developer mode

Status: owner-approved interaction contract
Scope: Settings and play-area diagnostics
Flexibility: diagnostic layout may be technical; access rules do not vary by theme

- Developer Mode (`developerMode`) is a persistent toggle in its own Settings section and is off by default.
- Enabling it reveals the game toolbar debug entry, raw Agent request/response
  diagnostics, provider reasoning, tool payloads, exports, and the `Alt + Shift + D`
  diagnostic drawer. Disabling it immediately hides the entry and closes any open
  diagnostic surface.
- The inline turn activity ledger remains visible and game-language-first in both
  modes; Developer Mode adds separate inspection surfaces rather than replacing it.
- `Ctrl + Shift + T` test-fixture injection remains restricted to development builds
  and additionally requires Developer Mode. A production user cannot enable fake-data
  injection by changing this setting.
- Diagnostic exports can contain conversation text, prompts, and raw model output;
  the Settings surface must warn players to inspect an export before sharing it.

### Home navigation actions

Status: owner-approved interaction and layout contract
Scope: the home screen across all themes and supported viewport widths
Flexibility: theme materials and icons may vary; action order, relative sizing, and destinations do not

- Keep the primary stack in this order: continue or create, save management,
  extension management, then Settings. Settings is a full-width large button,
  matching the two management entries above it.
- Keep the final compact row as About on the left and Exit on the right.
- About opens the Settings About section directly. That section is the single
  surface for contributor credits, project and technical information, the
  content-pack world summary, copyright text, and required third-party license
  attribution; do not restore a separate home-screen credits modal.
- Exit requests that the host close the current application window. Browser
  security may ignore this request for an ordinary tab that was not script-opened.

## Theme identity to stylesheet map

Identity names in this guide never appear in code. Every theme is selected by a `[data-theme='<slug>']`
attribute and implemented in the matching stylesheet under `src/ui/themes/`. Use this table to go from a
decision recorded here to the file that has to change. Slugs and display names come from `THEME_LIST` in
`src/ui/stores/theme-store.ts`, which is the runtime registry. `variables.css` is the shared token layer,
not a theme; it also carries the `:root` default, which is the same palette as `obsidian`.

| Identity                         | `data-theme` slug | Stylesheet                      |
| -------------------------------- | ----------------- | ------------------------------- |
| Qinghua Porcelain / 青花瓷       | `indigo`          | `src/ui/themes/indigo.css`      |
| Crimson Rose Window / 血色玫瑰窗 | `crimson`         | `src/ui/themes/crimson.css`     |
| Wayfarer's Atlas / 远行者舆图    | `parchment`       | `src/ui/themes/parchment.css`   |
| Moonwhite Brocade / 月白云锦     | `ivory`           | `src/ui/themes/ivory.css`       |
| Jade Conservatory / 翡翠温室     | `forest`          | `src/ui/themes/forest.css`      |
| Aurora Frostglass / 极光霜晶     | `misty-lilac`     | `src/ui/themes/misty-lilac.css` |
| Gilded Orrery / 玄金星盘         | `obsidian`        | `src/ui/themes/obsidian.css`    |
| Bronze Mechanism / 古铜机巧      | `bronze`          | `src/ui/themes/bronze.css`      |
| Nocturne Sakura / 夜樱漆匣       | `sakura`          | `src/ui/themes/sakura.css`      |
| Abyssal Cathedral / 深海圣堂     | `ocean`           | `src/ui/themes/ocean.css`       |
| Dynamic / 动态                   | `wanxiang`        | `src/ui/themes/wanxiang.css`    |

## Theme-specific decisions

### Qinghua porcelain

- Structural panels remain almost opaque while liquid-glass controls float above them.
- Current liquid-glass values use the cross-theme starting table above.
- Monochrome blue artwork remains anchored at natural aspect ratio with transparent backgrounds.
- Resource bars use 20% more HSL saturation than the previously muted palette, followed by a 10% relative HSL lightness increase: HP `#b07075`, MP `#4a7ba9`, SP `#6e967c`, and EXP `#b6914e`.

### Crimson rose window

- The established tab treatment uses a continuous stone base and one separate active cap.
- Motion is interaction-triggered only; do not use ambient or continuously looping theme animation. Crimson tab strips use one shared active cap that slides horizontally between fixed button positions.
- Blood glass is reserved for the chat text treatment unless the user explicitly expands its scope.
- Backpack and character modals use asset-free, gold-framed neutral liquid glass; fixed-size blood-control artwork must not be stretched across their panels or sub-elements.

### Remaining theme identities

Status: owner-approved directions; all eight themes implemented and reference-verified in the real game UI
Scope: the eight themes outside Qinghua porcelain and Crimson rose window
Flexibility: selected references are visual truth; responsive frame ownership remains mandatory

| Theme                         | Mode  | Structural palette                               | Primary accent         |
| ----------------------------- | ----- | ------------------------------------------------ | ---------------------- |
| Wayfarer's Atlas / 远行者舆图 | Light | warm ivory `#e9e6dd` · folio `#f5f2e9`           | brass `#755924`        |
| Moonwhite Brocade / 月白云锦  | Light | moonwhite `#e9e6df` · silk `#f5f3ed`             | woven gold `#887142`   |
| Jade Conservatory / 翡翠温室  | Light | sage glass `#dce5d7` · botanical paper `#edf2e9` | verdigris `#4c755f`    |
| Aurora Frostglass / 极光霜晶  | Light | 极夜 `#0a193b` · 霜白书页 `#f8f9fd`              | 靛蓝 `#5060a4`         |
| Gilded Orrery / 玄金星盘      | Dark  | obsidian `#0e1015` · night slate `#090b10`       | antique gold `#c9a85f` |
| Bronze Mechanism / 古铜机巧   | Dark  | leather `#1b1510` · hammered bronze `#2a2118`    | warm brass `#c48c4b`   |
| Nocturne Sakura / 夜樱漆匣    | Dark  | black lacquer `#120d12` · plum lacquer `#21151f` | pearl pink `#c67998`   |
| Abyssal Cathedral / 深海圣堂  | Dark  | abyss `#07131b` · submerged stone `#0d202b`      | sea glass `#55a7b7`    |

#### Locked implementation directions

| Theme                         | Decision                                      | Reference                                                                                           |
| ----------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Wayfarer's Atlas / 远行者舆图 | Printed atlas checkpoint; refinement deferred | `artifacts/atlas-refinement-2026-10-03/after-game-wide.jpg`                                         |
| Moonwhite Brocade / 月白云锦  | Minimal moonwhite brocade relief              | `artifacts/theme-looks/moonwhite-brocade/look-4.png`                                                |
| Jade Conservatory / 翡翠温室  | Full theme: jade-framed herbarium cabinet     | `artifacts/theme-looks/jade-conservatory/prototype-4-herbarium-archive.png`                         |
| Aurora Frostglass / 极光霜晶  | 极光雪山侧栏、银色星盘与浅色星纹书页          | `src/ui/assets/themes/previews/misty-lilac.webp`                                                    |
| Gilded Orrery / 玄金星盘      | Full theme: armillary brass mechanism         | `artifacts/theme-looks/gilded-orrery/look-2.png`                                                    |
| Bronze Mechanism / 古铜机巧   | Full theme: precision guild instrument        | `artifacts/theme-looks/bronze-mechanism/look-3.png`                                                 |
| Nocturne Sakura / 夜樱漆匣    | Full theme: maki-e night garden + raden inlay | `artifacts/theme-looks/nocturne-sakura/refinement-2026-08-10/hybrid-makie-raden-polished-final.png` |
| Abyssal Cathedral / 深海圣堂  | Full theme: submerged Gothic nave             | `artifacts/theme-looks/abyssal-cathedral/look-2.png`                                                |

The detailed visual contracts and rejection criteria are recorded in
`docs/planning/2026-08-08-selected-theme-directions.md`.

**2026-10-03 — Atlas implementation checkpoint (further refinement deferred).** The current implementation uses warm ivory flat folios, a dark-green ink header, fine cartographic lines, restrained brass active-tab rules, and a small drawn compass confined to the portrait. Full-screen compass imagery and bevelled gold frames are absent from this version. Fonts remain user-controlled. The owner initially chose the printed-atlas direction, subsequently found the result too plain, and requested committing the current implementation to revisit later. This records the implementation being saved, not final visual acceptance. The earlier **brass navigator's instrument** reference, `artifacts/theme-looks/wayfarers-atlas/look-4.png`, remains design history; subsequent generated concepts have not been implemented.

The Atlas palette and reference rows above describe this checkpoint. Local screenshot evidence is in `artifacts/atlas-refinement-2026-10-03/`: `after-game-wide.jpg`, `after-inventory-wide.jpg`, and `after-characters-wide.jpg`. Shared layout contracts persist, including the application's 900px minimum width; phone responsiveness has not been verified.

For Jade Conservatory, the center narrative surface is a bound parchment folio with jade edge rails and four antique-brass barrel hinges, one near each corner. Tabs and primary controls are polished-jade plaques with stable geometry across inactive, hover, focus, and active states. The left tool rail uses a quiet live-color backing behind independently framed parchment buttons; it never repeats or stretches a button plaque raster. The rail stays at half its former desktop width, keeps every icon and text label visible by using a slimmer frame, and has no expand/collapse control. Smaller viewports retain this text-safe minimum width. The composer retains its outer notebook border and parchment field without stretching decorative artwork behind the input. A flat paper-only treatment, open jewelry-like binding rings, repeated hinges down the full rails, and stretched panel rasters are explicitly rejected.

For Nocturne Sakura, the center message surface is a clean matte indigo-black reading well without petals, wallpaper, a tinted card fill, or decorative art behind the copy. Mother-of-pearl raden belongs to live frame edges: one asymmetric lower-left blossom branch, two short narrative-frame corner caps, and one upper-right portrait flourish. Gold maki-e powder is a rare junction accent carried by the authored assets, never a repeated border, band, glitter field, or all-over highlight. Semantic resource colors remain unchanged.
