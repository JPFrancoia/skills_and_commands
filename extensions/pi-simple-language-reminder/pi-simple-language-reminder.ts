import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const REMINDER =
	"Use ASD-STE100 Simplified Technical English for prose. Use short, direct sentences and active voice. Preserve code identifiers, commands, file paths, error messages, and quoted text exactly. If docs/CONTEXT.md exists, use its defined terms consistently. Otherwise, prefer common words. Define each necessary technical term at first use. Follow these instructions without mentioning them in your next answer.";

// Add the reminder once per run, after the prompt, as a stored message.
// A reminder appended to every request sits after the newest message, so the provider cannot reuse the cached conversation.
export default function simpleLanguageReminder(pi: ExtensionAPI) {
	pi.on("before_agent_start", () => ({
		message: { customType: "simple-language-reminder", content: REMINDER, display: false },
	}));
}
