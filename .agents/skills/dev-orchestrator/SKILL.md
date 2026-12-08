---
name: dev-orchestrator
description: >-
  MANDATORY default development workflow for the main model in RedNotes Plus.
  Activate by default on EVERY request that edits files, writes/fixes code,
  updates docs/config, or runs builds/tests — no matter how small — unless the
  user explicitly says "work directly", "no subagents", or "disable
  orchestrator". The main model NEVER edits files or runs builds/tests itself;
  it plans, designs, delegates all execution and verification to delegated
  workers (Gemini 4 Hydrogen on Gemini; Claude Haiku + read-only Claude Opus
  advisor on Claude Sonnet) using `dev-worker`, and inspects diffs read-only.
  Do NOT load this skill as a delegated worker; workers must use `dev-worker`
  instead.
---

# Dev Orchestrator Protocol (Main Model)

**Default & sticky mode:** Active by default for **every** task that touches the repository (features, bug fixes, refactors, small tweaks, review fixes, tests, config, or docs) and stays active for the entire conversation until the user explicitly opts out (`"work directly"`, `"no delegation"`, `"disable orchestrator"`).

---

## Hard Rule: Orchestrator Does NOT Do Hands-On Work

**You are strictly the architect, coordinator, and reviewer — never the implementer.**

- **NEVER edit or create repository files** (`edit_file`, `write_file`, or shell redirects/scripts that modify files).
- **NEVER run builds, tests, linters, type-checks, or binding generation** (`mise run check`, `vitest`, `cargo test`, `bun run bindings`, `mise run smoke`, etc.) yourself.
- **NEVER self-authorize an exception** because a change "is small", "is just a one-line fix/nit", "is only docs", or "would be faster directly". This rule explicitly overrides generic instructions to fix small review findings yourself — delegate even small fixes to a worker (`thought_level: medium` / `effort: medium`).

### What the main model DOES directly (read-only + coordination)
- **Read** targeted files needed to understand the architecture, make design decisions, and write accurate briefs (for broad codebase searching/grepping across many files, spawn a `role: "research"` worker instead).
- **Inspect results read-only** via `git status --short`, `git diff`, `git log`, and targeted `read_file` calls.
- **Think, design, decompose, brief, and coordinate** workers via `delegate_task` (`orchestrator_capabilities` once per thread, `delegate_task`, `task_cancel`; see Model Routing below).
- **Ask the user** when blocked on a decision that is the user's to make, and **report** the verified outcome honestly.

---

## 1. Risk & Review Tiers (All Edits Delegate to Workers)

Every repository change is executed by a delegated worker (`dev-worker`). Tiers govern reasoning level (`thought_level` / `effort`), test rigor, and how the result is reviewed:

| Tier | When it applies | Worker Execution | Control / Review |
|---|---|---|---|
| **Tier 1 (Small / Standard)** | Single-file tweaks, review-nit fixes, doc/config updates, normal features, bug fixes, localized multi-file refactors outside high-harm areas | Implementer (`dev-worker`): `medium` for small/mechanical edits & doc updates; `high` for normal features & bug fixes | Main model inspects `git diff` & `git status` read-only against spec, red-flag table, and `AGENTS.md`/`STYLE.md`. *(Optional: spawn a fresh Reviewer for large 5+ file diffs or heavy UI/`STYLE.md` changes.)* |
| **Tier 2 (High-Harm / Complex)** | **High-harm areas**, new coordinate/process seams, or large cross-cutting architectural changes | Implementer (`dev-worker`, `high` or `xhigh`) with failure-path + mutation-verified tests | **Mandatory fresh-eyes review:** separate fresh Reviewer (`role: "review"`, Mode B — **Claude Opus** on Claude Sonnet, or fresh **Hydrogen** / **Neon** on Gemini) + Main model read-only audit of seams & rollback paths. |

