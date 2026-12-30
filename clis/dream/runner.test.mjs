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
  const paged = boundedExtractPrompt("x".repeat(130_000), many, "large-session");
  assert.ok(Buffer.byteLength(paged) <= 120_000);
  assert.match(paged, /Source sessionId: "large-session". Total entries: 10000/);
  assert.match(paged, /dream_source_list/);
  assert.match(paged, /Page the entire index/);
  assert.match(paged, /action list/);
  assert.doesNotMatch(paged, /## entry/);
  assert.throws(() => boundedExtractPrompt("x".repeat(130_000), []), /no source entries/);
  assert.throws(() => boundedExtractPrompt("x".repeat(130_000), many), /source session ID/);
  assert.throws(() => boundedExtractPrompt("x".repeat(130_000), many, "s".repeat(120_000)), /session ID exceeds/);
  const args = __test__.workerArgs({ model: "test", workerExtension: "test" });
  assert.ok(args[args.indexOf("--tools") + 1].split(",").includes("dream_source_list"));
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

test("worker reads large terminal history without losing the raw log", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dream-large-worker-"));
  try {
    const bin = join(dir, "worker");
    writeFileSync(bin, `#!/usr/bin/env node
process.stdin.resume(); process.stdin.on('end', () => {
  const message = { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Done \u2028 é 😀' }] };
  const messages = Array.from({length: 55}, (_, i) => ({role: 'toolResult', content: 'x'.repeat(100000), i}));
  messages.push(message);
  const end = JSON.stringify({ type: 'agent_end', messages, willRetry: false });
  const output = JSON.stringify({ type: 'agent_start' }) + '\\r\\n' + messages.map(message => JSON.stringify({ type: 'message_end', message }) + '\\n').join('') + end + '\\r\\n';
  const bytes = Buffer.from(output); const split = bytes.indexOf(Buffer.from('😀')) + 2;
  process.stdout.write(bytes.subarray(0, split)); process.stdout.write(bytes.subarray(split));
});
`, { mode: 0o755 });
    const result = await __test__.runWorkerProcess({ manifest: { candidateRoot: dir, jobDir: dir, id: "test", model: "test", workerExtension: "test" }, phase: "extract", label: "test", env: {}, prompt: "test", workerDir: dir, piBin: bin, timeoutMs: 5000 });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.summary, "Done \u2028 é 😀");
    const { readFileSync } = await import("node:fs");
    const log = readFileSync(result.logPath, "utf8");
    const events = log.split("\n").slice(1).filter(Boolean).map((line) => JSON.parse(line));
    const end = events.at(-1);
    assert.equal(end.messages.length, 56);
    assert.equal(end.messages[0].content.length, 100000);
    assert.deepEqual(end.messages, events.filter((event) => event.type === "message_end").map((event) => event.message));
    assert.ok(log.endsWith('],"willRetry":false}\r\n'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("worker requires a complete terminal event and clears stale responses", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dream-framing-worker-"));
  try {
    const bin = join(dir, "worker");
    const run = async (script) => {
      writeFileSync(bin, `#!/usr/bin/env node\nprocess.stdin.resume(); process.stdin.on('end', () => { ${script} });\n`, { mode: 0o755 });
      return __test__.runWorkerProcess({ manifest: { candidateRoot: dir, jobDir: dir, id: "test", model: "test", workerExtension: "test" }, phase: "extract", label: "test", env: {}, prompt: "test", workerDir: dir, piBin: bin, timeoutMs: 5000 });
    };
    const setup = `const message = {role:'assistant',stopReason:'stop',content:[{type:'text',text:'ok'}]}; const emit = e => console.log(JSON.stringify(e)); emit({type:'message_end',message});`;
    const history = `JSON.stringify({type:'agent_end',messages:[{role:'toolResult',content:'x'.repeat(4300000)},message],willRetry:false})`;
    assert.equal((await run(`${setup} process.stdout.write(${history});`)).ok, false);
    assert.equal((await run(`${setup} process.stdout.write(${history}.slice(0,-1)+'\\n');`)).ok, false);
    assert.equal((await run(`${setup} process.stdout.write('{"type":"agent_end","messages":[{"content":"'+'x'.repeat(4300000)+']}\\n');`)).ok, false);
    assert.equal((await run(`${setup} emit({type:'agent_start'}); emit({type:'agent_end',messages:[]});`)).ok, false);
    assert.equal((await run(`${setup} emit({type:'message_start',message:{role:'assistant'}}); emit({type:'agent_end',messages:[message]});`)).ok, false);
    assert.equal((await run(`${setup} emit({type:'agent_end',messages:[message]}); emit({type:'agent_settled',aborted:true});`)).ok, false);
    assert.equal((await run(`${setup} emit({type:'agent_end',messages:[message],willRetry:true}); emit({type:'agent_start'}); emit({type:'message_end',message}); emit({type:'agent_end',messages:[message],willRetry:false});`)).ok, true);
    assert.equal((await run(`${setup} emit({type:'message_end',message:{role:'assistant',stopReason:'error',content:[]}}); emit({type:'agent_end',messages:[message]});`)).ok, true);
    assert.equal((await run(`${setup} emit({type:'auto_retry_start'}); emit({type:'agent_end',messages:[]});`)).ok, false);
    assert.equal((await run(`${setup} emit({type:'agent_end',messages:[message],willRetry:true});`)).ok, false);
    assert.equal((await run(`${setup} process.stdout.write(${history}.replace('false}', 'true}')+'\\n');`)).ok, false);
    assert.equal((await run(`${setup} emit({type:'message_update',assistantMessageEvent:{type:'toolcall_start',contentIndex:0,toolName:'test'}}); emit({type:'agent_end',messages:[message]});`)).ok, false);
    assert.equal((await run(`${setup} emit({type:'agent_end',messages:[message]}); emit({type:'agent_start'});`)).ok, false);
    const oversized = await run(`${setup} emit({type:'other',data:'x'.repeat(4300000)});`);
    assert.match(oversized.error, /Worker event exceeds its size limit/);
    const noMessage = await run(`const message = {role:'assistant',stopReason:'stop',content:[]}; process.stdout.write(${history}+'\\n');`);
    assert.match(noMessage.error, /Worker event exceeds its size limit/);
    const legacy = await run(`console.log(JSON.stringify({type:'agent_end',messages:[{role:'assistant',stopReason:'stop',content:[{type:'text',text:'legacy'}]}]}));`);
    assert.equal(legacy.ok, true); assert.equal(legacy.summary, "legacy");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("worker rejects malformed and mismatched large histories", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dream-history-check-"));
  try {
    const bin = join(dir, "worker");
    const run = async (mutation, after = "") => {
      writeFileSync(bin, `#!/usr/bin/env node
process.stdin.resume(); process.stdin.on('end', () => {
  const emit = e => console.log(JSON.stringify(e));
  const messages = Array.from({length: 44}, (_, i) => ({role:'toolResult', content:'x'.repeat(100000), i}));
  messages.push({role:'assistant',stopReason:'stop',content:[]});
  emit({type:'agent_start'});
  for (const message of messages) emit({type:'message_end',message});
  let end = JSON.stringify({type:'agent_end',messages,willRetry:false});
  ${mutation}
  process.stdout.write(end+'\\n');
  ${after}
});`, { mode: 0o755 });
      return __test__.runWorkerProcess({ manifest: { candidateRoot: dir, jobDir: dir, id: "test", model: "test", workerExtension: "test" }, phase: "extract", label: "test", env: {}, prompt: "test", workerDir: dir, piBin: bin, timeoutMs: 10000 });
    };
    for (const mutation of [
      `end = end.replace('{"role":"toolResult"', '["role":"toolResult"');`,
      `end = end.replace('"role":"toolResult"', '"role":!"toolResult"');`,
      `end = end.replace('"i":0', '"i":9');`,
    ]) assert.equal((await run(mutation)).ok, false, mutation);
    assert.equal((await run(`end = end.replace(',"willRetry":false}', '}');`)).ok, true);
    assert.equal((await run(`end = end.replace('false}', 'true}');`)).ok, false);
    assert.equal((await run(`end = end.replace('false}', 'true}');`, `emit({type:'agent_start'}); for (const message of messages) emit({type:'message_end',message}); emit({type:'agent_end',messages,willRetry:false});`)).ok, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("small terminal history determines its own response", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dream-small-history-"));
  try {
    const bin = join(dir, "worker");
    for (const messages of [[], [{ role: "assistant", stopReason: "error", content: [] }]]) {
      writeFileSync(bin, `#!/usr/bin/env node\nprocess.stdin.resume(); process.stdin.on('end', () => { for (const e of ${JSON.stringify([{ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [] } }, { type: "agent_end", messages }])}) console.log(JSON.stringify(e)); });\n`, { mode: 0o755 });
      const result = await __test__.runWorkerProcess({ manifest: { candidateRoot: dir, jobDir: dir, id: "test", model: "test", workerExtension: "test" }, phase: "extract", label: "test", env: {}, prompt: "test", workerDir: dir, piBin: bin, timeoutMs: 5000 });
      assert.equal(result.ok, false, JSON.stringify(messages));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
