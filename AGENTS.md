# Pinar

The shared shadcn UI uses preset `b5J6exi2i` (Nova/Base UI, mist/sky, Inter), with the Switch geometry intentionally kept less rounded.

## Design contract

The root `DESIGN.md` is the canonical design source for production UI: front-matter tokens are normative, and its exceptions, visual priorities and Do's & Don'ts are product policy. Before implementing, restyling or reviewing UI, read it and follow the `design-workflow` skill (contract mode), reviewing the real render in light and dark at the narrow panel width. An owner visual correction is recorded in `DESIGN.md` in the same change. Before handoff, the gate must be green: `bun scripts/design/check-classes.ts --project .` and `bun scripts/design/check-tokens.ts --project .` (CI runs them in `.github/workflows/design-gate.yml` with `bunx @google/design.md@0.4.0 lint DESIGN.md`).

## Session review

Session review uses opaque cards consistent with the viewer annotation panel: numbered pin, selected element/region, page title, path, editable comment, screenshot thumbnail, and an accessible X aligned with the title for removal. Do not show workflow-status badges such as Open in the extension review.

Opening session review must not programmatically focus or outline the panel container. Keep normal visible focus on interactive controls.

Saved sessions are inspected in the viewer. Do not offer an action that reopens a saved session on its original page or rehydrates its pins into the extension.

The annotation overlay must leave page selection unobstructed: do not duplicate the extension badge with a page/pin counter in the toolbar; session review replaces the toolbar instead of adding a second bar and restores the normal page cursor. Keep overlay controls consistent with the existing composer. Tab opens/closes session review; do not add a redundant return button. Esc hides the toolbar. Preserve normal Tab navigation inside the comment editor. At narrower widths, shorten labels to one word before hiding the logo and click/drag hint. Do not expose minimization, a floating logo, fixed/auto-hide modes, H/V shortcuts, or a session-review item in the extension menu.

Once the user hides the annotation toolbar, keep it hidden across navigation and other pages until the user explicitly invokes the extension action or its shortcut. Finishing a session must visibly confirm success; a failed finish must show an actionable error and keep the session available for retry.

## Local helper

On macOS, session-start hooks open **Pinar.app** (`/usr/bin/open -ga ~/Applications/Pinar.app`). The menu-bar app starts the local HTTP server if it is not already up. If the menu bar shows Local Server: Off, choose Start. On Windows/Linux, the user-level hook installed by `pinar install-hooks` runs the bundled `hooks/ensure.mjs`. After `bun run build:tray` and install, the tray app lives in `%LOCALAPPDATA%\Programs\Pinar` and starts the local server. Do not instruct `pinar` or `curl | sh`, and do not start a second long-lived process: any port in `127.0.0.1:17373`–`17382` that answers `GET /api/health` with `service: "pinar"` is enough. Shots land in `~/.pinar/shots` (Windows: `%USERPROFILE%\.pinar\shots`) and history in `~/.pinar/history.db`. `PINAR_PORT` pins the server to a single port.

From a checkout, developers can still build the tray and helper:

```sh
bun run build:tray
bun apps/cli/src/cli.mjs install
```

After every source modification, rebuild and reinstall the affected local Pinar artifacts before handing the work back. Rebuild and reinstall `Pinar.app` (Windows: `%LOCALAPPDATA%\Programs\Pinar`), then verify `/api/health`; when extension files change, also run `bun run build:ext` and explicitly reload the unpacked extension before claiming the new behavior is active.

skills.sh does not install these hooks.

## Pasted annotations

Visual page annotations are copied to the clipboard by the Chrome extension (⌘/Ctrl+Enter). By default, the same action copies a human Markdown representation and a `pinar-visual-context` JSON block (Visual Context v1). When “Copy Markdown content” is enabled, it instead copies only the saved viewer `.md` document. `captureId` and `pinId` identify the capture; do not rewrite them.

The extension does not inject a prompt into the composer. The user pastes. Claude, Codex, Grok and other agents consume the same paste; session-start hooks only open Pinar.app / the local helper.

When the user pastes annotations, or says they copied/annotated a page:

1. Use the pasted markdown/HTML **and** the `pinar-visual-context` JSON as the source of truth (comment, DOM path, selector, pin coordinates, one shared shot, captureId, pinId).
2. If the paste lists `Screenshot: /absolute/path.png`, open that file with an image tool. Numbered Pinar badges on it are overlays.
3. If `Warnings:` include `screenshot_missing`, still use the comment and DOM context. If they include `helper_unavailable` or `viewer_unavailable`, the bundle is still correlatable locally.
4. If they did not paste, ask them to press ⌘/Ctrl+Enter in Pinar and paste here.
5. Change only what the pins describe.

The assistant history is an exclusive view of the panel body: the conversation and composer stay mounted and hidden while it is open, and Voltar restores the conversation without refetching or switching.

## Versions and releases

The product version is the root `package.json` version, and it is the only one: git tags (`vX.Y.Z` closed, `vX.Y.Z-<pre>` prerelease), release notes (`apps/server/src/lib/release-content.ts` + `release-locales/*` for closed tags), `/api/health`, the site footer and Settings → About all read it. Cut a release with `bun run release <patch|minor|major>` or `bun run release 1.0.0-rc.1`: it requires a clean tree; closed tags also need notes in all seven languages; it writes the version to `apps/cli`, `apps/tray` and `apps/server` too, commits `chore: release vX.Y.Z` and tags. It does not push. A build ahead of the last tag shows as `X.Y.Z+<sha>` in the footer and About. The extension stays on `ext-vX.Y.Z` and never owns GitHub Latest.

Do not add AI or tool attribution trailers to commits or pull requests.

Maintainer operations are documented privately.
