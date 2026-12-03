import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import extension from "./pi-sundae-deploy-status.ts";

async function main() {
	const directory = mkdtempSync(join(tmpdir(), "pi-lock-test-"));
	const lock = join(directory, "lock");
	const other = join(directory, "other");
	writeFileSync(lock, "");
	writeFileSync(other, "");
	const child = spawn("python3", ["-c", "import fcntl,sys; f=open(sys.argv[1]); fcntl.flock(f, fcntl.LOCK_EX); print('ready', flush=True); sys.stdin.read()", lock], { stdio: ["pipe", "pipe", "inherit"] });
	const exited = once(child, "exit");
	const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => void>();
	const statuses: Array<string | undefined> = [];
	const ctx = { mode: "tui", ui: {
		theme: { fg: (_color: string, text: string) => text },
		setStatus: (key: string, value: string | undefined) => {
			assert.equal(key, "sundae-deploy-lock");
			statuses.push(value);
		},
	} } as unknown as ExtensionContext;
	const pi = { on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => void) => handlers.set(event, handler) } as unknown as ExtensionAPI;
	let tick: (() => void) | undefined;
	const saved = { setInterval, clearInterval };
	try {
		await Promise.race([once(child.stdout!, "data"), exited.then(() => { throw new Error("Lock holder exited early"); })]);
		globalThis.setInterval = ((callback: () => void) => {
			tick = callback;
			return { unref() {} };
		}) as unknown as typeof setInterval;
		globalThis.clearInterval = (() => { tick = undefined; }) as typeof clearInterval;
		extension(pi);
		const start = (path: string, mode = "tui") => {
			process.env.PI_SUNDAE_DEPLOY_LOCK = path;
			handlers.get("session_start")!({}, { ...ctx, mode } as ExtensionContext);
		};
		start(lock, "print");
		start("relative/path");
		assert.equal(tick, undefined);
		assert.deepEqual(statuses, []);
		start(other);
		assert.equal(statuses.at(-1), undefined);
		start(lock);
		assert.equal(statuses.at(-1), "🔒 Sundae deploy lock");
		const count = statuses.length;
		tick!();
		assert.equal(statuses.length, count);
		child.stdin!.end();
		assert.deepEqual(await exited, [0, null]);
		tick!();
		assert.equal(statuses.at(-1), undefined);
		handlers.get("session_shutdown")!({}, ctx);
		assert.equal(tick, undefined);
	} finally {
		Object.assign(globalThis, saved);
		child.kill();
		rmSync(directory, { recursive: true, force: true });
	}
	console.log("ok");
}
if (process.platform === "linux") void main();