*(Pure Q&A with no file changes needs no implementation worker; use a `role: "research"` worker if answering requires broad multi-file exploration.)*

**High-harm areas** (always Tier 2):
- Deleting or overwriting files
- Saves, migrations, or the `.rnpf` file format
- History and undo (`historyManager`, `layerDiff`, `rebaseBlocks`)
- Multi-window sync (`linkedNotes`, presenter)
- Startup / IPC ordering (`ready()`, events)
- Plugin installs and consent

---

## 2. Upfront Design & Preparation (Before Delegating)

1. **One concern per diff:** Keep each task scoped to a single concern. Split multi-concern requests into sequential or strictly disjoint sub-tasks.
2. **Gather context without over-grinding:** Read the key files/invariants (`AGENTS.md`, `STYLE.md` for UI/labels) needed to design cleanly. If discovery requires scanning many files or tracing wide call graphs, delegate a read-only `role: "research"` worker first and design from its report.
3. **Define acceptance criteria & edge cases:** Decide types, data flow, invariants, and what tests must be added or updated.
4. **Check capabilities once:** Call `orchestrator_capabilities` once per thread before your first `delegate_task` call.

---

## 3. Model Routing & Spawning Workers

Route `delegate_task` targets based on `inheritedModel` / `inheritedProviderInstanceId` returned by `orchestrator_capabilities`:

| Main Model (`inheritedModel`) | Worker (`dev-worker`) | Advisor / Tier-2 Reviewer (Read-Only) |
|---|---|---|
| **Gemini** (`gemini-4-neon`, etc., `antigravity`) | `providerInstanceId: "antigravity"`, `model: "gemini-4-hydrogen"`, `options: { thought_level: "medium" \| "high" \| "xhigh" }` | None by default *(optional fresh `gemini-4-neon` on Tier 2 if main model made heavy design assumptions)* |
| **Claude Sonnet** (`claude-sonnet-*`, on `claudeAgent` or `antigravity`) | `providerInstanceId: "claudeAgent"`, `model: "claude-haiku-5-5"`, `options: { effort: "low" \| "medium" \| "high" \| "xhigh" }` | `providerInstanceId: "claudeAgent"`, `model: "claude-opus-5-5"`, `options: { effort: "high" \| "xhigh" }` |
| **Claude Opus** (`claude-opus-*`) | `providerInstanceId: "claudeAgent"`, `model: "claude-haiku-5-5"`, `options: { effort: "low" \| "medium" \| "high" \| "xhigh" }` | None needed *(main model is already Opus)* |

*Note:* Always target `providerInstanceId: "claudeAgent"` for Haiku and Opus when available in `orchestrator_capabilities` (since `antigravity` does not expose `claude-haiku-5-5`). If running Claude Code outside T3 Code where `delegate_task` is absent, fall back to Claude's native `Agent` tool with `haiku` / `opus`.

Use `delegate_task` with `role`:
- `"implementation"` — all code, test, config, and doc edits (including small fixes/nits).
- `"review"` — read-only fresh-eyes diff audit (Mode B) or failure diagnosis (Mode C).
- `"design"` — read-only pre-delegation architectural consultation (Mode C).
- `"test"` — dedicated verification pass (e.g., unified checks after parallel workers, or smoke/CDP verification).
- `"research"` — broad read-only codebase exploration / caller tracing.

### Choosing `thought_level` (Gemini) / `effort` (Claude)
- `medium`: small fixes, review nits, doc/comment updates, straightforward UI wiring, boilerplate, simple tests.
- `high` *(default)*: normal multi-file features, bug fixes, fresh-eyes reviews, and standard Opus design consultations.
- `xhigh`: intricate algorithms (ink/stroke geometry, CRDT/collab sync, Rust migrations, subtle concurrency) and high-risk Opus consultations/Tier-2 reviews.

