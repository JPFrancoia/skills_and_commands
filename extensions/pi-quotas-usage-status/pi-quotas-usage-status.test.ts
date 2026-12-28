import assert from "node:assert/strict";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { formatWindowStatus, toQuotaMeter } from "./format-status.ts";
import usageStatusExtension, {
	createStatusRefresher,
	formatStatus,
	getContextProvider,
	toStatusWindows,
	toWindowStatus,
} from "./pi-quotas-usage-status.ts";
import { parseCodexUsage, parseSyntheticUsage } from "./providers/providers.ts";
import type { QuotasResult } from "./types/quotas.ts";
import { fetchProviderQuotas } from "./lib/quotas.ts";
import { PROVIDER_FETCHERS } from "./providers/fetch.ts";

function assistant(provider: string, api = "test"): any {
	return { role: "assistant", provider, api, stopReason: "stop" };
}

function createContext(provider: string, api = "test", branch: unknown[] = []) {
	let stale = false;
	const statuses: Array<string | undefined> = [];
	const ctx = {
		get hasUI() {
			if (stale) throw new Error("This extension ctx is stale after session replacement or reload.");
			return true;
		},
		get model() {
			if (stale) throw new Error("This extension ctx is stale after session replacement or reload.");
			return { provider, api };
		},
		sessionManager: { getBranch: () => branch, getSessionId: () => "session-1" },
		modelRegistry: {
			authStorage: {
				get: () => undefined,
				getApiKey: async () => undefined,
			},
		},
		ui: {
			theme: { fg: (color: string, text: string) => `[${color}]${text}[/${color}]` },
			setStatus: (key: string, value: string | undefined) => {
				assert.equal(key, "pi-quotas-usage");
				statuses.push(value);
			},
		},
	} as unknown as ExtensionContext;

	return {
		ctx,
		statuses,
		setStale: () => {
			stale = true;
		},
	};
}

{
	const direct = createContext("openai-codex");
	assert.equal(getContextProvider(direct.ctx), "openai-codex");

	const routed = createContext("jev", "pi-virtual", [
		{ type: "message", message: assistant("anthropic") },
	]);
	assert.equal(getContextProvider(routed.ctx), "anthropic");
	assert.equal(
		getContextProvider(routed.ctx, assistant("openai-codex")),
		"openai-codex",
	);

	routed.setStale();
	assert.equal(getContextProvider(routed.ctx), undefined);
}

{
	const windows = parseCodexUsage({
		rate_limit: {
			primary_window: {
				used_percent: 25,
				limit_window_seconds: 18_000,
				reset_at: "2026-05-06T07:47:37Z",
			},
			secondary_window: {
				used_percent: 80,
				limit_window_seconds: 604_800,
				reset_at: "2026-05-12T07:47:37Z",
			},
		},
	});
	assert.deepEqual(
		windows.map((window) => [window.label, window.usedPercent]),
		[["5h", 25], ["7d", 80]],
	);
}

{
	const theme = { fg: (color: string, text: string) => `[${color}]${text}[/${color}]` };
	const output = formatWindowStatus(theme, {
		label: "5h",
		usedPercent: 25,
		severity: "none",
		resetsAt: null,
		limited: false,
		usedValue: 25,
		limitValue: 100,
	});
	assert.match(output, /75% left/);
	assert.match(output, /\[dim\]5h:/);

	const filtered = toStatusWindows([
		{
			provider: "anthropic",
			label: "5h",
			usedPercent: 10,
			resetsAt: new Date("2026-05-06T07:47:37Z"),
			windowSeconds: 18_000,
			usedValue: 10,
			limitValue: 100,
		},
		{
			provider: "anthropic",
			label: "Extra (USD)",
			usedPercent: 30,
			resetsAt: new Date("2026-06-01T00:00:00Z"),
			windowSeconds: 2_592_000,
			usedValue: 30,
			limitValue: 100,
			isCurrency: true,
		},
	]);
	assert.deepEqual(filtered.map((window) => window.label), ["Extra (USD)"]);

	const noReset = toWindowStatus({
		provider: "openai-codex",
		label: "Spend cap",
		usedPercent: 0,
		resetsAt: new Date(0),
		windowSeconds: 0,
		usedValue: 0,
		limitValue: 1,
	});
	assert.equal(noReset.resetsAt, null);
	assert.doesNotMatch(formatStatus({ ui: { theme } } as never, [noReset]), /↺/);
}

