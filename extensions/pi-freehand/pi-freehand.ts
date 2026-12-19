import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { getCurrentSystemMessage } from "@earendil-works/pi-ai";
import { convertToLlm, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

type Message = { role: string; content: any; timestamp: number; [key: string]: any };
type State = {
	version: 2;
	system: string;
	lastGoodSystem: string;
	systemDefault: boolean;
	lastGoodSystemDefault: boolean;
	cursor: string | null;
	items: Message[];
	lastGood: Message[];
	pending: boolean;
	support: Record<string, string>;
};
const STATE = "freehand-transcript-v1";
const BASH_TIMEOUT_S = 120;
// The freehand system text. {context_file}, {session_file} and {bash_timeout} are filled in per session.
const SYSTEM = readFileSync(new URL("./SYSTEM.md", import.meta.url), "utf8").trim();
// Replaces Pi's default prompt, which describes Pi's own tools and docs. It is not copied into the context.
const DEFAULT_PREAMBLE = "pi-freehand";
const clone = <T>(value: T): T => structuredClone(value);
const encode = (value: { system: string; items: Message[] }) => JSON.stringify({ system: value.system, items: value.items }, null, 1);
const object = (value: any) => value !== null && typeof value === "object" && !Array.isArray(value);
const zeroUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });

function validateItems(value: unknown, model: any): Message[] {
	if (!Array.isArray(value)) throw new Error('Expected {"items": [...]} or a message array.');
	const calls = new Map<string, string>();
	const used = new Set<string>();
	return value.map((raw, index) => {
		const fail = (reason: string): never => { throw new Error(`Message ${index}: ${reason}`); };
		if (!object(raw) || !["user", "assistant", "toolResult"].includes(raw.role)) fail("expected user, assistant, or toolResult role.");
		const message = clone(raw) as Message;
		message.timestamp ??= 0;
		if (!Number.isFinite(message.timestamp)) fail("timestamp must be a finite number.");
		if (calls.size && message.role !== "toolResult") fail("tool results must follow their calls before another message.");
		if (typeof message.content === "string") {
			if (message.role !== "user") fail("assistant and toolResult content must be arrays.");
		} else {
			if (!Array.isArray(message.content)) fail("content must be text or a content array.");
			for (const block of message.content) {
				if (!object(block)) fail("content blocks must be objects.");
				if (block.type === "text" && typeof block.text === "string") continue;
				if (block.type === "image" && message.role !== "assistant") {
					if (!["image/png", "image/jpeg", "image/gif", "image/webp"].includes(block.mimeType) ||
						typeof block.data !== "string" || !block.data.length || block.data.length % 4 !== 0 ||
						!/^[A-Za-z0-9+/]+={0,2}$/.test(block.data)) fail("images need a supported mimeType and inline base64 data.");
					continue;
				}
				if (block.type === "thinking" && message.role === "assistant" && typeof block.thinking === "string") continue;
				if (block.type === "toolCall" && message.role === "assistant") {
					if (typeof block.id !== "string" || !block.id || used.has(block.id) ||
						typeof block.name !== "string" || !block.name || !object(block.arguments)) fail("tool calls need unique IDs, names, and complete argument objects.");
					// Pi replays codemode as a grammar tool, not a JSON function call.
					if (block.name === "codemode" && typeof block.arguments.code !== "string") fail("codemode requires arguments.code to be a string.");
					calls.set(block.id, block.name);
					used.add(block.id);
					continue;
				}
				fail("unsupported or malformed content block.");
			}
		}
		if (message.role === "toolResult") {
			if (!calls.has(message.toolCallId) || calls.get(message.toolCallId) !== message.toolName) fail("tool result has no matching call.");
			calls.delete(message.toolCallId);
			message.isError ??= false;
			if (typeof message.isError !== "boolean") fail("isError must be a boolean.");
		}
		if (message.role === "assistant") {
			message.api ??= model?.api;
			message.provider ??= model?.provider;
			message.model ??= model?.id;
			if (![message.api, message.provider, message.model].every((field) => typeof field === "string" && field.length)) fail("assistant model metadata is missing.");
			message.usage ??= zeroUsage();
			if (!object(message.usage) || !["input", "output", "cacheRead", "cacheWrite"].every((key) => Number.isFinite(message.usage[key]) && message.usage[key] >= 0)) fail("usage counts must be non-negative numbers.");
			message.stopReason ??= message.content.some((block: any) => block.type === "toolCall") ? "toolUse" : "stop";
			if (!["stop", "toolUse", "length", "error", "aborted"].includes(message.stopReason)) fail("invalid stopReason.");
		}
		if (index === value.length - 1 && calls.size) fail("tool calls have no results.");
		return message;
	});
}

