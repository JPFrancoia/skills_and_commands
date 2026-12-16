# Pi Freehand setup

This page sets up Pi with the freehand approach on a new machine. An agent can follow it step by step. The freehand approach gives the model a short system prompt, few tools, and a context file that the model edits itself.

See [Pi Freehand](pi-freehand.md) for what the extension does. See [Efficient Pi setup](pi-efficient-setup.md) for the reasons behind each setting.

## Result

After this setup, Pi has these properties:

- The system prompt comes from `extensions/pi-freehand/SYSTEM.md` in this repository.
- The model sees only the tools in the [tool list](#tools).
- The model edits its own context. Automatic compaction does not run.
- The global `AGENTS.md` holds only short personal rules.
- In ordinary mode, no extension adds a temporary reminder to the end of each request.

## Requirements

- Pi is installed, and `pi` works.
- You are logged in to a model provider.
- This repository is cloned. In this page, `<repo>` is its absolute path.
- Python 3 is installed. The steps use it to edit JSON files.

## 1. Back up the current files

```bash
cd ~/.pi/agent
for f in settings.json AGENTS.md; do [ -f "$f" ] && cp "$f" "$f.before-freehand"; done
```

## 2. Write the packages

A package is a Pi extension, skill set, or both. Set `packages` in `~/.pi/agent/settings.json` to this list. Replace `<repo>` with the repository path.

```json
"packages": [
  "https://github.com/davebcn87/pi-autoresearch",
  "npm:pi-wakatime",
  "npm:pi-tool-display",
  "npm:pi-web-access",
  "npm:@juicesharp/rpiv-ask-user-question",
  "git:github.com/nicobailon/pi-subagents",
  "<repo>/extensions/pi-freehand",
  "<repo>/extensions/pi-persistent",
  "<repo>/extensions/pi-dream",
  "<repo>/extensions/pi-work-summary",
  "<repo>/extensions/pi-session-auto-rename",
  "<repo>/extensions/pi-sidebar",
  "<repo>/extensions/pi-voice",
  "<repo>/extensions/pi-btw",
  "<repo>/extensions/pi-git-popup",
  "<repo>/extensions/pi-open",
  "<repo>/extensions/pi-mcp-status",
  "<repo>/extensions/pi-quotas-usage-status",
  "<repo>/extensions/pi-bash-command-picker",
  "<repo>/extensions/pi-background-commit",
  "<repo>/extensions/pi-background-pr",
  "<repo>/extensions/pi-jev-router"
]
```

[Pi Persistent](pi-persistent.md) is optional and off by default. On `openai-codex/gpt-6.3-astra`, `/persistent` enables a rolling budget, or `/persistent 8h` sets a fixed maximum per task. It preserves earlier time reminders at their original positions during a tool loop.

Add these local packages only if they exist on the machine:

- The extension of your model provider, if Pi does not include your provider.
- Other local extensions that add tools you use, for example a `pm_review` extension.

Do not add these packages. They work against the freehand approach:

| Package | Reason |
| --- | --- |
| `pi-observational-memory` | It summarizes the context without the model. The model manages its own context. |
| `rpiv-todo` | It adds a `todo` tool and its prompt text. |
| `ponytail` | It adds 2,900 characters of rules to every request. |
| `pi-autonomous` | It adds text to the end of each request, which breaks the prompt cache. |
| `pi-simple-language-reminder` | Removed. It broke the prompt cache. See [Efficient Pi setup](pi-efficient-setup.md). |
| `pi-freehand-context` | Removed. `pi-freehand` replaces it. |

## 3. Write the other settings

Set these keys in `~/.pi/agent/settings.json`. Keep your provider, model, and other keys.

```json
"defaultTools": ["bash", "codemode"],
"defaultThinkingLevel": "high",
"skills": ["<repo>/skills"],
"subagents": {
  "agentScanDirs": ["<repo>/agents/pi"],
  "defaultModel": "openai-codex/gpt-6.2-sol"
}
```

The subagent model is a fallback, not a role-to-model rule. Use an available model ID from `pi --list-models` if this provider or model is unavailable. Remove role-specific `model` and `thinking` fields from `subagents.agentOverrides`; preserve other override fields and operator restrictions. The custom agents in this repository do not pin models or thinking levels.

The parent can select a model and thinking level for each launch with `model: "provider/id:level"`. Without a model choice, agents without their own model use `subagents.defaultModel`. Bundled agents retain their package thinking defaults unless the caller overrides them. Project settings can override user settings. See [Local Pi resources](local-resources.md#subagent-selection).

Remove the `observational-memory` key if it exists.

Do not set `compaction.enabled`. The `pi-freehand` extension cancels automatic compaction itself. Manual `/compact` still works.

## 4. Turn off the extra tools of `pi-tool-display`

By default, `pi-tool-display` registers its own `read`, `grep`, `find`, `ls`, `edit`, and `write` tools. Pi then shows them to the model. Write this file to keep only `bash`:

```bash
mkdir -p ~/.pi/agent/extensions/pi-tool-display
python3 - <<'EOF'
import json, os
path = os.path.expanduser("~/.pi/agent/extensions/pi-tool-display/config.json")
config = json.load(open(path)) if os.path.exists(path) else {}
config["registerToolOverrides"] = {"read": False, "grep": False, "find": False, "ls": False, "bash": True, "edit": False, "write": False}
json.dump(config, open(path, "w"), indent=2)
EOF
```

## Tools

After steps 2 to 4, the model sees these tools:

| Tool | Source | Use |
| --- | --- | --- |
| `bash` | Pi | Almost all work: files, edits, commands. |
| `codemode` | Pi | Scripts that call other tools, for example MCP tools such as Slack. |
| `web_search`, `fetch_content`, `get_search_content`, `source_check` | `pi-web-access` | Web research. |
| `subagent` and its helper tools | `pi-subagents` | Child agents. |
| `persistent_clock`, `persistent_sleep` | `pi-persistent` | Read the deadline and wait for external events. Only active in Persistent mode. |
| `dream_note` | `pi-dream` | Proposed memory facts. |
| `ask_user_question` | `rpiv-ask-user-question` | Structured questions. |
| `tool_search` | Pi | Finds tools that are not declared at the start. |

MCP servers go in `~/.pi/agent/mcp.json`. MCP tools are reached through `codemode`.

## 5. Write the global `AGENTS.md`

Replace `~/.pi/agent/AGENTS.md` with this text:

```markdown
# Pi Dream

Follow the extension's guidance for `dream_note` without another permission request.
A Dream note proposes a fact. It does not change accepted memory.

# Planning and Questions

- Treat a bug report or a requested change as permission to implement it locally. When I point out a mistake in your work, fix it.
- Keep explanation-only, review-only, and planning-only requests read-only unless I ask for edits.
- For non-trivial changes, use the `plan` skill: changes that need coordination, new architecture, risky behavior changes, or unclear requirements. When the request authorizes implementation, continue without another approval pause.
- When code and documentation cannot resolve a consequential decision, use the `clarifying-questions` skill. For plan reviews, use the `grill` skill.
- For a minor unclear detail, make a reasonable, reversible assumption and state it.
- My explicit instructions take precedence over skill guidance.

# Documentation

Document implemented behavior, not future plans.
After a change to behavior, setup, commands, or workflows, update the affected pages in `docs/` in the same session.
When you add a page, update the `docs/README.md` index. If `docs/` does not exist, ask before you create it.

# Execution Boundaries

- Explicit negative constraints are hard limits. "Just tell me why" permits explanation only.
- Ask before deployments, remote changes, data deletion, wider access, new costs, security changes, or material scope changes. Explain the impact and recommend the smallest option.
- Do not invent surprising workarounds to keep momentum.
- After task work is merged, remove its temporary files, worktrees, and task branches. Keep unmerged work and application data.
```

This file leaves writing style, verification, delegation strategy, and existing-pattern choices to the model.

## System prompt

The freehand system prompt is in `<repo>/extensions/pi-freehand/SYSTEM.md`. The `pi-freehand` extension reads it and replaces Pi's default prompt.

- Do not create `~/.pi/agent/SYSTEM.md` or `.pi/SYSTEM.md`.
- To change the prompt, edit `SYSTEM.md` in the repository. Keep the placeholders `{context_file}`, `{session_file}`, and `{bash_timeout}`.
- Project `AGENTS.md` files still load. They go into an editable support message, not into the system prompt.

## Skills

Pi lists each skill by name, description, and path at the start of each request. The model reads the full `SKILL.md` only when a task matches. The `pi-freehand` extension writes this list as one line per skill.

Skills that you start only by hand have `disable-model-invocation: true` in their front matter. Pi leaves them out of the list. `/skill:<name>` still works. In this repository, these skills have that field: `docx`, `pdf`, `xlsx`, and `deep-research`.

The `autoresearch-*` skills come from the `pi-autoresearch` package, so this repository cannot change them. To hide them, add `disable-model-invocation: true` to each `SKILL.md` in the installed package. A package update removes this change.

## 6. Check the setup

1. Start a new Pi session in an empty folder, or run `/reload` in open sessions.
2. Run a short task:

   ```bash
   mkdir -p /tmp/pi-freehand-check && cd /tmp/pi-freehand-check
   pi -p "Run date, then ls /, then echo done, one command per turn. Then name your tools and the path of your editable context file."
   ```

3. Check the reply:
   - The tools match the [tool list](#tools). `read`, `edit`, and `write` are not in it.
   - The context file path contains `pi-freehand`.
4. Run the cache script in [Efficient Pi setup](pi-efficient-setup.md#check-the-cache) in the same folder. `cacheRead` must be larger than `cacheWrite` on most turns after the first.

If `cacheRead` stays at the same value and `cacheWrite` grows on each turn, an extension adds text to the end of each request. Search the loaded extensions for `pi.on("context"`.

## Undo the setup

```bash
cd ~/.pi/agent
for f in settings.json AGENTS.md; do [ -f "$f.before-freehand" ] && mv "$f.before-freehand" "$f"; done
rm -f ~/.pi/agent/extensions/pi-tool-display/config.json
```
