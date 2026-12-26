import { existsSync, readFileSync, realpathSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// Pi is the only worker harness. Passive memory operations never load this package.
function piPackage() {
  const executable = (process.env.PATH ?? "").split(delimiter)
    .map((dir) => join(dir, "pi")).find((file) => existsSync(file));
  if (!executable) throw new Error("Pi is not on PATH. Dream batches and session coverage require Pi.");
  let dir = dirname(realpathSync(executable));
  while (dir !== dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8")).name === "@earendil-works/pi-coding-agent") return dir;
    dir = dirname(dir);
  }
  throw new Error(`Cannot find the Pi package for ${executable}.`);
}

let backend;
/** Lazily loads Pi's session reader; this does not register an extension or create a UI. */
export async function loadPiSessionBackend() {
  if (!backend) {
    backend = (async () => {
      let pi;
      try {
        pi = await import("@earendil-works/pi-coding-agent");
      } catch (error) {
        if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
        pi = await import(pathToFileURL(join(piPackage(), "dist", "index.js")).href);
      }
      const { SessionManager } = pi;
      return {
        list: (cwd) => SessionManager.list(cwd),
        listAll: () => SessionManager.listAll(),
        readEntries: (path) => SessionManager.open(path).getBranch(),
      };
    })().catch((error) => { backend = undefined; throw error; });
  }
  return backend;
}
