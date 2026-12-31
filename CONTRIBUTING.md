# Contributing to TeezOS

Thanks for helping out. TeezOS is MIT licensed, so you don't need permission to start: work in your own fork and open a pull request.

For anything bigger than a theme or a small fix, please [open an issue](https://github.com/MarioBelTeez/TeezOS/issues) first, so two people don't build the same thing.

## Set up

You need Git and Node.js 24 or newer. On Linux also Python 3, `make` and a C++ compiler, for the terminal's native part.

1. Fork the repo on GitHub.
2. Clone your fork and install:

   ```bash
   git clone https://github.com/YOUR-USERNAME/TeezOS
   cd TeezOS
   npm install
   git switch -c my-change
   ```

3. Close any installed TeezOS (only one copy can run at a time), then start the app:

   ```bash
   npm run dev
   ```

The development copy uses the same settings and data as an installed TeezOS.

## Add a theme

Themes live in `src/shared/themes.ts`.

1. Add your theme's id to `THEME_IDS`.
2. Copy an existing entry in `THEMES` and change its id, name, tagline, `scheme` (`"dark"` or `"light"`) and colours.
3. `red` is the accent colour whatever its hue, and `redRgb` is that same colour as `"r g b"`. `onRed` is the text on top of it.
4. Pick it in Settings and look at the chat, editor, terminal and Brain graph. Text should be easy to read in all of them.

Please add a screenshot to a theme's pull request.

## Before you open a pull request

```bash
npm test
npm run typecheck
```

- TeezOS runs on Windows, macOS and Linux. Anything that differs between them (paths, shells, shortcuts, window calls) goes through a small tested helper: see `src/shared/platform.ts`.
- Keep each pull request to one change.
- Say what you changed and how you tried it.
- Don't commit keys, tokens or personal files.

Found a security problem? Follow [SECURITY.md](SECURITY.md) instead of opening an issue.
