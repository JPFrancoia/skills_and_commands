import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import workerExtension from "./worker-extension.ts";
import { sourcesHash } from "./sources.mjs";

const temp = mkdtempSync(join(tmpdir(), "dream-worker-sources-"));
const env = {
  PI_DREAM_PHASE: "extract", PI_DREAM_SESSION_ID: "selected",
  PI_DREAM_SOURCES: join(temp, "sources.json"), PI_DREAM_SOURCES_HASH: "",
  PI_DREAM_REVIEW_FILE: "", PI_DREAM_MEMORY_ROOT: temp, DREAM_MEMORY_ROOT: temp,
  PI_DREAM_PARENT_JOB_DIR: temp,
};
const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
try {
  const text = JSON.stringify({ version: 1, sessions: [
    { sessionId: "selected", entries: Array.from({ length: 101 }, (_, n) => ({
      entryId: `id-${n}`, role: "user", text: `Selected entry ${n}.`,
    })) },
    { sessionId: "other", entries: [{ entryId: "private", role: "user", text: "Other session." }] },
  ] });
  writeFileSync(env.PI_DREAM_SOURCES, text);
  Object.assign(process.env, env, { PI_DREAM_SOURCES_HASH: sourcesHash(text) });
  const tools = new Map<string, { execute: Function; parameters: any }>();
  workerExtension({ registerTool: (tool) => tools.set(tool.name, tool), on: () => {} } as unknown as ExtensionAPI);
  const call = async (name: string, input: object) => (await tools.get(name)!.execute("test", input)).details;
  const first = await call("dream_source_list", { sessionId: "selected" });
  assert.equal(first.entries.length, 100);
  assert.equal(first.nextOffset, 100);
  const last = await call("dream_source_list", { sessionId: "selected", offset: first.nextOffset });
  assert.deepEqual(last.entries.map((entry: any) => entry.entryId), ["id-100"]);
  assert.equal(last.nextOffset, null);
  assert.ok(tools.get("dream_source_batch")!.parameters.properties.requests.items.anyOf.some(
    (schema: any) => schema.properties.action.const === "list"));
  await assert.rejects(call("dream_source_list", { sessionId: "other" }), /not available/);
  const requests = [
    { action: "list", sessionId: "other" }, { action: "list", sessionId: "selected", offset: 100 },
  ];
  const batch = await call("dream_source_batch", { requests });
  assert.match(batch[0].error, /not available/);
  assert.deepEqual(batch[1].result, last);

  // Listing previews must not create evidence-read or search receipts in a check.
  process.env.PI_DREAM_PHASE = "consolidate";
  process.env.PI_DREAM_REVIEW_FILE = join(temp, "review.json");
  const review = { version: 1, files: [], readPaths: [], searches: [], reads: [], outcomes: {} };
  writeFileSync(process.env.PI_DREAM_REVIEW_FILE, JSON.stringify(review));
  assert.equal((await call("dream_source_list", { sessionId: "other" })).entries[0].entryId, "private");
  const listed = await call("dream_source_batch", { requests });
  assert.equal(listed[0].result.entries[0].entryId, "private");
  assert.deepEqual(JSON.parse(readFileSync(process.env.PI_DREAM_REVIEW_FILE, "utf8")), review);
  assert.equal(readFileSync(env.PI_DREAM_SOURCES, "utf8"), text);
  console.log("Dream worker source listing tests passed");
} finally {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(temp, { recursive: true, force: true });
}
