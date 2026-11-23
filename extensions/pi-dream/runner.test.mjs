import { test } from "node:test";
import assert from "node:assert/strict";
import { __test__ } from "./runner.mjs";

const { boundedExtractPrompt, extractPrompt } = __test__;
test("bounded extraction preserves small prompts and indexes large sources", () => {
  assert.equal(boundedExtractPrompt("small", []), extractPrompt("small"));
  const entries = Array.from({ length: 2700 }, (_, i) => ({ entryId: `id${i}`, role: i % 2 ? "assistant" : "user", text: "é".repeat(310) }));
  const prompt = boundedExtractPrompt(entries.map((e) => e.text).join(""), entries);
  assert.ok(Buffer.byteLength(prompt) <= 120_000);
  assert.match(prompt, /Omitted transcript text/);
  for (const entry of entries) assert.ok(prompt.includes(`## entry ${entry.entryId} | ${entry.role}\n`));
  const huge = boundedExtractPrompt("😀".repeat(500_000), [{ entryId: "huge", role: "user", text: "😀".repeat(500_000) }]);
  assert.ok(Buffer.byteLength(huge) <= 120_000);
  assert.ok(!huge.includes("�"));
  const many = Array.from({ length: 10000 }, (_, i) => ({ entryId: `id${i}`, role: "user", text: "x" }));
  assert.throws(() => boundedExtractPrompt("x".repeat(130_000), many), /entry index exceeds/);
});

import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("worker reports stops and compaction failures but permits recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dream-worker-test-"));
  try {
    const bin = join(dir, "worker");
    const run = async (events) => {
      writeFileSync(bin, `#!/usr/bin/env node\nprocess.stdin.resume(); process.stdin.on('end', () => { for (const e of ${JSON.stringify(events)}) console.log(JSON.stringify(e)); });\n`, { mode: 0o755 });
      return __test__.runWorkerProcess({ manifest: { candidateRoot: dir, jobDir: dir, id: "test", model: "test", workerExtension: "test" }, phase: "extract", label: "test", env: {}, prompt: "test", workerDir: dir, piBin: bin, timeoutMs: 5000 });
    };
    const end = (stopReason, rawStopReason) => ({ type: "agent_end", messages: [{ role: "assistant", stopReason, rawStopReason, content: [] }] });
    const failed = await run([end("length", "max_tokens"), { type: "compaction_end", errorMessage: "reduction failed" }]);
    assert.match(failed.error, /stopReason=length rawStopReason=max_tokens/);
    assert.match(failed.error, /Compaction failed: reduction failed/);
    assert.match(failed.error, /worker\.log/);
    const recovered = await run([end("length", "max_tokens"), { type: "compaction_end", result: {}, willRetry: true }, { type: "agent_start" }, end("stop")]);
    assert.equal(recovered.ok, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
