import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const MODEL = "gpt-6.3-astra";
const CLOCK = "persistent_clock";
const SLEEP = "persistent_sleep";
const HOUR = 3_600_000;
const REFRESH = 12 * HOUR;
const WINDOW = 24 * HOUR;
const prompt = readFileSync(new URL("./persistent.md", import.meta.url), "utf8").trim();
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ") + " UTC";
const supported = (model: ExtensionContext["model"]) => model?.provider === "openai-codex" &&
	model.api === "openai-codex-responses" && model.id === MODEL;

type Stamp = { anchor: string; text: string; deadline: number };
type Mode = { label: string; limit?: number };
type Item = { type?: string; role?: string; reasoning?: Record<string, unknown> };
type Request = { model: string; input: Item[]; reasoning?: Record<string, unknown> };

function parseMode(arg: string): Mode | undefined {
	if (arg === "on") return { label: "rolling 24h" };
	const match = /^([1-9]\d*)(s|m|h)$/.exec(arg);
	if (!match) return;
	const limit = Number(match[1]) * (match[2] === "s" ? 1000 : match[2] === "m" ? 60_000 : HOUR);
	if (Number.isSafeInteger(limit) && Number.isFinite(new Date(Date.now() + limit).getTime())) return { label: arg, limit };
}

// Pi can replay earlier thinking changes after the initial effort. Codex sends
// "disabled" for Persistent, not "persistent", "none", or an ordinary level.
function removeEffort(item: Item): Item[] {
	if (item.type !== "configuration_update" || item.reasoning?.effort === undefined) return [item];
	const { reasoning, ...rest } = item;
	const { effort, ...other } = reasoning;
	if (Object.keys(other).length) return [{ ...rest, reasoning: other }];
	return Object.keys(rest).some(key => key !== "type" && key !== "id") ? [rest] : [];
}

// Keep the model's clock outside Freehand's editable transcript. Replaying each
// reminder at its original boundary keeps the previous request an exact prefix.
class Timeline {
	private stamps = new Map<number, Stamp>();
	private readonly instructions: string;

	constructor(mode: Mode) {
		const budget = mode.limit
			? "This deadline is fixed. Finish and report before Pi cancels the task."
			: "The system-provided deadline refreshes every 12 hours, allowing you to continue working beyond the current deadline for as long as the task requires.";
		this.instructions = prompt.replace("{{budget}}", budget).replace("{{duration}}", mode.limit ? mode.label : "24-hour");
	}

	request(body: Request, now: number, deadline: number) {
		const items = body.input.flatMap(removeEffort);
		const input: unknown[] = [];
		let previousDeadline: number | undefined;
		let inserted = false;
		// Do not retain any tool output or images. If Freehand rewrites history,
		// discard reminders from the first displaced anchor onwards.
		const kept = new Map<number, Stamp>();
		for (const [index, item] of items.entries()) {
			if (!inserted && item.role !== "system" && item.role !== "developer" && item.type !== "additional_tools") {
				input.push({ role: "developer", content: `<persistent_mode>\n${this.instructions}\n</persistent_mode>` });
				inserted = true;
			}
			input.push(item);
			const last = index === items.length - 1;
			let stamp = this.stamps.get(index);
			if (!stamp && !last) continue;
			const anchor = createHash("sha256").update(JSON.stringify(item)).digest("hex");
			if (stamp && stamp.anchor !== anchor) {
				this.stamps.clear();
				stamp = undefined;
			}
			if (last && stamp?.deadline !== deadline) {
				const line = previousDeadline === deadline ? "" : `The task deadline is ${utc(deadline)}.\n`;
				stamp = { anchor, deadline, text: `${line}<current_time_reminder>It is ${utc(now)}.</current_time_reminder>` };
			}
			if (stamp) {
				kept.set(index, stamp);
				input.push({ role: "developer", content: stamp.text });
				previousDeadline = stamp.deadline;
			}
		}
		this.stamps = kept;
		return { ...body, input, reasoning: { ...body.reasoning, effort: "disabled" } };
	}
}

