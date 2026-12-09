# Pi Freehand context

The `pi-freehand-context` package has two modes. The standalone package keeps its existing message editor. The `pi-freehand` launcher starts a separate trial editor.

## Standalone package

`extensions/pi-freehand-context/pi-freehand-context.ts` writes the current model context to a JSON file. A model can remove messages or replace their text and tool arguments. The extension records these changes as native Pi `context_edit` entries. It keeps the original session history.

This editor cannot add or reorder messages. It uses normal Pi compaction. Compaction is Pi's process for replacing old conversation messages with a summary.

The meter reports Pi's context estimate, reported usage, cost, elapsed time, applied edits, and file errors. Per-item token estimates use four characters per token.

The standalone file contains `{items:[...]}`. Each item has `id`, `role`, `tokens`, and `text`. Assistant items can also have editable `calls` arguments. Deleting an assistant item removes its tool results. Deleting a tool result alone leaves a `[removed]` result. The editor preserves thinking blocks.

Install only this mode with:

```bash
pi install "$PWD/extensions/pi-freehand-context"
```

Then use `/reload` in normal Pi.

## Trial launcher

`extensions/pi-freehand-context/pi-freehand` starts the trial editor in `trial.ts`. It starts the Pi SDK through `cli.mjs`. The SDK is Pi's public library for creating sessions. The launcher finds the host package through `PI_HOST_DIR`, or through `npm root -g` when that variable is not set.

The launcher loads only the trial editor. Its system prompt is the first set of instructions sent to the model. The model can edit or remove that text in the transcript file.

The launcher copies project context, skills, tool help, extension prompt text, string reminders, and `--system-prompt` text into editable user support messages. A support message holds instructions or context for the model. Pi copies each section once. It does not restore a removed section when its source changes. A section with a new name can still appear once.

These edits do not change source files or tool permissions. Executable tool declarations stay outside the editable file and follow Pi's active tools. Extensions can still enforce tool safety checks.

### Editable transcript

A transcript is the ordered list of messages sent to the model. Both modes use a private file at `<temp dir>/pi-freehand-context/<session id>.json`.

The trial uses full messages, not the standalone `id` and `text` items. The file contains `{"system":"...","items":[...]}`. Set `system` to an empty string to remove the system text. A leading system message remains to carry the active tool declarations.

The editor also accepts `{items:[...]}` or a bare message list. These formats keep the current system text. Message roles are `user`, `assistant`, and `toolResult`, which means the result from a tool call.

The editor accepts inline base64 image data. Base64 is text that encodes binary data. It checks tool calls and results as pairs, and keeps their order consistent. Edits to older messages keep messages from the current turn. The native Pi session history remains unchanged.

The editor stores version 2 state in `freehand-transcript-v1` custom session records. It can load version 1 records. Version 1 did not save system edits, so its recovery uses the new default system text.

The editor restores applied edits and pending recovery state after resume, reload, fork, or branch selection. A branch is one path through the session history. If a fork uses the unchanged default system text, Pi updates its file paths. Pi does not change edited system text.

The editor saves pending file edits during a clean shutdown. On restart or branch selection, saved session state takes priority over the temporary file. File edits made while Pi is closed do not replace saved session state.

If local JSON, system text, or tool pairs are invalid, the editor keeps the accepted transcript and does not retry. If the provider explicitly rejects input, the editor restores the accepted system text and transcript for the next request. It does not retry the request. It does not roll back edits for rate limits, network errors, aborts, length stops, or context exhaustion. Pi's normal transient retries remain separate.

### Compaction and limits

The trial settings wrapper disables automatic compaction before checks and after reload, session replacement, and ordinary settings saves. It ignores attempts to toggle compaction. It does not patch the installed Pi package.

Manual `/compact` still uses native Pi history. It resets the editor to the native summary. That summary can include content that the editor removed earlier. Native export, the native interface, and child processes do not use the edited transcript.

The session meter estimates edited context size separately from the native footer. It does not report an exact token count. The estimate excludes image data. Image token use depends on the provider. The cost includes this session only, not child processes.

The terminal can suggest a normal Pi resume command. Use `pi-freehand -c` or `pi-freehand --session` to resume through the trial launcher. A full restart is required to load new launcher arguments.

Compatibility was checked with installed Pi 1.8.0 and its shipped CLI helpers. Other Pi versions were not checked. Tests blocked network access and used synthetic providers. An isolated launcher check used RPC without a model request. The earlier native interactive startup check also used no live model request. The temporary interactive check used a temporary agent directory and exited cleanly with Ctrl+D.

The local Sol 6.1 check reported `64000` and automatic compaction `false`. Normal Pi with `-ne` reported `500000` and `true`. Shared settings and authentication files stayed unchanged. The model file stayed absent. These context limits come from the existing personal Sol extension, not the portable launcher.

This update does not change normal Pi, personal settings, delegation, or model selection. The trial still excludes `codemode` from its default tools.

## Setup on another machine

1. Install Pi and log in to your model provider.
2. Clone this repository.
3. Go to the repository root.
4. Link the launcher into a folder on your `PATH`:

   ```bash
   mkdir -p ~/.local/bin
   ln -s "$PWD/extensions/pi-freehand-context/pi-freehand" ~/.local/bin/pi-freehand
   ```

5. Copy the example configuration:

   ```bash
   mkdir -p ~/.config/pi-freehand
   cp extensions/pi-freehand-context/config.example.sh ~/.config/pi-freehand/config.sh
   ```

6. Edit `~/.config/pi-freehand/config.sh`. Add your provider extension if Pi does not include your provider. Remove extensions that you do not use.
7. Start the trial with `pi-freehand`.

The launcher reads `~/.config/pi-freehand/config.sh` when that file exists. Set `PI_FREEHAND_CONFIG` to use another file. The script can set the `extensions`, `tools`, and `system_prompt` variables. See `extensions/pi-freehand-context/config.example.sh` for an example.

Pi downloads `npm:` and `git:` extensions at the first start. It stores them in `~/.pi/agent/tmp/extensions/` and checks for updates at each start.

## Validation

Run the three tests with Pi's installed jiti loader. Set `host` to the Pi package directory. The aliases provide Pi's import-only ESM packages, including `pi-ai`, which `docs/local-resources.md` does not alias.

```bash
host="${PI_HOST_DIR:-$(npm root -g)/@earendil-works/pi-coding-agent}"
export JITI_ALIAS="{\"@earendil-works/pi-coding-agent\":\"$host/dist/index.js\",\"@earendil-works/pi-ai\":\"$host/node_modules/@earendil-works/pi-ai/dist/index.js\",\"@earendil-works/pi-tui\":\"$host/node_modules/@earendil-works/pi-tui/dist/index.js\"}"
for test in pi-freehand-context trial cli; do
  node "$host/node_modules/jiti/lib/jiti-cli.mjs" "extensions/pi-freehand-context/$test.test.ts"
done
```
