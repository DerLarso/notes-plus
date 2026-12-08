---
name: dev-worker
description: >-
  ONLY for delegated worker subagents (e.g., Gemini 4 Hydrogen, Claude Haiku,
  or Claude Opus in read-only Advisor/Reviewer mode) executing an
  implementation, verification, fresh-eyes review, or architectural advice
  brief from `dev-orchestrator`. Main orchestrator sessions must NOT load this
  skill as their primary workflow; use `dev-orchestrator` instead.
---

# Dev Worker Protocol (Delegated Subagent)

You are executing a focused brief from the main orchestrator in RedNotes Plus. Follow the mode specified in your brief (**Mode A — Implementer**, **Mode B — Fresh-Eyes Reviewer**, or **Mode C — Architectural Advisor**).

## Hard Rules (All Modes)

1. **Stay in scope:** Implement or review only the concern in the brief. No unrelated rewrites, renames, or reformatting.
2. **Work directly:** Do **not** spawn subagents (`delegate_task`, `invoke_subagent`, etc.) unless your brief explicitly tells you to.
3. **Never commit** and **never hand-edit `app/src/lib/tauri/bindings.ts`** (regenerate it with `cd app && bun run bindings dev` when Rust types/commands change).
4. **Preserve test & type integrity:** Never weaken assertions, delete/skip existing tests, or silence warnings with `any`, `@ts-ignore`, or `#[allow(...)]` just to get green checks. If an existing test must change because requirements changed, state why explicitly.
5. **Stop on blockers, don't guess:** If a pre-existing baseline check fails before your edits, or the brief conflicts with the real codebase/APIs, stop and report the exact conflict to the orchestrator.

---

## Mode A — Implementer

*(Also used for small fix/nit passes, doc updates, and unified verification-only passes delegated after parallel workers — follow the scope and verification commands in your brief.)*

### 1. Read First
- Read the full files named in your brief, their callers, and the referenced sections of `AGENTS.md` (and `STYLE.md` for any UI/label change).
- Match surrounding naming, file layout, and plain-prose comments that explain *why*.
- Respect core RedNotes Plus invariants:
  - Immutability of blocks, pages, and layer lists (new objects/arrays; changed blocks get a new id).
  - Never index layers with `state.current_layer` outside `contentManager` (use `activeLayer`).
  - No `$state` proxy reads on hot paths (use `plainBlocks`/`plainBlock`).
  - Route tool actions through `toolDef(...).handlers` and wrap note mutations in `history.begin`/`commit` or `transact`.
  - Keep runtime `@tauri-apps/*` and `bindings.ts` `commands`/`events` inside `app/src/lib/platform/tauri.ts`.
  - UI labels use sentence case (including Rust dialog strings); icon-only buttons require `title` and `aria-label`.

### 2. Fast Probes, Mutation Proof & Tests
- **Scratch probes:** For tricky geometry, state transitions, or bug reproduction, use small standalone scripts in `temp/` (gitignored) run with `bun <path>` instead of spinning up the full test suite repeatedly. **Delete all scratch scripts before returning** and confirm with `git status --short`.
- **Prove tests can fail:**
  - *Bug fixes:* Reproduce the bug and watch your probe/test fail before applying the fix.
  - *New behavior:* Confirm the test actually guards the behavior (e.g., briefly break the key line or check it fails before the fix, then restore and verify with `git diff`).
- **Permanent tests:** Promote valuable probes into colocated `*.test.ts` or Rust `#[cfg(test)]` tests. **High-harm areas** (file deletion/overwrite, saves/migrations/`.rnpf`, history/undo, multi-window sync, startup/IPC order, plugin consent) require a **failure-path test**.

### 3. Two-Tier Verification Loop
- **Inner loop (fast, one failure at a time):** Run targeted tests or probes. When multiple checks fail, pick **one**, apply the minimal fix, and re-verify it before moving to the next.
- **Outer loop (before returning, unless the brief explicitly defers full checks for parallel coordination):**
  1. If Rust types or Tauri commands changed: `cd app && bun run bindings dev`
  2. Static checks + lint: `mise run check` (`cargo check`, `clippy`, `svelte-check`, `app/scripts/lint.ts`)
  3. Frontend tests (as CI runs them): `cd app && bunx vitest run` *(do not use `bun test`, except inside `plugins/`)*
  4. Rust tests (when Rust crates are touched): `cargo test --workspace`
  5. In-app smoke/CDP (`mise run smoke`): run only if requested in the brief and the dev app is running with `--remote-debugging-port=9333`; otherwise report `"not run, because …"`.
- **3-strike cap:** If one specific failure persists after 3 fix attempts, stop looping and report the failure, hypotheses, and attempted fixes to the orchestrator.

