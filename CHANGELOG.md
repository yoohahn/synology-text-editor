# Changelog

All notable changes to TextEditor are listed here, newest first.

## 1.1.0 - 2026-12-27

### Added

- **File actions:** right-click the file list to create, rename or delete a file. Deleting asks for confirmation, and creating or renaming never overwrites an existing file.
- **Image preview:** view PNG, JPEG, GIF, WebP, AVIF, BMP and ICO files, plus HEIC in browsers that support it.
- **PDF preview:** view PDF files in the browser's built-in viewer, if it has one.
- **Download button:** save the open file to your computer. Unsaved edits are not included.
- **Save & open:** save your changes when switching to another file, instead of only being able to cancel or discard them.
- **Mixed line endings:** files that mix line-ending styles are marked `Mixed`, and saving asks before converting them to one style.

### Changed

- `Tab` inserts a tab in the editor, or indents the selected lines. Press `Escape` and then `Tab`, or `Shift+Tab`, to move focus instead.
- The large-file confirmation now appears at 20 MB instead of 1 MB. Large text files can be slow to open and may make the browser tab unresponsive.

### Fixed

- A save is no longer reported as successful when DSM skipped the upload or the saved file has the wrong size.
- The unsaved-changes dialog is no longer hidden behind the session message when closing the window after the session has expired.
- Opening a JSON file no longer drops its byte order mark or hides invalid UTF-8, which could change the file when it was saved.
- Makefile highlighting keeps the spaces after an assignment operator, so the colored text lines up with the cursor.
- The file list keeps its scroll position when you open a file or refresh the folder.
- Browsers load the new version's files after an upgrade, without clearing or disabling the cache.

## 1.0.0 - 2026-12-26

First release.

- Native DSM 7 desktop window, with a standalone page as a fallback.
- Browse shared folders and files, including dotfiles, with breadcrumbs, refresh and a name filter.
- Open, edit and save existing text files, including files without an extension.
- Text detection based on file content. Binary files are never opened as text.
- UTF-8 and UTF-16 support that keeps the encoding, byte order mark and line-ending style when saving.
- Syntax coloring for JavaScript, TypeScript, JSX, TSX, Shell, Markdown and Makefiles, with automatic detection and a manual override.
- Light, dark and automatic themes.
- Confirmation before opening files of 1 MB or larger.
- Warnings for unsaved changes, and for files that changed on the NAS since they were opened.
- Recovery from expired DSM sessions without losing unsaved edits.
- No background service, extra port, external resources or stored credentials.
