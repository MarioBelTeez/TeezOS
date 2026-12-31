# TeezOS

**Claude, Codex and Antigravity side by side, and everything else in one place.**

Already building with the Claude app or the CLI? TeezOS runs the same agents on your own
subscriptions, in the folders you already work in, with your past Claude Code chats still there. Open
one chat per AI on the same project and let them work in parallel, with the editor, terminal, browser
and your notes around them, so you stop switching windows.

- **Several AIs at once.** Claude Code, Codex (works on a free ChatGPT account) and the Antigravity CLI, each in its own chat, with approvals, diffs and usage in one view.
- **Your own models (new, experimental).** Connect a model running on your PC (Ollama, LM Studio and others) or an API key, and use it in a normal chat. It runs through Codex, so Codex has to be installed.
- **They know where they are.** Every AI is told it runs inside TeezOS: what the panels do, how you see its replies, and where your notes live.
- **Feed the Brain.** Paste a video, article or PDF link and it becomes linked notes in your vault, so the AIs can use it later.
- **Canvas.** Sketch a layout and send it to the chat; anything an AI draws as SVG or HTML opens there to view, mark up and send back.
- **A Brain that fills up as you build.** A starter vault with memory, wrap-ups and session habits built in, so tomorrow's chat does not start from zero.

Free and open source (MIT). Windows first; macOS and Linux are new and still being tested. If it helps you, [star it](https://github.com/MarioBelTeez/TeezOS) and tell me what to fix (Settings → About has feedback and bug-report buttons).

![The Brain: a notes vault as a reader, with backlinks, search and a link graph](docs/screenshots/brain.png)

> Called TeezAI until 0.3.8. Some internal names (`TEEZAI_*` variables, the data
> folder) keep the old name on purpose so existing installs keep their settings.

## What you get

| View | What it does |
|---|---|
| **Chat** | Claude, Codex or Antigravity per workspace, several at once, with model, mode and effort pickers, approvals, Markdown replies with copy buttons, `/` command autocomplete, and pasted or dropped screenshots |
| **Feed** | Drop a video, article or PDF link; a model turns it into source and concept notes in your vault |
| **Canvas** | A sketchpad to draw a wireframe and send it straight into the chat, and a viewer for the SVG, HTML, Markdown and 3D models an agent produces, which you can annotate and send back |
| **Brain** | A Markdown vault (Obsidian-style) as a reader: wikilinks, callouts, backlinks, search, a link graph, and a chat bound to the vault |
| **Code** | Pinned folders, a live file tree with git badges, a Monaco editor (tabs, save, diff against HEAD), quick open (`Ctrl+P`), commands (`Ctrl+K`), search in files, source control that commits only the files you tick, past Claude and Codex sessions of the folder |
| **Terminal** | Real shells (node-pty + xterm.js): PowerShell, zsh or bash, SSH hosts, `claude`, `agy` |
| **Agents** | Every running chat, task and sub-agent as a live tree or a live map, with what each is doing right now |
| **Browser** | A built-in browser with pinned tabs: links from a chat open here on left click, in your own browser on middle click |

Every module can be turned off in Settings, and you can arrange the panels into desks, one per project. Most panels can also move to a window of their own, on another monitor.
Twenty themes ship with it, fifteen dark and five light (Settings → General → Appearance).

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/agents.png" alt="The Agents view: running chats, tasks and sub-agents as a live tree"><br><sub><b>Agents</b>: everything that is running, as a live tree</sub></td>
    <td width="50%"><img src="docs/screenshots/canvas.png" alt="The Canvas sketchpad with pen, shapes and Send to Chat"><br><sub><b>Canvas</b>: sketch a layout and send it to the chat</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/feed.png" alt="Feed the Brain: paste a link and a model files it into your vault"><br><sub><b>Feed</b>: turn a link into notes in your vault</sub></td>
    <td width="50%"><img src="docs/screenshots/themes.png" alt="Settings with the theme picker"><br><sub><b>Themes</b>: dark and light palettes</sub></td>
  </tr>
</table>

**New here? Start with the [getting-started guide](docs/getting-started.md)**: install, connecting Claude or ChatGPT, your first project, the Brain and the Feed.

## Requirements

- Windows 10/11, macOS 13 or newer (Apple silicon or Intel), or a 64-bit Linux desktop
- At least one agent, logged in on your own account:
  [Claude Code](https://code.claude.com), [Codex](https://github.com/openai/codex) (ChatGPT) or the Antigravity CLI (`agy`)
- Optionally a Gemini or Groq API key for Feed
- Node.js 24+ to build from source

### For homelab owners (optional)

Off by default and not needed for anything above. If you run a Proxmox server, turn them on in
Settings → Modules:

- **Server**: health, UPS (NUT), ZFS, storage, guests with power and backup, tasks.
- **Automations**: scheduled Claude Code jobs on an always-on server via `runner/`.
- `phone/`: a phone companion reachable over your Tailscale network.

## Install

Download the installer from the [Releases](../../releases) page and run it.
The app is not signed, so each system warns about it once:

- **Windows** (`TeezOS-Setup-….exe`): SmartScreen says it protected your PC. **More info → Run anyway**.
- **macOS** (`…-mac-arm64.dmg` for Apple silicon, `…-mac-x64.dmg` for Intel): drag TeezOS to
  Applications and open it once. When macOS refuses, open **System Settings → Privacy & Security**
  and click **Open Anyway**, or run `xattr -dr com.apple.quarantine /Applications/TeezOS.app`.
- **Linux**: `chmod +x` the `.AppImage` and run it (it needs FUSE 2: `libfuse2` on Ubuntu), or install
  the `.deb` with `sudo apt install ./TeezOS-….deb`.

macOS and Linux files are on the Releases page only for versions that were built for them;
otherwise [build from source](#build-from-source).

**Auto-update** checks this repository's releases, so a new version is offered
when one is published here. Windows and the Linux AppImage update themselves; the
`.deb` and macOS (until the app is signed) show a button to the download instead.

## Contributing

Themes, fixes and ideas are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Build from source

```
npm install          # also fetches Electron's binary (scripts/ensure-electron.mjs)
npm run dev          # TEEZAI_DEBUG_PORT=9222 to drive it over DevTools
npm test             # vitest: main-process logic, reducers, the runner
npm run typecheck
npm run package      # installers for this system in release/
```

On Windows and macOS nothing is compiled: `node-pty` ships N-API prebuilds
(`npmRebuild` is off in the electron-builder config). On Linux `npm install` compiles
it, which needs Python 3, `make` and a C++ compiler (`build-essential` on Debian and Ubuntu).
`.npmrc` skips the CUDA files `onnxruntime-node` would download there; npm warns that it does not
know that setting, which is harmless.

`npm run package` builds for the system it runs on: NSIS on Windows, `.dmg` and `.zip`
(Intel and Apple silicon) on macOS, AppImage and `.deb` (x64) on Linux. On a Mac without a
certificate the app is signed ad hoc. With a Developer ID, set `CSC_LINK` and
`CSC_KEY_PASSWORD` (or `CSC_NAME` for one in the keychain), and `APPLE_ID`,
`APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` to notarize. The
[Build workflow](.github/workflows/build.yml) runs the tests and builds all three without
publishing. `scripts/release.mjs` explains releases for more than one system.

## Layout

- `src/main`: the only code with system access: settings and secrets
  (`safeStorage`), the path guard every file request goes through, git,
  terminals, the Claude and Antigravity sessions, Brain's vault index, the
  Proxmox and runner clients. `src/main/ipc/*` validates every argument.
- `src/preload`: the narrow typed bridge (`window.teez`).
- `src/renderer`: React, zustand stores in `state/`, no Node access.
- `runner/`: teez-runner, a zero-dependency Node service for scheduled jobs.
  `runner/deploy/provision.sh` creates its Proxmox container (run on the host as
  root; edit the network defaults at the top first).
- `phone/`: a phone companion (PWA + server) reachable only over your Tailscale
  network. **You must set `TEEZ_PHONE_LOGIN` to your own Tailscale login**; the
  service refuses to start without it.

## Security notes

- The renderer is sandboxed (`contextIsolation`, no `nodeIntegration`, CSP);
  links open in the browser, never in the window.
- Paths from the window are resolved inside a pinned workspace or refused
  (`..`, drives, UNC, `\\?\`, NTFS streams, 8.3 names, junction escapes).
- API keys and tokens are encrypted with the OS keystore (DPAPI on Windows, the Keychain
  on macOS, libsecret or KWallet on Linux) and
  read only in the main process; the window is only told whether one exists.
- The Proxmox token belongs to a dedicated user with a limited role and is only
  sent over TLS pinned to the cluster CA and certificate fingerprint. The runner
  is pinned the same way to its self-signed certificate.
- Text from the web or from a feed is treated as untrusted: notes it produces
  are stamped `provenance: feed-untrusted`.

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
