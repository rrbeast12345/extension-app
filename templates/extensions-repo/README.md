# My Chrome extensions

Every top-level folder in this repo is one Chrome extension. The **Claude Extension Uploader** app on my computer
watches this repo, on every branch, and installs anything new or changed straight into my Chrome profile, usually
within 20 seconds of a push.

## Extensions

<!-- Claude: add one line per extension, keep this list sorted. -->
| Folder | What it does |
| --- | --- |
| [`uploader-test`](uploader-test/) | Test popup that confirms installs from this repo work. |

---

## Rules for Claude

You're probably here because I asked you to build or change a Chrome extension. Follow these rules exactly. The
app depends on them.

### Where things go

```
<repo root>/
├── README.md            ← this file (keep the Extensions list above up to date)
├── CLAUDE.md
└── <extension-folder>/  ← one folder per extension, directly at the top level
    ├── manifest.json    ← required, at the top of the folder
    ├── README.md        ← one or two sentences: what it does, how to use it
    └── …                ← popup.html, background.js, icons/, etc.
```

- **New extension:** create a new top-level folder. Use a short, lowercase, hyphenated name such as `tab-counter`
  or `youtube-speed`. Don't nest extensions inside other folders.
- **Changing an extension:** edit the files in its existing folder. **Never rename or move the folder**, even if the
  extension's name changes. The folder is how the app knows it's the same extension. A new folder installs as a new
  extension, which loses the old one's settings.
- **Every change:** bump `"version"` in `manifest.json` (for example `1.0` → `1.1`) so I can see it updated.
- **Keep the root README's Extensions table up to date** when you add an extension, and give each extension folder a
  short `README.md`.

### What the extension must look like

- **Manifest V3** (`"manifest_version": 3`) with `name`, `version` and `description`.
- **Ready to load as-is.** Chrome loads the folder exactly as it is in the repo: no build step, no `node_modules`, no
  TypeScript that needs compiling. If you use a bundler, commit only the built output.
- **No inline JavaScript in HTML.** MV3 blocks `<script>…</script>` and `onclick="…"`. Use
  `<script src="popup.js"></script>` and `addEventListener`.
- **No code loaded from the internet.** No remote `<script src="https://…">` and no `eval`. Put libraries in the folder.
- **No file or folder names starting with `_`** inside an extension, except `_locales`. Chrome refuses to load them.
- **Only the permissions it needs.** Prefer `activeTab` over broad `host_permissions` where possible.
- **Icons are optional.** If you add them, use PNGs in `icons/` (16, 48, 128 px) and reference them in `manifest.json`.
- **No secrets.** Don't commit API keys or passwords, even though the repo is private.

### Shipping it

1. Commit on your working branch with a clear message, such as `tab-counter: show count on badge (v1.1)`, and push
   that branch.
2. **Always merge into `main` and push `main`.** Every change must end up on `main`, the source of truth, so the
   next chat starts from the latest version of every extension:
   ```bash
   BRANCH=$(git branch --show-current)
   git fetch origin main
   git checkout main && git pull --ff-only origin main
   git merge --no-edit "$BRANCH"
   git push origin main
   git checkout "$BRANCH"
   ```
   - **Merge conflict:** resolve it, keeping both sides' changes for other extensions, then commit, push and switch
     back to your branch. Never discard someone else's changes to another extension's folder.
   - **Push to `main` rejected** (for example, the session may only push its own branch): open a pull request from
     your branch into `main`, merge it yourself with the GitHub tools, and confirm it merged. If you can't merge it,
     tell me clearly that it's waiting on `main`.
3. Tell me what you pushed and that it's merged into `main`. For a **new** extension, add: *"Open `chrome://extensions`, click **Load
   unpacked** and paste the path (it's on your clipboard). That's needed only once for a new extension."* Don't say
   the Extensions page will open: the app no longer opens it by itself, and you shouldn't open it either. For an **update**: *"It reloads in Chrome automatically within about 20 seconds."*

If I report an error, ask me to open `chrome://extensions` and read out the extension's **Errors**, then fix it in the
same folder and push again.

---

## Setup (for me, once)

1. Install and open **Claude Extension Uploader** on my computer.
2. Create a read-only token at <https://github.com/settings/personal-access-tokens/new>:
   - **Repository access:** only this repo.
   - **Permissions:** **Contents: Read-only**.
3. In the app, under **Install from cloud chats (GitHub)**:
   - **Repo:** `owner/this-repo`
   - **Folder in repo:** leave empty
   - **GitHub token:** the token from step 2

   Then click **Save**.
