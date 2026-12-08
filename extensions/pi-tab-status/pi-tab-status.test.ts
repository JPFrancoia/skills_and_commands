import assert from "node:assert/strict";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import extension from "./pi-tab-status.ts";

type Handler = (event: any, ctx: ExtensionContext) => unknown;
const keys = ["KONSOLE_VERSION", "TERM_PROGRAM", "GHOSTTY_RESOURCES_DIR", "ITERM_SESSION_ID"];
const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
const write = process.stdout.write;

try {
	for (const terminal of ["konsole", "ghostty", "iTerm.app", "unknown"]) {
		for (const key of keys) delete process.env[key];
		process.env.TERM_PROGRAM = terminal;
		if (terminal === "konsole" || terminal === "ghostty") process.env.KONSOLE_VERSION = "251203";
		if (terminal === "ghostty") process.env.GHOSTTY_RESOURCES_DIR = "/example/ghostty";
		const handlers = new Map<string, Handler>();
		const titles: string[] = [];
		const output: string[] = [];
		let name: string | undefined;
		const pi = {
			on: (event: string, handler: Handler) => handlers.set(event, handler),
			getSessionName: () => name,
		} as unknown as ExtensionAPI;
		const ctx = {
			mode: "tui", cwd: "/example/project",
			ui: { setTitle: (title: string) => titles.push(title) },
		} as unknown as ExtensionContext;
		process.stdout.write = ((value: string) => { output.push(value); return true; }) as typeof write;
		extension(pi);
		if (terminal === "iTerm.app" || terminal === "unknown") {
			assert.equal(handlers.size, 0);
			continue;
		}
		const fire = (event: string, data = {}, context = ctx) => handlers.get(event)!(data, context);
		const check = (symbol: string) => {
			assert.equal(titles.at(-1), `${symbol} Pi - ${name ? `${name} - ` : ""}project`);
			assert.deepEqual(output, []);
		};
		fire("session_start");
		check("⚪");
		fire("before_agent_start");
		check("🟠");
		fire("agent_start");
		fire("ui_prompt_start");
		check("🔵");
		fire("ui_prompt_end");
		check("🟠");
		assert.equal(handlers.has("agent_end"), false);
		fire("agent_settled", { aborted: false });
		check("🟢");
		fire("ui_prompt_start");
		check("🔵");
		fire("ui_prompt_end");
		check("🟢");
		name = "renamed";
		fire("session_info_changed");
		check("🟢");
		fire("agent_start");
		fire("agent_settled", { aborted: true });
		check("⚪");
		fire("agent_start");
		fire("message_end", { message: { role: "assistant", stopReason: "error" } });
		fire("agent_settled", { aborted: false });
		check("🔴");
		fire("agent_start");
		fire("message_end", { message: { role: "assistant", stopReason: "error" } });
		fire("message_end", { message: { role: "assistant", stopReason: "stop" } });
		fire("agent_settled", { aborted: false });
		check("🟢");
		fire("session_before_compact");
		check("🟠");
		fire("session_compact", { reason: "manual" });
		check("🟢");
		fire("session_before_compact");
		fire("session_compact_failed", { reason: "manual", aborted: false });
		check("🔴");
		fire("session_compact_failed", { reason: "manual", aborted: true });
		check("⚪");
		fire("session_shutdown");
		assert.equal(titles.at(-1), "Pi - renamed - project");
		assert.deepEqual(output, []);
		name = "unsafe\x1b]2;title\x07\nname";
		fire("session_info_changed");
		assert.doesNotMatch(titles.at(-1)!, /[\x00-\x1f\x7f-\x9f]/);
		const counts = [titles.length, output.length];
		for (const mode of ["print", "json", "rpc"]) {
			for (const event of ["session_start", "agent_start", "ui_prompt_start", "ui_prompt_end", "agent_settled", "session_shutdown"]) {
				fire(event, {}, { ...ctx, mode } as ExtensionContext);
			}
		}
		assert.deepEqual([titles.length, output.length], counts);
	}
} finally {
	process.stdout.write = write;
	for (const key of keys) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
}
console.log("ok: tab states, terminal selection, cancellation, errors, compaction, titles, and non-interactive modes");
