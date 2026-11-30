'use strict';
// The "setup message" a new user pastes into Claude, so Claude makes them their own extensions repo
// (the same layout as templates/extensions-repo/) and walks them through connecting it to this app.
// Written for people who don't code: Claude does the work and gives them one simple step at a time.
const TEMPLATE_FILES = require('./template-files');

const REPO_PLACEHOLDER = 'owner/this-repo';

function setupPrompt() {
  const files = TEMPLATE_FILES.map((f) =>
    `===== FILE: ${f.path} =====\n${f.content.replace(/\n?$/, '\n')}===== END OF ${f.path} =====`).join('\n\n');

  return `Hi Claude! I just installed an app called "Claude Extension Uploader" on my computer. It installs Chrome extensions that you make for me: you put them in a GitHub repository, and the app checks that repository every 20 seconds and installs anything new into my Chrome.

Please set up that repository for me and connect it to the app. I know very little about coding, so:
- Do everything you can yourself.
- When I need to do something, give me ONE short, simple step at a time (exactly where to click and what to type), and wait for me to say I've done it before giving the next step.
- Don't use technical words without explaining them.

Here's what needs to happen:

1. Make a new PRIVATE GitHub repository in my account named "chrome-extensions" (if that name is taken, use "my-chrome-extensions"). If you can create it yourself, do. If you can't, walk me through making it at https://github.com/new . If I don't have a GitHub account yet, help me make a free one at https://github.com/signup first.

2. Put the files below into the repository's main branch, exactly as written, keeping the folder names. In README.md, replace "${REPO_PLACEHOLDER}" with the repository's real name (like "myname/chrome-extensions"). If you can't add files yourself, walk me through adding them on github.com ("Add file", then "Create new file"), one file at a time, and give me each file's contents in its own copyable block.

3. Help me make a read-only "token" (a password just for the app, that can only read this one repository):
   - Open https://github.com/settings/personal-access-tokens/new
   - Token name: Extension Uploader. Expiration: pick the longest option, or "No expiration" if it's offered.
   - Repository access: "Only select repositories", then pick the new repository.
   - Permissions: under "Repository permissions", set "Contents" to "Read-only". Nothing else.
   - Click "Generate token" and copy it.
   Tell me NOT to paste the token into this chat. It only goes into the app.

4. Tell me exactly what to put in the app. On the Extension Uploader page in my browser, in the box "Install from cloud chats (GitHub)":
   - Repo: the repository's name (tell me the exact text, like myname/chrome-extensions)
   - Folder in repo: leave it empty
   - GitHub token: paste the token
   Then click Save. It should say "Watching ..." in green.

5. Check that it works. The repository includes a small test extension, "uploader-test", which the app downloads within about 20 seconds. Because it's a new extension, Chrome needs one click the first time: open chrome://extensions in Chrome, make sure "Developer mode" (top right) is on, click "Load unpacked", and choose the folder for "Uploader Test" that the app shows (the app's "Copy path" button copies it). Then clicking its puzzle-piece icon in Chrome's toolbar should show "Hello from your extensions repo!".

6. Finally, tell me in two or three simple sentences how to ask for new extensions from now on: open Claude Code at https://claude.ai/code , pick my chrome-extensions repository, and ask something like "Make me a Chrome extension that ...". New extensions need that one "Load unpacked" click the first time; after that, changes install by themselves.

Here are the files for the repository:

${files}
`;
}

module.exports = { setupPrompt, REPO_PLACEHOLDER };
