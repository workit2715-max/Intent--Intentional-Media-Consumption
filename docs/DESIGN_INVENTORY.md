# Intent — Stitch Design Inventory & Extracted Tokens

**Stitch Project:** `Intent Media Consumption Dashboard`  
**Resource Name:** `projects/12157258696174646750`  
**Total Screens:** 16 (8 Desktop, 8 Mobile)  
**Design System Endpoint (`list_design_systems`):** Empty (`{}` — tokens are embedded in the shared `tailwind.config` inside every screen's HTML).  
**Screenshot Availability Note:** `list_screens` and `get_screen` returned `"screenshot": {}` (no per-screen image resource) for all 16 screens; `htmlCode` (`text/html`) was fetched for all 16 screens via `download_file`, and the project's `thumbnailScreenshot` is present on `get_project`.

---

## 1. Screen Inventory

### Desktop Screens (`1280px` width)

| # | Title | Screen ID | File Resource (`htmlCode.name`) | Dimensions | Primary States Covered |
|---|-------|-----------|----------------------------------|------------|------------------------|
| 1 | Intent — Dashboard | `node_13445799951632899630` | `projects/12157258696174646750/files/node_13445799951632899630` | `1280×1024` | Today's media budget (12-col grid, 20px-radius cards, Shorts / Videos / Games summaries, modal preview) |
| 2 | Intent — Shorts (Light) | `node_15283947707162455921` | `projects/12157258696174646750/files/node_15283947707162455921` | `1280×1024` | Active cycle 9:16 player, controls, right-hand glass panel (mode switcher; **extended by Change A** for Allowed Creators manager and **Change B** for `NO_CYCLE` / `GENERATING` / `RESULT_SUMMARY` / `READY`) |
| 3 | Intent — Shorts Cooldown (Light) | `node_5219542814072519093` | `projects/12157258696174646750/files/node_5219542814072519093` | `1280×1024` | Active Shorts cooldown ring, server-synced countdown, exact ready time in user timezone, no generate button |
| 4 | Intent — Videos (Light) | `node_8892161782035384418` | `projects/12157258696174646750/files/node_8892161782035384418` | `1280×1187` | Open selection window (`00:00–08:00` local), 2 slots (`Slot 1`, `Slot 2`), add/watch flow |
| 5 | Intent — Videos Frozen (Light) | `node_15224909590269935313` | `projects/12157258696174646750/files/node_15224909590269935313` | `1280×1024` | Closed selection window (`>= 08:00` local), locked slots until midnight, playback of selected videos |
| 6 | Intent — Games | `node_14368429530904270056` | `projects/12157258696174646750/files/node_14368429530904270056` | `1280×1024` | Daily games selection & launch cards, shared 4 attempts indicator, "One session only" guard |
| 7 | Intent — Games (Active & Expired) | `node_16608668597366911514` | `projects/12157258696174646750/files/node_16608668597366911514` | `1280×1024` | Active session timer (`10:00` countdown), cross-device lock ("Session active elsewhere"), expired state ("Time is up for this attempt") |
| 8 | Intent — Settings | `node_2460770288109070075` | `projects/12157258696174646750/files/node_2460770288109070075` | `1280×1024` | Local IANA timezone selector, Shorts cycle limit (`1–20`), cooldown duration pills (`1h, 2h, 3h, 4h, 6h, 8h, 12h, 24h`), Save preferences |

### Mobile Screens (`390px` width)

| # | Title | Screen ID | File Resource (`htmlCode.name`) | Dimensions | Primary States Covered |
|---|-------|-----------|----------------------------------|------------|------------------------|
| 9 | Intent — Dashboard (Mobile) | `node_15277288094231025650` | `projects/12157258696174646750/files/node_15277288094231025650` | `390×947` | Concentric "today" rings, status rows, floating pill bottom dock, cycle snapshot bottom sheet |
| 10 | Intent — Shorts (Mobile) | `node_12223048501062555903` | `projects/12157258696174646750/files/node_12223048501062555903` | `390×957` | Story-style segmented progress, full-bleed 9:16 player, top-right mode/creators chip opening "Feed & creators" bottom sheet (**extended by Change A & Change B**) |
| 11 | Intent — Shorts Cooldown (Mobile) | `node_14404334497054266682` | `projects/12157258696174646750/files/node_14404334497054266682` | `390×884` | Full-bleed calm lavender-to-warm cooldown surface, breathing ring (`breatheRing`), exact ready time |
| 12 | Intent — Videos (Mobile Dial) | `node_15968116101536079413` | `projects/12157258696174646750/files/node_15968116101536079413` | `390×884` | Semicircular sunrise dial (`00:00–08:00`), perforated "ticket" rows (`No. 1`, `No. 2`), add-video bottom sheet |
| 13 | Intent — Videos Frozen (Mobile Dial) | `node_4712724001151667974` | `projects/12157258696174646750/files/node_4712724001151667974` | `390×884` | Frozen sunrise dial after `8:00 AM`, locked ticket states |
| 14 | Intent — Games (Mobile) | `node_6909776065110012593` | `projects/12157258696174646750/files/node_6909776065110012593` | `390×924` | Coin-token tray (4 attempts), poster carousel, launch control, session rules bottom sheet |
| 15 | Intent — Games Session (Mobile) | `node_3570614294119669742` | `projects/12157258696174646750/files/node_3570614294119669742` | `390×884` | Active / Expired / Details session states, external tab close guidance ("Close the external tab manually"), session lock |
| 16 | Intent — Settings (Mobile) | `node_642873032854542341` | `projects/12157258696174646750/files/node_642873032854542341` | `390×884` | Grouped native-style list, timezone bottom sheet (`Select timezone`), stepper for cycle limit, cooldown duration pills |

---

## 2. Extracted Design Tokens (Source: Shared Stitch `tailwind.config`)

### Typography
- **Display / Headline:** `"Crimson Pro"`, sans-serif (`400, 500, 600`)
- **Title / Body / Label:** `"Inter"`, sans-serif (`400, 500, 600`)
- **Monospace (timers/counts):** `"Source Code Pro"`, monospace (`400, 500`)
- **Icons:** `"Material Symbols Outlined"` (`wght 100..700, FILL 0..1`)
- **Type Scale:**
  - `display-lg`: `44px / 48px` (`-0.5px`, `500`) | `display-lg-mobile`: `32px / 36px` (`-0.25px`, `500`)
  - `headline-lg`: `32px / 38px` (`-0.25px`, `500`) | `headline-lg-mobile`: `26px / 32px` (`-0.2px`, `500`)
  - `headline-md`: `26px / 32px` (`-0.2px`, `500`)
  - `title-lg`: `18px / 24px` (`-0.2px`, `600`) | `title-md`: `15px / 22px` (`-0.1px`, `600`)
  - `body-lg`: `16px / 24px` (`400`) | `body-md`: `14px / 20px` (`400`) | `body-sm`: `13px / 18px` (`400`)
  - `label-lg`: `14px / 20px` (`500`) | `label-md`: `12px / 16px` (`0.2px`, `500`) | `label-sm`: `11px / 14px` (`0.3px`, `500`)
  - `mono-lg`: `22px / 28px` (`-0.3px`, `500`) | `mono-md`: `14px / 20px` (`500`) | `mono-sm`: `12px / 16px` (`500`)

### Colors (Light & Dark)
- **Base Neutrals (Light):** `background: #FAF9F7`, `surface: #FAF9F7`, `surface-dim: #EFECE8`, `surface-bright: #FFFFFF`, `surface-container-lowest: #FFFFFF`, `surface-container-low: #F5F3F0`, `surface-container: #EFECE8`, `surface-container-high: #E6E2DD`, `surface-container-highest: #DDD8D2`, `primary: #18181B`, `secondary: #52525B`, `outline: #71717A`, `outline-variant: #E4E4E7`, `error: #BA1A1A`
- **Base Neutrals (Dark — tinted charcoal, never pure black):** `background: #111113`, `surface: #111113`, `surface-dim: #0C0C0E`, `surface-bright: #27272A`, `surface-container-lowest: #161619`, `surface-container-low: #1A1A1E`, `surface-container: #202025`, `surface-container-high: #27272D`, `surface-container-highest: #303038`, `primary: #F4F4F5`, `secondary: #A1A1AA`, `outline: #71717A`, `outline-variant: #27272A`, `error: #FFB4AB`
- **Shorts Accents & Surfaces:**
  - Light: `shorts: #B84A27`, `shorts-magenta: #C2255C`, `shorts-coral: #FF6B5E`, `shorts-warm-bg: #FFF8F5`, `shorts-peach: #FFEADF`, `shorts-lavender: #F3ECFF`, `shorts-plum-card: #FFFFFF`
  - Dark: `shorts: #F28B66`, `shorts-magenta: #FF6B8B`, `shorts-coral: #FF6B5E`, `shorts-warm-bg: #1B1620` (plum-charcoal), `shorts-plum-card: #251F2B`, `shorts-peach: #2D212B`, `shorts-lavender: #2B2336`
- **Videos Accents & Surfaces:**
  - Light: `videos: #364FC7`, `videos-amber: #B45309`, `videos-gold: #F5A524`, `videos-cream-bg: #FBF7F0`, `videos-amber-tint: #FEF3DE`, `videos-card: #FFFFFF`, `videos-brown-ink: #2B2118`, `videos-brown-muted: #6E5A49`
  - Dark: `videos: #8DA2FB`, `videos-amber: #F59E0B`, `videos-gold: #F5A524`, `videos-cream-bg: #1F1812` (espresso), `videos-amber-tint: #2B2016`, `videos-card: #2A2119`, `videos-brown-ink: #FBF7F0`, `videos-brown-muted: #C9B9A6`
- **Games Accents & Surfaces:**
  - Light: `games: #1E6F50`, `games-violet: #6D28D9`, `games-teal: #0F766E`, `games-violet-container: #F3E8FF`, `games-teal-container: #CCFBF1`
  - Dark: `games: #6EE7B7`, `games-violet: #A78BFA`, `games-teal: #2DD4BF`, `games-violet-container: #261B47`, `games-teal-container: #112F2E`

### Radii, Spacing & Motion
- **Border Radius:** `sm: 6px`, `DEFAULT: 10px`, `md: 12px`, `lg: 16px`, `card: 20px`, `xl: 24px`, `full: 9999px`
- **Spacing:** `gutter-xs: 4px`, `gutter-sm: 8px`, `gutter-md: 16px`, `gutter-lg: 24px`, `gutter-xl: 32px`, `section: 48px`, `page-margin: 32px`
- **Transitions:** `state-change: 120ms ease-out`, `surface-enter: 220ms cubic-bezier(0.2, 0, 0, 1)`, `surface-exit: 150ms cubic-bezier(0.3, 0, 1, 1)` (aligned with required `150 / 250 / 400ms` motion tokens).

---

## 3. Required Overrides Beyond Stitch Designs (Section 2)
1. **Change A — Creator Management:** Missing from Stitch Shorts HTML. Must be added in the desktop right-hand glass panel ("Allowed creators" + "Add creator") and inside the mobile "Feed & creators" bottom sheet, including URL/@handle/channel ID server resolution, preview card, active toggle, remove confirmation, empty state, and disabling Generate Now when zero active creators exist.
2. **Change B — Manual "Generate Now" State Machine:** Overrides any implicit auto-generation in Shorts. Adds explicit UI states using Stitch tokens: `NO_CYCLE` ("Ready when you are" + Generate Now), `GENERATING` (skeleton), `RESULT_SUMMARY` (counts per creator & type + "Start cycle", or zero-content empty state with window used + "Try again"), `ACTIVE` (snapshot playback), `COOLDOWN` (calm countdown, no generate button), and `READY` ("Your next cycle is ready" + prominent Generate Now + how long it has been ready).