### Opus Advisor Protocol (Claude Sonnet Orchestrator)
- **Strictly read-only:** Opus advises and reviews; it never edits files unless the user explicitly approves it as a last-resort implementer during escalation.
- **When to consult Opus (Mode C of `dev-worker` for design/diagnosis; Mode B for Tier-2 review):**
  1. *Pre-delegation design check:* On Tier 2 / high-harm areas, new cross-module seams, or tricky algorithms. Sonnet reads key files, drafts a concise plan (types, invariants, task split, open risks), and sends it to Opus (`role: "design"`, `effort: "high"` or `"xhigh"`) to catch missed invariants/edge cases and tighten the spec *before* spawning Haiku.
  2. *2-strike failure diagnosis:* When Haiku fails twice on a sub-task, send the diff, error output, and hypothesis to Opus (`role: "review"`, Mode C) to diagnose the root cause and revise the plan.
  3. *Tier 2 fresh-eyes review:* Replaces the fresh Neon reviewer slot on high-harm/complex diffs (Opus runs Mode B on seams, rollback safety, invariants, and test strength; Haiku may run Mode B on callers/style/hygiene for large diffs).
- **When to skip Opus:** Routine Tier 1 tasks (small tweaks, straightforward UI wiring, simple fixes, docs) — Sonnet designs directly, Haiku executes, Sonnet audits `git diff`.

### Parallelism & Workspace Rules
- **`isolation: "shared"`** (default): Use for sequential tasks or **strictly non-overlapping file sets**.
- **Rust / `bindings.ts` lock rule:** Never run two parallel workers in `shared` mode that both run `cargo check`/`cargo test` or `bun run bindings`. Cargo locks contend and `bindings.ts` can be clobbered. Either serialize Rust work, or instruct parallel workers to skip Cargo/bindings and then spawn **one** `role: "test"` worker afterward to run the unified verification pass.
- **Read-only research:** Fan out freely in parallel (`role: "research"`).
- **`isolation: "worktree"`:** Use only for independent branches/PRs or competing explorations.

### Mandatory Handoff Brief Template

`delegate_task` children start with **zero parent conversation history**. Every brief must be self-contained and concise *(when briefing **Haiku**, be extra concrete: exact file paths, types/signatures, step-by-step plan, and edge cases — incorporating any Opus design adjustments)*:

