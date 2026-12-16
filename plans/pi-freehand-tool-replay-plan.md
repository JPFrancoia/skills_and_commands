# Pi Freehand: keep edited tool calls usable on the next request

Status: Completed locally — 2026-12-16. No live session repairs or settings changes.

## 1. Brief

Two conversations stopped after the agent replaced the arguments of past `codemode` calls with summaries. Freehand accepted the edits, but Pi could not build the next request. Reject these edits before saving them and recover pending edits from the last accepted copy on resume.

## 2. Current state / relevant context

### Why now?

The trigger was **which calls the agent shortened**, not the number of turns. Both sessions used `gpt-6.3-astra` through `openai-codex-responses`. The following counts come from the two affected sessions, not a survey of all Freehand use. Times are UTC on December 16.

| Time | Evidence |
| --- | --- |
| 16:09:08 | After 11 accepted edits, the first session lost `code` on two of six retained `codemode` calls. Pi recorded the same error four times. |
| 16:39:26 | The second session had accepted five edits. Its accepted context contained 19 `bash` and three `subagent` calls with only `summary` as the argument. All four retained `codemode` calls still had `code`. |
| 16:43:30 | The next edit removed `code` from three of five retained `codemode` calls. Pi recorded the same error twice. |

The second agent wrote a cleanup script. It skipped the last 13 items and replaced argument objects longer than 330 characters with `{"summary":"…"}`. The three affected argument objects measured 361, 402 and 354 characters in that script. The two intact objects measured 82 and 80. This cutoff came from the script, not Freehand or Pi.

The check in `validateItems()` dates back at least to trial commit `51851be` on December 9. The normal extension kept it on December 10. `SYSTEM.md` permits shortening anything and asks the agent to keep calls paired with results. The script kept those pairs. Neither instruction nor validation protected the required field. The evidence explains the timing without assuming a Pi upgrade or a new model bug.

### Failure path

1. Freehand checks the call ID, name, argument object and result pairing. Both `{"code":"return 1"}` and `{"summary":"shortened"}` pass the object check.
2. `edits()` saves the candidate as pending. The meter reports `edited transcript loaded`. This does not mean Pi accepted a request.
3. Pi prepares past calls for the next request. This is replay of conversation history, not execution of the tools. Ordinary calls use `JSON.stringify(arguments)`. A grammar tool instead needs one named string as its input. For `codemode`, that string is `arguments.code`.
4. In Pi 1.10.0, `pi-ai/dist/api/openai-responses-shared.js` calls `getGrammarToolInput()` in `constrained-sampling.js`. The missing field causes a local error before any network request:

   `Grammar tool call "codemode" requires argument "code" to be a string.`

5. Freehand's `inputRejected()` recognizes selected provider rejections, not this local error. The pending candidate survives. Retrying or resuming can send the same bad history through the same check.

### Recovery evidence

In both sessions, the pending `items` were invalid. The corresponding `lastGood` copies retained all six and all five `code` strings respectively. Their arguments matched the original calls by ID. The raw session messages were intact. No need to reconstruct JavaScript from summaries or rerun commands.

## 3. Proposed implementation

**Prevent the bad edit.** Add a narrow check for `codemode` in Freehand's tool-call validation. Require `typeof block.arguments.code === "string"`. Use the existing rejection path for the entire edit, including any system change. Keep the previous context and any new turn messages. Report only the message index, tool name and required field. Do not print arguments.

**Guide the agent.** Tell it to leave retained call arguments intact. Shorten result text instead, or replace a complete call and its matching result with a prose summary. Keep other calls and results in the same turn paired.

**Recover saved pending edits.** During `restore()`, check the saved state metadata and validate `lastGood` separately from `items`. If a pending candidate fails the new check and its backup is valid, restore the backup before request construction. Restore `lastGoodSystem` and `lastGoodSystemDefault` with it. Keep the branch cursor and support tracking. Clear `pending`, mark the state dirty and use the normal sync, persist and file-write path. Warn once. Do not count the rejected edit or retry automatically.

For these two sessions, the intended recovery is to load the fixed extension and resume the affected branch. Check the warning and the next user-initiated request. Do not edit the raw session file. A temporary file edit alone is not durable across restart.

**Why this scope:** A prompt alone cannot enforce the rule. A provider-error pattern alone costs a failed turn and depends on English error text. Validating every old call against today's tool schemas can reject valid history after a tool changes. The narrow check works before tool declarations are available on resume. It does not cover other grammar tools or prove that a string contains the original program.

## 4. File-by-file impact

