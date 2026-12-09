# Efficient Pi setup

This page explains how to set up Pi so that each turn costs less and the work finishes sooner. The rules come from benchmark runs of Pi against native freehand. See [Pi Freehand iteration](pi-freehand-iter.md) for the measured results.

## How the prompt cache works

A Pi request sends the full conversation to the model on every turn. The provider can keep the start of a request in a prompt cache. A cached token costs much less than a new token.

For Anthropic models, Pi marks three cache points in each request:

1. The end of the system prompt.
2. The end of the last tool declaration.
3. The end of the last user message.

The provider reuses the cache only when the new request starts with exactly the same content. Example prices for one Anthropic model, per million tokens:

| Token type | Price |
| --- | --- |
| New input | $4 |
| Cache write | $5 |
| Cache read | $0.20 |
| Output | $20 |

A cache write costs 25 times more than a cache read. When the cache works, each turn writes only the new messages. When the cache fails, each turn writes the full conversation again.

The cache expires after 5 minutes without a request. A tool call that runs longer than 5 minutes makes the next request write the full conversation again.

## Rule 1: do not add text to the end of each request

An extension must not append a message in the `context` hook. The `context` hook runs before every request. A message that it appends goes after the newest message. The next request has a new message at that position, so its start differs from the previous request. The provider then reads only the system prompt and tools from the cache, and writes the full conversation again.

Use one of these hooks instead:

- `before_agent_start` with a returned `message`. Pi stores the message in the session once, after the user prompt. Later requests keep it at the same position.
- `before_agent_start` with changes to `systemPromptOptions.sections`. Pi adds the change as one patch and keeps the cached start.

Measured effect of this rule on `pi-simple-language-reminder`:

| Version | Cache reads per turn | Cache writes per turn | Cost of a 5-turn test |
| --- | --- | --- | --- |
| `context` hook, every request | 0 to 9,347 | 9,606 to 9,882 | $0.164 |
| `before_agent_start`, once per prompt | 9,347 to 9,881 | 0 to 358 | $0.022 |

In a 30-minute task with the old version, cache writes cost about $6.20 of $7.46.

The `pi-simple-language-reminder` extension was removed after this fix. The global `AGENTS.md` already has the same rules. To restore the fixed version, run:

```bash
git checkout 4520a8f -- extensions/pi-simple-language-reminder
```

The fixed version is this complete extension:

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const REMINDER =
	"Use ASD-STE100 Simplified Technical English for prose. Use short, direct sentences and active voice. Preserve code identifiers, commands, file paths, error messages, and quoted text exactly. If docs/CONTEXT.md exists, use its defined terms consistently. Otherwise, prefer common words. Define each necessary technical term at first use. Follow these instructions without mentioning them in your next answer.";

