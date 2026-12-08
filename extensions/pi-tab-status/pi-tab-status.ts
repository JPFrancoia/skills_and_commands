import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS = {
	idle: "⚪",
	working: "🟠",
	waiting: "🔵",
	done: "🟢",
	error: "🔴",
};
type State = keyof typeof STATUS;

export default function (pi: ExtensionAPI) {
	let state: State = "idle";
	let waiting = false;
	let failed = false;
	const ghostty = process.env.TERM_PROGRAM === "ghostty" || Boolean(process.env.GHOSTTY_RESOURCES_DIR);
	const konsole = Boolean(process.env.KONSOLE_VERSION) && !ghostty;
	if (!konsole && !ghostty) return;

	function render(ctx: ExtensionContext, closing = false) {
		if (ctx.mode !== "tui") return;
		const status = STATUS[waiting ? "waiting" : state];
		const cwd = basename(ctx.cwd);
		const name = pi.getSessionName();
		const title = name ? `Pi - ${name} - ${cwd}` : `Pi - ${cwd}`;
		// Session names and directory names must not inject terminal control sequences.
		const safeTitle = title.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
		ctx.ui.setTitle(closing ? safeTitle : `${status} ${safeTitle}`);
	}

	pi.on("session_start", (_event, ctx) => {
		state = "idle";
		waiting = failed = false;
		render(ctx);
	});
	const start = (_event: unknown, ctx: ExtensionContext) => {
		state = "working";
		failed = false;
		render(ctx);
	};
	pi.on("before_agent_start", start);
	pi.on("agent_start", start);
	pi.on("session_before_compact", (_event, ctx) => {
		state = "working";
		render(ctx);
	});
	pi.on("session_compact", (event, ctx) => {
		if (event.reason === "manual") state = "done";
		render(ctx);
	});
	pi.on("session_compact_failed", (event, ctx) => {
		failed = !event.aborted;
		if (event.reason === "manual") state = event.aborted ? "idle" : "error";
		render(ctx);
	});
	pi.on("message_end", (event) => {
		if (event.message.role === "assistant") failed = event.message.stopReason === "error";
	});
	pi.on("agent_settled", (event, ctx) => {
		state = event.aborted ? "idle" : failed ? "error" : "done";
		render(ctx);
	});
	// shortcut: only Pi UI dialogs signal waiting, use a question tool for text-only questions.
	pi.on("ui_prompt_start", (_event, ctx) => {
		waiting = true;
		render(ctx);
	});
	pi.on("ui_prompt_end", (_event, ctx) => {
		waiting = false;
		render(ctx);
	});
	pi.on("session_info_changed", (_event, ctx) => render(ctx));
	pi.on("session_shutdown", (_event, ctx) => {
		waiting = false;
		render(ctx, true);
	});
}
