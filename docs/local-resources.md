# Local Pi resources

This repository stores local Pi extension packages, prompt files, and agents. Install extensions from the repository root.

## Install an extension

Run `pi install` with the package directory:

```bash
pi install "$PWD/extensions/<name>"
```

Reload each open Pi session:

```text
/reload
```

The package manifest declares the extension entry point. Pi settings can load the same package by its local path:

```json
"packages": [
  "~/informatique/ai/skills_and_commands/extensions/<name>"
]
```

Use this repository's path in your settings. Paths can start with `~`. Keep existing package entries and their resource filters.

## Message timestamps

The `pi-message-timestamps` extension keeps timestamps for user messages. Assistant timestamps follow visible rendered content, with a blank line above and below each timestamp. Hidden activity has no timestamp. Old orphan assistant timestamp entries stay in session history, but the extension hides them. The extension does not depend on minimalist settings.

After updating the installed local extension, reload each open Pi session:

```text
/reload
```

## Load prompt files

This setup loads prompts and agents from the local paths in `settings.json`. It no longer uses agent or prompt symlinks.

Pi settings accept prompt file and directory paths. To load the two prompt files that this setup currently enables, add these paths to the existing `prompts` list:

```json
"prompts": [
  "~/informatique/ai/skills_and_commands/commands/sum.md",
  "~/informatique/ai/skills_and_commands/commands/get-feedback.md"
]
```

Do not load the full `commands/` directory to get these files. That directory also contains `/m` and `/pr` fallback templates, which conflict with extension commands. Other templates that are not currently enabled would also load.

## End-of-session cleanup

The optional `commands/end.md` prompt asks agents to identify Docker volumes created by their work and clean up disposable test volumes. It limits removal to verified, unused volumes and requires authorization before data deletion. It does not use broad Docker prune commands; volumes with unclear ownership or safety are left in place and reported.

## Scan for agents

The installed `pi-subagents` extension supports `subagents.agentScanDirs`. Add the repository's agent directory to the existing `subagents` object:

```json
"subagents": {
  "agentScanDirs": [
    "~/informatique/ai/skills_and_commands/agents/pi"
  ]
}
```

Preserve all existing keys in that object. Paths can start with `~` or use an absolute path.

## Subagent selection

The custom definitions in `agents/pi/` specify roles, tools, and context controls, but no model or thinking pins. The parent chooses whether to delegate and which role, model, and thinking level fit each task.

Use `subagent_agents` to inspect available roles and `pi --list-models` to list available model IDs. Pass an exact model ID and an optional thinking suffix for one launch:

```js
subagent({
  agent: "docs-maintainer",
  model: "openai-codex/gpt-6.2-sol:medium",
  task: "Update the assigned documentation from the supplied diff."
})
```

Use an ID available on your machine. A per-run model choice wins over role defaults. If omitted, the custom agent uses `subagents.defaultModel`, or the parent model when no fallback is set. The Freehand setup uses `openai-codex/gpt-6.2-sol` as its fallback. Thinking follows the runtime defaults unless explicitly selected. Bundled agents can supply their own thinking defaults; a launch suffix overrides them.

To adopt this setup, remove only role-specific `model` and `thinking` fields from `subagents.agentOverrides`. Preserve tool, permission, provider, spending, and other restrictions. Project settings and other agent packages can still define defaults. Removing defaults does not enforce an explicit choice on every launch.

Reload open sessions after changing agent files, global instructions, or settings. No custom router or dependency patch is required.

## Run extension tests

Use the host `jiti` loader and aliases for Pi's import-only ESM packages. From the repository root, run:

```bash
host="$(npm root -g)/@earendil-works/pi-coding-agent"
export JITI_ALIAS="{\"@earendil-works/pi-coding-agent\":\"$host/dist/index.js\",\"@earendil-works/pi-tui\":\"$host/node_modules/@earendil-works/pi-tui/dist/index.js\"}"
node "$host/node_modules/jiti/lib/jiti-cli.mjs" extensions/<name>/<name>.test.ts
```

Replace `<name>` with the extension package name. Some packages use a different test command.