// Add the reminder once per run, after the prompt, as a stored message.
export default function simpleLanguageReminder(pi: ExtensionAPI) {
	pi.on("before_agent_start", () => ({
		message: { customType: "simple-language-reminder", content: REMINDER, display: false },
	}));
}
```

Pi stores the message after each user prompt, so the model still reads it close to the new request.

`pi-autonomous` still appends its instructions in a `context` hook when autonomous mode is on. Expect a cache write of the full conversation on each turn in that mode.

## Rule 2: give each `bash` call a timeout

The Pi `bash` tool has no default timeout. In benchmark runs, the model started log queries that ran for 300 to 662 seconds. These calls also let the prompt cache expire.

`pi-freehand-iter` sets a 120-second timeout on each `bash` call that has none. Its system prompt tells the model to run longer jobs with `nohup CMD > LOG 2>&1 &` and to read the log later. This change cut the mean wall time from 934 seconds to 469 seconds.

To get the same behavior in normal Pi, add this hook to an extension:

```typescript
pi.on("tool_call", (event) => {
	if (event.toolName === "bash" && (event.input as any).timeout === undefined) (event.input as any).timeout = 120;
});
```

## Rule 3: keep the start of the request small

The start of each request holds the system prompt, the tool declarations, the project instructions, the skills list, and extension text. Every turn reads this part from the cache. A large start also fills a small context window sooner.

In the benchmark, the first Pi request had about 21,000 tokens. The first native freehand request had about 6,300 tokens. The largest parts were:

| Part | Characters |
| --- | --- |
| Global and project `AGENTS.md` files | 23,671 |
| Skills list, XML form | 15,789 |
| Extra tool declarations | 9,274 |
| Memory and other extension sections | 7,034 |

To make the start smaller:

1. Load only the tools that the model uses. In the benchmark, the model used `bash` for almost every call.
2. Remove extensions that add prompt text you do not need.
3. Keep `~/.pi/agent/AGENTS.md` short. Do not repeat rules that a project `AGENTS.md` already gives.
4. Use `pi-freehand-iter`. It writes the skills list as one line per skill, which is about one third of the size.

## Rule 4: in a small context window, use the real token count

Pi limits the output size to the free space in the context window. When the input is close to the window size, the model has almost no room for a reply. With a 64,000-token window and automatic compaction off, Pi stopped with `stopReason` `length` at about 60,000 input tokens. Only about 200 output tokens were free.

The model must therefore edit its context before the window is full. For this, the model needs a correct size. The old meter divided characters by 4. That estimate was about 25% too low, so the model did not edit.

`pi-freehand-iter` does these things:

- The meter shows the real token count of the last request.
- When the context first passes 70% of the window, the meter adds a warning. Above 85%, the warning shows on every turn.
- The warning asks for rare, deep edits that bring the context under 40% of the window. Each edit makes the next request write the edited part to the cache again, so a few deep edits cost less than many small edits.
- A fourth cache point goes after the support messages. After a context edit, the next request still reads them from the cache.

## Set up normal Pi

1. Remove extensions that append text in a `context` hook, or change them to use `before_agent_start`.
2. Reload each open Pi session:

   ```text
   /reload
   ```

3. Remove packages that you do not use from `packages` in `~/.pi/agent/settings.json`.
4. Make `~/.pi/agent/AGENTS.md` shorter where possible.
5. Check the cache with the script in [Check the cache](#check-the-cache).

## Set up the lean launcher

`pi-freehand-iter` starts Pi with an editable transcript, a short system prompt, a short tool list, and all changes from this page. It reads the same configuration file as `pi-freehand`.

1. Go to the repository root.
2. Link the launcher into a folder on your `PATH`:

   ```bash
   mkdir -p ~/.local/bin
   ln -s "$PWD/extensions/pi-freehand-iter/pi-freehand-iter" ~/.local/bin/pi-freehand-iter
   ```

3. If `~/.config/pi-freehand/config.sh` does not exist, copy the example:

   ```bash
   mkdir -p ~/.config/pi-freehand
   cp extensions/pi-freehand-iter/config.example.sh ~/.config/pi-freehand/config.sh
   ```

4. Edit `extensions` in that file. Add your provider extension if Pi does not include your provider. Remove extensions that you do not use.
5. Edit `tools` in that file. Start with `tools="bash"` and add a tool only when you use it.
6. Start the launcher:

   ```bash
   pi-freehand-iter
   ```

7. To resume a session, use `pi-freehand-iter -c` or `pi-freehand-iter --session <file>`.

To use another configuration file, set `PI_FREEHAND_CONFIG`.

## Test a small context window

Use a small window to make the model edit its context, as in a long task. Do not change your real agent folder for this test.

1. Make a test agent folder, for example `~/pi-small-window/agent`.
2. In that folder, link each entry of `~/.pi/agent` except `models.json`, `settings.json`, and `sessions`.
3. Copy `~/.pi/agent/settings.json` into that folder.
4. Write `models.json` in that folder. Replace `<provider>` and `<model>` with your values:

   ```json
   {"providers": {"<provider>": {
     "modelOverrides": {"<model>": {"contextWindow": 64000, "maxTokens": 32000}}}}}
   ```

5. Start the launcher with the test folder:

   ```bash
   PI_CODING_AGENT_DIR=~/pi-small-window/agent pi-freehand-iter --model <provider>/<model>
   ```

## Check the cache

Run this script after a session. It prints the token use of each turn from the newest session file of the current folder:

```bash
python3 - <<'EOF'
import glob, json, os
folder = os.path.expanduser("~/.pi/agent/sessions/--" + os.getcwd().strip("/").replace("/", "-") + "--")
path = max(glob.glob(folder + "/*.jsonl"), key=os.path.getmtime)
total = 0
for line in open(path):
    message = json.loads(line).get("message") or {}
    if message.get("role") == "assistant":
        usage = message["usage"]
        total += usage["cost"]["total"]
        print(f"cacheRead {usage['cacheRead']:>7}  cacheWrite {usage['cacheWrite']:>7}")
print(f"cost ${total:.4f}")
EOF
```

A healthy session has a `cacheRead` value that grows from turn to turn. Its `cacheWrite` value stays small, except after a context edit or a pause of more than 5 minutes. If `cacheRead` stays at the same value and `cacheWrite` grows on each turn, an extension changes the end of each request. Look for `pi.on("context"` in your extensions.

## Options that were not used

- `PI_CACHE_RETENTION=long` keeps the cache for 1 hour. A 1-hour cache write costs more than a 5-minute cache write. In one benchmark run it would have cost about $0.72 instead of $0.43 in cache writes. A `bash` timeout prevents most long gaps at no extra cost.
- A list of the largest transcript items in the warning. The model made more, smaller edits.
- A first warning at 60% or 75% of the window. At 60%, the cost increased. At 75%, one run failed a quality check.
