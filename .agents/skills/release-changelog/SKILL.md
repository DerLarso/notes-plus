---
name: release-changelog
description: >-
  Generate a GitHub release changelog for RedNotes Plus between two release tags
  (or from the latest tag to HEAD) matching the project's release-note convention.
  Use when the user asks to write a changelog, release notes, or summarize changes
  for an alpha/beta/stable release.
---

# Release Changelog

Generate copy-ready GitHub release notes for RedNotes Plus matching the project's established changelog format.

> Note: *Settings → About* renders published release notes directly in-app (`releaseNotes.ts`: headings, lists, bold, italic, inline code). Keep formatting to standard Markdown without HTML, tables, or complex nesting.

## 1. Determine the Revision Range

Run `git tag --sort=-creatordate` (ignore non-release tags such as `updater`):

- **Two tags named** (e.g. `alpha 6 -> alpha 7`): use `<from>..<to>` (e.g. `v0.1.0-alpha.6..v0.1.0-alpha.7`).
- **One target tag named** (e.g. `alpha 8`): use `<previous-release-tag>..<target-tag>`.
- **No tag named**: if `HEAD` is on a release tag, use `<previous-release-tag>..<latest-release-tag>`; otherwise use `<latest-release-tag>..HEAD` (and note in the heading if `<to>` is not yet tagged).

## 2. Inspect Every Commit in Range

Read all non-merge commits in the range:

```powershell
git log <from>..<to> --no-merges --format="--- %h %s ---%n%b"
```

If a commit message is terse, inspect `git show <hash> --stat` (or the diff) to verify user-visible behavior. Never guess or invent changes.

## 3. Decide What to Include

- **Include**: user-facing features (`feat`), performance improvements (`perf`), bug fixes (`fix`), `.rnpf` file-format changes/migrations, packaging or desktop-integration changes, and user-visible refactors.
- **Omit**: internal-only commits (`chore(release)`, `docs(...)`, test-only `ci:` commits, developer scripts) unless they ship something user-facing (such as a new release archive or portable zip).
- **Combine**: merge closely related commits into a single bullet and list each short 7-character hash in parentheses: ``(`abc1234`, `def5678`)``.

## 4. Format Rules

Return the changelog inside a single fenced `markdown` code block ready to paste into GitHub Releases.

### Structure

1. **Title**:
   ```markdown
   ## Changelog: `<from>` → `<to>`
   ```
2. **Sections** (include only sections with entries, in this order):
   - `### Features` — group into short, user-facing `#### <Area>` subsections when there are multiple distinct feature areas (e.g. `#### Layers`, `#### Export & Import`, `#### Ink & Toolbar`, `#### Plugin System`, `#### Presenter`).
   - `### Performance` — for notable speed/memory/rendering improvements.
   - `### Bug Fixes` (or `### Bug Fixes & Improvements` if combining fixes with small user-visible refactors).
   - `### File Format` — whenever `.rnpf` format version or migration behavior changed.
3. **Bullets**:
   - Pattern: ``- **Short bold title**: Plain-prose summary of what changed for the user. (`abc1234`)``
   - Style UI labels in **bold** (e.g. **Reveal in folder**), settings paths in *italics* (e.g. *Settings → Saving*), and shortcuts, file extensions, CLI flags, or exact identifiers in `` `code` `` (e.g. `Ctrl+Shift+N`, `.rnpf`, `--safe-mode`).
   - Keep bullets concise, concrete, and user-focused (what changed and why it matters, not internal symbol names).
4. **Footer**:
   ```markdown
   ---

   **Full Changelog**: https://github.com/RedCrafter07/notes-plus/compare/<from>...<to>
   ```

## Example Output

```markdown
## Changelog: `v0.1.0-alpha.7` → `v0.1.0-alpha.8`

### Features

#### Plugin System
- **Plugin runtime with explicit consent**: Added a plugin runtime loading ES modules from `<data>/plugins` over `rnplugin://` with API v1 (commands, sidebar and toolbar items, and toasts). Plugins are off by default and require confirmation in a dedicated consent window; launching with `--safe-mode` disables all plugins. (`e835cc6`, `6165bba`)

### Performance
- **CPU-rasterized ink cache**: Rasterizing the ink cache on a software canvas cuts dense-page redraw times after zooming or panning past the cached region while keeping 60 fps panning. (`c18fe1a`)

### Bug Fixes
- **Toast action buttons**: Fixed toast action buttons firing the wrong action (or none) and crashing during the exit transition when clicked. (`161c367`)

---

**Full Changelog**: https://github.com/RedCrafter07/notes-plus/compare/v0.1.0-alpha.7...v0.1.0-alpha.8
```
