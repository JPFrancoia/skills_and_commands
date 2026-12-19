import assert from "node:assert/strict";
import { readFileSync, writeFileSync, rmSync, statSync, mkdtempSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
process.env.NODE_PATH = [join(homedir(), ".pi/agent/npm/node_modules"), join(homedir(), ".npm-global/lib/node_modules"), process.env.NODE_PATH].filter(Boolean).join(delimiter);
(require("node:module") as any)._initPaths();
const sdk = await import("@earendil-works/pi-coding-agent");
const ai = await import("@earendil-works/pi-ai");
const { default: trial, __test__ } = await import("./pi-freehand.ts");
const freehandPlugin = trial;
const model = { id: "synthetic", name: "Synthetic", provider: "freehand-test", api: "freehand-test", contextWindow: 64000, maxTokens: 1000, reasoning: false, input: ["text", "image"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } };
const user = (text: string) => ({ role: "user", content: text, timestamp: 0 });
const answer = (text: string, stopReason = "stop", content?: any[]) => ({ role: "assistant", content: content ?? [{ type: "text", text }], api: model.api, provider: model.provider, model: model.id, timestamp: 0, stopReason, usage: { input: 100, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 101, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
const image = { type: "image", mimeType: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG9sAAAAASUVORK5CYII=" };
const head = { role: "system", content: "", sections: { preamble: "A small prompt.", project_context: "REQUIRED SAFETY RULE: never delete owner data.", skills: "SKILL LIST", "dream-memory": "MEMORY NOTE" }, toolsAdded: [{ name: "bash", description: "Shell", parameters: { type: "object", properties: {} } }, { name: "sibling", description: "Unchanged", parameters: { type: "object" } }], timestamp: 0 };

assert.deepEqual(__test__.validateItems([], model), []);
assert.equal(__test__.validateItems([user("summary"), { role: "user", content: [image] }], model)[1].content[0].data, image.data);
assert.equal(__test__.validateItems([{ role: "assistant", content: [{ type: "text", text: "checkpoint" }] }], model)[0].model, model.id);
for (const bad of [null, {}, [user("ok"), { role: "system", content: "replace tools" }], [{ role: "user", content: [{ type: "image", mimeType: "image/png", data: "https://invalid.example/a.png" }] }], [{ role: "assistant", content: "bad" }], [{ role: "user", content: [{ type: "text", text: 1 }] }]]) {
	assert.throws(() => __test__.validateItems(bad, model));
}
const call = answer("", "toolUse", [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "true" } }]);
const result = { role: "toolResult", toolCallId: "c1", toolName: "bash", content: [{ type: "text", text: "ok" }], timestamp: 0 };
const codeCall = { type: "toolCall", id: "c2", name: "codemode", arguments: { code: "return 1" } };
const codeResult = { ...result, toolCallId: codeCall.id, toolName: codeCall.name, isError: false };
const mixed = (args: object) => answer("", "toolUse", [call.content[0], codeCall, { ...codeCall, id: "c3", arguments: args }]);
const results = [{ ...result, isError: false }, codeResult, { ...codeResult, toolCallId: "c3" }];
const validHistory = [mixed({ code: "return 2" }), ...results];
const brokenHistory = [mixed({ summary: "private summary" }), ...results];
assert.equal(__test__.validateItems([call, result], model).length, 2);
for (const bad of [[call], [result, call], [{ role: "toolResult", content: [] }], [call, user("gap"), result], [call, result, call, result]]) assert.throws(() => __test__.validateItems(bad, model));
assert.equal(__test__.inputRejected(400, "Invalid input content"), true);
assert.equal(__test__.inputRejected(undefined, "400 messages content invalid"), true);
assert.equal(__test__.inputRejected(422, "messages[2].content invalid type"), true);
for (const [status, error] of [[429, "rate limit"], [500, "network error"], [400, "context length exceeded"], [400, "reasoning_effort unsupported"], [undefined, "connection timed out"], [undefined, "aborted"], [undefined, "unknown failure"]] as const) assert.equal(__test__.inputRejected(status, error), false);

function harness(manager = sdk.SessionManager.inMemory(process.cwd())) {
	const handlers = new Map<string, Function>();
	const warnings: string[] = [];
	const events = new (require("node:events").EventEmitter)();
	const snapshot = (sessionId = manager.getSessionId()) => {
		const request: any = { sessionId };
		events.emit("pi-freehand:context", request);
		return request;
	};
	trial({ events: { on(name: string, fn: Function) { events.on(name, fn); return () => events.off(name, fn); } }, on: (name: string, fn: Function) => handlers.set(name, fn), appendEntry: (name: string, data: any) => manager.appendCustomEntry(name, data) } as any);
	const ctx = { sessionManager: manager, model, abort: () => { ctx.aborted = true; }, ui: { notify: (text: string) => warnings.push(text) }, getContextUsage: () => ({ tokens: 999999, contextWindow: 64000, percent: 1500 }) } as any;
	const emit = (name: string, event = {}) => handlers.get(name)?.(event, ctx);
	const path = join(tmpdir(), "pi-freehand", `${manager.getSessionId()}.json`);
	const read = () => JSON.parse(readFileSync(path, "utf8")).items;
	const system = () => JSON.parse(readFileSync(path, "utf8")).system;
	const edit = (items: any[], system?: string) => writeFileSync(path, JSON.stringify({ items, ...(system === undefined ? {} : { system }) }));
	const request = () => emit("context_with_system", { messages: manager.buildSessionContext().messages }).messages;
	const finish = (message = answer("answer")) => {
		emit("message_end", { message });
		manager.appendMessage(message as any);
		const returned = emit("turn_end", { entries: [] });
		for (const entry of returned?.entries ?? []) manager.appendCustomMessageEntry(entry.customType, entry.content, entry.display);
	};
	return { manager, ctx, emit, snapshot, read, system, edit, path, warnings, request, finish };
}
const contextEdits = (manager: any) => manager.getBranch().filter((entry: any) => entry.type === "custom" && entry.customType === "pi-freehand-context-edit").length;
const savedContext = (manager: any) => manager.getBranch().findLast((entry: any) => entry.customType === __test__.STATE).data;

for (const version of [1, 2]) {
	const h = harness();
	try {
		h.manager.appendMessage(head as any);
		h.manager.appendMessage(user("removed raw history"));
		const cursor = h.manager.getLeafId()!;
		const system = version === 1 ? __test__.prompt(h.path, undefined) : "Accepted system";
		h.manager.appendCustomEntry(__test__.STATE, { version, cursor, items: brokenHistory, lastGood: validHistory,
			pending: true, support: { ...head.sections, environment: "already imported" },
			...(version === 2 ? { system: "pending", systemDefault: true, lastGoodSystem: system, lastGoodSystemDefault: false } : {}) });
		h.manager.appendMessage(user("after cursor"));
		h.emit("session_start", { reason: "resume" });
		const sent = h.request();
		assert.deepEqual(sent.slice(1), [...validHistory, user("after cursor")]);
		assert.equal(ai.getCurrentSystemPrompt(sent), system);
		assert.deepEqual(h.read(), sent.slice(1));
		assert.equal(h.system(), system);
		const saved = savedContext(h.manager);
		assert.equal(saved.version, 2);
		assert.equal(saved.pending, false);
		assert.equal(saved.systemDefault, version === 1);
		assert.equal(saved.lastGoodSystemDefault, saved.systemDefault);
		assert.equal(saved.lastGoodSystem, system);
		assert.deepEqual(saved.items, saved.lastGood);
		assert.deepEqual(saved.items, h.read());
		assert.equal(h.warnings.length, 1);
		assert.match(h.warnings[0], /Last accepted context restored.*Message 0: codemode/);
		assert.ok(!h.warnings[0].includes("private summary"));
		h.finish();
		const recovered = h.manager.getLeafId()!;
		const resumed = harness(h.manager);
		resumed.emit("session_start");
		assert.deepEqual(resumed.request().slice(1), [...saved.items, answer("answer")]);
		assert.equal(contextEdits(h.manager), 0);
		h.manager.branch(cursor);
		resumed.emit("session_tree");
		assert.ok(resumed.request().some((m: any) => m.content === "removed raw history"));
		resumed.edit([user("other branch")]);
		h.manager.branch(recovered);
		resumed.emit("session_tree");
		assert.deepEqual(resumed.request().slice(1), [...saved.items, answer("answer")]);
		assert.deepEqual(resumed.warnings, []);
	} finally {
		rmSync(h.path, { force: true });
	}
}

// A malformed call later in a mixed turn rejects the whole edit, not the new input.
const live = harness();
try {
	live.manager.appendMessage(head as any);
	for (const message of validHistory) live.manager.appendMessage(message as any);
	live.emit("session_start");
	const original = live.request();
	const leaf = live.manager.getLeafId();
	live.manager.appendMessage(user("new input"));
	for (const args of [{ summary: "private summary" }, { code: null }, { code: 1 }, { code: {} }, { code: [] }]) {
		live.edit([mixed(args), ...results], "Rejected system");
		assert.deepEqual(live.request(), [...original, user("new input")]);
		assert.equal(live.warnings.pop(), "Context edit rejected. Previous context kept. Message 0: codemode requires arguments.code to be a string.");
		assert.equal(savedContext(live.manager).pending, false);
		assert.equal(live.manager.getBranch().at(-1)?.parentId, leaf, "no candidate saved");
	}
	live.finish();
	assert.equal(contextEdits(live.manager), 0);
} finally {
	rmSync(live.path, { force: true });
}
assert.doesNotThrow(() => __test__.validateItems([mixed({ code: "" }), ...results], model));
assert.doesNotThrow(() => __test__.validateItems([answer("", "toolUse", [{ ...call.content[0], arguments: { summary: "old" } }]), result], model));

const counted = harness();
try {
	counted.manager.appendMessage(head as any);
	counted.emit("session_start");
	counted.request();
	const beforeEdits = counted.manager.getLeafId()!;
	counted.edit(counted.read(), counted.system());
	counted.request();
	counted.finish();
	assert.equal(contextEdits(counted.manager), 0, "rewriting unchanged context does not count");
	writeFileSync(counted.path, "{");
	counted.request();
	counted.finish();
	assert.equal(contextEdits(counted.manager), 0, "invalid edits do not count");

	counted.edit([user("accepted checkpoint")]);
	counted.request();
	assert.equal(contextEdits(counted.manager), 0, "a pending edit is not yet accepted");
	assert.ok(!JSON.stringify(counted.snapshot()).includes("accepted checkpoint"));
	assert.equal(counted.snapshot("another-session").messages, undefined);
	counted.finish();
	counted.request();
	counted.finish();
	assert.equal(contextEdits(counted.manager), 1, "unchanged turns do not count again");
	const snapshot = counted.snapshot();
	assert.deepEqual(snapshot.messages, counted.read());
	snapshot.messages[0].content = "side edit";
	assert.equal(counted.snapshot().messages[0].content, "accepted checkpoint");

	counted.edit([user("pending after timeout")]);
	counted.request();
	counted.finish({ ...answer("", "error"), errorMessage: "network timeout" } as any);
	assert.equal(contextEdits(counted.manager), 1);
	counted.emit("session_shutdown", { reason: "reload" });
	assert.equal(counted.snapshot().messages, undefined);
	const resumed = harness(counted.manager);
	resumed.emit("session_start", { reason: "reload" });
	resumed.request();
	resumed.finish(answer("", "aborted"));
	assert.equal(contextEdits(counted.manager), 1, "aborted replies leave the edit pending");
	resumed.request();
	resumed.finish();
	assert.equal(contextEdits(counted.manager), 2, "a saved pending edit counts once when accepted");

	resumed.edit([user("rejected checkpoint")]);
	resumed.request();
	resumed.emit("after_provider_response", { status: 400 });
	resumed.finish({ ...answer("", "error"), errorMessage: "400 Invalid input content" } as any);
	assert.equal(contextEdits(counted.manager), 2, "provider rejection does not count");
	resumed.request();
	resumed.edit(resumed.read(), "System-only edit");
	resumed.request();
	resumed.finish(answer("truncated reply", "length"));
	assert.equal(contextEdits(counted.manager), 3, "a length-limited reply still confirms acceptance of the system-only edit");
	const afterEdits = counted.manager.getLeafId()!;
	counted.manager.branch(beforeEdits);
	resumed.emit("session_tree");
	resumed.request();
	assert.equal(contextEdits(counted.manager), 0, "abandoned edits do not count on another branch");
	counted.manager.branch(afterEdits);
	resumed.emit("session_tree");
	resumed.emit("session_compact");
	resumed.request();
	assert.equal(contextEdits(counted.manager), 3, "manual compaction keeps the branch's edit history");
} finally {
	rmSync(counted.path, { force: true });
}

const h = harness();
try {
	h.manager.appendMessage(head as any);
	h.manager.appendMessage(user("duplicate"));
	h.manager.appendMessage(user("duplicate"));
	h.emit("session_start", { reason: "startup" });
	const initial = h.request();
	const fixed = ai.getCurrentSystemPrompt(initial);
	assert.equal(h.system(), fixed, "The system prompt must be editable in the file");
	assert.ok(!fixed.includes("REQUIRED SAFETY RULE"));
	assert.ok(!fixed.includes("SKILL LIST"));
	assert.ok(!fixed.includes("MEMORY NOTE"));
	assert.ok(initial.some((m: any) => m.content.includes?.(head.sections.project_context)));
	h.manager.appendMessage({ role: "system", content: "", sections: { skills: null, later: "" }, timestamp: 1 } as any);
	assert.ok(!JSON.stringify(h.request()).includes('section=\\"later\\"'));
	h.manager.appendMessage({ role: "system", content: "", sections: { later: "LATER SUPPORT" }, timestamp: 1 } as any);
	assert.ok(JSON.stringify(h.request()).includes("LATER SUPPORT"), "An empty section must not claim its key");
	assert.ok(JSON.stringify(h.request()).includes("SKILL LIST"), "Source changes must not rewrite imported text");
	assert.equal(initial.filter((message: any) => message.content === "duplicate").length, 2);
	assert.deepEqual(ai.getCurrentTools(initial), head.toolsAdded);
	assert.equal(statSync(h.path).mode & 0o777, 0o600);
	const originalLeaf = h.manager.getLeafId()!;

	// Reordering, additions, removals, images, and duplicate source text do not need IDs.
	h.edit([user("second"), user("first"), { role: "user", content: [image], timestamp: 0 }], "Edited system text");
	h.finish();
	let sent = h.request();
	assert.equal(ai.getCurrentSystemPrompt(sent), "Edited system text");
	assert.ok(!JSON.stringify(sent).includes("Manage the task and your conversation yourself"));
	assert.deepEqual(sent.slice(1, 3).map((message: any) => message.content), ["second", "first"]);
	assert.ok(sent.some((message: any) => Array.isArray(message.content) && message.content.some((block: any) => block.type === "image")));
	assert.ok(!JSON.stringify(sent).includes("duplicate"));
	assert.ok(!JSON.stringify(sent).includes("REQUIRED SAFETY RULE"));
	assert.ok(h.manager.getBranch().some((entry: any) => entry.message?.content === "duplicate"));
	h.finish();

	// Applied edits and source identity survive reload. Removed instructions do not return.
	h.emit("session_shutdown", { reason: "reload" });
	const reloaded = harness(h.manager);
	reloaded.emit("session_start", { reason: "reload" });
	sent = reloaded.request();
	assert.ok(!JSON.stringify(sent).includes("duplicate"));
	assert.ok(!JSON.stringify(sent).includes("REQUIRED SAFETY RULE"));
	assert.ok(JSON.stringify(sent).includes("second"));
	assert.equal(ai.getCurrentSystemPrompt(sent), "Edited system text");
	h.manager.appendMessage({ role: "system", content: "", sections: { project_context: "CHANGED SAFETY SOURCE", tools: "EDITABLE TOOL HELP" }, timestamp: 2 } as any);
	sent = reloaded.request();
	assert.ok(!JSON.stringify(sent).includes("CHANGED SAFETY SOURCE"));
	assert.ok(JSON.stringify(sent).includes("EDITABLE TOOL HELP"));

	// A new source message with duplicate text is new input, not an old omission.
	h.manager.appendMessage(user("duplicate"));
	sent = reloaded.request();
	assert.equal(sent.filter((message: any) => message.content === "duplicate").length, 1);

	// Invalid local edits restore the complete prior list before any provider call.
	const good = reloaded.read();
	writeFileSync(reloaded.path, "{");
	reloaded.request();
	assert.deepEqual(reloaded.read(), good);
	assert.ok(reloaded.warnings.some((warning) => warning.includes("Context edit rejected")));
	reloaded.edit([call], "Invalid pair must not change system text");
	reloaded.request();
	assert.deepEqual(reloaded.read(), good);
	writeFileSync(reloaded.path, JSON.stringify({ system: null, items: [user("invalid system")] }));
	reloaded.request();
	assert.deepEqual(reloaded.read(), good);
	assert.equal(reloaded.system(), "Edited system text");

	// Input rejection restores accepted context and keeps new user input.
	reloaded.edit([user("poison")], "Rejected system text");
	h.manager.appendMessage(user("new user request"));
	reloaded.request();
	// A concurrent disk edit is not the accepted request and must not replace the rollback target.
	reloaded.edit([user("late change during rejected request")]);
	reloaded.emit("after_provider_response", { status: 400 });
	reloaded.finish({ ...answer("", "error"), errorMessage: "400 Invalid input content" } as any);
	sent = reloaded.request();
	assert.equal(ai.getCurrentSystemPrompt(sent), "Edited system text");
	assert.ok(!JSON.stringify(sent).includes("poison"));
	assert.ok(!JSON.stringify(sent).includes("late change during rejected request"));
	assert.ok(sent.some((message: any) => message.content === "new user request"));
	assert.ok(reloaded.warnings.some((warning) => warning.includes("Last accepted context restored")));
	assert.equal(h.manager.getBranch().filter((entry: any) => entry.type === "context_edit" || entry.type === "compaction").length, 0);

	// Ambiguous failures, 429, abort, and length do not discard a valid edit.
	for (const [stop, error, status] of [["error", "network timeout", 500], ["error", "429 rate limit", 429], ["aborted", "aborted", undefined], ["length", "", undefined]] as const) {
		reloaded.edit([user(`keep ${stop} ${status}`)], `keep system ${stop} ${status}`);
		reloaded.request();
		if (status) reloaded.emit("after_provider_response", { status });
		reloaded.finish({ ...answer("", stop), errorMessage: error } as any);
		assert.ok(JSON.stringify(reloaded.read()).includes(`keep ${stop} ${status}`));
		assert.equal(reloaded.system(), `keep system ${stop} ${status}`);
	}

	// Empty system text stays empty. Tool declarations still follow the host.
	reloaded.edit([user("empty prompt")], "");
	h.manager.appendMessage({ role: "system", content: "", toolsRemoved: [{ name: "bash" }], toolsAdded: [{ name: "read", description: "Read", parameters: { type: "object" } }], timestamp: 3 } as any);
	sent = reloaded.request();
	assert.equal(ai.getCurrentSystemPrompt(sent), "");
	assert.equal(sent[0].role, "system");
	assert.deepEqual(ai.getCurrentTools(sent).map((tool: any) => tool.name).sort(), ["read", "sibling"]);
	reloaded.finish();
	sent = reloaded.request();
	assert.equal(ai.getCurrentSystemPrompt(sent), "");
	assert.deepEqual(ai.getCurrentTools(sent).map((tool: any) => tool.name).sort(), ["read", "sibling"]);
	h.manager.appendMessage(user("another request"));
	assert.deepEqual(ai.getCurrentTools(reloaded.request()).map((tool: any) => tool.name).sort(), ["read", "sibling"]);
	assert.ok(!JSON.stringify(reloaded.read()).includes("EDITABLE TOOL HELP"));

	// Branch selection restores only that branch, not the abandoned branch's file.
	h.manager.branch(originalLeaf);
	reloaded.emit("session_tree", {});
	sent = reloaded.request();
	assert.equal(sent.filter((message: any) => message.content === "duplicate").length, 2);
	assert.ok(!JSON.stringify(sent).includes("keep length"));
	assert.ok(JSON.stringify(sent).includes("REQUIRED SAFETY RULE"));
	assert.equal(ai.getCurrentSystemPrompt(sent), fixed);

	// A compact boundary explicitly resets the trial state.
	reloaded.emit("session_compact", {});
	assert.equal((h.manager.getBranch().at(-1) as any).data.reset, true);
} finally {
	rmSync(h.path, { force: true });
	rmSync(`${h.path}.tmp`, { force: true });
}

// Upgrade old state without restoring removed support text or losing pending recovery.
const legacy = harness();
try {
	legacy.manager.appendMessage(head as any);
	const cursor = legacy.manager.getLeafId();
	legacy.manager.appendCustomEntry(__test__.STATE, { version: 1, cursor, items: [user("legacy candidate")], lastGood: [user("legacy accepted")], pending: true, support: head.sections });
	legacy.emit("session_start", { reason: "resume" });
	assert.ok(JSON.stringify(legacy.request()).includes("legacy candidate"));
	assert.ok(!JSON.stringify(legacy.read()).includes("REQUIRED SAFETY RULE"));
	assert.equal((legacy.manager.getBranch().at(-1) as any).data.version, 2);
	const initialSystem = legacy.system();
	legacy.emit("after_provider_response", { status: 400 });
	legacy.finish({ ...answer("", "error"), errorMessage: "400 Invalid input content" } as any);
	assert.ok(JSON.stringify(legacy.read()).includes("legacy accepted"));
	assert.ok(!JSON.stringify(legacy.read()).includes("legacy candidate"));
	assert.equal(legacy.system(), initialSystem, "Version 1 rejection keeps the new default system");

	// Version 2 restores a pending system edit and its accepted rollback copy.
	legacy.edit(legacy.read(), "Pending saved system");
	legacy.request();
	legacy.emit("session_shutdown", { reason: "reload" });
	const resumed = harness(legacy.manager);
	resumed.emit("session_start", { reason: "reload" });
	assert.equal(ai.getCurrentSystemPrompt(resumed.request()), "Pending saved system");
	resumed.emit("after_provider_response", { status: 400 });
	resumed.finish({ ...answer("", "error"), errorMessage: "400 Invalid input content" } as any);
	assert.equal(resumed.system(), initialSystem);

	const saved = (legacy.manager.getBranch().findLast((entry: any) => entry.customType === __test__.STATE) as any).data;
	legacy.manager.appendCustomEntry(__test__.STATE, { ...saved, system: null });
	resumed.emit("session_start", { reason: "reload" });
	assert.deepEqual(resumed.request(), [{ role: "system", content: "", timestamp: 0 }]);
	assert.equal(resumed.ctx.aborted, true);
	assert.match(resumed.snapshot().error, /cannot restore/);
	assert.ok(resumed.warnings.some((warning) => warning.includes("Cannot restore saved context")));
	legacy.manager.branch(cursor!);
	resumed.emit("session_tree");
	assert.equal(resumed.emit("input"), undefined, "a valid branch unblocks requests");
	assert.equal(ai.getCurrentSystemPrompt(resumed.request()), initialSystem);
} finally {
	rmSync(legacy.path, { force: true });
}

// Forks rebuild untouched defaults, including pending rollback, but keep custom blank text.
const forkDir = mkdtempSync(join(tmpdir(), "freehand-fork-test-"));
const parent = harness(sdk.SessionManager.create(process.cwd(), forkDir));
const forkPaths: string[] = [];
try {
	parent.manager.appendMessage(head as any);
	parent.emit("session_start");
	parent.request();
	parent.finish();
	const parentFile = parent.manager.getSessionFile()!;
	const parentPath = parent.path;
	const oldState = structuredClone((parent.manager.getBranch().findLast((entry: any) => entry.customType === __test__.STATE) as any).data);
	delete oldState.systemDefault;
	delete oldState.lastGoodSystemDefault;
	parent.manager.appendCustomEntry(__test__.STATE, oldState);
	const defaultFork = harness(sdk.SessionManager.forkFrom(parentFile, process.cwd(), forkDir));
	forkPaths.push(defaultFork.path);
	defaultFork.emit("session_start");
	const defaultSystem = ai.getCurrentSystemPrompt(defaultFork.request());
	assert.ok(defaultSystem.includes(defaultFork.path));
	assert.ok(defaultSystem.includes(defaultFork.manager.getSessionFile()!));
	assert.ok(!defaultSystem.includes(parentPath));
	assert.ok(!defaultSystem.includes(parentFile));
	parent.edit(parent.read(), "Pending custom system");
	parent.request();
	const fork = harness(sdk.SessionManager.forkFrom(parentFile, process.cwd(), forkDir));
	forkPaths.push(fork.path);
	fork.emit("session_start");
	assert.equal(ai.getCurrentSystemPrompt(fork.request()), "Pending custom system");
	fork.emit("after_provider_response", { status: 400 });
	fork.finish({ ...answer("", "error"), errorMessage: "400 Invalid input content" } as any);
	const restored = fork.system();
	assert.ok(restored.includes(fork.path));
	assert.ok(restored.includes(fork.manager.getSessionFile()!));
	assert.ok(!restored.includes(parentPath));
	assert.ok(!restored.includes(parentFile));

	parent.edit(parent.read(), "");
	parent.request();
	const blankFork = harness(sdk.SessionManager.forkFrom(parentFile, process.cwd(), forkDir));
	forkPaths.push(blankFork.path);
	blankFork.emit("session_start");
	assert.equal(ai.getCurrentSystemPrompt(blankFork.request()), "");
} finally {
	rmSync(parent.path, { force: true });
	for (const path of forkPaths) rmSync(path, { force: true });
	rmSync(forkDir, { recursive: true, force: true });
}

// Exercise the real SDK request path with a synthetic provider. No inference or network.
const directory = mkdtempSync(join(tmpdir(), "freehand-transcript-test-"));
const cwd = join(directory, "project");
const agentDir = join(directory, "agent");
mkdirSync(cwd); mkdirSync(agentDir);
writeFileSync(join(cwd, "AGENTS.md"), head.sections.project_context);
const oldFetch = globalThis.fetch;
const oldOffline = process.env.PI_OFFLINE;
process.env.PI_OFFLINE = "1";
globalThis.fetch = async () => { throw new Error("Network blocked in Freehand tests"); };
let session: any;
let sdkPath: string | undefined;
let forkPath: string | undefined;
try {
	const requests: any[][] = [];
	const errors: any[] = [];
	let response: "edit" | "stop" | "reject" = "edit";
	const settings = sdk.SettingsManager.inMemory({ compaction: { enabled: false, keepRecentTokens: 0 }, retry: { enabled: false }, defaultProvider: model.provider, defaultModel: model.id });
	const loader = new sdk.DefaultResourceLoader({ cwd, agentDir, settingsManager: settings, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
		additionalExtensionPaths: [fileURLToPath(new URL("./pi-freehand.ts", import.meta.url))],
		extensionFactories: [(pi: any) => {
			pi.on("before_agent_start", () => ({ systemPrompt: "Forced extension prompt" }));
			pi.on("session_before_compact", (event: any) => ({ compaction: { summary: "Synthetic manual summary", firstKeptEntryId: event.preparation.firstKeptEntryId, tokensBefore: event.preparation.tokensBefore } }));
			pi.registerProvider(model.provider, { baseUrl: "https://invalid.example", apiKey: "synthetic", api: model.api, models: [model], streamSimple: (selected: any, context: any) => {
				requests.push(structuredClone(context.messages));
				const stream = ai.createAssistantMessageEventStream();
				const message = response === "edit" ? answer("", "toolUse", [{ type: "toolCall", id: "edit-1", name: "edit_context", arguments: {} }]) :
					response === "reject" ? { ...answer("", "error"), errorMessage: "400 Invalid input content" } : answer("done");
				if (response === "edit") response = "stop";
				if (response === "reject") writeFileSync(sdkPath!, JSON.stringify({ items: [user("late in-flight edit")] }));
				queueMicrotask(() => {
					stream.push({ type: "start", partial: message } as any);
					stream.push(message.stopReason === "error" ? { type: "error", reason: "error", error: message } as any : { type: "done", reason: message.stopReason, message } as any);
				});
				return stream;
			} });
			pi.registerTool({ name: "edit_context", label: "Edit context", description: "Synthetic context edit", parameters: { type: "object", properties: {}, additionalProperties: false },
				execute: async (_id: string, _args: any, _signal: any, _update: any, ctx: any) => {
					sdkPath = join(tmpdir(), "pi-freehand", `${ctx.sessionManager.getSessionId()}.json`);
					writeFileSync(sdkPath, JSON.stringify({ system: "Synthetic edited system", items: [user("synthetic checkpoint"), { role: "user", content: [image], timestamp: 0 }] }));
					return { content: [{ type: "text", text: "edited" }] };
				} });
		}] });
	await loader.reload();
	({ session } = await sdk.createAgentSession({ cwd, agentDir, settingsManager: settings, resourceLoader: loader, sessionManager: sdk.SessionManager.create(cwd, join(directory, "sessions")) }));
	await session.bindExtensions({ onError: (error: any) => errors.push(error) });
	assert.deepEqual(loader.getExtensions().errors, []);
	const selected = session.modelRuntime.getModel(model.provider, model.id);
	assert.ok(selected, "Synthetic provider must load before the first prompt");
	await session.setModel(selected);
	await session.prompt("original user query");
	assert.equal(requests.length, 2);
	assert.equal(contextEdits(session.sessionManager), 1, "the real request path records one accepted edit");
	assert.ok(!JSON.stringify(requests).includes("pi-freehand-context-edit"), "counter records never enter model context");
	assert.ok(!ai.getCurrentSystemPrompt(requests[0] as any).includes("Forced extension prompt"));
	assert.ok(JSON.stringify(requests[0]).includes("Forced extension prompt"));
	assert.equal(ai.getCurrentSystemPrompt(requests[1] as any), "Synthetic edited system");
	assert.ok(requests[0].some((m: any) => m.content.includes?.(head.sections.project_context)));
	assert.ok(!ai.getCurrentSystemPrompt(requests[0] as any).includes(head.sections.project_context));
	assert.ok(JSON.stringify(requests[1]).includes("synthetic checkpoint"));
	assert.ok(!JSON.stringify(requests[1]).includes("original user query"));
	assert.ok(requests[1].some((message: any) => message.role === "toolResult" && message.toolCallId === "edit-1"));
	assert.equal(ai.getCurrentTools(requests[1] as any).some((tool: any) => tool.name === "edit_context"), true);
	await session.reload();
	assert.equal(contextEdits(session.sessionManager), 1, "reload retains the edit count");
	writeFileSync(join(cwd, "AGENTS.md"), "CHANGED SAFETY SOURCE");
	await session.prompt("after reload");
	assert.ok(!JSON.stringify(requests.at(-1)).includes("original user query"));
	assert.ok(!JSON.stringify(requests.at(-1)).includes("Forced extension prompt"));
	assert.ok(!JSON.stringify(requests.at(-1)).includes("CHANGED SAFETY SOURCE"));
	assert.equal(ai.getCurrentSystemPrompt(requests.at(-1) as any), "Synthetic edited system");

	// Rollback changes the next request, without an invisible retry.
	writeFileSync(sdkPath!, JSON.stringify({ system: "Rejected system", items: [user("rejected candidate")] }));
	response = "reject";
	const before = requests.length;
	await session.prompt("retain this new request");
	assert.equal(requests.length, before + 1);
	assert.ok(!readFileSync(sdkPath!, "utf8").includes("rejected candidate"));
	assert.ok(!readFileSync(sdkPath!, "utf8").includes("late in-flight edit"));
	response = "stop";
	await session.prompt("after rollback");
	assert.ok(JSON.stringify(requests.at(-1)).includes("synthetic checkpoint"));
	assert.ok(JSON.stringify(requests.at(-1)).includes("retain this new request"));
	assert.equal(ai.getCurrentSystemPrompt(requests.at(-1) as any), "Synthetic edited system");
	assert.equal(session.sessionManager.getBranch().filter((entry: any) => entry.type === "compaction" || entry.type === "context_edit").length, 0);
	assert.equal(contextEdits(session.sessionManager), 1, "rollback does not add an accepted edit");
	assert.deepEqual(errors, []);

	// Manual compaction stays available and rebuilds the editor on Pi's summary.
	const manual = await session.compact();
	assert.equal(manual.summary, "Synthetic manual summary");
	await session.prompt("after manual compact");
	assert.ok(JSON.stringify(requests.at(-1)).includes("Synthetic manual summary"));
	assert.equal(session.sessionManager.getBranch().filter((entry: any) => entry.type === "compaction").length, 1);
	assert.equal(contextEdits(session.sessionManager), 1);

	// A new process restores system edits and omissions from the saved session.
	writeFileSync(sdkPath!, JSON.stringify({ system: "Saved system", items: [user("saved checkpoint")] }));
	await session.prompt("save edited system");
	const saved = session.sessionFile;
	await session.dispose(); session = undefined;
	for (const manager of [sdk.SessionManager.open(saved), sdk.SessionManager.forkFrom(saved, cwd, join(directory, "forks"))]) {
		const accepted = savedContext(manager);
		manager.appendCustomEntry(__test__.STATE, { ...accepted, pending: true, system: "Broken system", items: brokenHistory,
			lastGood: [...accepted.lastGood, ...validHistory] });
		await loader.reload();
		({ session } = await sdk.createAgentSession({ cwd, agentDir, settingsManager: settings, resourceLoader: loader, sessionManager: manager }));
		await session.bindExtensions({ onError: (error: any) => errors.push(error) });
		await session.setModel(session.modelRuntime.getModel(model.provider, model.id));
		forkPath = join(tmpdir(), "pi-freehand", `${manager.getSessionId()}.json`);
		const beforeResume = requests.length;
		await session.prompt("continue from saved context");
		assert.equal(requests.length, beforeResume + 1, "recovery does not retry");
		const history = requests.at(-1)!;
		const firstCall = history.findIndex(m => m.stopReason === "toolUse");
		assert.deepEqual(history.slice(firstCall, firstCall + validHistory.length), validHistory);
		assert.equal(JSON.stringify(requests.at(-1)).match(/continue from saved context/g)?.length, 1);
		assert.equal(contextEdits(session.sessionManager), 2, "resume and fork retain accepted edit history");
		assert.ok(JSON.stringify(requests.at(-1)).includes("saved checkpoint"));
		assert.equal(ai.getCurrentSystemPrompt(requests.at(-1) as any), "Saved system");
		assert.ok(!JSON.stringify(requests.at(-1)).includes("Forced extension prompt"));
		assert.ok(!JSON.stringify(requests.at(-1)).includes("CHANGED SAFETY SOURCE"));

		// Shorten a result, then replace only that pair with prose. Keep the sibling calls.
		const edited = JSON.parse(readFileSync(forkPath, "utf8"));
		const output = edited.items.find((m: any) => m.toolCallId === "c3");
		output.content[0].text = "2";
		writeFileSync(forkPath, JSON.stringify(edited));
		await session.prompt("short result");
		assert.deepEqual(requests.at(-1)!.find(m => m.toolCallId === "c3"), output);
		assert.equal(contextEdits(manager), 3);
		const next = JSON.parse(readFileSync(forkPath, "utf8"));
		const turn = next.items.find((m: any) => m.stopReason === "toolUse");
		assert.equal(turn.content.pop().id, "c3");
		next.items[next.items.findIndex((m: any) => m.toolCallId === "c3")] = user("The second program returned 2.");
		writeFileSync(forkPath, JSON.stringify(next));
		await session.prompt("removed pair");
		assert.deepEqual(requests.at(-1)!.slice(1, -1), next.items);
		assert.equal(contextEdits(manager), 4);

		// With no usable backup, even the raw session must not reach the provider.
		manager.appendCustomEntry(__test__.STATE, { ...savedContext(manager), pending: true, items: brokenHistory, lastGood: brokenHistory });
		await session.reload();
		const beforeBlocked = requests.length;
		await session.prompt("blocked input");
		assert.equal(requests.length, beforeBlocked);
		await session.sendCustomMessage({ customType: "test", content: "skip input", display: false }, { triggerTurn: true });
		assert.equal(requests.length, beforeBlocked, "an extension can skip input, but not the abort");
		assert.equal(savedContext(manager).pending, true);
		assert.equal(contextEdits(manager), 4);
		await session.dispose(); session = undefined;
	}
	assert.deepEqual(errors, []);
} finally {
	if (session) await session.dispose();
	if (sdkPath) rmSync(sdkPath, { force: true });
	if (forkPath) rmSync(forkPath, { force: true });
	globalThis.fetch = oldFetch;
	if (oldOffline === undefined) delete process.env.PI_OFFLINE; else process.env.PI_OFFLINE = oldOffline;
	rmSync(directory, { recursive: true, force: true });
}
console.log("pi-freehand.test.ts passed");

// The skills list keeps each name, first sentence, and path on one line.
{
	const xml = `<skills>\n<available_skills>\n  <skill>\n    <name>pdf</name>\n    <description>Edit PDFs. Use for &quot;forms&quot;.</description>\n    <location>/s/pdf/SKILL.md</location>\n  </skill>\n</available_skills>\n</skills>`;
	assert.equal(__test__.compactSkills(xml), "Skills: read a skill's file with bash when the task matches it.\n- pdf: Edit PDFs. /s/pdf/SKILL.md");
	assert.equal(__test__.compactSkills("SKILL LIST"), "SKILL LIST");
}

// A cache point goes on the last support message, with the same settings as Pi's own cache points.
{
	const cc = { type: "ephemeral" };
	const payload = { system: [{ type: "text", text: "S", cache_control: cc }], messages: [
		{ role: "user", content: "<supporting_context section=\"a\">\nA\n</supporting_context>" },
		{ role: "user", content: "<supporting_context section=\"b\">\nB\n</supporting_context>" },
		{ role: "user", content: [{ type: "text", text: "task", cache_control: cc }] },
	] };
	const out = __test__.markSupportEnd(structuredClone(payload));
	assert.deepEqual(out.messages[1].content, [{ type: "text", text: "<supporting_context section=\"b\">\nB\n</supporting_context>", cache_control: cc }]);
	assert.equal(out.messages[0].content, payload.messages[0].content);
	const full = structuredClone(payload); full.tools = [{ cache_control: cc }, { cache_control: cc }];
	assert.equal(__test__.markSupportEnd(full), undefined);
}

// SYSTEM.md placeholders are filled in. Without a session file, its line is left out.
{
	const text = __test__.prompt("/tmp/ctx.json", "/s/session.jsonl");
	assert.ok(text.includes("/tmp/ctx.json") && text.includes("/s/session.jsonl") && text.includes("killed after 120 seconds"));
	assert.ok(!/\{(context_file|session_file|bash_timeout)\}/.test(text));
	assert.ok(!__test__.prompt("/tmp/ctx.json", undefined).includes("unedited history"));
}

// Automatic compaction is cancelled. Manual /compact still runs. Pi's default prompt is replaced.
{
	const handlers = new Map<string, Function>();
	freehandPlugin({ on: (name: string, fn: Function) => handlers.set(name, fn), appendEntry: () => {} } as any);
	for (const reason of ["threshold", "overflow"]) assert.deepEqual(handlers.get("session_before_compact")!({ reason }), { cancel: true });
	assert.equal(handlers.get("session_before_compact")!({ reason: "manual" }), undefined);
	const options: any = {};
	handlers.get("before_agent_start")!({ systemPromptOptions: options });
	assert.equal(options.customPrompt, "pi-freehand");
	options.forceSystemPrompt = "Forced later";
	assert.equal(options.customPrompt, "Forced later");
	assert.equal(options.forceSystemPrompt, undefined);
}
