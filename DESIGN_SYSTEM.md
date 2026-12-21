# JustPlayGames Aero Design System

Live styleguide: `/design-system` (server) or `design-system.html` (GitHub Pages).

Look: Windows Vista / 7 Aero, 2007 gaming portal. Glass over a Frutiger Aero wallpaper, gel buttons, glossy icons.

## Files
- `public/css/aero-system.css`: the base system (tokens and components).
- `public/css/app.css`: portal layer: masthead, nav, tiles, player, drawer, toasts, themes.
- `public/css/design-system.css`: styleguide-only layout.
- `public/design-system.html` + `public/js/design-system.js`: the live page.

## Tokens (app.css)
| Token | Value |
|---|---|
| Portal width | 1080px (responsive below) |
| Glass blur | `blur(14px) saturate(175%)` |
| Rim | outer `1px solid rgba(0,0,0,.52)`, inner `inset 0 0 0 1px rgba(255,255,255,.78)` |
| Sheen | `linear-gradient(125deg, rgba(255,255,255,.48) 0%, rgba(255,255,255,.10) 40%, transparent 41%)` |
| Shadow | `0 10px 28px rgba(0,0,0,.42)` |
| Hover glow | `0 0 10px rgba(60,175,255,.85), inset 0 0 5px rgba(255,255,255,.95)` |
| Title halo | `text-shadow: 0 0 8px rgba(255,255,255,.95)` |
| Font | `'Segoe UI', Tahoma, Verdana, 'Lucida Sans Unicode', sans-serif` |
| Sizes | UI 12px, body 13–14px, section 18px, header 22px |
| Radii | controls 3–4px, modules 6px, windows 8px |
| Spacing | 2, 4, 6, 8, 12, 16, 24px |

## Themes
Set on `<html data-theme>` and stored in `localStorage` (`jpg-theme`):
1. **Windows 7 Sky Glass** (default): `data-theme` absent.
2. **Vista Obsidian Aurora**: `data-theme="obsidian"`.
3. **Aero Frutiger Lime**: `data-theme="lime"`.

`theme-boot.js` applies the saved theme before first paint, so there is no flash.

## Rules
- No flat, Material, shadcn or Tailwind-style minimal SaaS. No Inter, Roboto, Geist or Google Sans.
- No headings above 22px and no empty hero sections.
- Every gel splits hard at 50%. Every glass surface keeps both rim edges.
- Icons are glossy, gradient-filled and outlined, with a white highlight. No thin 1px line icons.
- Status pairs colour with a word or glyph.
- Motion stops under `prefers-reduced-motion`.

## Components
Buttons `aero-btn` (`--primary`, `--green`, `--toolbar`, `--default`) · Windows `aero-glass aero-window` · Forms `aero-field`, `aero-input`, `aero-search`, `aero-select`, `aero-check`, `aero-radio` · Feedback `aero-progress`, `aero-callout--info|ok|warn|error`, `aero-badge` · Layout `aero-page`, `aero-columns`, `aero-module`, `aero-content`, `aero-statusbar`.

Portal parts: format pills (`NEW!`, `FLASH`, `HTML5`, `RETRO`, `WEB`, `DOS`, `SCRATCH`, `UNITY`, `Admin`, `Free`), glossy star ratings, game tiles, the live "Recently Added" bar, the tray toast, and the player window with its drawer.

Use the `/aero` skill to build new screens in the same style.
