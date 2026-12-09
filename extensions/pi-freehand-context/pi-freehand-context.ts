/**
 * pi-freehand-context — let the model edit its own context through a JSON file, as Freehand does.
 *
 * Before each model request the extension writes one item per context message to a file.
 * After each turn it turns the model's edits of that file into Pi context_edit entries.
 * A hidden meter message after each turn shows context size, tokens, cost, and elapsed time.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionAPI, ExtensionContext, SessionBoundaryDraft } from "@earendil-works/pi-coding-agent";

type Block = { type: string; [key: string]: any };
type Message = { role: string; content: string | Block[]; toolCallId?: string; toolName?: string };
type Call = { id: string; name: string; arguments: unknown };
type Item = { id: string; role: string; tokens: number; text: string; images?: number; tool?: string; callId?: string; calls?: Call[] };
type Edit = { targetId: string; replacement: null | { content: string | Block[] } };
type Snapshot = Map<string, { item: Item; message: Message }>;
type ProjectedEntry = { sourceEntry: { id: string; type: string }; messages: any[] };

const EDITABLE = new Set(["user", "assistant", "toolResult", "custom"]);
const REMOVED = "[removed]";

function textOf(content: Message["content"]): string {
	if (typeof content === "string") return content;
	return content.filter((block) => block.type === "text").map((block) => block.text).join("\n\n");
}

function itemFor(id: string, message: Message): Item {
	const item: Item = { id, role: message.role, tokens: Math.ceil(JSON.stringify(message.content).length / 4), text: textOf(message.content) };
	const blocks = typeof message.content === "string" ? [] : message.content;
	const images = blocks.filter((block) => block.type === "image").length;
	if (images) item.images = images;
	if (message.role === "toolResult") Object.assign(item, { tool: message.toolName, callId: message.toolCallId });
	const calls = blocks.filter((block) => block.type === "toolCall").map((block) => ({ id: block.id, name: block.name, arguments: block.arguments }));
	if (calls.length) item.calls = calls;
	return item;
}

function buildItems(entries: readonly ProjectedEntry[]) {
	const snapshot: Snapshot = new Map();
	for (const entry of entries) {
		const message = entry.messages[0];
		if (entry.messages.length !== 1 || !EDITABLE.has(message?.role)) continue;
		if (entry.sourceEntry.type !== "message" && entry.sourceEntry.type !== "custom_message") continue;
		snapshot.set(entry.sourceEntry.id, { item: itemFor(entry.sourceEntry.id, message), message });
	}
	return { items: [...snapshot.values()].map(({ item }) => item), snapshot };
}

const isObject = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);

function diffItems(snapshot: Snapshot, fileText: string): { edits: Edit[]; notes: string[] } {
	let list: unknown;
	try {
		list = JSON.parse(fileText)?.items;
	} catch (error) {
		return { edits: [], notes: [`context file is not valid JSON, nothing changed: ${(error as Error).message}`] };
	}
	if (!Array.isArray(list)) return { edits: [], notes: ["context file has no items array, nothing changed"] };

	const edited = new Map<string, any>();
	let unknown = 0;
	for (const next of list) {
		if (typeof next?.id === "string" && snapshot.has(next.id)) edited.set(next.id, next);
		else unknown++;
	}

	const edits = new Map<string, Edit>();
	const remove = (id: string) => {
		const { item } = snapshot.get(id)!;
		if (item.role === "toolResult") {
			// A result alone becomes a stub so its tool call keeps a matching result.
			if (item.text !== REMOVED && edits.get(id)?.replacement !== null) edits.set(id, { targetId: id, replacement: { content: REMOVED } });
			return;
		}
		edits.set(id, { targetId: id, replacement: null });
		const callIds = new Set((item.calls ?? []).map((call) => call.id));
		for (const [otherId, other] of snapshot) {
			if (other.item.role === "toolResult" && callIds.has(other.item.callId!)) edits.set(otherId, { targetId: otherId, replacement: null });
		}
	};

	for (const [id, { item, message }] of snapshot) {
		const next = edited.get(id);
		if (!next) {
			remove(id);
			continue;
		}
		const text = typeof next.text === "string" ? next.text : item.text;
		const textChanged = text !== item.text;
		if (item.role !== "assistant") {
			if (!textChanged) continue;
			if (text.trim()) edits.set(id, { targetId: id, replacement: { content: text } });
			else remove(id);
			continue;
		}
		// Keep thinking and tool call blocks. Change only text and tool call arguments.
		const calls = new Map<string, any>(Array.isArray(next.calls) ? next.calls.filter((call: any) => typeof call?.id === "string").map((call: any) => [call.id, call]) : []);
		let changed = textChanged;
		let textPlaced = false;
		const content = (message.content as Block[]).flatMap((block) => {
			if (block.type === "text" && textChanged) {
				if (textPlaced) return [];
				textPlaced = true;
				const { textSignature: _signature, ...rest } = block;
				return text ? [{ ...rest, text }] : [];
			}
			const call = block.type === "toolCall" ? calls.get(block.id) : undefined;
			if (call && isObject(call.arguments) && JSON.stringify(call.arguments) !== JSON.stringify(block.arguments)) {
				changed = true;
				return [{ ...block, arguments: call.arguments }];
			}
			return [block];
		});
		if (textChanged && !textPlaced && text) content.unshift({ type: "text", text });
		if (!changed) continue;
		if (content.some((block) => block.type === "text" || block.type === "toolCall")) edits.set(id, { targetId: id, replacement: { content } });
		else remove(id);
	}

	const notes = edits.size ? [`context edits applied to ${edits.size} items`] : [];
	if (unknown) notes.push(`${unknown} items with unknown ids ignored (you cannot add items)`);
	return { edits: [...edits.values()], notes };
}

const fmt = (value: number) => Math.round(value).toLocaleString("en-US");

export function meterLine(ctx: ExtensionContext, turn: number, startedAt: number, notes: string[]): string {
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

function promptFor(path: string, sessionFile: string | undefined): string {
	return [
		`Your editable context is in ${path}.`,
		"Pi rewrites this file before each model request. It has one item per message: id, role, estimated tokens, text, and the tool calls of assistant items.",
		"To remove a message, delete its item. To shorten a message, change its text or its tool call arguments.",
		"Removing an assistant item also removes the results of its tool calls. A removed tool result alone becomes a short stub.",
		"Pi applies your edits after the tool calls of the current turn finish. You cannot add or reorder items.",
		sessionFile ? `The full unedited history stays in ${sessionFile}.` : "",
		"After each turn Pi adds a meter message with context size, tokens, cost, and elapsed time.",
	].filter(Boolean).join("\n");
}

function readText(path: string): string | undefined {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return undefined;
	}
}

export default function (pi: ExtensionAPI) {
	let snapshot: Snapshot = new Map();
	let written: string | undefined;
	let turn = 0;
	let startedAt = Date.now();
	const contextPath = (ctx: ExtensionContext) => join(tmpdir(), "pi-freehand-context", `${ctx.sessionManager.getSessionId()}.json`);
	const reset = () => {
		snapshot = new Map();
		written = undefined;
	};

	pi.on("session_start", reset);
	pi.on("session_tree", reset);
	pi.on("session_compact", reset);
	pi.on("agent_start", () => {
		turn = 0;
		startedAt = Date.now();
	});

	pi.on("before_agent_start", (event, ctx) => {
		event.systemPromptOptions.sections["editable-context"] = promptFor(contextPath(ctx), ctx.sessionManager.getSessionFile());
	});

	pi.on("context", (_event, ctx) => {
		const path = contextPath(ctx);
		// Keep a file with unapplied edits. The next turn_end applies them.
		if (written !== undefined && readText(path) !== written) return;
		const built = buildItems(ctx.sessionManager.buildSessionProjection().entries as ProjectedEntry[]);
		written = JSON.stringify({ items: built.items }, null, 1);
		mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
		writeFileSync(path, written, { mode: 0o600 });
		snapshot = built.snapshot;
	});

	pi.on("turn_end", (event, ctx) => {
		turn++;
		const notes: string[] = [];
		const drafts: SessionBoundaryDraft[] = [];
		const current = written === undefined ? undefined : readText(contextPath(ctx));
		if (current !== undefined && current !== written) {
			written = current;
			const diff = diffItems(snapshot, current);
			notes.push(...diff.notes);
			const onBranch = new Set(ctx.sessionManager.getBranch().map((entry) => entry.id));
			for (const edit of diff.edits) if (onBranch.has(edit.targetId)) drafts.push({ type: "context_edit", ...edit } as SessionBoundaryDraft);
		}
		// A stored meter keeps earlier requests a stable prefix for the prompt cache.
		drafts.push({ type: "custom_message", customType: "freehand-meter", content: meterLine(ctx, turn, startedAt, notes), display: false });
		return { entries: [...event.entries, ...drafts] };
	});
}

export const __test__ = { buildItems, diffItems, meterLine, promptFor };
