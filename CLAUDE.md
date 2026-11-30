# Notes for Claude

## Building Chrome extensions for the user (cloud sessions)

The user runs the **Claude Extension Uploader** app on their computer. It watches this repo on GitHub,
across every branch, and installs anything under `extensions/` into their Chrome profile within about 20 seconds of a push.

When the user asks you to make or change a Chrome extension:

1. Put each extension in its own folder: `extensions/<short-name>/`, with `manifest.json` at the top of that folder
   (Manifest V3). Example: `extensions/tab-counter/manifest.json`, `extensions/tab-counter/popup.html`.
2. To change an existing extension, edit the files in its existing folder. Keep the folder name the same, even if you
   rename the extension. The folder is how the app knows it's the same extension.
3. Commit and push to your working branch. You don't need a pull request or a merge.
4. Tell the user it was pushed:
   - **New extension:** it'll appear in Chrome after a one-time "Load unpacked". The app copies the folder path for them,
     but it doesn't open Chrome's Extensions page (the user asked for that); they open `chrome://extensions` themselves.
   - **Update:** it reloads in Chrome automatically.

Bump `version` in `manifest.json` with each change so the user can see it updated.
Don't put `node_modules` or build tooling in `extensions/`. Each folder must be a ready-to-load extension.

## Working on the uploader app itself

Source is in `src/`. It has no runtime dependencies. Run `npm test`.

The extensions-repo template lives in `templates/extensions-repo/`. The app ships a copy in `src/template-files.js` (used by the
"Copy setup message" button, `src/setup-prompt.js`). After editing the template, run `node scripts/gen-templates.js`; a test checks they match.
