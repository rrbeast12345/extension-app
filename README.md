# Claude Extension Uploader

A small app for **macOS and Windows** that installs the Chrome extensions Claude builds for you straight into **your own Chrome profile**, and updates them instantly when Claude makes changes.

- **Upload a zip** by dropping it on the app, or just download it: zips that land in your Downloads folder are picked up automatically.
- **Or let Claude do it directly.** The app is an MCP server, so Claude Desktop and Claude Code can install and update extensions themselves, with no zip needed.
- **Works from cloud chats too.** Claude Code on the web pushes the extension to your GitHub repo, and the app installs it from there. See [Cloud chats](#cloud-chats-claude-code-on-the-web).
- **Updates are instant.** Re-uploading an extension with the same name replaces its files and reloads it in Chrome, including `manifest.json` changes such as permissions.
- **New extensions** need one "Load unpacked" click the first time (see [why](#why-one-click-for-new-extensions)). The app copies the folder path for you; it doesn't open the Extensions page by itself.

## Get it

**Ready-made app.** Download from this repo's **Releases** page (or the latest **Actions → Build apps** run):

| Computer | File |
| --- | --- |
| Mac with Apple Silicon (M1–M4) | `ExtensionUploader-mac-arm64.zip` |
| Intel Mac | `ExtensionUploader-mac-x64.zip` |
| Windows | `ExtensionUploader-windows-x64.zip` |

Unzip it and open the app inside: **ExtensionUploader.exe** on Windows, **ExtensionUploader** on a Mac (or **ExtensionUploader.app** from the `-app.zip` download, when a release has one). It has no window: it opens its page in your browser, keeps running in the background, and starts by itself when you log in. The app isn't code-signed, so the first launch shows a warning:

- **Mac:** System Settings → Privacy & Security → **Open Anyway**.
- **Windows:** **More info** → **Run anyway**.

**From source.** Install [Node.js](https://nodejs.org) 18 or later, then double-click **`Start (Mac).command`** or **`Start (Windows).bat`**. You can also run `npm start`.

The app opens in your browser at `http://127.0.0.1:47615/` and then keeps running in the background. It also starts automatically when you log in.

## One-time setup (2 minutes)

1. **Connect Chrome.** The app shows you how. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the bridge folder the app shows (`~/ClaudeExtensions/bridge`). The pill at the top turns green: *Chrome connected*.
2. **Connect Claude** (optional, recommended):
   - **Claude Desktop:** click **Add to Claude Desktop** in the app, then quit and reopen Claude Desktop.
   - **Claude Code:** copy the `claude mcp add …` command shown in the app and run it once.
   - **claude.ai in the browser:** nothing to set up. Ask Claude for the extension as a zip and download it. The app installs it from your Downloads folder.
   - **Cloud chats (Claude Code on the web):** turn on GitHub sync. See below.

## Everyday use

Ask Claude for an extension, for example: *"Make me a Chrome extension that … and install it."*

- **New extension:** Claude installs it and the folder path is on your clipboard. Open `chrome://extensions` yourself, click **Load unpacked** and paste the path:
  - **Mac:** press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>, paste, press Enter, then click **Select**.
  - **Windows:** paste into the folder picker's address bar, press Enter, then click **Select Folder**.

  This is the only manual step, and it happens once per extension.
- **Changes:** *"Make the button blue"*. Claude updates it and it reloads in Chrome right away.

Extensions are matched by the `name` in `manifest.json`. If Claude renames an extension, the update goes to the right one when Claude passes `target`, or when you pick it under **Install as** in the app.

## Cloud chats (Claude Code on the web)

Cloud chats run on remote machines that can't reach the app on your computer, so GitHub sits in the middle:

```
cloud chat ──push──▶ GitHub repo: <name>/ ◀──checks every 20 s── app on your computer ──▶ Chrome
```

**Set up once.** The easiest way: in the app, click **Copy setup message** (in the *Start here* box, or under **Install from cloud chats**), paste it into Claude, and follow its steps. Claude makes the repo from the template below and walks you through the token and the app. No coding needed. To do it by hand instead:

1. Make a private repo just for your extensions, and copy the files from [`templates/extensions-repo/`](templates/extensions-repo/) into it. Each extension is a top-level folder. The template's `README.md` and `CLAUDE.md` tell Claude how to work in it. (You can also keep extensions in a subfolder of another repo, such as `extensions/` in this one. In that case, put the folder name in **Folder in repo**.)
2. Create a read-only token at **github.com/settings/personal-access-tokens/new**:
   - **Repository access:** *Only select repositories*, then pick your repo.
   - **Permissions:** **Contents: Read-only**, and nothing else.
3. In the app, under **Install from cloud chats (GitHub)**, enter `owner/repo` and the token, leave **Folder in repo** empty, then click **Save**.

**Then:** in a cloud chat on that repo, ask *"Make me a Chrome extension that …"*. Claude puts it in its own folder and pushes it to its branch. The app installs it within about 20 seconds.
- **New extensions:** the usual one-time Load unpacked.
- **Updates:** Chrome reloads them automatically.

Details:
- Every branch is watched, so you don't need to merge.
- Only content the app hasn't seen before is installed. A new branch made from `main` that carries an older copy won't downgrade anything.
- An extension is tracked by its folder, so renaming it in `manifest.json` still updates the same one. Zips committed as `<name>.zip` work too.
- The token is stored in `~/ClaudeExtensions/.uploader/config.json` on your computer, and can only read that one repo.

## How it works

```
Claude ──MCP──▶ Extension Uploader app ──WebSocket──▶ "Claude Extension Bridge" (in your Chrome)
zip / Downloads ─▶  (127.0.0.1 only)                    reloads extensions via chrome.management
                        │
                        ▼
              ~/ClaudeExtensions/extensions/<name>/   ◀── Chrome loads each extension from here
```

- Each extension gets a fixed folder. Chrome derives an unpacked extension's ID from its folder path, so updates keep the same ID, settings, and storage.
- To make updates instant, the app adds a tiny file, `claude-uploader-hook.js`, to each extension. When the bridge asks, it calls `chrome.runtime.reload()`, which makes Chrome re-read the whole extension, `manifest.json` included. It only responds to the bridge's fixed extension ID. When Claude reads an extension's source, these files are hidden and the original manifest is shown.
- If an extension can't take the hook, the bridge turns it off and on again instead. That reloads the code, and the app tells you if a `manifest.json` change still needs a click on ↻.
- If Chrome is closed, updates are saved to disk and Chrome uses them the next time it starts.

### Why one click for new extensions?

Chrome deliberately doesn't let any program silently add an extension to your profile. That rule exists to stop malware from doing exactly that. "Load unpacked" is the only supported route for your own extensions. The `--load-extension` flag was removed from Google Chrome, and the debugging route doesn't work on your normal profile. So adding a *new* extension takes one click. Every update after that is automatic.

## For Claude: MCP tools

| Tool | What it does |
| --- | --- |
| `install_extension` | Install or update. Give `files` (`[{path, content, encoding?}]`), `zip_path`, or `folder_path`. Optional: `target` (slug to update), and `merge` + `delete_paths` to patch only some files. |
| `list_extensions` | Slugs, versions, folders, and whether each is loaded in Chrome. |
| `get_extension_source` | Current files of an extension, for editing. |
| `reload_extension` | Reload without changing files. |
| `open_chrome_extensions_page` | Opens `chrome://extensions` (to see errors, or for the first Load unpacked). |

You can also run the MCP server by hand: `ExtensionUploader mcp` or `node src/main.js mcp`. If the app isn't running, the MCP server starts it in the background.

## HTTP API (local only)

Every `/api/*` call needs `Authorization: Bearer <token>`. The token is in `~/ClaudeExtensions/.uploader/config.json`.

```bash
TOKEN=$(node -p "require(require('os').homedir()+'/ClaudeExtensions/.uploader/config.json').token")
```

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/zip" --data-binary @my-ext.zip http://127.0.0.1:47615/api/install
```

```bash
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:47615/api/status
```

`POST /api/install` also accepts JSON with the same fields as the MCP tool. Other endpoints: `POST /api/reload {slug}`, `GET /api/source?slug=`, `POST /api/remove {slug}`.

There's a command line too: `ExtensionUploader install path/to/ext.zip [--target slug]` and `ExtensionUploader list`.

## Security

- The server listens on `127.0.0.1` only and rejects other `Host` headers, which blocks DNS-rebinding attacks.
- Every API call and the bridge connection need a random token generated on your machine. Websites you visit can't install anything.
- The Downloads watcher only uses zips that contain a `manifest.json`. You can turn it off in the app.

## Starts at login

The first time you open the app, it adds itself to your login items and keeps running in the background, with no
Terminal or console window. Opening the app again just opens its page. You can turn this off under **Settings** in the app.

- **Mac:** a LaunchAgent at `~/Library/LaunchAgents/com.claude.extension-uploader.plist` that restarts the app if it
  crashes. macOS shows a "Background Items Added" notice the first time. If macOS asks whether *ExtensionUploader* may
  access your Downloads folder, allow it so zips are picked up from Downloads.
- **Windows:** a startup entry named **Extension Uploader** (Task Manager → Startup apps).
- **Log:** `~/ClaudeExtensions/.uploader/app.log`.

## Updating the app

Download the new version and open it. That's all:
- If an older version is still running (Claude Desktop starts one in the background), the new one takes over. Apps from 1.2 on do this automatically. If the old one is 1.0 or 1.1, the new app asks you to quit Claude Desktop once and then starts by itself.
- The app keeps a copy of itself in `~/ClaudeExtensions/.uploader/bin/`, and Claude Desktop is pointed there. Claude keeps working after updates, and you can delete old downloads.
- The version is shown next to the title in the app.

## Troubleshooting

- **An update says it reloaded, but nothing changed.** You probably loaded an older copy of that extension yourself, from a different folder (for example Downloads). The app now shows **"Chrome is running a different copy"**. Remove the old one on `chrome://extensions`, then click **How to fix** in the app.
- **Errors like `WebSocket connection to 'ws://127.0.0.1:47615/bridge…' failed` on the bridge.** The app wasn't running at that moment. They're harmless: click **Clear all**. Bridge 1.1 (in app 1.4) checks quietly before connecting, so these stop appearing.
- **The app looks out of date (no GitHub section, or an old version number next to the title).** An older copy is still running. Quit Claude Desktop and close every Extension Uploader window, then open the newest download.

- **"Chrome not connected".** Is Chrome open, and is **Claude Extension Bridge** turned on in `chrome://extensions`? After reopening the app, the bridge reconnects within about 30 seconds. Click the bridge's toolbar icon to open the app.
- **An update didn't apply.** Open `chrome://extensions` and look for an **Errors** button on the extension. A broken `manifest.json` stops Chrome from loading it. Ask Claude to fix it and install again.
- **Port 47615 is in use.** Change `port` in `~/ClaudeExtensions/.uploader/config.json`, restart the app, then click ↻ on the bridge in `chrome://extensions`.
- **Change where extensions are stored.** Set the `EXT_UPLOADER_HOME` environment variable.

## Development

```bash
npm test
```

The tests cover unit tests and the MCP protocol. They also run an end-to-end test against real Chromium when Playwright's Chromium is installed.

There are no runtime dependencies. Standalone binaries are built with Bun (`npm run build:mac-arm64`, `build:mac-x64`, `build:win`) and in CI (`.github/workflows/build.yml`). Push a `v*` tag to publish a release.