{
	const base = { label: "5h", usedPercent: 25, severity: "none", resetsAt: "2026-12-26T20:00:00Z", limited: false, windowSeconds: 18_000 } as const;
	assert.deepEqual(toQuotaMeter([base]), { remaining: 75, resetAt: Date.parse(base.resetsAt), windowSeconds: 18_000 });
	assert.deepEqual(toQuotaMeter([base, { ...base, label: "7d", usedPercent: 80, windowSeconds: 604_800 }]),
		{ remaining: 20, resetAt: Date.parse(base.resetsAt), windowSeconds: 604_800 });
	assert.equal(toQuotaMeter([base, { ...base, usedPercent: 25.1, windowSeconds: 604_800 }])?.windowSeconds, 18_000, "rounded ties keep the first displayed window");
	assert.equal(toQuotaMeter([{ ...base, usedValue: 7, limitValue: 300 }]), undefined);
	assert.equal(toQuotaMeter([{ ...base, isCurrency: true, usedValue: 7, limitValue: 100 }]), undefined);
	assert.equal(toQuotaMeter([{ ...base, label: "Spend cap" }]), undefined);
	assert.equal(toQuotaMeter([{ ...base, usedPercent: NaN }]), undefined);
	assert.equal(toQuotaMeter([{ ...base, label: "Credits / week", usedValue: 7, limitValue: 300 }])?.remaining, 75);
	assert.equal(toQuotaMeter([{ ...base, resetsAt: null, windowSeconds: 0 }])?.resetAt, undefined);
	assert.equal(toQuotaMeter([{ ...base, usedValue: 25, limitValue: 100 }])?.remaining, 75);
	const synthetic = toStatusWindows(parseSyntheticUsage({
		weeklyTokenLimit: { maxCredits: "$100", remainingCredits: "$20", percentRemaining: 20,
			nextRegenAt: "2026-12-27T00:00:00Z", nextRegenCredits: "$14" },
		search: { hourly: { limit: 100, requests: 10, renewsAt: "2026-12-26T20:00:00Z" } },
	}));
	assert.equal(toQuotaMeter(synthetic)?.remaining, 20, "partial-refill window still controls the fill");
	assert.equal(toQuotaMeter(synthetic)?.windowSeconds, undefined, "daily regeneration is not a weekly reset");
	assert.match(formatWindowStatus({ fg: (_color, text) => text }, synthetic[0]!), /week:20%/);
}

{
	const originalFetcher = PROVIDER_FETCHERS.zai;
	const originalNow = Date.now;
	let clock = 1_000;
	let calls = 0;
	try {
		Date.now = () => clock;
		PROVIDER_FETCHERS.zai = async () => {
			calls++;
			return { success: true, data: { provider: "zai", windows: [] } };
		};
		const auth = { get: () => undefined, getApiKey: async () => undefined };
		const first = await fetchProviderQuotas(auth, "zai", { force: true });
		assert.ok(first.success);
		assert.equal(first.data.fetchedAt, 1_000);
		clock = 2_000;
		const cached = await fetchProviderQuotas(auth, "zai");
		assert.ok(cached.success);
		assert.equal(cached.data.fetchedAt, 1_000, "cache hits do not claim a fresh fetch");
		assert.equal(calls, 1);
		const fresh = await fetchProviderQuotas(auth, "zai", { force: true });
		assert.ok(fresh.success);
		assert.equal(fresh.data.fetchedAt, 2_000);
		assert.equal(calls, 2);
	} finally {
		Date.now = originalNow;
		PROVIDER_FETCHERS.zai = originalFetcher;
	}
}