// One line per skill instead of Pi's XML block: about a third of the size, same names and paths.
function compactSkills(text: string): string {
	const skills = [...text.matchAll(/<skill>\s*<name>([\s\S]*?)<\/name>\s*<description>([\s\S]*?)<\/description>\s*<location>([\s\S]*?)<\/location>\s*<\/skill>/g)];
	if (!skills.length) return text;
	const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
	const lines = skills.map(([, name, description, location]) => {
		const first = unescape(description.trim()).split(/(?<=\.)\s/)[0];
		return `- ${name.trim()}: ${first} ${location.trim()}`;
	});
	return ["Skills: read a skill's file with bash when the task matches it.", ...lines].join("\n");
}

// A cache point after the last support message: a context edit later in the file then reuses that prefix.
// Anthropic allows 4 cache points. Pi uses up to 3 (system, last tool, last message).
function markSupportEnd(payload: any): any {
	const messages = payload?.messages;
	if (!Array.isArray(messages)) return undefined;
	const marker = JSON.stringify(payload).match(/"cache_control":(\{[^}]*\})/);
	if (!marker || (JSON.stringify(payload).match(/"cache_control"/g) ?? []).length >= 4) return undefined;
	const text = (m: any) => typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((b: any) => b.text ?? "").join("") : "";
	let last = -1;
	messages.forEach((m: any, i: number) => { if (m.role === "user" && text(m).startsWith("<supporting_context")) last = i; });
	// The last message already has a cache point.
	if (last < 0 || last === messages.length - 1) return undefined;
	const m = messages[last];
	if (typeof m.content === "string") m.content = [{ type: "text", text: m.content }];
	const block = m.content.at(-1);
	if (!block || block.type !== "text" || block.cache_control) return undefined;
	block.cache_control = JSON.parse(marker[1]);
	return payload;
}

const fmt = (value: number) => Math.round(value).toLocaleString("en-US");

