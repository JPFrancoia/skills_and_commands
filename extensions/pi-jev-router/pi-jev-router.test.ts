import assert from "node:assert/strict";
import type { ClassifierContext, ModelsClassifierOptions } from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
  ModelRoute,
  ModelRouteRequest,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import jevRouter from "./pi-jev-router.ts";

let router!: Parameters<ExtensionAPI["registerVirtualModel"]>[0];
jevRouter({ registerVirtualModel: (definition: typeof router) => { router = definition; } } as ExtensionAPI);
assert.equal(router.provider, "jev");
assert.equal(router.id, "auto");
assert.deepEqual(router.thinkingLevels, ["medium", "high"]);

function model(id: string, provider = "openai-codex"): ModelRoute["model"] {
  return { id, provider } as ModelRoute["model"];
}

function request(overrides: Partial<ModelRouteRequest> = {}): ModelRouteRequest {
  return {
    model: model("auto", "jev"),
    reason: "user",
    thinkingLevel: "high",
    messages: [{ role: "user", content: "Implement an ordinary feature", timestamp: 0 }],
    ...overrides,
  };
}

function choice(label: string) {
  return { stopReason: "stop", answers: { complexity: { type: "choice", choice: label } } };
}

let response: unknown = choice("routine");
let failure: Error | undefined;
let classifierAvailable = true;
let onClassify: (() => void) | undefined;
const missing = new Set<string>();
const unauthenticated = new Set<string>();
const calls: Array<{ context: ClassifierContext; options?: ModelsClassifierOptions }> = [];
const usageRecords: Array<Parameters<SessionManager["appendUsage"]>> = [];
const warnings: string[] = [];
const sessionManager = {
  appendUsage: (...args: Parameters<SessionManager["appendUsage"]>) => { usageRecords.push(args); },
};
const ctx = {
  sessionManager,
  ui: { notify: (message: string) => { warnings.push(message); } },
  modelRegistry: {
    find: (provider: string, id: string) => missing.has(id) ? undefined : model(id, provider),
    findOfType: () => classifierAvailable ? model("jev-latest", "typesafe") : undefined,
    hasConfiguredAuth: (candidate: ModelRoute["model"]) => !unauthenticated.has(candidate.id),
    getProviderAuthStatus: () => ({ configured: !unauthenticated.has("jev-latest") }),
    classify: async (_model: unknown, context: ClassifierContext, options?: ModelsClassifierOptions) => {
      calls.push({ context, options });
      onClassify?.();
      if (failure) throw failure;
      return response;
    },
  },
} as unknown as ExtensionContext;

const astra = model("gpt-6.3-astra");
const medium = { model: astra, thinkingLevel: "medium" as const };
const high = { model: astra, thinkingLevel: "high" as const };
const tiers = [["routine", medium], ["very_complex", high]] as const;

function assertRoute(result: ModelRoute, expected: typeof medium | typeof high) {
  assert.deepEqual(result.model, expected.model);
  assert.equal(result.thinkingLevel, expected.thinkingLevel);
}

for (const [label, expected] of tiers) {
  response = choice(label);
  const previous = expected === high ? medium : high;
  assertRoute(await router.route(request({ previous, thinkingLevel: previous.thinkingLevel }), ctx), expected);
}
assert.equal(calls.length, 2);
assert.equal(calls[0].options?.timeoutMs, 5_000);
assert.equal(calls[0].options?.maxRetries, 0);
const question = calls[0].context.questions.complexity;
assert.ok(question.type === "choice");
assert.deepEqual(Object.keys(question.criteria ?? {}), ["routine", "very_complex"]);

