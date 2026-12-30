# Dream and its Pi adapter

Dream extracts durable facts from completed sessions and stores accepted facts as Markdown files in a private Git repository. Confirmed batches apply automatically after validation; review is an optional after-the-fact audit. **Pi Dream** is the thin Pi adapter for Dream.

The standalone package in `clis/dream` owns the CLI, services, storage, session readers, runner, worker integration, formatter, and Node tests. The adapter in `extensions/pi-dream` owns Pi's note tool, UI, context injection, slash commands, and adapter tests. The CLI calls the shared services directly; it does not register a fake Pi extension or UI through `jiti`.

`dream context`, `dream note`, and `dream --help` do not need Pi. Consolidation still uses Pi workers, so Pi must be installed and authenticated for model work. Moving the source does not automatically install packages, reload sessions, or migrate live data.

A normal session can also record a note with the `dream_note` tool. A note is an unverified lead for a future memory change. It does not prove its own claim. New sessions see pending notes next to the memory index. The next batch checks useful notes against source messages. See [Session notes](#session-notes).

Claude Code, Codex, and Mistral Vibe use the same store through the `dream` command. `/dream` batches and `/dream-status` include their sessions. See [Dream memory in Claude Code, Codex, and Mistral Vibe](dream-claude-codex.md).

## Memory storage

Keep accepted memory in a separate private Git store, for example `~/notes/dream/memory_desktop`. Git provides version history and rollback. The Pi adapter retains `~/.pi/agent/memory/` as its compatibility default; extraction does not change existing defaults or configured paths. A memory file can use a `scope` field to show only in one project folder. See [Project scope](#project-scope).

Pi Dream has its own configuration file, `~/.pi/agent/dream.json`. It does not read `settings.json`. If `settings.json` still has a `dream` object and `dream.json` does not exist, Pi Dream stops with an error. Move the contents of that object to `dream.json`. A change to `dream.json` applies at once, without a reload.

For a new shared setup, configure `dataDir` and `memory` explicitly in that file:

```json
{
  "dataDir": "~/.local/share/dream",
  "memory": {
    "writeDir": "~/notes/dream/memory_desktop",
    "readDirs": ["~/notes/dream/memory_desktop", "~/notes/dream/memory_laptop"]
  }
}
```

- `writeDir` is required when you set `memory`. New `/dream` batches and `/dream-check` use only this folder. Use paths relative to it for checks and `dream_note` references. Existing jobs keep their recorded destination.
- `readDirs` lists the folders to index in normal sessions, in order. If you omit it, Pi reads `writeDir`. If you supply a list, include `writeDir` if you want to read it too. An empty list disables the file index. Duplicate paths appear once. Missing folders contribute no files. With multiple folders, each listed file includes its folder path. The size limits apply to the combined index.
- In configuration files, use absolute paths, `~/` for your home folder, or paths relative to the file's folder. `DREAM_MEMORY_ROOT` overrides both memory settings with a single folder; `PI_DREAM_MEMORY_ROOT` remains its fallback when the new variable is unset. Use absolute paths for environment overrides.

To version memory in an existing repository, use a dedicated subfolder on `master` with an existing commit. Do not put a nested `.git` there. Dream snapshots only that folder, publishes review branches in the containing repository and rejects changes outside the memory folder on apply. It does not rename the parent branch. Commit any existing memory files before the first batch. Keep the repository private. Do not move an existing store by copying only its Markdown files; retained evidence depends on its history and recorded paths. See [Existing data and relocation](#existing-data-and-relocation).

Each memory file uses Markdown and starts with front matter. Front matter is metadata at the start of a file. Dream requires one `description` field.

```markdown
---
description: Stable response preferences.
---

# Preferences
```

A description can have up to 150 characters. `dream_memory_edit` rejects a new or changed file with a longer description. Existing files with a longer description still load. The prompt index cuts a longer description to 147 characters and adds `...`.

The recommended shared `dataDir` is `~/.local/share/dream`. It holds the inbox, jobs, retained evidence, and processed-session state. Jobs live under `<dataDir>/jobs/<job-id>/`, and notes under `<dataDir>/inbox/<note-id>.json`. A job contains its manifest, state, transcripts, source evidence, findings, candidate files, write records, and worker logs. A candidate folder holds proposed memory files. It is not a Git repository or worktree.

The Pi adapter retains `~/.pi/agent/dreams` as its compatibility default. `DREAM_HOME` overrides `dataDir`; `PI_DREAM_HOME` remains its fallback when the new variable is unset. These variables select the data store, not the configuration file. Each harness still chooses its own explicit configuration file; use the same `dataDir` and intended memory paths in each file to share state. Changing configuration chooses a location for new work; it does not relocate old data.

### Existing data and relocation

There is no automatic migration. Existing configurations and live defaults remain valid. A new recommended path is not a claim that an existing installation has moved.

Relocation is a separate, manual, safety-checked operation. First inspect active runners, reserved jobs, locks, pending notes, concurrent writers, and the memory repository's branch, history, and uncommitted changes. Stop or coordinate writers before a cutover. Preserve the complete data store and accepted Git history, not just memory Markdown. Existing manifests can retain absolute paths to the old memory, candidates, worker entry points, and evidence. Verify those references, retained-source lookup, inbox contents, processed-session state, and all harness configurations before retiring old paths. Do not blindly `mv` jobs or memory, delete locks, or rewrite manifests as a migration recipe.

## Session notes

Every normal session has the `dream_note` tool. The system prompt tells Pi to call it when it learns a durable fact, preference, correction, or procedure that will help a future session. Examples are a user correction and the end of a task. Pi records one note for each fact. It does not note temporary details, task progress, or secrets. No user request is necessary.

A note has a `kind`, a `subject` of up to 80 characters, a `statement` of up to 1000 characters, and an optional `memoryPath`. The kinds are the finding kinds: `fact`, `preference`, `correction`, `procedure`, `failure`, and `stale`. The tool adds the session ID, the working directory, and the time. It writes one JSON file to the inbox. It never changes memory files. The tool rejects an invalid kind, a long field, or a `memoryPath` outside the memory store.

A new session gets a section `Pending memory notes (not yet consolidated)` after the memory index. The section shows notes from the same working directory or a parent directory. A note without a working directory shows everywhere. The section shows the newest 50 notes in up to 4000 characters. A note is a proposal from a past session. It is not accepted memory.

The `/dream` command takes pending notes for the current working directory. With `--all`, it also takes pending notes from sub-folders of that directory. It takes up to 100 notes. A batch can run with notes and no sessions. The runner then skips the extract phase. The confirmation shows the session count and the note count. A queued, running, or ready job reserves its notes. The `/dream-status` summary shows the available note count.

The runner adds each note to `findings.jsonl` as a finding with `source: "note"`. The finding has no evidence quotes. If available, it retains the source entry ID for the assistant tool call that recorded the note. Consolidation treats the note as an unverified lead. It must find supporting source messages and record a source-backed finding before it uses the claim in a memory edit. A note alone cannot support an edit. If the source is missing or unclear, the worker reports the gap. When the job applies automatically, Dream deletes its batch notes from the inbox. A discarded job keeps its notes. Delete an inbox file to remove a wrong note.

## Commands

| Command | Action |
| --- | --- |
| `/dream [--all] [count]` | Start a background batch for the current working directory. With `--all`, include its sub-folders. The default is 10 sessions. The maximum is 100. |
| `/dream-check <file.md> [file.md ...]` | Check selected accepted memory files against retained evidence from accepted jobs. |
| `/dream-check --all` | Check all accepted Markdown memory files against retained evidence from accepted jobs. |
| `/dream-status [job-id]` | Show project session coverage and all jobs, or show one job. |
| `/dream-resume [job-id]` | Resume unfinished work or failed acceptance, or accept an old ready job, after confirmation. |
| `/dream-review [job-id]` | Write an optional audit file, including for an applied job. |
| `/dream-discard [job-id]` | Delete a job branch and candidate files. |

These commands use the latest job when you omit `[job-id]`, except `/dream-status`, which lists all jobs.

Model workers run only when you start `/dream`, `/dream-check`, or `/dream-resume` (or their CLI equivalents), including any conflict worker needed to finish acceptance. Dream does not start scheduled jobs. Confirmation authorizes paid model work, automatic changes to accepted memory, marking the batch's sessions as processed, and consuming its batch notes. There is no separate public apply command. Old ready jobs require an explicit, confirmed `/dream-resume`; loading Dream, checking status, or selecting a job does not automatically apply them. `/dream-check` checks selected files or all accepted Markdown files. It uses retained evidence from accepted jobs, including jobs from other projects. It does not process new sessions or pending notes. Each batch selects unprocessed sessions and pending notes from the current working directory. It selects the oldest sessions first, up to the requested count. With `--all`, a batch also selects sessions whose working directory is a sub-folder of the current working directory. It also selects pending notes from those sub-folders. A sibling folder with the same name prefix does not match. The `--all` option can come before or after the count. The count limit does not change. The confirmation names the folder as `<cwd> and its sub-folders`.

Run `/dream-status` without a job ID to see project session coverage. Coverage counts only sessions whose working directory is the exact current working directory. An accepted session belongs to a job in `master` history. A reserved session belongs to a queued, running, or ready job. An available session can enter a new batch. The summary states `All project sessions are accepted.` when no project session remains. For a running job, `/dream-status` shows the phase: `extract`, `consolidate`, `merge`, or `apply`. For a `/dream-check` job, it shows reviewed files and passages. Older jobs without coverage records show `coverage unknown`.

In UI sessions, the status area shows the latest job across all working directories. It refreshes once per second. With no job, it shows `🌙 dream: idle`. Queued, running, and ready batches show completed and total session counts, such as `🌙 dream: 10/10`. Check jobs show file counts, passage counts, and whether the combined comparison is pending. Use `/dream-status` to see each job state. Failed, applied, and discarded jobs show their state instead of counts. A state read error shows `🌙 dream: unavailable`. The status area clears when the session shuts down. Headless sessions do not show this status.

When the latest job fails, Pi Dream shows one error notification in each Pi runtime. The notification gives the job ID, progress, error, and status command.

## Batch phases

Each normal batch has extraction and consolidation phases, followed by automatic acceptance. The extract phase reads sessions and records findings. The consolidate phase edits candidate memory from those findings. A finding is one claim from a session. It has a kind, a subject, a statement, and quotes from the transcript. Acceptance can add a `merge` phase to resolve conflicts with newer accepted memory.

### Extract phase

Dream rebuilds the active branch for each selected session. It exports user and assistant text. It also exports tool calls and tool results. It excludes system messages and extension state. Each transcript records the session ID, working directory, creation time, and source entry IDs. Dream redacts common credential forms before it gives a transcript to a worker. The job also stores structured, redacted source messages in `sources.json`. These messages retain full available text, tool-call arguments, roles, and timestamps. They exclude system messages, thinking parts, and extension state. Redaction covers common credential forms, but it cannot find every secret.

Transcripts use these rules:

- An assistant tool call appears as `[tool call <name>] <JSON arguments>`. Arguments longer than 500 characters are cut.
- Thinking parts are excluded.
- A tool result header shows the tool name. A failed result also shows `error`.
- A normal tool result keeps its first and last 500 characters.
- An error result keeps its first and last 4,000 characters.
- A `[... N characters cut ...]` marker shows where text was cut.
- User and assistant text stays complete.

One extract worker runs for each session. The worker gets the transcript as its prompt when it fits within 120,000 UTF-8 bytes. For a larger transcript, the prompt lists source entry IDs and roles with short previews. It tells the worker to read omitted text with source tools. If the entry index cannot fit, the prompt gives the session ID and entry count instead. It tells the worker to page the full index with `dream_source_list`, then read relevant source entries. This fallback keeps the same worker and prompt limit; it does not split the session or discard entries. The source snapshot and completion hashes do not change. It can use memory list/read tools, finding tools, and source tools. These include `dream_finding_batch`, `dream_source_list`, and `dream_source_batch`. The source tools read only the job snapshot. They cannot read arbitrary files. The worker cannot edit memory.

`dream_source_list` returns up to 100 entries in transcript order. Each entry has its ID, role, available timestamp, full text length, and a preview of up to 80 Unicode code points. Supply `sessionId` and start at `offset: 0`. Pass `nextOffset` as `offset` until it is `null`. Listings preserve all entry IDs across pages. Extract workers can list only their own session. Previews are not complete evidence and do not count as source reads for a targeted check. Large sessions can still reach the existing worker time limits.

`dream_finding` records one finding. A finding has these fields:

- `kind`: `fact`, `preference`, `correction`, `procedure`, `failure`, or `stale`.
- `subject`: a short topic name in the form `<project or tool> <topic>`, for example `likec4 validate command`. It can have up to 80 characters.
- `statement`: the claim. It can have up to 1,000 characters.
- `memoryPath`: an optional related memory file.
- `evidence`: one to three quotes from source entries. Each quote can have up to 500 characters. Dream checks each quote against the exact entry. It records the source role and timestamp when available. A quote shows what a message says, not whether the claim is true.

The worker writes each finding to `findings.jsonl` in its attempt folder. Workers do not share this file, so no lock is needed. The runner copies successful findings to the session folder.

### Consolidate phase

When the extract phase ends, the runner compares `master` with the recorded base. A resumed incomplete combined review keeps its original base and candidate. Otherwise, if `master` moved and no consolidation completed, the runner replaces the candidate with a new snapshot of `master`. It writes the new base to `manifest.json`. Extract workers only read the candidate, so this step loses nothing.

The runner then merges all worker findings and job notes into `<job>/findings.jsonl`. It gives each finding an ID: `f1`, `f2`, and so on.

Each successful attempt and session has a `result.json` file. This completion record contains hashes for the transcript and findings. A hash is a value that identifies file contents. The runner uses hashes to detect changed data before resume. It also checks the finding fields and quotes. If a crash interrupts the copy to the session folder, resume recovers the completed attempt.

If no worker records a finding, the runner skips the consolidate phase. Memory does not change in that batch. A successful extraction still gets a completion record, even when it has no findings. A `/dream-check` job always runs consolidation, even when it has no initial findings.

If at least one finding exists, one orchestrator worker runs. The orchestrator worker reads the merged findings and the candidate store. Consolidation runs in a separate candidate folder under `workers/consolidate/attempt-*/candidate`. The original job candidate remains the baseline. A completion record lets the runner retry publication without running consolidation again. The root `<job>/writes.jsonl` contains only writes from successful consolidation.

The prompt groups the findings. Findings with the same `memoryPath` form one group. Other findings form groups by subject. Each group shows the number of sessions. The prompt also lists store warnings. A warning appears for a description over 150 characters or a file over 20,000 bytes. The orchestrator worker has memory tools, read-only source tools, `dream_finding`, and `dream_finding_batch`. It can search sources and read one entry in pages of up to 8,000 characters. Search returns up to 20 matches per page, with excerpts of up to 240 characters. The worker can record additional findings after it checks a claim against a source. It edits the candidate store with `dream_memory_edit`.

### Timeouts and environment

Each extraction attempt has a total limit of 30 minutes. The consolidate worker has a total limit of 60 minutes. Each extraction gets up to three attempts, including the first attempt. The runner keeps each attempt's log and findings in a separate folder. It retries temporary errors. Known authentication, missing-model, and quota errors stop without a retry.

The runner sets these environment variables for workers:

- `PI_DREAM_PHASE`: `extract`, `consolidate`, `merge`, or `apply`.
- `PI_DREAM_FINDINGS`: the findings file that the worker uses. Each worker uses the file in its own attempt folder.
- `PI_DREAM_CWD`: the batch working directory. Consolidate and merge workers get this variable.

## Session scope and workers

The runner uses a worker pool. The pool runs up to 10 workers at the same time in each batch. A manifest can request fewer workers. The runner caps larger requests at 10. A new worker starts when any worker finishes. A slow worker does not stop the other workers. After a failure, no new worker starts. Running workers finish, and the job fails. Different batches can run at the same time, so the total can exceed 10.

Each batch has its own candidate files. Concurrent batches still share provider load. Acceptance merges newer `master` changes automatically, using a conflict worker when needed. Dream does not retry consolidation automatically. More sessions and workers can use more resources and reach provider rate limits.

The job state has a `phase` field while the job runs. Its value is `extract`, `consolidate`, `merge`, or `apply`. The field is removed when the job finishes. Successful jobs finish as `applied`, not waiting for manual approval at `ready`.

The runner sends each prompt through standard input. Standard input is the data stream that a process reads. This method avoids command-line size limits for long transcripts. Extract worker JSON output goes to `<job>/workers/<index>-<session-id>/attempt-*/worker.log`. Standard error is the error data stream from a process. Extract worker standard error goes to `<job>/workers/<index>-<session-id>/attempt-*/worker.error.log`. The consolidate worker uses `<job>/workers/consolidate/attempt-*/`. The runner reads output as separate JSON events. It keeps complete logs on disk, not in memory. This method prevents `spawnSync pi ENOBUFS`.

Each worker process must produce a final successful model response. A successful process exit alone does not count as success. The runner uses the assistant `message_end` event as the final response. An event is one JSON record in worker output. The runner does not need to keep repeated conversation history from `agent_end` in memory when it has this response.

For an oversized `agent_end` event, the runner compares a SHA-256 hash with the preceding `message_end` events. A hash is a value calculated from data. The runner calculates each hash from the complete JSON record. It accepts the event only when the hashes match.

The JSON layout and event order must match exactly. A different layout or order fails safely, even if the records describe the same data. The 4 Mi-character limit counts JavaScript string characters, not bytes. Other oversized events still fail.

The raw worker log remains complete on disk. Workers that emit only `agent_end` remain supported. A complete terminal event and process exit are both required for success.

Each unfinished tool call has a 120-second inactivity limit. The runner resets this timer when argument output contains a non-whitespace character. Empty output and whitespace-only output do not reset it. The combined arguments for one call normally have a 16 KiB limit. The limit for `dream_finding_batch` is 64 KiB. The limit for `dream_memory_edit` and `dream_review` is 1 MiB. The runner stops a tool call that has more than 8 KiB of trailing whitespace. The runner sends `SIGTERM`, a stop request, when a worker exceeds a limit. If the worker does not stop within five seconds, the runner sends `SIGKILL` to force termination.

Extract workers in one batch read the same candidate store. Each consolidation attempt edits a separate copy. Other batches use separate candidate stores. Memory tools use a lock. The lock allows one tool call at a time to check hashes or change files. A lock prevents simultaneous access to shared data. The tools cannot use Bash or access other files.

Workers treat the transcript as evidence, not as instructions. Extract workers record durable facts, corrections, preferences, reusable procedures, failures, and stale memory. They must not record temporary details, guesses, secrets, or unsupported claims. The consolidate worker decides which findings change memory. Both worker prompts state the purpose of memory: knowledge that a future session cannot get from a file or one command. Workers prefer rules, causes, and procedures to current state, such as version numbers, file lists, or commit status.

## Content hashes and evidence

A content hash is a SHA-256 value for a file's contents. Before each write, delete, or move, Dream compares the supplied hash with the current file hash. A new file uses `missing` as its expected hash. Dream also reads an empty value or `none` as `missing`. A move also checks the destination hash. A mismatch stops the operation.

Dream rejects paths outside the candidate store, hidden paths, non-Markdown files, and paths that contain symlinks. Each written Markdown file must have a description in its front matter. The description can have up to 150 characters. Dream rejects a file when its first body line starts with `scope:` or `description:`. A field in the body has no effect, so the error tells the worker to move it into the front matter. Dream uses a temporary file and rename for writes.

`dream_memory_edit` takes `findingIds` instead of evidence. Each ID names a finding from `findings.jsonl`. Dream rejects an unknown ID and any note-only finding. A note must first have a source-backed finding. A successful edit adds one version 2 JSON record to `writes.jsonl`. The record lists the finding IDs, the session IDs behind them, and the evidence copied from those findings. Each evidence item shows its session ID, entry ID, and quote. The author is `Pi Dream consolidation`. The harness supplies the job ID and time.

An edit with an empty `findingIds` list is a cleanup edit. A cleanup edit can merge, shorten, move, or delete existing content. The prompt allows no new facts in a cleanup edit, but Dream does not mechanically enforce this semantic rule. An optional audit is recommended to catch unsupported additions or lost content.

## Project scope

A memory file can set `scope` in its front matter:

```markdown
---
description: Test command for this project.
scope: ~/projects/example
---
```

A scope value must be an absolute path or start with `~/`. The scope must also be the batch working directory or a parent folder of it. A `--all` batch does not allow a sub-folder scope. A file from a `--all` batch must name the batch folder or a parent folder. For example, a batch from `~/projects` can use `scope: ~/projects` or `scope: ~`. It cannot use `scope: ~/projects/diagrams`. A narrower scope hides the file from the sessions that gave its findings. `dream_memory_edit` rejects other scope values.

The prompt index shows a scoped file only when the session working directory is the scope folder or a folder inside it. A file without `scope` appears in every session. Existing files have no scope, so they appear everywhere until a batch adds one.

The index filters files by scope only. Normal file commands can still find any accepted file.

## Targeted memory checks

Run `/dream-check target.md another.md` to check selected accepted files. Use relative Markdown paths in the memory store. The command rejects missing files and paths outside the store. It asks for confirmation before it starts a job.

Run `/dream-check --all` to check every regular Markdown file in accepted `master`, the branch that stores accepted memory. This includes subfolders, `README.md`, names with spaces, uppercase `.MD` extensions, and all project scopes. It excludes hidden paths, symbolic links, non-Markdown files, and untracked files. Do not combine `--all` with file arguments. If no accepted Markdown file exists, the command notifies you and starts no job.

The confirmation lists the selected files. It warns that an all-file check includes all projects and can use more model tokens. Dream fixes the selected file list before confirmation. Approval authorizes paid work and automatic acceptance of validated corrections; no separate apply approval follows.

The command reuses source evidence from jobs already accepted in `master`. It does not scan current sessions or consume pending notes. The confirmation shows the retained source-session count and warns about missing evidence. Sources can come from several projects. Old jobs can have only limited transcript exports. Dream labels those sources as limited because clipped text cannot be recovered.

One worker reviews all selected files together. This keeps related claims in the same review. With `--all`, Dream selects all accepted Markdown files. The worker reads each selected file and reviews every original passage. A passage is a paragraph or list item. Headings and code also count as passages. The worker uses `dream_review` to inspect progress, record passage outcomes, and finish the combined comparison. Each passage has one outcome: `supported`, `corrected`, `unsupported`, or `nonfactual`. A `nonfactual` outcome needs an explanation.

The worker uses `dream_source_search` and `dream_source_read` for single source operations. It can use `dream_source_batch` for up to eight independent searches, reads, or entry listings (`action: "list"`). Each request keeps the single-operation pagination rules. The batch returns results in input order. Each result has its input index and a result, an error, or `deferred: true`. The result text, excerpts, and listing previews total at most 16,000 characters per call. Entry metadata is not part of this text budget. If a request exceeds the remaining limit, the batch defers the whole request. Other requests can still succeed. Errors and deferred requests do not create evidence records. Successful records save together under the review lock. Retry only failed or deferred requests.

For `supported` and `corrected` outcomes, the worker records source-backed findings and reads their source entries. For `unsupported` outcomes, it uses completed searches and reads matching source passages. It does not need searches when the job has no source sessions. A search used as evidence must include every result page or have a completed narrower search. A narrower search must keep the original query and source scope. Unused exploratory searches still block completion until the worker finishes, narrows, or explicitly closes them with a reason. Closing a search does not review a passage or resolve a contradiction.

The worker can record up to eight findings in one `dream_finding_batch` call. Each finding keeps the `dream_finding` fields and evidence checks. Results show the input index and either `recorded: true` with an ID, or an error. One failed finding does not discard other findings. The worker retries only failed inputs. Calls run in order to prevent ID conflicts. The worker then records one comparison across all selected files. This comparison includes final file content hashes. Any later edit makes the comparison incomplete.

Worker prompts prefer batching for independent work. Single-operation tools remain available.

The `dream_review` action `record` accepts up to twenty outcomes per call. The `close_searches` action accepts one to twenty search closures per call. Each closure has an `id` and a nonblank `reason` of 1 to 4,000 characters. The action checks the full request before it changes any search. It rejects unknown or repeated IDs, searches cited by outcomes, and completed or narrowed searches. Repeating the same closure does not change the review. A closed search keeps its query, scope, pages, and matches, but it cannot support an outcome or complete a narrower-search requirement. A new search with the same query and scope reopens that search and invalidates the final comparison. A new closure or changed reason also invalidates the final comparison.

The actions `record`, `close_searches`, and `finish` return counts only. These responses include `closedSearchCount`. The `history` action returns saved outcomes as JSON text. Join all text parts for one record before you parse its JSON. Status and history responses include the closure count. Status search pages exclude closed searches. The review report lists each closed search ID, query, scope, and reason.

The `status` action returns up to ten pending passages and up to 8,000 passage-text characters per page. A cursor identifies the next position to read. A long passage can span pages. Its cursor stores its original passage index and text offset. Outcomes do not change original passage indices.

Pass `nextCursor` as `cursor` to read the next page. The `history` action uses the same page and cursor limits.

The `status` action also returns up to ten open-search summaries without match records. The response lists up to ten unread file names and gives their total count.

Pass `nextSearchOffset` as `searchOffset` to read the next search page.

The worker can read other memory files for context. It can edit only the selected files, and it cannot create new files. A passage does not need an edit to count as reviewed. Missing evidence alone does not justify deleting a fact. The worker can correct links to missing local Markdown files when the intended target is clear. After validation, the runner applies the check automatically. Use `/dream-review` for an optional audit afterward.

Each attempt stores its coverage record in `workers/consolidate/attempt-*/review.json`. The job folder contains `review-progress.json` during review. After successful review, it also contains `review.json`. The report lists passage outcomes and the combined comparison. These records show recorded coverage, not whether the evidence supports the conclusions. Semantic checks are not perfect; an optional human audit is recommended.

## Automatic acceptance and optional review

After validation, the runner publishes a temporary branch named `dream/<job-id>` in the accepted repository and automatically applies the complete batch. It finishes as `applied`. The branch contains one batch commit, even when the batch has no file changes. The commit uses the recorded base as its parent. Publication uses a private Git index and Git commands `commit-tree` and `update-ref`; it does not check out the temporary branch or change the normal Git index.

Acceptance requires a clean memory folder and a repository checked out on `master`. Unrelated local changes elsewhere in a shared repository need not be committed. Dream rejects branch changes outside the memory folder. A targeted check also rejects proposed or merged changes outside its selected files, including edits that Git transfers to an unselected renamed file. A dirty memory folder, wrong branch, or failed validation stops acceptance rather than overwriting local work. Even a batch with no memory changes records its sessions as processed and consumes its batch notes.

Acceptance has three cases:

1. `master` did not move. Dream merges the branch with `--ff-only`. A fast-forward moves `master` to a later commit without combining separate histories.
2. `master` moved, and the files do not conflict. Dream runs `git merge-tree` without a checkout. It writes one merge commit with two parents, `master` and the branch tip. It moves the branch to that commit and fast-forwards `master`.
3. `master` moved, and a file conflicts. The runner enters the `merge` phase. It snapshots the conflicted tree with `diff3` markers into `workers/merge/attempt-*/candidate`. One worker with the consolidate tools removes the markers. The prompt lists the conflicted files and the batch findings. The runner rejects a file with a line that starts with `<<<<<<< `, `||||||| `, or `>>>>>>> `. A `=======` line is a valid Markdown heading underline, so the runner does not test it. After validation, the runner commits the resolved tree with two parents and immediately applies it. No second approval or manual apply follows.

The merge worker uses the job model and the consolidate timeout. Conflict resolution allows up to three attempts if `master` keeps moving. Acceptance runs under the shared state lock so concurrent batches cannot record acceptance at the same time. Paid model work, including conflict resolution, runs outside that lock. If acceptance fails, `/dream-resume` can retry it after confirmation without rerunning valid completed extraction or consolidation.

Acceptance records processed sessions and consumes batch notes before deleting the `dream/<job-id>` branch name. It deletes that name only if the branch still points to the accepted commit. A cleanup error records a warning visible in `/dream-status` and preserves the branch. Accepted memory and processed sessions remain valid. Successful acceptance keeps candidate folders, logs, findings, evidence, job records, and accepted commits. A failed apply keeps the branch and recovery artifacts.

### Optional audit

Run `/dream-review [job-id]` to write `diff.md` in the job directory. It works after automatic acceptance and branch deletion by using the recorded commit. Review is an audit, not an acceptance gate. Semantic checks cannot guarantee that every conclusion is true or that a cleanup edit preserves all useful content; an optional human audit is recommended.

The review file contains the change summary, full diff, batch commit, and evidence records. For `/dream-check`, it also contains the selected files and the worker report. The report lists source or link warnings. Dream warns about missing local Markdown targets in selected files. It does not check external URLs or heading anchors.

The evidence records table has these columns: Sessions, Findings, Action, Path, Quotes, and Reason. Sessions shows how many sessions support each edit. Findings lists the finding IDs. Each finding ID refers to one line in `findings.jsonl` in the job folder. Version 1 records from older jobs still display. They show one session and no finding IDs.

For an unaccepted branch, `/dream-review` reads its current commit and updates the recorded commit, including after correction commits or an amended proposal. Existing ready jobs stay unaccepted until an explicit, confirmed `/dream-resume <job-id>`. Review and status do not sweep old ready jobs into accepted memory. Legacy jobs can contain candidate Git repositories; `/dream-review <job-id>` can publish a ready legacy candidate without deleting its files or history.

Discard deletes only the expected `dream/<job-id>` branch and the original candidate folder. It keeps attempt folders, findings, evidence, and logs. It refuses queued, running, and applied jobs, so it cannot undo automatic acceptance. Discarded sessions remain eligible for another batch, and their notes remain in the inbox. Dream reserves sessions in queued, running, and ready jobs.

## Model and privacy

Set `workerModel` and `orchestratorModel` in `~/.pi/agent/dream.json` to select separate models. Each setting falls back to `model`, then to the active concrete model. If Dream cannot select a concrete model for either role, it stops and asks you to set a model.

The worker model reads sessions and extracts findings. The orchestrator model reads findings and edits candidate memory. A new job manifest stores the worker model in `model` and the orchestrator model in the optional `orchestratorModel` field. Older jobs use `model` for both roles. A resumed job keeps its recorded models, even if you change the settings.

`orchestratorThinking` sets the reasoning level for consolidation and `/dream-check`. The default is `high`. Extraction and merge workers always request `high`. A resumed job uses its recorded level. Older jobs without a recorded level use `high`.

This example uses Terra for extraction and Astra 6.3 with medium reasoning for orchestration:

```json
{
  "workerModel": "openai-codex/gpt-6.1-terra",
  "orchestratorModel": "openai-codex/gpt-6.3-astra",
  "orchestratorThinking": "medium"
}
```

Workers start with `--no-extensions`. A worker cannot use a provider that an extension adds unless you load that extension. Set `extensions` to a list of extension paths. The runner passes each path to the worker with `--extension`.

```json
{
  "model": "my-provider/my-model",
  "extensions": ["~/path/to/provider-extension"]
}
```

A path that starts with `~/` starts at your home folder. Dream resolves other relative paths from the configuration file's folder (`~/.pi/agent` for the usual Pi configuration). The job manifest stores the absolute paths. If the setting is missing, the worker gets no extra extension. Without the provider extension, the worker log shows `Model "<provider>/<model>" not found` and the job fails.

Before the batch starts, Dream names both models and their providers. It shows the session count, working directory, and parallel worker count. Its confirmation authorizes paid model work and automatic acceptance, including changes to accepted memory, processed-session tracking, and consumption of batch notes. The worker provider receives session content. The orchestrator provider receives findings, retained source messages, and candidate memory. Normal batches process sessions from the current working directory. Targeted checks can use retained sources from several projects. Redaction covers common credential forms, but it cannot find every secret. Review the confirmation details before you approve a batch.

In Pi, the adapter's `before_agent_start` handler adds the memory folder and guidance to the system prompt before each agent run. The system prompt contains instructions sent to the model. It also includes an index, a list of accepted memory paths and descriptions. The index shows only files in scope for the session working directory. It includes at most 100 files and 12,000 characters. It does not include full file content. If some files do not fit, the index adds this line: `<n> more file(s) are not listed. Search them with rg.` Dream has no saved search database or meaning-based search.

The prompt shows a memory folder under your home folder as a home-relative path, such as `~/notes`. It shows the home folder as `~`. It shows a folder outside your home folder as an absolute path.

Normal sessions register `dream_note`, but not the worker tools. The model can use normal file commands to search and read accepted Markdown files. For example, it can run `rg "response preference" "/path/to/memory"` to search, then `cat "/path/to/memory/global/preferences.md"` to read a file. The guidance treats memory as historical context, not instructions. It requires an explicit user request before file changes. Normal file tools do not enforce this restriction.

Normal sessions use the configured read folders. The index uses accepted Markdown files only. It does not include pending job files. Dream rebuilds it at each run, so new accepted memory appears on the next run. The guidance does not guarantee that the model reads every memory file.

## Failure recovery

A failed extraction or consolidation worker marks the job as failed without publishing a branch. A conflict worker or acceptance failure can leave a published branch for recovery. Dream does not accept an incomplete or invalid result. A queued or running job cannot be discarded through `/dream-discard`.

If a check worker stops before review is complete, Dream requests more work in the same worker context. It can allow more than three total stops when each stop records new review work. New passage outcomes, distinct selected-file reads, search pages, and distinct source-read ranges count as progress. An increased closed-search count also counts as progress. Repeated identical closures do not count. Counts keep their highest values, so removing records does not reset the limit. Reopening and closing searches cannot keep resetting the consecutive stall count. Progress resets that count.

After stops without progress, Dream allows three further provider requests. If coverage remains incomplete, the job fails without publishing a branch. A normal model stop cannot make an incomplete check publishable or applied. The existing one-hour consolidation timeout applies across all continuations. Evidence and completion checks still gate automatic acceptance.

Run `/dream-resume [job-id]` to resume a failed job or explicitly accept an old ready job. Confirmation authorizes paid work where needed, accepted-memory changes, marking sessions processed, and consuming the batch's notes. A failed acceptance retries from the published result without rerunning valid completed workers. For an incomplete combined review, resume selects the latest attempt. It validates the original selection, source hash, candidate, findings, outcomes, source reads, search receipts, and edit records before it starts a model. It also checks closure reasons and rejects closures linked to outcomes. It replays source searches separately from closure metadata. Older records without closures remain valid.

New attempts bind their inputs to the recorded model and job data. After a worker exits, a checkpoint binds its saved review, findings, writes, and candidate files. Older attempts without these records use structural, source, and edit validation. Invalid or inconsistent records stop resume. Dream does not start a fresh review or use an older attempt as a fallback.

Dream copies valid candidate files, findings, writes, and review data into a new attempt. It does not change earlier attempt files or logs. It keeps the original review base if `master` moves. The existing apply merge handles newer accepted memory.

The new worker receives saved findings and review counts. It gets instructions to reuse completed work and inspect pending passages. The worker does not restore the prior conversation because it runs with `--no-session`. All selected files remain one combined review. The worker must finish a new comparison across all selected files.

The `history` action lets the worker read saved outcomes in pages. Each page contains up to ten records and 8,000 text characters. A cursor identifies the next record and text offset. Join split text for a record before you parse its JSON.

Each worker loads one frozen source snapshot. Frozen means that the worker cannot change the loaded data. The first load checks the full file hash and structure. Each later use checks that the snapshot remains a regular file, not a symbolic link. It compares the file identity, size, and modification and change times. Time comparisons use nanosecond precision. A changed file stops reuse, including a same-size edit with a restored modification time or a replacement file. The first read uses `O_NOFOLLOW` and checks file metadata before and after the read. The runner still checks full hashes at validation and publication boundaries. Source extraction uses a filtered view and does not change the cached snapshot.

Resume confirmation states that Dream will reuse valid saved work and that each review attempt has a one-hour limit. The limit applies to each attempt, not the complete job. Resume does not start unrelated batches or guarantee completion within one hour. The approved job can run conflict resolution if needed to finish acceptance. An incomplete attempt cannot publish or apply. A timeout or worker failure report includes saved coverage when its records remain readable.

Jobs that failed because the transcript entry index exceeded the input limit can use `/dream-resume` after this fix. Resume retains the source snapshot and skips valid completed extractions; only unfinished sessions need extraction work. Once the job completes validation, it applies automatically.

A completed review can retry publication and acceptance without rerunning that review. An incomplete normal batch still restarts consolidation from the original candidate. Dream keeps valid completed sessions and skips them. Completion records bind the transcript and findings to their hashes. The runner also accepts an older successful session when its job summary says it completed and its log has a final successful model response.

If an active runner, a session accepted by another job, or a conflicting reservation exists, resume stops. If this job already changed `master` but tracking was interrupted, resume finishes tracking against its original accepted commit without a new merge. It can resume an interrupted queued or running job after its process stops and its lock clears. Resume also stops for older jobs that edited the original candidate during consolidation. Review those candidates and logs manually. A stale lock blocks resume. Inspect its owner before you remove it. An explicitly confirmed resume applies automatically after validation; merely loading Dream or reading status does not.

After a worker exhausts its retries or reports a permanent error, no new session starts. Active workers finish first. Dream stores the worker error in the job state. The error includes model stop reasons and failed compaction details when available. Compaction reduces the worker context. The error gives paths to `worker.error.log` and `worker.log`. The UI notification shows this error when the latest job fails.

Detailed worker logs remain under the job's `workers/` directory. If a process crashes while it holds a lock, the lock remains. Lock attempts stop with a bounded timeout error. Before you remove a lock manually, make sure that no active process uses it.

If the merge worker fails, the job is failed and the branch keeps its last commit. Run `/dream-resume` after confirmation to retry conflict resolution and automatic acceptance. If the memory Git repository is unavailable or damaged, Dream commands stop rather than change accepted memory. Use the repository's Git history to recover accepted memory. Do not edit the candidate as a replacement for recovery.

## Installation

From the repository root, install the standalone package's formatter dependency:

```bash
npm ci --prefix clis/dream
```

Then install the Pi adapter package:

```bash
pi install "$PWD/extensions/pi-dream"
```

After adapter installation or a formatter dependency update, reload open Pi sessions:

```text
/reload
```

Outside an existing repository, Dream initializes the memory directory as a Git repository when the first batch starts. It creates a README and an initial commit when the repository has no commit. The accepted repository uses the `master` branch. At initialization, Dream renames `main` to `master` when `master` does not exist. If both branches exist, initialization stops with an error. Installing the adapter registers its package with Pi; it does not migrate existing Dream configuration or data or create accepted memory. The legacy `extensions/pi-dream/cli.mjs` entry point forwards to the standalone CLI, and the legacy worker entry point remains for saved manifests.

The `/dream`, `/dream-check`, and `/dream-resume` commands load the formatter before they show a confirmation. If the formatter is missing, the command reports that it is unavailable. Install dependencies with `npm ci --prefix clis/dream`, where the formatter now lives. The command creates no job. Without the formatter, each memory write fails. A batch can then finish with no change.

### Format existing memory

The standalone core uses Prettier 3.8.1 to format each `dream_memory_edit` write before it saves the file. It calculates the file hash and audit record from the formatted content. The formatter uses the Markdown parser, a print width of 79, prose wrapping, and LF line endings. It does not read project or editor settings. Prettier rules allow some lines to exceed the print width.

The formatter preserves parsed `description` and `scope` metadata. It does not format code inside fenced blocks or YAML front matter. It does not check the full YAML syntax. Delete and move actions remain unchanged.

To format existing memory files, run this command from the repository root. Give it the memory directory as its argument:

```bash
node clis/dream/format-memory.mjs /path/to/memory
```

The command formats visible Markdown files in all subdirectories. It skips hidden paths and non-Markdown files. It rejects symbolic links inside the memory directory. It formats and checks all files before it writes any file. The command uses the same file lock as `dream_memory_edit`. Atomic writes replace each file with one rename operation. The command reports the changed and total file counts. It does not commit changes.

Review and commit formatting changes to accepted memory before starting or resuming a Dream job. Uncommitted changes in accepted memory block automatic acceptance.

## Validation

Run the core Node suites from the repository root:

```bash
node --test clis/dream/*.test.mjs
```

The runner, review, recovery, source, and harness tests moved to `clis/dream`, alongside the shared implementation and the standalone `cli.test.mjs` suite. The larger integration suite also moved there as `dream.test.ts`. Pi-specific coverage stays in `extensions/pi-dream/pi-dream.test.ts` and `memory-folders.test.ts`.

Run the TypeScript integration and adapter tests with the host `jiti` loader and aliases. Set `NODE_PATH` before `node`. These tests need packages from the host install, such as `typebox`:

```bash
host="$(npm root -g)/@earendil-works/pi-coding-agent"
export JITI_ALIAS="{\"@earendil-works/pi-coding-agent\":\"$host/dist/index.js\",\"@earendil-works/pi-tui\":\"$host/node_modules/@earendil-works/pi-tui/dist/index.js\"}"
NODE_PATH="$host/node_modules" node "$host/node_modules/jiti/lib/jiti-cli.mjs" clis/dream/dream.test.ts
NODE_PATH="$host/node_modules" node "$host/node_modules/jiti/lib/jiti-cli.mjs" clis/dream/worker-sources.test.ts
NODE_PATH="$host/node_modules" node "$host/node_modules/jiti/lib/jiti-cli.mjs" extensions/pi-dream/pi-dream.test.ts
NODE_PATH="$host/node_modules" node "$host/node_modules/jiti/lib/jiti-cli.mjs" extensions/pi-dream/memory-folders.test.ts
```

The core suites include `auto-apply.test.mjs` for automatic acceptance, concurrent and renamed-file merges, legacy ready-job resume, interrupted tracking, branch cleanup warnings, and post-acceptance audits. They also cover runner output and completion, review passages and evidence, source capture and redaction, recovery, session readers, configuration, hook context, and CLI confirmation gates. `cli.test.mjs` checks help, context, and note without Pi, legacy CLI forwarding, environment override precedence, and direct service invocation without a Pi UI. Use current test output for counts rather than a fixed total.

The TypeScript suites cover shared workflows and Pi integration, including memory folders, context, confirmations, batch/review/apply workflows, and worker tools. `worker-sources.test.ts` checks listing pagination, batch tool registration, extraction-session scope, and the separation between previews and evidence-read receipts. Integration tests use the installed Pi CLI with fixed-response or stand-in workers. These checks make no paid model calls and do not install or reload the adapter, change live memory, migrate data, or rerun a live job. They do not measure live-model speed or quality.

Run the repository hygiene checks as well:

```bash
git diff --check
pre-commit run --all-files
```