function meterLine(ctx: ExtensionContext, turn: number, startedAt: number, notes: string[]): string {
	let input = 0;
	let cached = 0;
	let output = 0;
	let cost = 0;
	for (const entry of ctx.sessionManager.getBranch() as any[]) {
		const usage = entry.type === "message" && entry.message?.role === "assistant" ? entry.message.usage : undefined;
		if (!usage) continue;
		input += (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
		cached += usage.cacheRead ?? 0;
		output += usage.output ?? 0;
		cost += usage.cost?.total ?? 0;
	}
	const usage = ctx.getContextUsage();
	const context = usage ? `${usage.tokens == null ? "?" : fmt(usage.tokens)} / ${fmt(usage.contextWindow)}` : "?";
	const minutes = ((Date.now() - startedAt) / 60000).toFixed(1);
	return [`[pi] turn ${turn}`, `context ${context} tokens`, `total in ${fmt(input)} (cached ${fmt(cached)}) out ${fmt(output)}`, `$${cost.toFixed(2)}`, `${minutes} min elapsed`, ...notes].join(" | ");
}

function inputRejected(status: number | undefined, error: string): boolean {
	if (/\b429\b|rate.?limit|overload|network|timed? ?out|connection|abort|reasoning_effort|\beffort\b|context.{0,30}(?:length|window|limit)|maximum context|prompt is too long/i.test(error)) return false;
	const input = /\b(?:input|messages|content|image|tool.?call|function.?call|signature|encrypted)\b/i.test(error);
	if ((status === 400 || /\b400\b/.test(error)) && input) return true;
	if ((status === 422 || /\b422\b/.test(error)) && /(?:messages|input).*content/i.test(error) && /missing|invalid|unknown/i.test(error)) return true;
	return /no tool call found for function call output|unexpected tool_use_id|tool_use.*tool_result|tool_result.*tool_use/i.test(error);
}

function prompt(path: string, sessionFile: string | undefined): string {
	return SYSTEM.split("\n")
		.filter((line) => sessionFile || !line.includes("{session_file}"))
		.join("\n")
		.replaceAll("{context_file}", path)
		.replaceAll("{session_file}", sessionFile ?? "")
		.replaceAll("{bash_timeout}", String(BASH_TIMEOUT_S));
}

export default function (pi: ExtensionAPI) {
	let state: State | undefined;
	let restoreBlocked = false;
	let written: string | undefined;
	let status: number | undefined;
	let tools: unknown[] = [];
	let dirty = false;
	let notes: string[] = [];
	let turn = 0;
	let warned = false;
	let startedAt = Date.now();
	const path = (ctx: ExtensionContext) => {
		const id = ctx.sessionManager.getSessionId();
		const name = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : createHash("sha256").update(id).digest("hex");
		return join(tmpdir(), "pi-freehand", `${name}.json`);
	};
	const notify = (ctx: ExtensionContext, text: string) => { notes.push(text); ctx.ui.notify(text, "warning"); };
	const persist = () => {
		if (state && dirty) { pi.appendEntry(STATE, clone(state)); dirty = false; }
	};
	const read = (ctx: ExtensionContext) => {
		try { return readFileSync(path(ctx), "utf8"); }
		catch (error: any) { if (error.code !== "ENOENT") notify(ctx, `Cannot read context file: ${error.message}`); }
	};
	const write = (ctx: ExtensionContext) => {
		if (!state) return;
		try {
			const target = path(ctx);
			mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
			const text = encode(state);
			const dir = lstatSync(dirname(target));
			if (!dir.isDirectory() || (process.getuid && (dir.uid !== process.getuid() || (dir.mode & 0o077)))) throw new Error("The context directory must be private.");
			const temp = `${target}.${randomUUID()}.tmp`;
			writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
			renameSync(temp, target);
			written = text;
		} catch (error: any) { notify(ctx, `Cannot save context file: ${error.message}`); }
	};
	const rollback = (target: State) => {
		target.items = clone(target.lastGood);
		target.system = target.lastGoodSystem;
		target.systemDefault = target.lastGoodSystemDefault;
		target.pending = false;
		dirty = true;
	};
	const restore = (_event: unknown, ctx: ExtensionContext) => {
		state = undefined;
		restoreBlocked = false;
		// Branch changes must not adopt the previous branch's temporary file.
		written = undefined;
		dirty = false;
		notes = [];
		const branch = ctx.sessionManager.getBranch() as any[];
		const entry = branch.findLast((entry) => entry.type === "custom" && entry.customType === STATE);
		if (!entry || entry.data?.reset) return;
		try {
			const data = entry.data;
			// Old accepted records without default flags rebuild the prompt on fork, not the raw history.
			const legacyDefaults = data?.version === 1 ||
				(data?.pending === false && data.systemDefault === undefined && data.lastGoodSystemDefault === undefined);
			const systemDefault = legacyDefaults || data?.systemDefault;
			const lastGoodSystemDefault = legacyDefaults || data?.lastGoodSystemDefault;
			if (![1, 2].includes(data?.version) || typeof data.pending !== "boolean" || !object(data.support) ||
				!Object.values(data.support).every((value) => typeof value === "string") ||
				typeof systemDefault !== "boolean" || typeof lastGoodSystemDefault !== "boolean" ||
				(data.version === 2 && (typeof data.system !== "string" || typeof data.lastGoodSystem !== "string")) ||
				(data.cursor !== null && !branch.some((item) => item.id === data.cursor))) throw new Error("Invalid saved transcript state.");
			const initial = prompt(path(ctx), ctx.sessionManager.getSessionFile());
			const saved: State = {
				version: 2, cursor: data.cursor, support: clone(data.support), pending: data.pending,
				system: systemDefault ? initial : data.system, systemDefault,
				lastGoodSystem: lastGoodSystemDefault ? initial : data.lastGoodSystem, lastGoodSystemDefault,
				items: [], lastGood: validateItems(data.lastGood, ctx.model),
			};
			dirty = legacyDefaults || saved.system !== data.system || saved.lastGoodSystem !== data.lastGoodSystem;
			try {
				saved.items = validateItems(data.items, ctx.model);
			} catch (error: any) {
				if (!saved.pending) throw error;
				rollback(saved);
				notify(ctx, `Saved context edit rejected. Last accepted context restored. ${error.message}`);
			}
			state = saved;
		} catch (error: any) {
			restoreBlocked = true;
			notify(ctx, `Cannot restore saved context: ${error.message} Select an earlier branch with /tree or start a new session.`);
		}
	};
	const edits = (ctx: ExtensionContext) => {
		if (!state || written === undefined) return;
		const text = read(ctx);
		if (text === undefined || text === written) return;
		try {
			const data = JSON.parse(text);
			const items = validateItems(Array.isArray(data) ? data : data?.items, ctx.model);
			const system = object(data) && "system" in data ? data.system : state.system;
			if (typeof system !== "string") throw new Error("system must be a string.");
			if (encode({ system, items }) === encode(state)) return;
			if (!state.pending) { state.lastGood = clone(state.items); state.lastGoodSystem = state.system; state.lastGoodSystemDefault = state.systemDefault; }
			state.items = items;
			if (system !== state.system) state.systemDefault = false;
			state.system = system;
			state.pending = true;
			dirty = true;
			notes.push("edited transcript loaded");
		} catch (error: any) { notify(ctx, `Context edit rejected. Previous context kept. ${error.message}`); }
	};
	const append = (items: Message[]) => {
		state!.items.push(...clone(items));
		if (state!.pending) state!.lastGood.push(...clone(items));
		else state!.lastGood = clone(state!.items);
	};
	const sync = (ctx: ExtensionContext) => {
		const branch = ctx.sessionManager.getBranch() as any[];
		const positions = new Map(branch.map((entry, index) => [entry.id, index]));
		const frontier = state!.cursor === null ? -1 : positions.get(state!.cursor);
		if (frontier === undefined) throw new Error("The transcript source is not on the active branch.");
		const incoming = ctx.sessionManager.buildSessionProjection().entries
			.filter((entry) => (positions.get(entry.sourceEntry.id) ?? -1) > frontier)
			.flatMap((entry) => convertToLlm(entry.messages))
			.filter((message) => message.role !== "system" && !(message.role === "assistant" && ["error", "aborted"].includes(message.stopReason)));
		append(incoming as Message[]);
		state!.cursor = branch.at(-1)?.id ?? null;
	};

	// Like native freehand: a forgotten timeout must not stall the run or expire the prompt cache.
	pi.on("tool_call", (event) => {
		if (event.toolName === "bash" && (event.input as any).timeout === undefined) (event.input as any).timeout = BASH_TIMEOUT_S;
	});
	pi.on("before_agent_start", (event) => {
		const options = event.systemPromptOptions as any;
		// Pi applies a forced prompt after context_with_system, which would bypass the editable system text.
		// Later handlers can still force one, so a setter turns each forced prompt into editable support text.
		const forced = options.forceSystemPrompt;
		if (!options.customPrompt) options.customPrompt = DEFAULT_PREAMBLE;
		Object.defineProperty(options, "forceSystemPrompt", { configurable: true, enumerable: false, get: () => undefined,
			set: (value: unknown) => { if (typeof value === "string") options.customPrompt = value; } });
		if (forced !== undefined) options.forceSystemPrompt = forced;
	});
	// The model manages its own context. Manual /compact still works.
	pi.on("session_before_compact", (event) => (event as any).reason === "manual" ? undefined : { cancel: true });
	let unsubscribeSnapshot: (() => void) | undefined;
	pi.on("session_start", (event, ctx) => {
		restore(event, ctx);
		unsubscribeSnapshot?.();
		unsubscribeSnapshot = pi.events?.on("pi-freehand:context", (data) => {
			const request = data as { sessionId: string; messages?: Message[]; error?: string };
			if (request?.sessionId !== ctx.sessionManager.getSessionId()) return;
			if (restoreBlocked) request.error = "Freehand cannot restore this branch. Select an earlier branch or start a new session.";
			else if (state) request.messages = clone(state.lastGood);
		});
	});
	pi.on("session_tree", restore);
	pi.on("input", (_event, ctx) => {
		if (!restoreBlocked) return;
		ctx.ui.notify("Freehand blocked this request. Select an earlier branch with /tree or start a new session.", "warning");
		return { action: "handled" };
	});
	pi.on("session_compact", () => {
		state = undefined;
		restoreBlocked = false;
		written = undefined;
		pi.appendEntry(STATE, { version: 2, reset: true });
	});
	pi.on("agent_start", () => { turn = 0; startedAt = Date.now(); });
	pi.on("before_provider_request", (event) => {
		status = undefined;
		return markSupportEnd((event as any).payload);
	});
	pi.on("after_provider_response", (event) => { status = event.status; });
	pi.on("message_end", (event, ctx) => {
		if (!state || event.message.role !== "assistant") return;
		if (event.message.stopReason === "error") {
			if (state.pending && inputRejected(status, event.message.errorMessage ?? "")) {
				rollback(state);
				notify(ctx, `The provider rejected the context edit. Last accepted context restored. No automatic retry. ${event.message.errorMessage ?? ""}`);
				persist();
				write(ctx);
			}
		} else if (event.message.stopReason !== "aborted") {
			const acceptedEdit = state.pending;
			if (acceptedEdit) dirty = true;
			state.pending = false;
			state.lastGood = clone(state.items);
			state.lastGoodSystem = state.system;
			state.lastGoodSystemDefault = state.systemDefault;
			if (acceptedEdit) {
				persist();
				pi.appendEntry("pi-freehand-context-edit", {});
			}
		}
	});
	pi.on("context_with_system", (event, ctx) => {
		// Continuations can skip input. Pi catches hook errors and would keep the raw history.
		if (restoreBlocked) {
			ctx.abort();
			return { messages: [{ role: "system", content: "", timestamp: 0 }] };
		}
		const head = getCurrentSystemMessage(event.messages as any);
		if (!head) throw new Error("Freehand needs a leading system message.");
		tools = head.toolsAdded ?? [];
		if (!state) {
			const system = prompt(path(ctx), ctx.sessionManager.getSessionFile());
			state = { version: 2, system, lastGoodSystem: system, systemDefault: true, lastGoodSystemDefault: true, cursor: null, items: [], lastGood: [], pending: false, support: {} };
			dirty = true;
		}
		else edits(ctx);
		const support: Record<string, string> = {};
		const preamble = [head.content, head.sections?.preamble].filter((text) => typeof text === "string" && text.length).join("\n\n");
		if (preamble && preamble !== DEFAULT_PREAMBLE) support.preamble = preamble;
		// Like native freehand's <environment> block: saves a tool call to learn the date.
		support.environment = `date: ${new Date().toISOString().slice(0, 10)}\nos: ${process.platform} (${process.arch})\nshell: bash`;
		for (const [name, text] of Object.entries(head.sections ?? {})) {
			if (typeof text === "string" && !["preamble", "editable-context", "freehand-trial"].includes(name)) support[name] = name === "skills" ? compactSkills(text) : text;
		}
		// Request-only reminders have no session entry. Make their text editable once, not once per turn.
		const stored = new Set(ctx.sessionManager.buildSessionProjection().entries.flatMap(entry => entry.messages.filter(message => message.role === "custom").map(message => JSON.stringify(message))));
		for (const message of event.messages) {
			if (message.role === "custom" && !stored.has(JSON.stringify(message)) && typeof message.content === "string") support[`request:${message.customType}`] = message.content;
		}
		for (const [key, text] of Object.entries(support)) {
			// Remember imported sections even after removal, so source changes cannot restore them.
			if (!text.length || Object.hasOwn(state.support, key)) continue;
			append([{ role: "user", content: `<supporting_context section=${JSON.stringify(key)}>\n${text}\n</supporting_context>`, timestamp: 0 }]);
			state.support[key] = text;
			dirty = true;
		}
		sync(ctx);
		persist();
		write(ctx);
		return { messages: [{ role: "system", content: state.system, toolsAdded: head.toolsAdded ?? [], timestamp: head.timestamp }, ...clone(state.items)] as any };
	});
	pi.on("turn_end", (event, ctx) => {
		if (!state) return;
		edits(ctx);
		sync(ctx);
		persist();
		write(ctx);
		turn++;
		const chars = (value: unknown) => Math.ceil(JSON.stringify(value, (_key, v) => v?.type === "image" ? { ...v, data: "[image data]" } : v).length / 4);
		// Like native freehand: the real size of the last request plus its reply and the new tool results.
		// Characters / 4 undercounts by about 25%, so the model only sees an estimate after an edit.
		const usage = (event as any).message?.usage;
		const real = !state.pending && usage ? (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0) + (usage.output ?? 0) : 0;
		const tokens = real ? real + chars(event.toolResults ?? []) : chars([state.system, tools, state.items]);
		const contextWindow = ctx.model?.contextWindow ?? 0;
		const meter = meterLine({ ...ctx, getContextUsage: () => ({ tokens, contextWindow, percent: contextWindow ? tokens / contextWindow * 100 : 0 }) }, turn, startedAt, notes)
			.replace("| context ", real ? "| context " : "| estimated context ");
		// Warn once when the context passes 70%, then on every turn above 85%: repeated nudges caused shallow edits.
		const share = contextWindow ? tokens / contextWindow : 0;
		if (share < 0.7) warned = false;
		const warn = share >= 0.85 || (share >= 0.7 && !warned);
		if (warn) warned = true;
		const warning = warn
			? ` | context is ${Math.round(tokens / contextWindow * 100)}% of the window. Requests fail when it is full, so edit ${path(ctx)} now. Each edit makes the next request write the whole context to the cache again, so edit rarely and deeply: keep only what you still need and bring the context under ${Math.round(contextWindow * 0.4 / 1000)}k tokens.`
			: "";
		notes = [];
		// A meter after the final answer hides that answer from print mode, and the model cannot act on it.
		if (!event.toolResults?.length) return;
		return { entries: [...event.entries, { type: "custom_message", customType: "freehand-meter", content: meter + warning, display: false }] };
	});
	pi.on("session_shutdown", (_event, ctx) => {
		unsubscribeSnapshot?.();
		if (!state) return;
		edits(ctx);
		sync(ctx);
		persist();
		write(ctx);
	});
}

export const __test__ = { validateItems, inputRejected, prompt, compactSkills, markSupportEnd, STATE };
