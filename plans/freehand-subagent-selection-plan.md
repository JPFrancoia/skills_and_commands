# Freehand subagent selection

## Brief
Let the parent choose delegation, agent, model, and thinking level per task. Keep Sol as the fallback rather than encode role-to-model routing.

## Current state / relevant context
Live settings are symlinked to `~/git_all_the_things/pi/agent/settings.json`. They pin built-in roles, and custom definitions pin models and thinking. Per-run overrides already win. Bundled roles also provide thinking defaults.

## Proposed implementation
Keep `subagents.defaultModel` as `openai-codex/gpt-6.2-sol`, the newest Sol in the local registry. Remove model/thinking role overrides and custom frontmatter pins. Add short discovery and selection guidance to global context, not the Freehand system prompt. Preserve tools, isolation, workflows, and operator boundaries. This keeps defaults for omitted choices without implementing an automatic router.

## File-by-file impact
- Live `settings.json`: fallback and role overrides only.
- Live `AGENTS.md` (symlink target `AGENTS.global.md`): short delegation selection guidance.
- `agents/pi/*.md`: remove model/thinking frontmatter; permit Goldfish per-launch selection without changing review roles or tool controls.
- `docs/pi-freehand-iter-setup.md`, `docs/local-resources.md`, `docs/clarity-reviewer.md`, `docs/goldfish-reviewer.md`: document current defaults and caller selection.

## Risks and edge cases
Project settings may still override global defaults. Bundled agent thinking remains a fallback; explicit launch suffixes win. No installed package files are patched. Sol can use more resources than Luna; the user explicitly requested Sol. Running sessions need reload before relying on new global instructions. Preserve unrelated edits in `commands/end.md` and the host repository.

## Validation / testing
Parse live JSON and verify only intended settings changed. Compare agent frontmatter and bodies to preserve all boundaries except model selection. Check Sol in `pi --list-models`. Load agent definitions through the installed resolver without launching children. Run `git diff --check` in both repositories and repository pre-commit hygiene. No paid child invocation or remote changes.

## Step-by-step execution checklist
- [x] Inspect settings, model registry, definitions, and affected documentation.
- [x] Update selection configuration and guidance while preserving other settings.
- [x] Update custom agent defaults and affected documentation.
- [x] Validate resolved defaults, boundaries, and repository hygiene; record results.

## Open questions / assumptions
No blocking questions. Use the newest registered Sol (`gpt-6.2-sol`). Keep bundled thinking defaults rather than patch dependencies or disable reasoning. Existing review-role restrictions are intentional and remain.

## Completion
Completed 2026-12-10. The installed resolver loaded all 11 custom agents with `openai-codex/gpt-6.2-sol` and no thinking pins. Worker, reviewer, scout, and oracle also resolved to Sol, with bundled thinking defaults retained. JSON and exact agent-content comparisons verified that unrelated settings and tool/context boundaries were preserved. Setup instructions match live global guidance. `git diff --check` passed in both repositories; `pre-commit run --all-files` passed. Both live symlinks remain intact. No child model requests, remote changes, or dependency patches were made. Open sessions still need `/reload`.