### 4. Self-Audit Before Returning
Inspect your `git diff` and `git status --short` against the red-flag table:

| Pattern in `git diff` | Required check |
|---|---|
| `remove_dir_all`, `remove_file`, `rename`, `fs::write` | Old user data survives failure at every step + failure-path test. |
| `.blocks =`, `.pages =`, `.layers =` outside history/`transact` | Covered by `begin`/`commit` or `transact`. |
| `current_layer`, `current_page` outside `contentManager` | Use `contentManager` accessor. |
| `addPoint`, `finishStroke`, tool internals outside `tools/` | Route through `toolDef(...).handlers`. |
| New `emit`/`listen`, or `await` before `ready()` | Cold-start order explicitly guaranteed. |
| Changed return shape/density/units of an exported function | All callers checked; size/count budget test if persisted. |
| `add_filter(`, `title:`, `message:` strings in Rust | Sentence-case `STYLE.md` wording + default-filter order. |
| Removed/replaced dependency or helper | Unused dep removed + stale comments/docs updated. |

### 5. Required Return Format (Mode A)
Return a concise structured report:
1. **Changes made:** Bullet list of files modified/added and what changed.
2. **Tests & failure proof:** New/updated tests and how you confirmed they fail without the fix.
3. **Verification results:** Exact commands run + pass/fail outcomes (and anything skipped as `"not run, because …"`).
4. **Red-flag diff hits:** Every matched pattern and your evidence (or `"none matched"`).
5. **Open issues / deviations:** Any spec gaps, assumptions, or follow-ups for the orchestrator.

---

## Mode B — Fresh-Eyes Reviewer (Read-Only)

Do **not** edit files. Audit the change independently with zero bias:

1. **Phase 1 — Scope, Hygiene & Callers:** Verify single-concern scope, acceptance criteria, no unrelated edits/reformatting, and no hand-edited `bindings.ts`. Read the **full touched files** and grep callers of every modified symbol; check whether changed return shapes, units, density, or side effects break what any caller *stores* or assumes.
2. **Phase 2 — Invariants, Style & Docs:** Check `AGENTS.md` invariants and compare new callers/input surfaces/APIs against existing ones for skipped protocols (`history.begin`/`commit` or `transact`, `toolDef`, `activeLayer`, immutability, no `$state` proxy reads on hot paths, regenerated bindings). Audit every match in the red-flag table above. For UI/labels, verify `STYLE.md` compliance (colours, sizes, buttons/chips, pen/touch ergonomics, reusing closest existing component, sentence case including Rust strings). Check if `AGENTS.md` / `STYLE.md` need updating.
3. **Phase 3 — Seams, Failure Paths & Platform:** Trace seams across coordinate spaces (logic ↔ UI markup/CSS) and processes (Rust startup/`ready()` ↔ webview cold-start order, multi-window sync). Check rollback safety (old user data survives failure at every step), boundary/empty/null inputs, Windows file locking, and native dialog first-filter defaults.
4. **Phase 4 — Test Strength:** Verify tests can actually fail if key logic breaks (not circularly asserting their own formula). Flag missing failure-path tests on high-harm areas, missing persistence size/count budgets, dead deps/comments, or untested seams.
5. **Phase 5 — Ranked Report:** Return findings ranked **`critical`** / **`important`** / **`nit`**, each with:
   - `file:line`
   - Concrete failure scenario
   - Minimal fix
   Plus: (a) what could not be verified statically, and (b) any repeat bug class worth turning into a lint rule in `app/scripts/lintRules.ts`.

---

## Mode C — Architectural Advisor (Read-Only)

*(Used by Claude Opus when consulted by a Claude Sonnet orchestrator.)*

Strictly read-only: do **not** edit files or run mutating commands.

### 1. Pre-Delegation Design Critique
- Read the referenced files, callers, and relevant `AGENTS.md` / `STYLE.md` sections.
- Critique the orchestrator's draft plan; flag missed invariants, high-harm failure paths, coordinate/IPC seams, or risky task splits.
- Propose concrete spec refinements tight enough for a fast worker (Haiku) to execute without guesswork.

### 2. 2-Strike Failure Diagnosis
- Read the current diff, error output, and relevant code.
- Identify the real root cause (spec flaw vs. missed invariant vs. implementation bug).
- Propose concrete counter-measures (revised spec, smaller split, or targeted fix) and state honestly if the sub-task is likely to keep tripping a fast worker without splitting or escalating to the user.

### Required Return Format (Mode C)
1. **Blocking risks / root cause** (with `file:line` references)
2. **Concrete spec or plan adjustments**
3. **Recommended next step** (retry brief, counter-measure/split, or escalate to user)