export default function persistent(pi: ExtensionAPI) {
	let mode: Mode | undefined;
	let timeline: Timeline | undefined;
	let deadline = 0;
	let timer: NodeJS.Timeout | undefined;
	let afterFinal = false;
	let wokeForQueue = false;
	let resting: string | undefined;

	function status(ctx: ExtensionContext) {
		const until = deadline ? ` · until ${utc(deadline)}` : "";
		const text = mode ? `∞ Persistent · ${mode.label}${until}${resting ? ` · Resting: ${resting}` : ""}` : undefined;
		ctx.ui.setStatus("pi-persistent", text);
		return text ?? "Persistent off";
	}

	function endTask() {
		clearTimeout(timer);
		timer = undefined;
		deadline = 0;
		resting = undefined;
		wokeForQueue = false;
		afterFinal = false;
	}

	function select(ctx: ExtensionContext, next?: Mode) {
		endTask();
		mode = next;
		timeline = mode && new Timeline(mode);
		const active = pi.getActiveTools();
		const tools = active.filter(name => name !== CLOCK && name !== SLEEP);
		if (mode) tools.push(CLOCK, SLEEP);
		if (mode || active.length !== tools.length) pi.setActiveTools(tools);
		return status(ctx);
	}

	pi.registerCommand("persistent", {
		description: "Toggle Astra Persistent: on (rolling 24h), 30m (fixed), off, status",
		async handler(args, ctx) {
			const arg = args.trim().toLowerCase() || (mode ? "off" : "on");
			if (arg === "status") return ctx.ui.notify(status(ctx), "info");
			if (!ctx.isIdle()) return ctx.ui.notify("Press Esc to stop the task before changing Persistent mode.", "warning");
			if (arg === "off") return ctx.ui.notify(select(ctx), "info");
			const next = parseMode(arg);
			if (!next) return ctx.ui.notify("Use /persistent [on|off|status|30m|2h]", "warning");
			if (!supported(ctx.model)) return ctx.ui.notify(`Select openai-codex/${MODEL} first.`, "warning");
			const selected = select(ctx, next);
			if (![CLOCK, SLEEP].every(name => pi.getActiveTools().includes(name))) {
				select(ctx);
				return ctx.ui.notify("Persistent needs both clock and sleep tools. Check Pi tool restrictions.", "warning");
			}
			ctx.ui.notify(`${selected}. ${next.limit ? "Fixed per task." : "Renews every 12h; no hard stop."} May use much more quota.`, "info");
		},
	});

	function expired(ctx: ExtensionContext) {
		if (!mode?.limit || !deadline || Date.now() < deadline) return false;
		if (!ctx.signal?.aborted && !ctx.isIdle()) {
			ctx.ui.notify("Persistent time limit reached. Cancelling this task.", "warning");
			ctx.abort();
		}
		return true;
	}

	function start(ctx: ExtensionContext) {
		if (!mode) return;
		endTask();
		deadline = Date.now() + (mode.limit ?? WINDOW);
		status(ctx);
		if (mode.limit) {
			const arm = () => {
				if (!deadline || expired(ctx)) return;
				timer = setTimeout(arm, Math.min(WINDOW, deadline - Date.now())).unref();
			};
			arm();
		}
	}

	pi.on("before_agent_start", (_, ctx) => start(ctx));
	// Queued follow-ups after a final are new tasks. Steering, tool calls and
	// retries within the same task must not buy another fixed time window.
	pi.on("input", () => { wokeForQueue = false; });
	pi.on("message_end", ({ message }) => {
		if (mode && message.role === "assistant") afterFinal = message.stopReason === "stop";
	});
	pi.on("message_start", ({ message }, ctx) => {
		if (afterFinal && message.role === "user") start(ctx);
	});
	pi.on("turn_start", (_, ctx) => { expired(ctx); });
	pi.on("tool_call", (_, ctx) => {
		if (expired(ctx)) return { block: true, reason: "Persistent time limit reached" };
	});
	pi.on("agent_settled", ({ aborted }, ctx) => {
		if (!mode) return;
		if (aborted) select(ctx);
		else { endTask(); status(ctx); }
	});
	pi.on("model_select", ({ model }, ctx) => { if (mode && !supported(model)) select(ctx); });
	pi.on("session_tree", (_, ctx) => { if (mode) select(ctx); });
	pi.on("session_start", (_, ctx) => {
		// Pi can restore tools from session history, but never restore opt-in.
		if (mode || pi.getActiveTools().some(name => name === CLOCK || name === SLEEP)) select(ctx);
	});
	pi.on("session_shutdown", () => { endTask(); mode = undefined; timeline = undefined; });
	pi.on("before_provider_request", ({ payload }, ctx) => {
		if (!mode || !deadline || !supported(ctx.model) || expired(ctx)) return;
		const body = payload as Request;
		if (body?.model !== MODEL || !Array.isArray(body.input) || !body.input.length) return;
		const now = Date.now();
		if (!mode.limit && now >= deadline - REFRESH) {
			deadline = now + WINDOW;
			status(ctx);
		}
		return timeline!.request(body, now, deadline);
	});

	pi.registerTool({
		name: CLOCK, label: "Persistent clock", defaultActive: false, exposure: "model-only",
		description: "Read the current UTC time and task deadline.",
		parameters: Type.Object({}),
		async execute() {
			if (!deadline) throw new Error("No active persistent task");
			const time = { now: utc(Date.now()), deadline: utc(deadline) };
			return { content: [{ type: "text", text: JSON.stringify(time) }], details: time };
		},
	});
	pi.registerTool({
		name: SLEEP, label: "Resting", defaultActive: false, exposure: "model-only",
		description: "Wait for an external event. New input interrupts the wait. Say what you will check next.",
		parameters: Type.Object({ duration_ms: Type.Integer({ minimum: 1, maximum: REFRESH }), next: Type.String({ minLength: 1, maxLength: 160 }) }),
		async execute(_, { duration_ms, next }, signal, _update, ctx) {
			if (!deadline) throw new Error("No active persistent task");
			const start = performance.now();
			resting = next.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
			status(ctx);
			try {
				let remaining = duration_ms;
				while (remaining > 0 && deadline && !expired(ctx)) {
					// A queued follow-up is held until the final. Waking on the same
					// pending input repeatedly would turn monitoring into a busy loop.
					if (!ctx.hasPendingMessages()) wokeForQueue = false;
					else if (!wokeForQueue) {
						wokeForQueue = true;
						break;
					}
					await delay(Math.min(500, Math.ceil(remaining)), undefined, { signal });
					remaining = duration_ms - (performance.now() - start);
				}
				const result = { elapsed_ms: Math.round(performance.now() - start), interrupted: remaining > 0 };
				return { content: [{ type: "text", text: JSON.stringify(result) }], details: result };
			} finally {
				resting = undefined;
				status(ctx);
			}
		},
	});
}
