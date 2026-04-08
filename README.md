# benkhrizaIPTV

Desktop IPTV player built with Electron + React.

## Quick start (development)

1. Install Node.js LTS.
2. Run:
   - `npm install --legacy-peer-deps`
   - `npm run dev`

## Build a Windows installer

Run:

- `npm run dist`

Output:

- `dist/benkhrizaIPTV-Setup-<version>.exe`

Notes:

- Builds are unsigned by default for trusted internal sharing.
- Windows SmartScreen may show a warning on unsigned builds.

## Daily usage flow

1. Paste your M3U/M3U8 URL in the left sidebar.
2. Click `Import from URL`.
3. Open `Proxies/Test` and refresh/test proxies.
4. Play a channel from the library.

## Troubleshooting

- **App starts but playback does not begin**: verify your playlist URL is valid and retry import.
- **EPG now/next missing**: this is optional and depends on network access.
- **Installer warning appears**: unsigned build behavior on Windows; install only if you trust the file source.

## Release verification checklist

Before sharing a build:

- `npm run verify-release`
- `npm run dist`
- Install on a clean Windows user profile
- Smoke test: launch, import playlist, play at least one stream

