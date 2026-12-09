import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const require = createRequire(import.meta.url);
const Module = require("node:module") as { _initPaths(): void };
process.env.NODE_PATH = [
	join(homedir(), ".pi", "agent", "npm", "node_modules"),
	join(homedir(), ".npm-global", "lib", "node_modules"),
	process.env.NODE_PATH,
].filter(Boolean).join(delimiter);
Module._initPaths();

const { default: freehandContext, __test__ } = await import("./pi-freehand-context.ts");

const assistant = {
	role: "assistant",
	content: [
		{ type: "thinking", thinking: "plan", thinkingSignature: "sig" },
		{ type: "text", text: "Reading the file." },
		{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "cat big.log" } },
	],
	usage: { input: 100, output: 20, cacheRead: 50, cacheWrite: 0, cost: { total: 0.25 } },
};
const projected = [
	{ sourceEntry: { id: "u1", type: "message" }, messages: [{ role: "user", content: "Fix the bug" }] },
	{ sourceEntry: { id: "a1", type: "message" }, messages: [assistant] },
	{ sourceEntry: { id: "r1", type: "message" }, messages: [{ role: "toolResult", toolCallId: "call-1", toolName: "bash", content: [{ type: "text", text: "x".repeat(400) }] }] },
	{ sourceEntry: { id: "m1", type: "model_change" }, messages: [] },
];

const { items, snapshot } = __test__.buildItems(projected);
assert.deepEqual(items.map((item: any) => item.id), ["u1", "a1", "r1"]);
assert.deepEqual(items[1].calls, [{ id: "call-1", name: "bash", arguments: { command: "cat big.log" } }]);
assert.equal(items[2].callId, "call-1");

const file = (list: unknown[]) => JSON.stringify({ items: list });
const copy = () => structuredClone(items) as any[];

// No change, invalid JSON, and added items change nothing.
assert.deepEqual(__test__.diffItems(snapshot, file(copy())).edits, []);
assert.match(__test__.diffItems(snapshot, "{").notes[0], /not valid JSON/);
assert.match(__test__.diffItems(snapshot, file([...copy(), { id: "new", text: "x" }])).notes[0], /unknown ids/);

// A deleted tool result alone becomes a stub.
let list = copy().filter((item) => item.id !== "r1");
assert.deepEqual(__test__.diffItems(snapshot, file(list)).edits, [{ targetId: "r1", replacement: { content: "[removed]" } }]);

// A deleted assistant item also omits the results of its tool calls.
list = copy().filter((item) => item.id !== "a1");
assert.deepEqual(__test__.diffItems(snapshot, file(list)).edits, [
	{ targetId: "a1", replacement: null },
	{ targetId: "r1", replacement: null },
]);

// Assistant edits keep thinking and tool call blocks.
list = copy();
list[1].text = "Read.";
list[1].calls[0].arguments = { command: "cat" };
const [edit] = __test__.diffItems(snapshot, file(list)).edits;
assert.deepEqual(edit.replacement?.content, [
	{ type: "thinking", thinking: "plan", thinkingSignature: "sig" },
	{ type: "text", text: "Read." },
	{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "cat" } },
]);

// Shortened user text replaces the content. Empty text removes the item.
list = copy();
list[0].text = "Fix";
list[2].text = "";
assert.deepEqual(__test__.diffItems(snapshot, file(list)).edits, [
	{ targetId: "u1", replacement: { content: "Fix" } },
	{ targetId: "r1", replacement: { content: "[removed]" } },
]);

// Hook flow: context writes the file and adds a meter, turn_end returns edits after other drafts.
const handlers = new Map<string, Function>();
const pi = { on: (event: string, handler: Function) => handlers.set(event, handler) } as unknown as ExtensionAPI;
freehandContext(pi);
const sessionId = `test-${process.pid}`;
const path = join(tmpdir(), "pi-freehand-context", `${sessionId}.json`);
const branch = projected.map((entry) => ({ id: entry.sourceEntry.id, type: entry.sourceEntry.type, message: entry.messages[0] }));
const ctx = {
	sessionManager: {
		getSessionId: () => sessionId,
		getSessionFile: () => "/sessions/test.jsonl",
		buildSessionProjection: () => ({ entries: projected }),
		getBranch: () => branch,
	},
	getContextUsage: () => ({ tokens: 1234, contextWindow: 200000, percent: 0.6 }),
};
try {
	const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
	handlers.get("before_agent_start")!(event, ctx);
	assert.match(event.systemPromptOptions.sections["editable-context"], new RegExp(path));
	handlers.get("agent_start")!({}, ctx);

	handlers.get("context")!({ messages: [] }, ctx);
	assert.equal(JSON.parse(readFileSync(path, "utf8")).items.length, 3);

	// An unchanged file adds only the meter. Other drafts stay in front.
	const other = { type: "custom", customType: "other", data: 1 };
	const first = handlers.get("turn_end")!({ entries: [other] }, ctx).entries;
	assert.deepEqual(first[0], other);
	assert.equal(first.length, 2);
	assert.equal(first[1].customType, "freehand-meter");
	assert.equal(first[1].display, false);
	assert.match(first[1].content, /^\[pi\] turn 1 \| context 1,234 \/ 200,000 tokens \| total in 150 \(cached 50\) out 20 \| \$0\.25 \| /);

	// An edited file adds context edits before the meter.
	writeFileSync(path, file(copy().filter((item) => item.id !== "r1")));
	const second = handlers.get("turn_end")!({ entries: [] }, ctx).entries;
	assert.deepEqual(second[0], { type: "context_edit", targetId: "r1", replacement: { content: "[removed]" } });
	assert.match(second[1].content, /^\[pi\] turn 2 .*context edits applied to 1 items/);

	// The next request rewrites the file after the edit is applied.
	handlers.get("context")!({ messages: [] }, ctx);
	assert.equal(handlers.get("turn_end")!({ entries: [] }, ctx).entries.length, 1);
} finally {
	rmSync(path, { force: true });
}

// Normal package users keep the original editor.
assert.deepEqual(JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).pi.extensions, ["./pi-freehand-context.ts"]);

// Capture launcher arguments without starting Pi or making network requests.
const launcher = fileURLToPath(new URL("./pi-freehand-iter", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "pi-freehand-launcher-"));
try {
	writeFileSync(join(temp, "node"), '#!/bin/bash\nprintf "%s\\n" "$@"\n', { mode: 0o700 });
	for (const config of [join(temp, "missing-config"), fileURLToPath(new URL("./config.example.sh", import.meta.url))]) {
		const args = execFileSync("bash", [launcher, "--offline", "--mode", "rpc"], {
			env: { ...process.env, PATH: `${temp}${delimiter}${process.env.PATH}`, PI_FREEHAND_CONFIG: config, PI_HOST_DIR: temp },
			encoding: "utf8",
		}).trimEnd().split("\n");
		assert.ok(args.includes(fileURLToPath(new URL("./trial.ts", import.meta.url))));
		assert.ok(args[0].endsWith("/cli.mjs"));
		assert.ok(!args.includes(fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "")));
		assert.ok(!args.includes("builtin:codemode"));
		const tools = args[args.indexOf("--tools") + 1].split(",");
		assert.ok(!tools.includes("codemode"));
		assert.ok(tools.includes("bash"));
		if (config.endsWith("missing-config")) assert.deepEqual(tools, ["bash"]);
		assert.deepEqual(args.slice(-3), ["--offline", "--mode", "rpc"]);
	}
} finally {
	rmSync(temp, { recursive: true, force: true });
}

console.log("ok");