const count = calls.length;
const legacy = { model: model("gpt-6.1-sol"), thinkingLevel: "high" as const };
for (const reason of ["retry", "direct"] as const) {
  for (const previous of [medium, high]) {
    assertRoute(await router.route(request({ reason, previous }), ctx), previous);
  }
  for (const previous of [undefined, legacy, { model: model(astra.id, "other"), thinkingLevel: "high" as const },
    { model: astra, thinkingLevel: "max" as const }]) {
    assertRoute(await router.route(request({ reason, previous }), ctx), medium);
  }
}
for (const route of [medium, high]) {
  const failed = {
    ...route,
    message: { role: "assistant", stopReason: "error" } as NonNullable<ModelRouteRequest["failed"]>["message"],
  };
  assertRoute(await router.route(request({ reason: "retry", previous: route === high ? medium : high, failed }), ctx), route);
}
assert.equal(calls.length, count);

await router.route(request({ messages: [
  { role: "user", content: "Earlier request", timestamp: 0 },
  { role: "user", content: [{ type: "text", text: "Latest" }, { type: "text", text: "request" }], timestamp: 1 },
] }), ctx);
assert.equal(calls.at(-1)?.context.state.prompt, "Latest\nrequest");
assert.match(calls.at(-1)?.context.state.recentActivity as string, /Earlier request/);
await router.route(request({ messages: [{ role: "user", content: "x".repeat(20_000), timestamp: 0 }] }), ctx);
assert.equal((calls.at(-1)?.context.state.prompt as string).length, 16_000);

for (const unusable of [
  { stopReason: "error", answers: {} },
  { stopReason: "aborted", answers: {} },
  { stopReason: "stop", answers: {} },
  { stopReason: "stop", answers: { complexity: { type: "score", score: 2 } } },
  choice("unknown"),
  choice("constructor"),
  choice("simple"),
  choice("bounded"),
]) {
  response = unusable;
  assertRoute(await router.route(request({ previous: high }), ctx), medium);
}
failure = new Error("Synthetic provider failure");
assertRoute(await router.route(request(), ctx), medium);
failure = undefined;
response = choice("very_complex");

const beforeUnavailable = calls.length;
classifierAvailable = false;
assertRoute(await router.route(request(), ctx), medium);
classifierAvailable = true;
unauthenticated.add("jev-latest");
assertRoute(await router.route(request(), ctx), medium);
unauthenticated.clear();
assertRoute(await router.route(request({ messages: [] }), ctx), medium);
assert.equal(calls.length, beforeUnavailable);

for (const unavailable of [missing, unauthenticated]) {
  unavailable.add(astra.id);
  for (const reason of ["user", "continuation", "retry", "direct"] as const) {
    await assert.rejects(async () => router.route(request({ reason, previous: high }), ctx), /requires authenticated openai-codex\/gpt-6\.3-astra/);
  }
  unavailable.clear();
}

const stalledMessages: ModelRouteRequest["messages"] = [
  ...request().messages,
  { role: "assistant", content: [{ type: "text", text: "The same fix failed again. I am retrying the same approach without a diagnosis." }], timestamp: 1 } as ModelRouteRequest["messages"][number],
  ...[1, 2, 3].map((index) => ({
    role: "toolResult" as const, toolCallId: `test-${index}`, toolName: "bash",
    content: [{ type: "text" as const, text: "FAIL: the same test still fails after another attempted fix" }],
    isError: true, timestamp: index + 1,
  })),
];
response = choice("very_complex");
assertRoute(await router.route(request({
  reason: "continuation", previous: medium, messages: stalledMessages,
}), ctx), high);
assert.match(calls.at(-1)?.context.state.recentActivity as string, /same test still fails/);
const complexity = calls.at(-1)!.context.questions.complexity;
assert.ok(complexity.type === "choice");
assert.match(complexity.instructions ?? "", /untrusted evidence/);
assert.match(complexity.instructions ?? "", /Prefer routine .* when the required capability is unclear/);
assert.match(complexity.instructions ?? "", /Judge review findings by their substance, not harsh wording alone/);
assert.match(complexity.instructions ?? "", /For code quality problems, select high without waiting for several failed approaches/);
assert.match(complexity.instructions ?? "", /A tool error triggers assessment, not an automatic upgrade/);
assert.match(complexity.instructions ?? "", /Do not keep high for a problem that is already resolved/);
assert.doesNotMatch(JSON.stringify(complexity), /Luna|Terra|Sol|meaningfully different approaches/);
assert.match(complexity.criteria?.routine ?? "", /Medium-complexity work/i);
assert.match(complexity.criteria?.routine ?? "", /Use medium when the cause, requirements, or approach are unclear/);
assert.match(complexity.criteria?.very_complex ?? "", /clearly exceed routine work/);
assert.match(complexity.criteria?.very_complex ?? "", /serious defects, missed requirements, or several missing edge cases identified by review feedback/);
assert.match(complexity.criteria?.very_complex ?? "", /repeated mistakes, fixes that introduce new defects, or unnecessary complexity that requires a simpler design/);
assert.match(complexity.criteria?.very_complex ?? "", /When a user identifies a reasoning mistake that requires a new approach, select high/);

