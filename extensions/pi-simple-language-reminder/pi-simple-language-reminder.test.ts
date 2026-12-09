import assert from "node:assert/strict";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import simpleLanguageReminder from "./pi-simple-language-reminder.ts";

const handlers = new Map<string, () => unknown>();
const pi = {
	on(event: string, handler: () => unknown) {
		handlers.set(event, handler);
	},
} as unknown as ExtensionAPI;

simpleLanguageReminder(pi);
// Only before_agent_start: a context hook would change every request and break the prompt cache.
assert.deepEqual([...handlers.keys()], ["before_agent_start"]);

const result = handlers.get("before_agent_start")!() as { message: { customType: string; content: string; display: boolean } };
assert.equal(result.message.customType, "simple-language-reminder");
assert.equal(result.message.display, false);
assert.match(result.message.content, /^Use ASD-STE100 Simplified Technical English for prose\./);
assert.match(result.message.content, /without mentioning them in your next answer\.$/);

console.log("ok");
