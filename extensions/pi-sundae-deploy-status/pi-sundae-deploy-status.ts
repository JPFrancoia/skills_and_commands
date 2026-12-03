import { lstatSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const STATUS = "sundae-deploy-lock";

function isLocked(path: string): boolean {
	try {
		const file = lstatSync(path, { bigint: true });
		if (!file.isFile()) return false;
		const { dev, ino } = file;
		// Linux stores the device major and minor numbers in separate bit ranges.
		const major = ((dev >> 8n) & 0xfffn) | ((dev >> 32n) & 0xfffff000n);
		const minor = (dev & 0xffn) | ((dev >> 12n) & 0xffffff00n);
		return readFileSync("/proc/locks", "utf8").split("\n").some((line) => {
			const match = line.match(/^\s*\d+:\s+FLOCK\s+ADVISORY\s+WRITE\s+\S+\s+([\da-f]+):([\da-f]+):(\d+)\s/i);
			return !!match && BigInt(`0x${match[1]}`) === major && BigInt(`0x${match[2]}`) === minor && BigInt(match[3]) === ino;
		});
	} catch {
		return false;
	}
}

export default function (pi: ExtensionAPI) {
	let timer: ReturnType<typeof setInterval> | undefined;
	let previous: boolean | undefined;
	const stop = () => {
		clearInterval(timer);
		timer = undefined;
		previous = undefined;
	};
	const update = (ctx: ExtensionContext, path: string) => {
		const locked = isLocked(path);
		if (locked === previous) return;
		previous = locked;
		ctx.ui.setStatus(STATUS, locked ? ctx.ui.theme.fg("warning", "🔒 Sundae deploy lock") : undefined);
	};
	pi.on("session_start", (_event, ctx) => {
		stop();
		const path = process.env.PI_SUNDAE_DEPLOY_LOCK;
		if (ctx.mode !== "tui" || process.platform !== "linux" || !path || !isAbsolute(path)) return;
		update(ctx, path);
		timer = setInterval(() => update(ctx, path), 1000);
		timer.unref();
	});
	pi.on("session_shutdown", (_event, ctx) => {
		stop();
		if (ctx.mode === "tui") ctx.ui.setStatus(STATUS, undefined);
	});
}