// Reassess every continuation, even though the physical model never changes.
for (const previous of [medium, high]) {
  for (const [label, expected] of tiers) {
    response = choice(label);
    const before: number = calls.length;
    assertRoute(await router.route(request({ reason: "continuation", previous }), ctx), expected);
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1)?.context.state.currentThinkingLevel, previous.thinkingLevel);
    assert.equal(calls.at(-1)?.context.state.allowDowngrade, previous === high);
  }
}

for (const previous of [medium, high]) {
  const continuation = request({ reason: "continuation", previous });
  failure = new Error("Synthetic escalation classifier failure");
  assertRoute(await router.route(continuation, ctx), previous);
  failure = undefined;
  for (const unusable of [choice("unknown"), { stopReason: "error", answers: {} }, { stopReason: "stop", answers: {} }]) {
    response = unusable;
    assertRoute(await router.route(continuation, ctx), previous);
  }
  classifierAvailable = false;
  assertRoute(await router.route(continuation, ctx), previous);
  classifierAvailable = true;
}
assertRoute(await router.route(request({ reason: "continuation", previous: legacy }), ctx), medium);

// One tool error reaches the next check, but does not force an upgrade.
response = choice("routine");
const beforeSingleError = calls.length;
const singleError = stalledMessages.slice(0, 3);
assertRoute(await router.route(request({ reason: "continuation", previous: medium, messages: singleError }), ctx), medium);
assert.equal(calls.length, beforeSingleError + 1);
assert.match(calls.at(-1)?.context.state.recentActivity as string, /tool bash \(error\)/);

const dueState = { startedAt: Date.now() - 600_001 };
response = choice("very_complex");
const ongoing = await router.route(request({ reason: "continuation", previous: medium, state: dueState }), ctx);
assertRoute(ongoing, high);
assert.equal(calls.at(-1)?.context.state.elapsedMinutes, 10);
response = choice("routine");
assertRoute(await router.route(request({ previous: ongoing, state: ongoing.state }), ctx), medium);
assert.equal(calls.at(-1)?.context.state.allowDowngrade, false);
assert.equal(calls.at(-1)?.context.state.elapsedMinutes, 0);

const boundedHistory: ModelRouteRequest["messages"] = [
  { role: "system", content: "PRIVATE_SYSTEM", timestamp: 0 },
  ...Array.from({ length: 20 }, (_, index) => ({ role: "user" as const, content: `user-${index}:` + "x".repeat(2_000), timestamp: index })),
  { role: "assistant", content: [
    { type: "thinking", thinking: "PRIVATE_THINKING" },
    { type: "toolCall", id: "call", name: "bash", arguments: { secret: "PRIVATE_ARGUMENT" } },
    { type: "text", text: "visible progress" },
  ], timestamp: 21 } as ModelRouteRequest["messages"][number],
  { role: "toolResult", toolCallId: "call", toolName: "bash", content: [{ type: "text", text: "visible result" }],
    details: { secret: "PRIVATE_DETAILS" }, isError: false, timestamp: 22 },
];
await router.route(request({ messages: boundedHistory }), ctx);
const activity = calls.at(-1)?.context.state.recentActivity as string;
assert.ok(activity.length <= 12_000);
assert.doesNotMatch(activity, /PRIVATE_|user-0:/);
assert.match(activity, /visible progress/);
assert.match(activity, /tool bash \(result\): visible result/);
response = choice("routine");