{
	let fail = false;
	const fetchQuotas = async (): Promise<QuotasResult> => fail
		? { success: false, error: { kind: "network", message: "offline" } }
		: { success: true, data: { provider: "openai-codex", windows: [{
			provider: "openai-codex", label: "7d", usedPercent: 40,
			resetsAt: new Date(Date.now() + 86_400_000), windowSeconds: 604_800, usedValue: 40, limitValue: 100,
		}] } };
	const refresher = createStatusRefresher(fetchQuotas as never);
	const { ctx, statuses } = createContext("openai-codex");
	await refresher.refreshFor(ctx);
	const snapshot = refresher.getMeterSnapshot();
	assert.equal(snapshot.status, statuses.at(-1));
	assert.equal(snapshot.meter?.remaining, 60);
	assert.equal(snapshot.meter?.windowSeconds, 604_800);
	assert.equal(snapshot.codexWeeklyMeter?.remaining, 60);
	assert.equal(snapshot.codexWeeklyMeter?.windowSeconds, 604_800);
	snapshot.codexWeeklyMeter!.remaining = 0;
	assert.equal(refresher.getMeterSnapshot().codexWeeklyMeter?.remaining, 60, "weekly snapshot is isolated");
	snapshot.meter!.remaining = 0;
	assert.equal(refresher.getMeterSnapshot().meter?.remaining, 60, "snapshot is isolated");
	fail = true;
	await refresher.refreshFor(ctx);
	assert.equal(refresher.getMeterSnapshot().meter, undefined, "errors clear timing");
	assert.equal(refresher.getMeterSnapshot().codexWeeklyMeter, undefined, "errors clear weekly timing");
	fail = false;
	await refresher.refreshFor(ctx);
	await refresher.refreshFor(createContext("unsupported").ctx);
	assert.equal(refresher.getMeterSnapshot().meter, undefined, "provider changes clear timing");
	assert.equal(refresher.getMeterSnapshot().codexWeeklyMeter, undefined);
	await refresher.refreshFor(ctx);
	refresher.stop(ctx);
	assert.equal(refresher.getMeterSnapshot().meter, undefined, "shutdown clears timing");
	assert.equal(refresher.getMeterSnapshot().codexWeeklyMeter, undefined);
}

{
	let usedPercent = 40;
	let resetAt = Date.now() + 86_400_000;
	const refresher = createStatusRefresher(async () => ({
		success: true, data: { provider: "openai-codex", fetchedAt: 1_000, windows: [
			{ provider: "openai-codex", label: "short", usedPercent: 80,
				resetsAt: new Date(resetAt), windowSeconds: 18_000 },
			{ provider: "openai-codex", label: "account", usedPercent,
				resetsAt: new Date(resetAt), windowSeconds: 604_800 },
		] },
	}) as never);
	const { ctx } = createContext("openai-codex");
	const publications: Array<{ status: string | undefined; snapshot: ReturnType<typeof refresher.getMeterSnapshot> }> = [];
	ctx.ui.setStatus = (_key, status) => {
		publications.push({ status, snapshot: refresher.getMeterSnapshot() });
	};
	for (const used of [40, 50, 50]) {
		usedPercent = used;
		resetAt += 1_000;
		await refresher.refreshFor(ctx);
		const { status, snapshot } = publications.at(-1)!;
		assert.ok(status);
		assert.equal(snapshot.status, status, "the status redraw already sees matching timing");
		assert.equal(snapshot.meter?.remaining, 20, "virtual models retain the tightest window");
		assert.equal(snapshot.codexWeeklyMeter?.remaining, 100 - usedPercent);
		assert.equal(snapshot.codexWeeklyMeter?.fetchedAt, 1_000, "snapshot retains actual fetch time");
		assert.equal(snapshot.codexWeeklyMeter?.resetAt, resetAt,
			"timing refreshes even when the rendered quota text is identical");
	}
	assert.equal(publications.filter(({ status }) => status).length, 3);
	ctx.ui.setStatus = () => { throw new Error("UI unavailable"); };
	await refresher.refreshFor(ctx);
	assert.equal(refresher.getMeterSnapshot().meter, undefined, "failed publication clears timing");
	assert.equal(refresher.getMeterSnapshot().codexWeeklyMeter, undefined);
}

{
	for (const provider of ["openai-codex", "zai"]) {
		for (const periods of [[18_000, 604_800], [604_800, 18_000], [18_000]]) {
			const refresher = createStatusRefresher(async () => ({ success: true, data: { provider,
				windows: periods.map((windowSeconds) => ({ provider, label: "quota", usedPercent: 40,
					resetsAt: new Date(Date.now() + 3_600_000), windowSeconds })),
			} }) as never);
			await refresher.refreshFor(createContext(provider).ctx);
			assert.equal(refresher.getMeterSnapshot().codexWeeklyMeter?.windowSeconds,
				provider === "openai-codex" && periods.includes(604_800) ? 604_800 : undefined,
				"only a Codex weekly period supplies the account meter, regardless of order");
		}
	}
}

