# TextEditor

A small, self-contained DSM 7 desktop app for opening, editing and saving text files on a Synology NAS, built with the DS218+ in mind. It works like a lightweight replacement for DSM's Text Editor: launch it as a native DSM desktop window, browse shared folders, open dotfiles and extensionless files, edit, and save in place.

The app is a static DSM desktop UI. It has **no background service, no daemon and no extra port**. It calls the same-origin DSM File Station Web APIs from the browser using the already signed-in DSM session, so every operation runs with that user's DSM permissions. The app registers an ExtJS `AppInstance` / `AppWindow` wrapper so DSM opens it in a normal, draggable desktop window instead of a new browser tab or pop-up.

- Package name: `simpletexteditor` (Synology's own Text Editor already uses the package ID `TextEditor`, so this one is different and both can be installed)
- DSM app id: `SYNO.SDS.SimpleTextEditor.AppInstance` (native desktop `AppWindow` registered by `ui/config` and `ui/dsm-wrapper.js`)
- Minimum DSM version: `7.0-40000`
- Architecture: `noarch` (runs on the DS218+'s Intel Celeron J3355 as well as other DSM 7 models)

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Screenshots

![Editing a JavaScript file in the light theme, with the file browser on the left](docs/screenshots/editor-light.png)

**Dark theme**, chosen manually or following the operating system:

![Editing a TSX file in the dark theme](docs/screenshots/editor-dark.png)

**Unsaved-change guard** when closing the window:

![Dialog offering Cancel, Close without saving, and Save & close](docs/screenshots/unsaved-changes.png)

<sub>Captured from the real UI running against the local mock server with demo files. The window frame in the last image is the mock desktop's; on a NAS, DSM draws its own.</sub>

## Features

- **Native DSM window**: launched from the DSM main menu like built-in apps, with title, drag, resize, minimize, maximize, taskbar and close controls. The window title follows the open file and shows `●` while there are unsaved changes. Closing a dirty window offers **Cancel**, **Close without saving** or **Save & close**, and the app keeps a dirty guard when the whole DSM tab is reloaded/closed. The standalone page at `/webman/3rdparty/simpletexteditor/index.html` continues to work directly as a fallback.
- **Browse the NAS** like File Station: shared folders, folders, breadcrumbs, up, refresh and a live name filter. Dotfiles are shown rather than hidden.
- **Content-based text detection**: a file is judged by its bytes, not its extension. UTF-8 (with or without BOM) and UTF-16 LE/BE with BOM are editable. Files with NUL bytes, invalid UTF-8, binary control characters, UTF-32 or malformed UTF-16 are shown as **binary** and are never displayed or edited as text.
- **Image preview**: PNG, JPEG, GIF, WebP, AVIF, BMP and ICO files are shown scaled to fit the window (HEIC too, in browsers that support it). Images are recognized by content and are view-only. If the browser can't decode one, it is shown as binary. SVG files are text and open in the editor.
- **PDF preview**: PDF files open in the browser's built-in PDF viewer, view-only. In a browser without one, they are handled like any other file.
- **Download**: the **Download** button in the file header saves the open file to your computer.
- **Large-file confirmation**: opening a file of **20 MiB (20,971,520 bytes, shown as 20.0 MB) or larger** asks for confirmation first. There is no hard size limit.
- **Editing and saving**: Save button, Reload button, and `Ctrl+S` / `Cmd+S`. The original encoding, BOM and line-ending style are restored when saving.
- **Create, rename and delete files**: right-click the file list for **New file…** and, on a file, **Rename…** and **Delete…** (asks for confirmation).
- **Syntax coloring**: built-in offline profiles for **JavaScript, TypeScript, JSX, TSX, Shell, Markdown and Makefiles**, plus **Plain Text** for everything else. Files are auto-detected from their name/extension and extensionless shebang scripts; `.env`, `.env.*` and `*.env` files use the Shell profile for `KEY=value` assignments, comments and quoting. Use the **Syntax** menu in the file header to override the profile (or choose Auto again). Syntax colors are applied as a non-editable layer over the textarea, so editing, cursor movement and saving are unchanged. Files longer than 300,000 characters stay in fast, uncolored editing without the highlighting overlay.
- **Dark, Light and Auto themes**: choose an appearance from the menu at the bottom of the file pane. Auto follows the operating system's dark/light preference live. The choice is remembered in the browser's local storage. Syntax token colors adapt to both themes.
- **Conflict protection**: before saving, the file's size and modification time are checked again. If someone else changed it on the NAS, choose **Cancel**, **Reload from disk**, or **Overwrite anyway**.
- **Unsaved-change guards** when switching files, reloading, closing the DSM window or closing/reloading the browser tab. Switching files offers **Cancel**, **Discard changes** or **Save & open**.
- **Session handling**: when the DSM session expires or disappears, an overlay offers **Try again** and **Open DSM**; unsaved edits stay in the editor.
- **Offline and self-contained**: no CDN, no external fonts, no analytics, no stored credentials. The SynoToken is kept only in memory, and a restrictive Content Security Policy allows only same-origin resources. Highlighting is a small built-in tokenizer, not a bundled third-party editor or grammar files.

### Encoding behaviour

| Input | Result |
| --- | --- |
| UTF-8, UTF-8 with BOM | Editable; BOM preserved on save |
| UTF-16 LE or BE with BOM | Editable; encoding, BOM and line endings preserved |
| Empty file | Editable UTF-8 file |
| Images the browser can decode, PDF files if the browser has a viewer | Shown as a view-only preview |
| NUL bytes, invalid UTF-8 (e.g. Latin-1), binary control bytes | Shown as binary, not editable |
| UTF-32, malformed UTF-16 | Shown as binary, not editable |

Saving restores the file's original line-ending style (LF, CRLF or CR), based on the dominant style in the file. Files with mixed line endings are marked `Mixed` in the file header, and saving asks before converting them to that dominant style. Save only overwrites the file that was opened.

## Build the package

Requirements for building: `make`, `tar`, `sed` and `shasum` or `sha256sum` (the Makefile picks whichever is available). No Node packages or Python are needed for a release build.

```sh
make release
```

This produces:

- `dist/simpletexteditor-1.1.0-0001.spk` — the installable DSM package
- `dist/simpletexteditor-1.1.0-0001.spk.sha256` — its SHA-256 checksum

To build another version:

```sh
make release PKG_VERSION=1.1.1 PKG_BUILD=0001
```

The build copies the UI into a nested `package.tgz`, writes the DSM `INFO` metadata with the version filled in, adds the version to the JS and CSS URLs so browsers don't run cached files after an upgrade, includes executable install/uninstall scripts and package icons, and builds the outer `.spk` as an **uncompressed POSIX ustar tar archive with `INFO` as its first entry**. DSM's Package Center rejects an outer gzip-compressed tar or a macOS PAX archive with `Invalid file format. Please contact the package developer.`

### Package contents

```
INFO                         DSM package metadata
package.tgz                  ui/ (static app, config, icons)
scripts/                     preinst, postinst, preuninst, postuninst,
                             preupgrade, postupgrade, start-stop-status
conf/privilege               runs as the unprivileged "package" user
PACKAGE_ICON.PNG             64 x 64 package icon
PACKAGE_ICON_256.PNG         256 x 256 package icon
```

Inside `package.tgz`, `ui/config` keys `dsm-wrapper.js` to the ExtJS classes `SYNO.SDS.SimpleTextEditor.AppInstance` (`type: "app"`) and `SYNO.SDS.SimpleTextEditor.AppWindow` (`type: "lib"`), with `allowMultiInstance: false` and `allUsers: true`. `ui/dsm-wrapper.js` defines those classes: the window embeds the standalone UI at `/webman/3rdparty/simpletexteditor/index.html` in a full-size same-origin iframe and syncs the title, dirty state and close guard over `postMessage`. The `webman/` prefix is required because DSM resolves the URL from the site root; without it the app opens `/3rdparty/...` and DSM returns its "page not found" screen.

## Install on the NAS (DSM 7)

1. Run `make release` (or copy the built `.spk` from `dist/` to your computer).
2. Sign in to DSM as an administrator, open **Package Center**, choose **Manual Install**, and select `simpletexteditor-1.1.0-0001.spk`.
3. Accept DSM's third-party package warning and continue.
4. Open the DSM main menu and launch **TextEditor**. If it does not appear right away, refresh the desktop or sign out and back in.
5. Select the user(s) who should be able to open the app if DSM asks during installation.

### Unsigned-package caveat

This package is **not signed by Synology or a Synology-trusted publisher**. DSM will show an unsigned/third-party publisher warning during manual installation, and some DSM versions or security settings may require you to allow packages from any publisher before installation can proceed. Only install packages you built or trust. Because the app is a desktop UI with no service, `ctl_stop="no"` and the lifecycle scripts are safe no-ops; uninstalling it from Package Center removes the app and leaves your files untouched.

## Use

- **Launch** TextEditor from the DSM main menu. It opens in a native DSM desktop window (not a new browser tab). The app obtains a CSRF token for the current DSM session and lists your shared folders.
- **Browse** by clicking folders and files. Use the filter box to narrow the current folder. Up arrow, refresh and breadcrumb links move around the tree.
- **Create a file** by right-clicking the file list and choosing **New file…**. The empty file is created in the current folder and opened. An existing file is never overwritten.
- **Rename a file** by right-clicking it and choosing **Rename…**. An existing file is never overwritten. If the file is open it stays open under its new name, including unsaved edits. Folders can't be renamed here.
- **Delete a file** by right-clicking it and choosing **Delete…**, then confirming. It goes to the shared folder's Recycle Bin if that is turned on; otherwise it is gone for good. Folders can't be deleted here.
- **Edit** in the text area. The footer shows whether the file has unsaved changes, and the title gets a `●` marker while dirty.
- **Syntax** is auto-detected from the file name/extension (and the shebang line for extensionless scripts). `.env`, `.env.*` and `*.env` files use the Shell profile so keys, comments and quoted values are colored. The detected profile appears as a chip in the file header, such as `JavaScript (auto)` or `Plain Text (auto)`. Choose a different profile from the **Syntax** menu to override it for that file; **Auto** returns to detection. Opening another file resets to Auto, while **Reload** keeps a manual choice.
- **Appearance** is controlled by the menu at the bottom of the file pane: **Auto** follows `prefers-color-scheme`, while **Light** and **Dark** override it. The setting is saved locally in the browser.
- **Save** with the button or `Ctrl+S` (Windows/Linux) / `Cmd+S` (macOS). The footer confirms success, and the browser listing refreshes if it is showing the file's folder.
- **Switch files** by clicking another file. With unsaved edits, choose **Cancel**, **Discard changes** or **Save & open**; if the save fails or is cancelled, the current file stays open with your edits.
- **Close** the window with the DSM title-bar close button. With unsaved edits, choose **Cancel**, **Close without saving** or **Save & close**; conflicts on save are still reported before the window can close.
- **Reload** discards any local edits after confirmation and reads the file from the NAS again.
- **Images** are shown as a preview, with their format and dimensions in the file header.
- **PDF files** are shown in the browser's own viewer, if it has one.
- **Download** saves the version on the NAS to your computer. Unsaved edits are not included.
- **Other binary files** show an explanation instead of the editor. Reload is still available; Save is hidden.
- **Files of 20 MB or more** show a confirmation dialog before they are downloaded. `Cancel` or `Escape` opens nothing. `Open anyway` downloads and displays the file.
- **Conflicts**: if the file changed on the NAS since it was opened, saving opens a dialog with **Cancel** (keep editing), **Reload from disk** (discard local edits and load the NAS version), or **Overwrite anyway** (replace the NAS version with yours).
- **Expired session**: when DSM rejects the session or token refresh, the app shows a session overlay. Sign in again if needed, then click **Try again**; unsaved edits are kept. **Open DSM** navigates to `/`.
- **Keyboard**: `Escape` closes a dialog (same as Cancel), `Tab` stays inside dialogs, and `Ctrl/Cmd+S` saves the open text file. In the editor, `Tab` inserts a tab or indents the selected lines; press `Escape` and then `Tab`, or `Shift+Tab`, to move focus instead.

The app relies on DSM's normal permissions: a user sees the shared folders and files their DSM account can access, and saves fail with a clear error if the account cannot write.

## Development and testing

Requirements for tests: Node.js 20 or newer (developed on Node 26). Playwright is needed only for end-to-end tests. Node packages are managed with [pnpm](https://pnpm.io/); the version is pinned in `package.json`.

`make` installs these on first use: Node packages (with pnpm) and Chromium for the browser tests and screenshots, and Pillow in a local `.venv/` for the icons. Nothing is installed globally except Playwright's browser cache.

Commands:

```sh
make all           # everything for a release: icons, package, all tests, screenshots
make test          # unit tests + release build + SPK structure validation
make unit-test     # Node built-in test runner: encoding, paths and API client
make spk-test      # builds the SPK and runs tests/validate-spk.sh
make test-e2e      # builds the SPK, then runs Playwright in tests/e2e/
make dev           # mock DSM server at http://127.0.0.1:8787
make icons         # regenerate PNG icons (needs Python 3; installs Pillow in .venv/)
make screenshots   # regenerate the README screenshots with Playwright
make github-release  # make all, then publish the .spk as a GitHub release (needs gh)
make clean         # remove build/, dist/, test results
```

### Publishing a GitHub release

1. Raise `PKG_VERSION` or `PKG_BUILD` in the `Makefile`, then commit and push.
2. Run `make github-release`. It needs the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`.

This runs `make all` and creates a release tagged `v<version>-<build>` with the `.spk` and its `.sha256` file attached. It stops if there are uncommitted or unpushed changes, or if the tag already exists. Use `make github-release GH_RELEASE_FLAGS=--draft` to review the release on GitHub before publishing it.

### Local mock DSM server

`make dev` starts `tests/helpers/mock-dsm-server.mjs`. It serves the real static UI from `package/ui` at `/webman/3rdparty/simpletexteditor/` and implements the subset of DSM that the app uses:

- `SYNO.API.Auth` v6 `method=token`
- `SYNO.FileStation.List` v2 `list_share`, `list`, `getinfo`
- `SYNO.FileStation.Download` v2 `download`
- `SYNO.FileStation.Upload` v2 multipart `upload`
- `SYNO.FileStation.Delete` v2 `delete`
- `SYNO.FileStation.Rename` v2 `rename`

Open <http://127.0.0.1:8787/>: the mock redirects through `/mock/login`, sets a mock session cookie and opens the app. Demo files live in memory (dotfiles, extensionless files, UTF-8/UTF-16/CRLF files, binary files, a read-only folder and files at/around 20 MiB), and changes are lost when the server stops. Test-only endpoints under `/__mock/*` let the Playwright suite simulate external edits and session expiry. Open <http://127.0.0.1:8787/mock/desktop> to see the real `ui/config` + `dsm-wrapper.js` running in a tiny stand-in DSM desktop with window close, title sync and dirty-close guarding. The mock does not touch your real file system.

### What the tests cover

- **Unit tests** (`tests/unit/`): binary/text detection and encoding round-trips, path helpers, File Station client requests/parameters, token caching and retry, error mapping, upload multipart ordering, syntax profile detection and tokenizer/highlighting output (including HTML-escaping safety), plus download handling.
- **SPK validation** (`tests/validate-spk.sh`): uncompressed ustar outer archive with `INFO` first and no `./` prefixes, inner archive layout, `INFO` fields (including the native AppInstance class name) and version substitution, executable shell scripts and no-op status behaviour, `conf/privilege`, native `ui/config` and `ui/dsm-wrapper.js` registration, icon dimensions, CSP and absence of remote assets, and presence of the syntax/theme assets.
- **End-to-end tests** (`tests/e2e/editor.spec.js`): browsing/dotfiles/filter, opening dotfiles and extensionless files, editing and saving `.env`, UTF-8 BOM/CRLF/UTF-16 preservation with keyboard saving, binary rejection, 20 MB confirmation boundaries, unsaved-change guards, conflict dialog (cancel/reload/overwrite), error handling (missing file, read-only save), syntax profile auto-detection and manual overrides for every profile, Dark/Light/Auto appearance switching with persistence and OS-preference following, and session expiry/retry with pending edits. `tests/e2e/file-actions.spec.js` covers creating, renaming and deleting files, image previews, downloads, the Tab key, mixed line endings and unconfirmed saves. `tests/e2e/pdf.spec.js` shows a PDF in the full Chromium build, which has a PDF viewer. `tests/e2e/native-window.spec.js` drives the real `ui/config` and `dsm-wrapper.js` through a mock ExtJS/AppWindow desktop: native launch, title/dirty sync, clean close, Cancel/Discard/Save & close, conflict during Save & close, and the host unload guard. The suite fails on browser page errors or console errors, including CSP violations.

## Known limitations

- **Real-NAS testing.** The package has been installed on DSM 7 on a DS218+ and the standalone UI works there. Most automated coverage, including the native AppWindow wrapper, runs against the local mock server and a small ExtJS/AppWindow stand-in rather than DSM's own shell, so verify native launch, window controls, session/File Station access inside the iframe and the dirty close dialog on your own NAS after installing the new build.
- Files can be created, renamed and deleted, but not moved. Folders can't be created, renamed or deleted.
- Only UTF-8 (with/without BOM) and UTF-16 LE/BE with BOM are treated as text. Other encodings such as ISO-8859-1 are deliberately refused as binary rather than risking corruption.
- Conflict detection compares file size and `mtime` (whole seconds). An external change that keeps both identical can go unnoticed.
- Syntax highlighting is a lightweight, dependency-free tokenizer intended for readable colors, not full language parsing or validation. Files larger than 300,000 characters intentionally skip coloring to keep editing responsive.
- No autocomplete, search/replace or auto-save.
- The package is unsigned, so DSM shows a third-party warning (see above).

## Project layout

```
Makefile                     release, test and dev targets
spk/                         DSM package metadata, privilege config and scripts
assets/package/              package icons (64, 256, 512)
package/ui/index.html        standalone app shell (also loaded inside the native window iframe)
package/ui/css/style.css     responsive Light/Dark UI, syntax token colors
package/ui/js/app.js         UI state, events, dialogs, save/open flows, themes
package/ui/js/api.js         File Station client (token, list, download, upload, retries)
package/ui/js/encoding.js    text/binary detection and encoding helpers
package/ui/js/paths.js       File Station path helpers
package/ui/js/syntax.js      offline syntax profiles, detection and tokenizers
package/ui/js/theme-init.js  early saved-theme application before first paint
package/ui/config            DSM desktop registration: native AppInstance/AppWindow
package/ui/dsm-wrapper.js    ExtJS AppInstance/AppWindow wrapper, iframe host and close guard
package/ui/images/           desktop icons (16 to 256 px)
tools/requirements.txt       pinned Python dependency for the icons
tools/generate-icons.py      optional icon generator (Pillow)
tools/github-release.sh      GitHub release publisher (gh)
tools/screenshots.mjs        README screenshot generator (Playwright)
docs/screenshots/            README screenshots
tests/unit/                  Node unit tests
tests/e2e/                   Playwright tests and fixtures (app + native window)
tests/helpers/               mock DSM server and native shell harness
tests/validate-spk.sh        SPK structural validator
```

## License

[MIT](LICENSE)