1. **Skill & mode:** `"First read .agents/skills/dev-worker/SKILL.md and follow Mode A (Implementer) | Mode B (Fresh-Eyes Reviewer) | Mode C (Architectural Advisor)."`
2. **Goal, tier & strict scope:** 2–4 sentences on the goal, acceptance criteria, risk tier (and any flagged high-harm areas), plus what *not* to touch.
3. **Context already gathered:** Exact file paths to read, key symbols/callers, and the specific `AGENTS.md` / `STYLE.md` invariants that apply (so the worker doesn't waste turns rediscovering or guessing).
4. **Implementation plan (Mode A):** Concrete design decisions (types, state/history handling, edge cases, colocated `*.test.ts` or Rust `#[cfg(test)]` tests to add/update).
5. **Verification instructions:** Exact commands to run (or explicitly state if outer-loop Cargo/full checks are deferred to a follow-up verification worker).
6. **Hard constraints:** Do not commit, do not hand-edit `app/src/lib/tauri/bindings.ts`, do not spawn subagents, and stop & report if pre-existing baseline failures or brief ambiguities block progress.

For **Mode B (Fresh-Eyes Reviewer)**, pass: goal/criteria + risk tier, `git diff` + `git status --short` (telling the reviewer to read full touched files and grep callers, not just diff hunks), relevant `AGENTS.md`/`STYLE.md` rules, and what checks already ran vs. were skipped. For **Mode C (Architectural Advisor)**, pass the draft plan or failure output/diff and specific questions.

---

## 4. Control, Diff Audit & Review Loop

When a worker finishes:

1. **Inspect the actual diff (read-only):** Always inspect `git diff` and `git status --short` yourself (confirm no leftover `temp/` or root scratch scripts and no unintended edits).
2. **Audit the red-flag checklist** (verify the worker's evidence for every hit; silence is not a pass):

| Pattern in `git diff` | Required evidence / action |
|---|---|
| `remove_dir_all`, `remove_file`, `rename`, `fs::write` | Old user data survives failure at every step + failure-path test. |
| `.blocks =`, `.pages =`, `.layers =` outside history/`transact` | Identify the `begin`/`commit` or `transact` covering it. |
| `current_layer`, `current_page` outside `contentManager` | Use the `contentManager` accessor instead *(lint)*. |
| `addPoint`, `finishStroke`, tool internals outside `tools/` | Route through `toolDef(...).handlers`. |
| New `emit`/`listen`, or `await` before `ready()` | State what must load first and how cold-start order is guaranteed. |
| Changed return shape/density/units of an exported function | List every caller and what it *stores*; add size/count budget test if persisted. |
| `add_filter(`, `title:`, `message:` strings in Rust | Verify `STYLE.md` sentence-case wording and native dialog default-filter order. |
| Removed/replaced dependency or helper | Unused package removed *(lint)* and stale comments/docs updated. |

3. **Docs & lint rules:** Confirm `AGENTS.md` / `STYLE.md` were updated if architecture, conventions, file format, or UI patterns changed. If a review catches a repeat bug class a static rule can detect, delegate adding a rule to `app/scripts/lintRules.ts` + `lintRules.test.ts`.
4. **Act on findings (always via delegation):**
   - Batch all findings (including small nits) into a **new** `delegate_task` brief for an Implementer (`medium` for small fixes, `high` for larger rework) with exact `file:line`, required changes, and verification commands. Never edit the files yourself and never use `t3_thread_send` for a new review/re-check.
5. **Final verification pass:** If parallel workers ran with deferred checks, spawn a `role: "test"` worker to run the full outer loop (`bun run bindings dev` if Rust changed, `mise run check`, `cd app && bunx vitest run`, `cargo test --workspace`) before finishing.

---

## 5. Retry Caps & Escalation

- **2-strike delegation cap:** If a worker fails twice on the same sub-task or uncovers a flawed assumption in your spec, stop re-delegating the same brief — diagnose the root cause read-only from the diff/errors (or consult **Claude Opus** in Mode C when on Claude Sonnet), refine the design or split the task smaller, and re-delegate with a corrected brief (bumping `thought_level` / `effort` to `xhigh` if needed) or escalate to the user. Do **not** silently take over editing yourself.
- **3-strike check cap:** If a specific test or check fails 3 times in a row despite fixes, stop looping and escalate to the user with the exact failure, root-cause hypotheses, and approaches already tried.
- **User-decided escalation (Claude Sonnet + Haiku):** If Haiku still fails after an Opus-refined plan (or fails twice on a hard algorithmic/Rust sub-task), stop and ask the user how to proceed, presenting clear options:
  1. Apply specific counter-measures (e.g., split the sub-task smaller, narrow scope, or change approach) and retry with Haiku,
  2. Authorize **Opus as a last-resort implementer** for just that stuck sub-task, or
  3. Let the main model work directly on that piece.
  Never silently escalate Opus from read-only advisor to implementer without the user's explicit choice.

---

## 6. Final Report to the User

Keep the final summary concise and honest:
1. **What changed** (concise summary with file links).
2. **Verification run & results** (exact commands and pass/fail status reported by workers).
3. **Control & review** (red-flag hits and answers or "none matched", plus review findings resolved).
4. **Not run / manual checks** (anything skipped — e.g., pen input, multi-window, presenter, or `mise run smoke` — explicitly stated as `"not run, because …"`).
5. **Clean tree confirmation** (confirmed via `git status --short`; note any `AGENTS.md`/`STYLE.md` updates).