- `extensions/pi-freehand/pi-freehand.ts`: check retained `codemode` inputs in `validateItems()`. Handle the identified pending-state failure in `restore()`. Reuse the existing rollback behavior where practical.
- `extensions/pi-freehand/SYSTEM.md`: describe safe edits to calls and results.
- `extensions/pi-freehand/pi-freehand.test.ts`: extend the existing edit, resume, branch and marker tests with synthetic call/result pairs.
- `docs/pi-freehand.md`: document the edit rule, the difference between loaded and accepted, and recovery on resume after implementation.
- This plan: record implementation results. No Pi package patch, settings change, session format change or new dependency.

## 5. Risks and edge cases

- A single invalid call can block a long history. Check every retained call, including multiple calls in one assistant message.
- Simply tightening `validateItems()` can make `restore()` discard both copies in its shared `catch`. Test recovery before enabling the stricter check.
- If the backup also fails, do not label it valid, invent code or silently expose the full raw history. Warn the user and require explicit recovery. Check the supported Pi request-stop mechanism before implementing this case.
- A legitimate new message can arrive after the saved cursor. Preserve it exactly once. Do not import another branch's temporary file.
- Keep network errors, rate limits, aborts and length stops separate from malformed edits. Never repeat a tool effect.

## 6. Validation / testing

**Completed:** Reproduced the failure offline with Pi 1.10.0 `convertResponsesMessages()`, a synthetic call and its matching result. Only the grammar input mapping changed between the two rows. No model or tool ran.

| Replay mode | `{"code":"return 1"}` | `{"summary":"shortened"}` |
| --- | --- | --- |
| Ordinary function call | Serialized | Serialized |
| Grammar mapping `codemode → code` | Serialized | Exact local error above |

Serialization does not mean that the ordinary tool could execute those arguments.

**Checks performed:**

- Test missing, null, numeric, object and array `code`. Each candidate must fail before persistence. A string must pass the type check. Keep the existing pairing checks.
- Reproduce a mixed turn with one bad call, a valid system edit and new user input. Expect the prior system and context, the new input once, a safe warning and no acceptance marker.
- Shorten only result text, then remove a complete pair. Both valid edits must reach the synthetic provider and count once each after acceptance.
- Resume a synthetic version 2 pending record with a valid backup. Check the first outgoing history, saved state, second resume and branch isolation. No repeated warning or extra request.
- Check legacy version 1 recovery, invalid backup handling and the existing timeout, abort, rate-limit and provider-rejection cases. Use synthetic data only.
- Run the adjacent Freehand test with the installed jiti loader per `docs/pi-freehand.md`. Repeat the offline serializer check. Run `git diff --check` and `pre-commit run --all-files`.

### Implementation results — 2026-12-16

Before the fix, the live test sent the rejected system text. The resume test sent `summary` instead of `code`. After the fix, the adjacent jiti test passed with the installed Pi 1.10.0 SDK and a synthetic provider. Both session versions restored the accepted context and kept new input once. Resume and fork sent one request each. Shorter results and complete pair removal each earned one marker. An unusable backup stopped both a normal prompt and an extension message that bypassed `input`.

`restore()` now checks the backup before it checks the pending messages. A pending message list that fails validation uses the same rollback as a provider rejection. Invalid metadata or an unusable backup blocks the request instead of exposing raw history. The existing fork test exposed one compatibility case: old accepted records without both default flags need a fresh default prompt. Freehand rebuilds that prompt and retains the checked messages. Pending version 2 records still require both flags.

The offline serializer reproduced the same error for missing, null, numeric, object and array input. `git diff --check` and `pre-commit run --all-files` passed. No live request, session repair or installation ran. The new field check covers only `codemode` and does not compare the string with the original program.

## 7. Step-by-step execution checklist

- [x] Compare both failures with accepted edits. Identify the first malformed calls and check the recovery copies.
- [x] Reproduce the exact error offline and isolate the difference between ordinary and grammar replay.
- [x] Add failing tests for the live edit and saved pending state. Show that the current code accepts both invalid candidates.
- [x] Implement validation and recovery together. Check that neither path sends a malformed call or loses new input.
- [x] Update the prompt and edit rules. Check that valid shortening still works.
- [x] Run the focused tests and hygiene checks. Record the results and remaining limits here.

## 8. Open questions / assumptions

- **Assumption:** Protect Pi's built-in `codemode` first. If other grammar tools need protection, check how Pi exposes their input fields on restore. Do not add a second schema engine.
- **Resolved:** Pi 1.10.0 skips the agent when `input` returns `{ action: "handled" }`. For continuations that skip `input`, call `ctx.abort()` and return only an empty system message. Pi catches hook exceptions and retains the previous messages, so a throw alone risks exposing raw history.
- **Boundary:** This investigation does not authorize installation, editing live sessions, or resuming interrupted work.
