// Builds dist/ from src/ with Node built-ins only. Never touches the sibling data/.
import { copyFileSync, existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");
if (existsSync(dist) && lstatSync(dist).isSymbolicLink()) throw new Error("Refusing to build into a symlinked dist/");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const f of ["main.js", "backend.cjs", "styles.css"]) copyFileSync(join(root, "src", f), join(dist, f));
writeFileSync(join(dist, "manifest.json"), JSON.stringify({
	apiVersion: 1,
	id: "harness-sync",
	name: "Harness Sync",
	version: "0.1.0",
	minAppVersion: "0.8.0",
	description: "Commit and push your learning data and local plugins to private GitHub repos, one computer at a time.",
	author: "local",
	main: "main.js",
	backend: "backend.cjs",
	styles: "styles.css",
}, null, "\t") + "\n");
console.log("Built", dist);
