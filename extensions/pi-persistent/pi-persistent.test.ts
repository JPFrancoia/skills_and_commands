import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import persistent from "./pi-persistent.ts";

const model = {
	provider: "openai-codex", id: "gpt-6.3-astra", api: "openai-codex-responses", name: "Offline Astra",
	contextWindow: 272000, maxTokens: 128000, reasoning: true, input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	compat: { supportsMidConvoEffort: true, supportsMidConvoSystemMessages: true, supportsAdditionalTools: true },
};
const handlers: Record<string, Function> = {};
const tools: Record<string, any> = {};
let active = ["bash", "codemode"];
let command: Function;
let aborts = 0;
let pending = false;
let idle = true;
let badge: string | undefined;
const notices: string[] = [];
const ctx = {
	model, isIdle: () => idle, abort: () => { aborts++; }, hasPendingMessages: () => pending,
	ui: { setStatus: (_: string, text?: string) => { badge = text; }, notify: (text: string) => { notices.push(text); } },
};
persistent({
	on: (name: string, fn: Function) => { handlers[name] = fn; },
	registerTool: (tool: any) => { tools[tool.name] = tool; },
	registerCommand: (name: string, cmd: any) => { assert.equal(name, "persistent"); command = cmd.handler; },
	getActiveTools: () => active, setActiveTools: (names: string[]) => { active = names; },
} as any);
const emit = (name: string, event = {}) => handlers[name](event, ctx);
const run = (arg: string) => command(arg, ctx);
const start = () => { idle = false; emit("before_agent_start"); };
const settle = (aborted = false) => { idle = true; emit("agent_settled", { aborted }); };
const user = (content: string) => ({ role: "user", content });
const body = {
	model: model.id, reasoning: { effort: "high", summary: "auto" }, tools: ["unchanged"],
	input: [ { role: "developer", content: "Freehand" }, user("try"),
		{ type: "configuration_update", reasoning: { effort: "high" } },
		{ type: "configuration_update", reasoning: { effort: "medium", other: true } } ],
};
const request = (payload: any = body) => emit("before_provider_request", { payload });
const clock = async () => (await tools.persistent_clock.execute()).details;
const sleep = (duration_ms: number, signal?: AbortSignal) => tools.persistent_sleep.execute("s", { duration_ms, next: "Check CI" }, signal, undefined, ctx);
const realNow = Date.now;
let now = Date.parse("2026-12-01T00:00:00Z");
Date.now = () => now;
try {
	emit("session_start");
	start(); assert.equal(request(), undefined); settle();
	for (const invalid of ["0m", "-2h", "1.2h", "10", "bogus", "999999999999999999h"]) await run(invalid);
	assert.equal(badge, undefined);
	await command!("on", { ...ctx, model: { ...model, provider: "openai" } });
	assert.deepEqual(active, ["bash", "codemode"]);
	await run("");
	assert.deepEqual(active, ["bash", "codemode", "persistent_clock", "persistent_sleep"]);
	assert.equal(request(), undefined, "no task, no injection");
	start();
	assert.equal(request({ ...body, model: "other" }), undefined);
	const original = structuredClone(body);
	const first = request();
	assert.deepEqual(body, original);
	assert.deepEqual(first.tools, body.tools);
	assert.deepEqual(first.reasoning, { effort: "disabled", summary: "auto" });
	assert.deepEqual(first.input[0], body.input[0]);
	assert.match(first.input[1].content, /keep going/);
	assert.doesNotMatch(first.input[1].content, /{{|update_up_next|functions\.send_message/);
	assert.deepEqual(first.input[3], { type: "configuration_update", reasoning: { other: true } });
	assert.equal((await clock()).deadline, "2026-12-02 00:00:00 UTC");
	now += 1000;
	assert.deepEqual(request(), first, "a retried request retains its prefix");
	const more = { ...body, input: [...body.input, user("steer")] };
	emit("message_start", { message: user("steer") });
	const second = request(more);
	assert.deepEqual(second.input.slice(0, first.input.length), first.input);
	assert.equal((await clock()).deadline, "2026-12-02 00:00:00 UTC");
	now += 12 * 3600000 - 1000;
	assert.match(request(more).input.at(-1).content, /2026-12-02 12:00:00 UTC/);
	const refreshed = request(more);
	const third = request({ ...body, input: [...more.input, user("again")] });
	assert.deepEqual(third.input.slice(0, refreshed.input.length), refreshed.input);
	assert.match(third.input.at(-1).content, /current_time_reminder/);
	now += 48 * 3600000;
	const edited = request({ ...body, input: [user("summary")] });
	assert.match(edited.input.at(-1).content, /2026-12-04 12:00:00 UTC/);
	assert.equal(edited.input.length, 3);
	await run("off"); assert.match(notices.at(-1)!, /Esc/);
	pending = true;
	assert.equal((await sleep(10000)).details.interrupted, true);
	assert.equal((await sleep(3)).details.interrupted, false, "the same follow-up cannot repeatedly interrupt sleep");
	emit("input");
	assert.equal((await sleep(10000)).details.interrupted, true, "a second input wakes sleep");
	pending = false;
	assert.equal((await sleep(3)).details.interrupted, false);
	const controller = new AbortController();
	const waiting = sleep(5000, controller.signal);
	await run("status");
	assert.match(badge!, /Resting: Check CI/);
	controller.abort(); await assert.rejects(waiting, { name: "AbortError" });
	assert.doesNotMatch(badge!, /Resting/);
	settle(); await run("30m"); start();
	assert.match(request().input[1].content, /deadline is fixed/);
	const limit = (await clock()).deadline;
	now += 60000;
	emit("message_end", { message: { role: "assistant", stopReason: "toolUse" } });
	emit("message_start", { message: user("steer") });
	assert.equal((await clock()).deadline, limit);
	emit("message_end", { message: { role: "assistant", stopReason: "stop" } });
	emit("message_start", { message: user("new task") });
	assert.notEqual((await clock()).deadline, limit);
	now += 1800000;
	assert.equal(emit("tool_call").block, true);
	assert.equal(aborts, 1);
	settle(true);
	assert.deepEqual(active, ["bash", "codemode"]);
	await run("on"); emit("model_select", { model: { ...model, id: "other" } });
	assert.equal(badge, undefined);
	await run("on"); emit("session_tree"); assert.equal(badge, undefined);
	await run("on"); emit("session_shutdown"); emit("session_start");
	assert.deepEqual(active, ["bash", "codemode"]);
} finally { Date.now = realNow; emit("session_shutdown"); }

// Drive the installed Pi and Freehand with a synthetic provider. Use Pi's real
// Codex serializer, intercept its request before transport, then script replies.
const directory = mkdtempSync(join(tmpdir(), "pi-persistent-test-"));
const cwd = join(directory, "project");
const agentDir = join(directory, "agent");
mkdirSync(cwd); mkdirSync(agentDir);
process.env.PI_OFFLINE = "1";
process.env.PI_CODING_AGENT_DIR = agentDir;
globalThis.fetch = async () => { throw new Error("network disabled"); };
const sdk = await import("@earendil-works/pi-coding-agent");
const ai = await import("@earendil-works/pi-ai");
const codex = await import("@earendil-works/pi-ai/api/openai-codex-responses");
const requests: any[] = [];
const replies: any[] = [];
const errors: any[] = [];
const paths = ["../pi-freehand/pi-freehand.ts", "./pi-persistent.ts"].map(path => fileURLToPath(new URL(path, import.meta.url)));
const settings = sdk.SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false }, defaultProvider: model.provider, defaultModel: model.id });
const manager = sdk.SessionManager.inMemory(cwd);
const transcript = join(tmpdir(), "pi-freehand", `${manager.getSessionId()}.json`);
const fixture = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "offline" } })).toString("base64");
const loader = new sdk.DefaultResourceLoader({ cwd, agentDir, settingsManager: settings, noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true,
	additionalExtensionPaths: paths,
	extensionFactories: [(pi: any) => {
		pi.registerProvider(model.provider, { baseUrl: "https://invalid.example", apiKey: "fixture", api: model.api, models: [model],
			streamSimple: (selected: any, context: any, options: any) => {
				const stream = ai.createAssistantMessageEventStream();
				void (async () => {
					const built = await codex.streamSimple(selected, context, {
						apiKey: `fake.${fixture}.offline`, transport: "sse", reasoning: "high",
						onPayload: async payload => {
							requests.push(structuredClone((await options.onPayload(payload, selected)) ?? payload));
							throw new Error("Captured before transport");
						},
					}).result();
					if (!built.errorMessage?.includes("Captured before transport")) errors.push(built.errorMessage);
					const tool = replies.shift();
					const message: any = { ...built, errorMessage: undefined, stopReason: tool ? "toolUse" : "stop",
						content: tool ? [{ type: "toolCall", id: `call_${requests.length}`, name: tool.name, arguments: tool.args }] : [{ type: "text", text: "verified" }] };
					stream.push({ type: "start", partial: message });
					stream.push({ type: "done", reason: message.stopReason, message });
				})();
				return stream;
			},
		});
	}],
});
let session: any;
try {
	await loader.reload();
	({ session } = await sdk.createAgentSession({ cwd, agentDir, settingsManager: settings, resourceLoader: loader, sessionManager: manager }));
	await session.bindExtensions({ onError: (error: any) => errors.push(error) });
	assert.deepEqual(loader.getExtensions().errors, []);
	await session.setModel(session.modelRuntime.getModel(model.provider, model.id));
	await session.prompt("/persistent on");
	assert.ok(session.getActiveToolNames().includes("persistent_sleep"), JSON.stringify(errors));
	replies.push({ name: "persistent_clock", args: {} }, { name: "persistent_sleep", args: { duration_ms: 2, next: "verify" } });
	await session.prompt("monitor and verify");
	assert.deepEqual(errors, []);
	assert.equal(requests.length, 3, "no extra inference after a final");
	assert.ok(requests.every(r => r.reasoning.effort === "disabled"));
	assert.match(JSON.stringify(requests[0]), /persistent_sleep/);
	assert.match(JSON.stringify(requests[0]), /editable context/);
	assert.deepEqual(requests[1].input.slice(0, requests[0].input.length), requests[0].input);
	assert.deepEqual(requests[2].input.slice(0, requests[1].input.length), requests[1].input);
	assert.match(JSON.stringify(requests[2]), /elapsed_ms/);
	assert.doesNotMatch(readFileSync(transcript, "utf8"), /<persistent_mode>|<current_time_reminder>/);
	// Wait for Pi to start the actual sleep before steering. A queued message
	// must interrupt the wait without silently buying a fresh task budget.
	const sleeping = new Promise<void>(resolve => {
		const unsubscribe = session.subscribe((event: any) => {
			if (event.type === "tool_execution_start" && event.toolName === "persistent_sleep") {
				unsubscribe(); resolve();
			}
		});
	});
	replies.push({ name: "persistent_sleep", args: { duration_ms: 5000, next: "check build" } });
	const working = session.prompt("monitor build");
	await Promise.race([sleeping, working.then(() => { throw new Error("No sleep tool call"); })]);
	await session.steer("also check warnings");
	await working;
	const steered = JSON.stringify(requests.at(-1));
	assert.match(steered, /also check warnings/);
	assert.match(steered, /interrupted\\":true/);
	assert.deepEqual(requests[4].input.slice(0, requests[3].input.length), requests[3].input);
	assert.equal(requests[4].input.filter((item: any) => item.content?.startsWith?.("The task deadline is")).length,
		requests[3].input.filter((item: any) => item.content?.startsWith?.("The task deadline is")).length);
	await session.prompt("/persistent off");
	await session.prompt("ordinary task");
	assert.equal(requests.at(-1).reasoning.effort, "high");
	assert.doesNotMatch(JSON.stringify(requests.at(-1)), /<persistent_mode>|<current_time_reminder>/);
	await session.prompt("/persistent 1s");
	replies.push({ name: "persistent_sleep", args: { duration_ms: 8000, next: "verify" } });
	const before = requests.length;
	await session.prompt("wait until cancelled");
	assert.equal(requests.length, before + 1, "deadline aborts sleep without another request");
	assert.ok(!session.getActiveToolNames().includes("persistent_sleep"));
	assert.deepEqual(errors, []);
} finally {
	await session?.dispose();
	rmSync(transcript, { force: true });
	rmSync(directory, { recursive: true, force: true });
}
console.log("pi-persistent: lifecycle, timing, Pi + Freehand and offline Codex requests passed");