{
	for (const slot of ["primary_window", "secondary_window"]) {
		for (const window of [{}, { limit_window_seconds: 604_800 }, { used_percent: 20 },
			{ used_percent: NaN, limit_window_seconds: 604_800 },
			{ used_percent: 20, limit_window_seconds: -1 }]) {
			const windows = parseCodexUsage({ rate_limit: { [slot]: window } });
			const refresher = createStatusRefresher(async () => ({ success: true,
				data: { provider: "openai-codex", fetchedAt: 2_000, windows },
			}) as never);
			await refresher.refreshFor(createContext("openai-codex").ctx);
			assert.equal(refresher.getMeterSnapshot().codexWeeklyMeter, undefined,
				"inferred or malformed windows cannot replace valid direct account data");
		}
	}
}

{
	let finish: (result: QuotasResult) => void = () => undefined;
	const fetchQuotas = () => new Promise<QuotasResult>((resolve) => {
		finish = resolve;
	});
	const refresher = createStatusRefresher(fetchQuotas as never);
	const { ctx, statuses } = createContext("jev", "pi-virtual");

	const oldRefresh = refresher.refreshFor(ctx, assistant("openai-codex"));
	await Promise.resolve();
	await refresher.refreshFor(ctx, assistant("unsupported"));
	finish({
		success: true,
		data: {
			provider: "openai-codex",
			windows: [{
				provider: "openai-codex",
				label: "5h",
				usedPercent: 25,
				resetsAt: new Date(Date.now() + 3_600_000),
				windowSeconds: 18_000,
				usedValue: 25,
				limitValue: 100,
			}],
		},
	});
	await oldRefresh;
	assert.equal(statuses.at(-1), undefined);
	assert.equal(statuses.some((status) => status?.includes("75% left")), false);
	assert.equal(refresher.getMeterSnapshot().meter, undefined);
}

{
	const fetchQuotas = async (): Promise<QuotasResult> => ({
		success: false,
		error: { kind: "not_applicable", message: "Direct API key" },
	});
	const refresher = createStatusRefresher(fetchQuotas as never);
	const { ctx, statuses } = createContext("anthropic");
	await refresher.refreshFor(ctx);
	assert.equal(statuses.at(-1), undefined);
	assert.equal(statuses.includes("usage unavailable"), false);
}

{
	const extensionHandlers = new Map<string, (event: any, ctx: ExtensionContext) => unknown>();
	const busHandlers = new Map<string, (data: unknown) => void>();
	const pi = {
		on: (event: string, handler: (event: any, ctx: ExtensionContext) => unknown) => {
			extensionHandlers.set(event, handler);
		},
		events: {
			on: (event: string, handler: (data: unknown) => void) => {
				busHandlers.set(event, handler);
				return () => busHandlers.delete(event);
			},
		},
	} as unknown as ExtensionAPI;

	usageStatusExtension(pi);
	for (const event of ["session_start", "message_start", "turn_end", "model_select", "session_shutdown"]) {
		assert.ok(extensionHandlers.has(event), `${event} handler registered`);
	}
	assert.ok(busHandlers.has("synthetic:extensions:register"));
	assert.ok(busHandlers.has("pi-quotas-usage:meter"));
	const unsupported = createContext("unsupported");
	extensionHandlers.get("session_start")!({}, unsupported.ctx);
	const request: any = { sessionId: "session-1" };
	busHandlers.get("pi-quotas-usage:meter")!(request);
	assert.deepEqual(request.snapshot, { status: undefined, meter: undefined, codexWeeklyMeter: undefined });
	const unrelated: any = { sessionId: "different-session" };
	busHandlers.get("pi-quotas-usage:meter")!(unrelated);
	assert.equal(unrelated.snapshot, undefined);

	const { ctx } = createContext("unsupported");
	extensionHandlers.get("session_shutdown")!({}, ctx);
	assert.equal(busHandlers.size, 0);
}

console.log("pi-quotas-usage-status: ok");
