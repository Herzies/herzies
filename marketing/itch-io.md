# itch.io page

Everything needed to create the Herzies page on itch.io: what to pick on the "Create new project" form, the copy to paste, the images to make, and how builds get there.

## One-time setup

1. Create the project at https://itch.io/game/new using the settings below. Save it as a **draft** first.
2. Generate a butler API key: https://itch.io/user/settings/api-keys.
3. In the GitHub repo settings:
   - secret `ITCH_BUTLER_API_KEY`: the key from step 2
   - variable `ITCH_PROJECT`: `<itch-username>/<project-slug>`, e.g. `herzies/herzies`
4. Tag a release as usual (`desktop-vX.Y.Z`). The `Push to itch.io` step in `.github/workflows/desktop-release.yml` uploads the DMG to the `mac` channel and the installer to the `windows` channel. butler tags the platforms from the channel names. To publish before the next release, run butler by hand once:
   ```sh
   butler push <dir-with-dmg> <user>/<slug>:mac --userversion 0.1.0-beta.82
   butler push <dir-with-exe> <user>/<slug>:windows --userversion 0.1.0-beta.82
   ```
5. Fill in the images, preview the page, then set visibility to **Public**.

The app updates itself from GitHub Releases, so itch.io downloads stay current after install whether or not itch updates them.

## Project settings

| Field | Value |
|---|---|
| Title | Herzies |
| Project URL | `herzies` |
| Short description or tagline | Your digital pet that grows by listening to music. |
| Classification | Games |
| Kind of project | Downloadable |
| Release status | In development |
| Pricing | No payments (alternative: "$0 or donate", which itch shows as "Name your own price") |
| Uploads | from butler (`mac`, `windows` channels) |
| Genre | Simulation |
| Tags (max 10) | `virtual-pet`, `desktop-pet`, `idle`, `music`, `cozy`, `cute`, `multiplayer`, `rpg`, `incremental`, `open-source` |
| AI generation disclosure | answer truthfully for art, sound and text |
| App store links | none |
| Custom noun | none |
| Community | Comments |
| Visibility | Draft until images and builds are in, then Public |

### Metadata (Metadata tab)

| Field | Value |
|---|---|
| Platforms | Windows, macOS |
| Average session | Days or more |
| Languages | English |
| Inputs | Mouse, Keyboard |
| Multiplayer | Server-based networked multiplayer |

There is no links field; the Discord and GitHub links live in the description.

## Description

Paste into the description editor. Put a GIF or screenshot between the sections where marked.

---

**Your digital pet that grows by listening to music.**

*🚧 Herzies is in open beta. Things will change and sometimes break. Report bugs on Discord or GitHub.*

Herzies sits on your desktop and listens along. Whatever you play in Spotify, Apple Music, Tidal, YouTube or any other player turns into XP, levels and item drops for your herzie. Put on an album, get on with your day, and come back to a bigger, better-dressed friend.

*[GIF: herzie reacting to a song change]*

### Listen and grow
Listening time is XP. Your herzie levels up, evolves through stages and keeps a daily listening streak. Pip hands out five dailies every day: something new, ten songs, five artists, a song from a decade, and half an hour of listening.

### Collect and customize
Items drop while you listen: hats, face items, skins, cloaks, instruments and full sets with their own effects. Wear them, sell duplicates on the market, or trade with other players.

*[Screenshot: wardrobe / inventory]*

### Pick a class
Heal your friends as a **Bard**, deal damage as a **Record Slinger**, or take the hits as a **Percussionist**. Each class plays its own instrument and has its own skills.

### The Town
A live multiplayer 3D Town where herzies hang out, chat, duel and team up. Join boss raids, race other players in song hunts (play the song first to find it), climb the roguelite Tower, or explore the Wilds.

*[Screenshot: Town with other players]*

### Good to know
- **Free.** Optional cosmetic purchases support development.
- **Private by default.** Friends only see what you're listening to if you share it. Everyone else sees only your herzie's name, level and looks.
- **Sign in with Google or GitHub.** Your herzie lives on the server, so it follows you between machines.
- **Updates itself.**
- **Open source:** https://github.com/Herzies/herzies

### Install
- **macOS** 10.15 or later, Apple Silicon or Intel. Open the DMG and drag Herzies to Applications.
- **Windows** 10/11, 64-bit. The installer isn't code-signed yet, so Windows SmartScreen may warn you. Click **More info → Run anyway**.

---

## Images

| Asset | Size | Content |
|---|---|---|
| Cover image | 630×500 (shown at 315×250; keep text large) | Done: `itch/cover.png` (1260×1000), rendered from `itch/cover.html`. To re-render it, run headless Chrome from `marketing/itch/`: `"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --user-data-dir="$(mktemp -d)" --hide-scrollbars --window-size=630,500 --force-device-scale-factor=2 --virtual-time-budget=5000 --screenshot="$PWD/cover.png" "file://$PWD/cover.html"` |
| Screenshots | 3–5, 16:9 at 1920×1080 or 1280×720 | 1. Herzie on the desktop with a song playing (the core idea in one image). 2. The Town full of players. 3. Inventory / wardrobe with rare items. 4. A boss raid or duel. 5. Dailies / level-up. |
| GIFs in the description | ≤ 3 MB each, ~800 px wide | Short screen captures: song change → XP tick, item drop being picked up, an outfit cycling. A recorded clip works fine; it doesn't need editing. |
| Banner (Edit theme) | 960 px wide, ~200–300 px tall | The Town backdrop (`packages/web/public/town-poster.webp` is a starting point) with the wordmark. |
| Theme colours | sky `#a9cbe8`, with the site's purple for links | Matches herzies.app. |

## After launch

- Post a devlog on the itch page with each notable release (the `highlights` in `packages/desktop/release-notes.json` are the starting text). Devlogs show up in followers' feeds and on itch's devlog listings.
- Submit to itch.io collections and curators that cover desktop pets and idle games.