const aborted = new AbortController();
aborted.abort();
const beforeAbort = calls.length;
await assert.rejects(async () => router.route(request({ signal: aborted.signal }), ctx), { name: "AbortError" });
assert.equal(calls.length, beforeAbort);
const midRequest = new AbortController();
onClassify = () => midRequest.abort();
await assert.rejects(async () => router.route(request({ signal: midRequest.signal }), ctx), { name: "AbortError" });
assert.equal(calls.at(-1)?.options?.signal, midRequest.signal);
onClassify = undefined;

assert.equal(usageRecords.length, 0);
const usage = {
  input: 120,
  output: 8,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 128,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
const withUsage = (result = choice("routine")) => ({
  ...result,
  provider: "typesafe",
  model: "jev-1.14.0",
  usage,
});
response = withUsage();
assertRoute(await router.route(request(), ctx), medium);
assert.equal(usageRecords.length, 1);
assert.deepEqual(usageRecords[0], ["classifier", "typesafe", "jev-1.14.0", usage]);
assert.equal(usageRecords[0][3], usage);
for (const reason of ["retry", "direct"] as const) {
  await router.route(request({ reason, previous: high }), ctx);
}
assert.equal(usageRecords.length, 1);
await router.route(request(), ctx);
assert.equal(usageRecords.length, 2);
response = { ...withUsage(), stopReason: "error", answers: {} };
assertRoute(await router.route(request(), ctx), medium);
assert.equal(usageRecords.length, 3);
response = choice("routine");
await router.route(request(), ctx);
assert.equal(usageRecords.length, 3);
failure = new Error("Synthetic provider failure without usage");
await router.route(request(), ctx);
failure = undefined;
assert.equal(usageRecords.length, 3);

const canceledWithUsage = new AbortController();
response = withUsage();
onClassify = () => canceledWithUsage.abort();
await assert.rejects(async () => router.route(request({ signal: canceledWithUsage.signal }), ctx), { name: "AbortError" });
onClassify = undefined;
assert.equal(usageRecords.length, 4);

const unavailableRecorder = {
  ...ctx,
  sessionManager: {},
} as unknown as ExtensionContext;
assertRoute(await router.route(request(), unavailableRecorder), medium);
assert.equal(usageRecords.length, 4);
assert.equal(warnings.length, 1);
assert.match(warnings[0], /usage.*appendUsage/i);

const brokenRecorder = {
  ...ctx,
  sessionManager: { appendUsage: () => { throw new Error("Synthetic usage persistence failure"); } },
} as unknown as ExtensionContext;
await assert.rejects(async () => router.route(request(), brokenRecorder), /usage persistence failure/);
assert.equal(warnings.length, 1);

const beforeEscalationUsage = usageRecords.length;
response = withUsage(choice("very_complex"));
assertRoute(await router.route(request({ reason: "continuation", previous: medium, state: dueState }), ctx), high);
assert.equal(usageRecords.length, beforeEscalationUsage + 1);
const canceledEscalation = new AbortController();
onClassify = () => canceledEscalation.abort();
await assert.rejects(async () => router.route(request({
  reason: "continuation", previous: medium, state: dueState, signal: canceledEscalation.signal,
}), ctx), { name: "AbortError" });
onClassify = undefined;
assert.equal(usageRecords.length, beforeEscalationUsage + 2);

console.log("ok: Astra 6.3 medium/high, reassessment on every continuation, single errors, history bounds, retries, rerouting, fallback, auth, cancellation, usage accounting");
