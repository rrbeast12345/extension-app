# Instructions for Claude

This repo holds the user's Chrome extensions. **Read `README.md` first and follow its "Rules for Claude" section.**

The short version:
- One extension per **top-level folder** (`my-extension/manifest.json`), Manifest V3, ready to load as-is.
- New extension: create a new folder. Changing one: edit its existing folder, and never rename the folder.
- Bump `version` in `manifest.json` on every change. Keep the folder's `README.md` and the list in the root `README.md` up to date.
- Commit, push your branch, then **always merge into `main` and push `main`** (see "Shipping it" in the README for
  the exact commands and what to do if pushing to `main` is refused). The user's Extension Uploader app installs or
  updates it in Chrome within about 20 seconds.
