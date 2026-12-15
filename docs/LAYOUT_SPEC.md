# Intent — Stitch Desktop & Mobile Layout Specification

Measurements extracted directly via Stitch MCP (`projects/12157258696174646750`) across all 5 primary desktop screens (`1280px` design width) and mobile screens (`390px` design width).

---

## 1. Shared Desktop Container (`>= 768px`)

All five Stitch desktop screens (`Dashboard`, `Shorts`, `Videos`, `Games`, `Settings`) share one exact inner container class on both `<header>` (inner bar) and `<main>`:

```css
max-width: 1280px;
margin-inline: auto;
padding-inline: var(--gutter-lg);      /* 24px at md: 768px–1023px */
```
At `lg` (`>= 1024px`):
```css
padding-inline: var(--page-margin);    /* 32px at lg+: >= 1024px */
```

### Measured Coordinates Across Viewports (Stitch Spec)

| Viewport Width | Container Outer Width | Horizontal Gutter (each side) | Content Inner Width | Left Edge (`x`) | Right Edge (`x`) | Vertical Padding (`<main>`) |
|----------------|----------------------|---------------------------------|---------------------|-----------------|------------------|-----------------------------|
| `768px` (`md`) | `768px` | `24px` (`gutter-lg`) | `720px` | `24px` | `744px` | `32px` (`py-gutter-xl`) / `48px` (`py-section`) |
| `1024px` (`lg`) | `1024px` | `32px` (`page-margin`) | `960px` | `32px` | `992px` | `48px` (`py-section`) |
| `1280px` (Stitch canvas) | `1280px` | `32px` (`page-margin`) | `1216px` | `32px` | `1248px` | `48px` (`py-section`, `32px`/`48px` Shorts) |
| `1440px` | `1280px` (`mx-auto`) | `80px` outer + `32px` pad = `112px` | `1216px` | `112px` | `1328px` | `48px` (`py-section`) |
| `1920px` | `1280px` (`mx-auto`) | `320px` outer + `32px` pad = `352px` | `1216px` | `352px` | `1568px` | `48px` (`py-section`) |

> **Full-bleed vs. bounded alignment rule:** Page backgrounds and section surface tints (`#FAF9F7`, Shorts warm peach-lavender gradient / `#1B1620`, Videos cream-amber / `#1F1812`) stay full-bleed across `100%` of the viewport (`<div data-section>`). The `<header>` inner wrapper and desktop `<main>` content both render inside the shared `PageContainer` (`max-w-[1280px] mx-auto px-gutter-lg lg:px-page-margin`), so the logo left edge (`Intent`) and toggle/avatar right edge always align vertically with every page's headline/grid left edge and right-hand card/badge edge (`<= 1px` variance).

---

## 2. Desktop Navigation Bar (`DesktopTopNav`)

- **Bar Height:** `64px` (`h-16`), sticky `top-0 z-30`, `border-b` (`1px solid outline-variant`), translucent backdrop blur.
- **Horizontal layout (`justify-between gap-gutter-lg`):**
  - **Left:** Brand lockup (`IntentBrandMark` `24px` + `"Intent"` wordmark `18px`), flush to the container's left content edge (`x = 24 / 32 / 112 / 352px`).
  - **Center:** 5 route pills (`Dashboard`, `Shorts`, `Videos`, `Games`, `Settings`) spaced with `gap-gutter-xs` (`4px`), `px-gutter-md` (`16px`) `py-gutter-xs` (`4px`).
  - **Right:** `ThemeToggle` (`w-9 h-9`, `36px`) + user avatar badge (`w-9 h-9`, `36px`) spaced with `gap-gutter-sm` (`8px`), flush to the container's right content edge.

---

## 3. Section Grids & Header Rhythm (Stitch Screen Comparison)

- **Section Header Row (`section[0]`):** `grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-end` with bottom margin `mb-section` (`48px` Dashboard) or `mb-gutter-xl` (`32px` Shorts, Videos, Games, Settings).
  - Headline spans `lg:col-span-8`; status pill (`"Asia/Kolkata · One session only"`, `"0 of 4 done"`, `"Window open · Asia/Kolkata"`) sits in `lg:col-span-4 flex lg:justify-end` and stays wholly bounded inside the container (`max-w-full`).
- **Content Grid Gaps:**
  - **Dashboard:** `grid-cols-1 lg:grid-cols-12 gap-gutter-lg` (`24px` between 3 `lg:col-span-4` `20px`-radius cards).
  - **Shorts:** `grid-cols-1 lg:grid-cols-12 gap-gutter-xl` (`32px` between `lg:col-span-3` progress card, `lg:col-span-5` player + rail column, and `lg:col-span-4` mode + creators glass panel).
  - **Videos:** Timeline card (`p-gutter-xl`, `mb-gutter-xl` `32px`) above two-column slots (`grid-cols-1 lg:grid-cols-12 gap-gutter-lg` `24px`, `lg:col-span-6` each).
  - **Games:** Window & attempt strip (`p-gutter-xl`, `mb-gutter-xl` `32px`) above `grid-cols-1 lg:grid-cols-12 gap-gutter-lg` (`lg:col-span-4` each for Game 1, Game 2, Rules/Session card).
  - **Settings:** `lg:col-span-5` Timezone + `lg:col-span-7` Cycle limits & cooldown (`gap-gutter-lg` `24px`), followed by `mt-gutter-lg` (`24px`) row for `lg:col-span-6` Playback + `lg:col-span-6` Alarm cards.

---

## 4. Measured YouTube Player Safe Exclusion Zones (Phase 12)

Measured from live Chromium rendering of embedded YouTube Shorts (`controls=0&disablekb=1&fs=0&iv_load_policy=3&playsinline=1&rel=0`) at `390×844` (`261×466px` player) and `1440×900` (`308×549px` player):

- `--yt-safe-top: 56px` — clears YouTube's top Shorts logo (`0..48px`), top-right mute (`h: 48px`), top-right menu (`y: 8..40px`), and desktop paused header bar (`y: 0..56px`).
- `--yt-safe-right: 64px` — clears YouTube's right-rail Like (`x: 213..245` / `right - 48px`) and Share buttons.
- `--yt-safe-bottom: 108px` — clears YouTube's bottom title/channel/CTA row (`y: 387..454`), desktop `"Watch on YouTube"` link (`y: 489..537`), and red progress bar (`bottom 8px`).
- `--yt-safe-left: 0px` — leaves left-side seek gesture zone intact inside the central safe region.
