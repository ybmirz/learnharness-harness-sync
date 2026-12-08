"use strict";
// Harness Sync: version the learning-data folder ("The Learning Space") and local
// plugin folders with git, and push them to GitHub. Connect an existing GitHub repo
// or create one with the gh CLI. One writer at a time: it never pulls while the app
// runs; when GitHub is ahead it stops and says so. Uses the user's own git/gh login.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Desktop launches often have a minimal PATH, so look in the usual places too.
function findBin(name) {
	const dirs = [...String(process.env.PATH || "").split(path.delimiter), "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin",
		"/home/linuxbrew/.linuxbrew/bin", path.join(os.homedir(), ".linuxbrew/bin"), path.join(os.homedir(), ".local/bin")];
	for (const d of dirs) {
		if (!d) continue;
		const p = path.join(d, name);
		try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* next */ }
	}
	return null;
}

function run(bin, cwd, args, timeout = 60000) {
	return new Promise((resolve, reject) => {
		if (!bin) { reject(new Error("Command not found")); return; }
		const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", PATH: [path.dirname(bin), process.env.PATH].join(path.delimiter) };
		execFile(bin, args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024, env }, (err, stdout, stderr) => {
			if (err) reject(new Error((stderr || err.message).trim().split("\n").filter(Boolean).slice(-3).join("\n") || "Command failed"));
			else resolve(stdout.trim());
		});
	});
}

const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

// Accept owner/name, https://github.com/owner/name(.git) or git@github.com:owner/name(.git).
function parseGitHub(input) {
	const s = String(input || "").trim().replace(/\/+$/, "");
	const m = s.match(/^(?:https:\/\/github\.com\/|git@github\.com:)?([^/\s:]+)\/([^/\s]+?)(?:\.git)?$/);
	if (!m || !OWNER.test(m[1]) || !REPO_NAME.test(m[2])) throw new Error("Enter a GitHub repo as owner/name or its URL.");
	return { owner: m[1], name: m[2], url: `https://github.com/${m[1]}/${m[2]}.git` };
}

exports.activate = function activate(ctx) {
	const dataDir = ctx.learning.directory;
	const pluginsDir = path.join(dataDir, "plugins");
	const GIT = findBin("git");
	const GH = findBin("gh");
	const git = (cwd, args, t) => run(GIT, cwd, args, t);
	let busy = null;

	// Targets are fixed ids, never raw paths: the data folder and local plugin folders
	// (a plugin counts as local when it has its own .git or a src/ folder).
	function targets() {
		const list = [{ id: "data", name: "The Learning Space", dir: dataDir, suggested: "the-learning-space" }];
		for (const id of fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir).sort() : []) {
			const dir = path.join(pluginsDir, id);
			if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) continue;
			if (fs.existsSync(path.join(dir, ".git")) || fs.existsSync(path.join(dir, "src"))) {
				list.push({ id: "plugin:" + id, name: id, dir, suggested: "learnharness-" + id });
			}
		}
		return list;
	}
	function target(id) {
		const t = targets().find((x) => x.id === id);
		if (!t) throw new Error("Unknown folder.");
		return t;
	}
	async function exclusive(label, fn) {
		if (busy) throw new Error(`Busy: ${busy}. Try again in a moment.`);
		busy = label;
		try { return await fn(); } finally { busy = null; }
	}

	async function inspect(t, fetch) {
		const tracked = fs.existsSync(path.join(t.dir, ".git"));
		const base = { id: t.id, name: t.name, suggested: t.suggested, tracked };
		if (!tracked) return base;
		let branch = "main";
		try { branch = await git(t.dir, ["rev-parse", "--abbrev-ref", "HEAD"]); } catch { /* unborn */ }
		const changed = (await git(t.dir, ["status", "--porcelain"])).split("\n").filter(Boolean).length;
		let remote = null, upstream = null, ahead = 0, behind = 0, fetchError = null, last = "";
		try { remote = await git(t.dir, ["remote", "get-url", "origin"]); } catch { /* none */ }
		try { upstream = await git(t.dir, ["rev-parse", "--abbrev-ref", "@{u}"]); } catch { /* none */ }
		if (upstream) {
			if (fetch) { try { await git(t.dir, ["fetch", "--quiet", "origin"], 120000); } catch (e) { fetchError = e.message; } }
			[ahead, behind] = (await git(t.dir, ["rev-list", "--left-right", "--count", "HEAD...@{u}"])).split(/\s+/).map(Number);
		}
		try { last = await git(t.dir, ["log", "-1", "--format=%cr — %s"]); } catch { /* no commits */ }
		const web = remote && /github\.com[/:]([^/]+)\/(.+?)(?:\.git)?$/.test(remote) ? remote.replace(/^git@github\.com:/, "https://github.com/").replace(/\.git$/, "") : null;
		return { ...base, branch, changed, remote, web, upstream, ahead, behind, last, fetchError };
	}

	async function commitAll(t, message) {
		const changed = (await git(t.dir, ["status", "--porcelain"])).split("\n").filter(Boolean).length;
		if (!changed) return 0;
		await git(t.dir, ["add", "-A"]);
		const stamp = new Date().toISOString().replace("T", " ").slice(0, 16);
		await git(t.dir, ["commit", "--quiet", "-m", (message && String(message).trim().slice(0, 500)) || `LearnHarness sync ${stamp}`]);
		return changed;
	}

	async function ensureGitignore(t) {
		const file = path.join(t.dir, ".gitignore");
		if (fs.existsSync(file)) return;
		const body = t.id === "data"
			? "# Machine-specific or regenerable; never commit.\nsettings.json\njobs/\nplugins/\n*.bak-*\n*.tmp*\n**/usage.jsonl\n"
			: "dist/\ndata/\nnode_modules/\n";
		fs.writeFileSync(file, body);
	}

	// ---------- handlers ----------
	ctx.handle("status", async (input) => {
		const fetch = !!(input && input.fetch);
		const repos = await Promise.all(targets().map((t) => inspect(t, fetch).catch((e) => ({ id: t.id, name: t.name, error: e.message }))));
		return { repos, git: !!GIT, busy };
	});

	ctx.handle("gh.status", async () => {
		if (!GH) return { installed: false };
		try {
			const out = await run(GH, os.homedir(), ["auth", "status", "--hostname", "github.com"], 20000);
			const m = out.match(/account\s+(\S+)/);
			return { installed: true, loggedIn: true, account: m ? m[1] : null };
		} catch (e) {
			const m = String(e.message).match(/account\s+(\S+)/);
			return m ? { installed: true, loggedIn: true, account: m[1] } : { installed: true, loggedIn: false };
		}
	});

	ctx.handle("init", (input) => exclusive("starting tracking", async () => {
		const t = target(input && input.id);
		if (fs.existsSync(path.join(t.dir, ".git"))) throw new Error("This folder is already tracked.");
		await git(t.dir, ["init", "-q", "-b", "main"]);
		await ensureGitignore(t);
		await commitAll(t, "Initial commit");
		return inspect(t, false);
	}));

	ctx.handle("commit", (input) => exclusive("committing", async () => {
		const t = target(input && input.id);
		const n = await commitAll(t, input && input.message);
		return { committed: n, status: await inspect(t, false) };
	}));

	// Connect an existing GitHub repo as origin. Empty remote: push. Remote with
	// history: only proceed when one side already contains the other.
	ctx.handle("connect", (input) => exclusive("connecting", async () => {
		const t = target(input && input.id);
		const gh = parseGitHub(input && input.repo);
		if (!fs.existsSync(path.join(t.dir, ".git"))) { await git(t.dir, ["init", "-q", "-b", "main"]); await ensureGitignore(t); }
		await commitAll(t, "Initial commit");
		let oldUrl = null;
		try { oldUrl = await git(t.dir, ["remote", "get-url", "origin"]); } catch { /* none */ }
		const restore = () => (oldUrl ? git(t.dir, ["remote", "set-url", "origin", oldUrl]) : git(t.dir, ["remote", "remove", "origin"])).catch(() => {});
		await git(t.dir, ["remote", oldUrl ? "set-url" : "add", "origin", gh.url]);
		const heads = await git(t.dir, ["ls-remote", "--heads", "origin"], 60000).catch(async (e) => { await restore(); throw new Error("Couldn't reach that repo. Check the name and that your GitHub login can see it.\n" + e.message); });
		const branch = await git(t.dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
		if (!heads) {
			await git(t.dir, ["push", "--quiet", "-u", "origin", branch], 600000);
			return { message: `Connected to ${gh.owner}/${gh.name} and pushed.`, status: await inspect(t, false) };
		}
		const remoteBranch = heads.includes(`refs/heads/${branch}`) ? branch : (heads.match(/refs\/heads\/(\S+)/) || [])[1];
		await git(t.dir, ["fetch", "--quiet", "origin", remoteBranch], 600000);
		const remoteRef = `origin/${remoteBranch}`;
		const isAncestor = async (a, b) => git(t.dir, ["merge-base", "--is-ancestor", a, b]).then(() => true, () => false);
		if (await isAncestor(remoteRef, "HEAD")) {
			await git(t.dir, ["push", "--quiet", "-u", "origin", `${branch}:${remoteBranch}`], 600000);
			return { message: `Connected to ${gh.owner}/${gh.name} and pushed your newer commits.`, status: await inspect(t, false) };
		}
		if (await isAncestor("HEAD", remoteRef)) {
			await git(t.dir, ["branch", "--quiet", "-u", remoteRef]);
			return { message: `Connected to ${gh.owner}/${gh.name}. GitHub has newer commits: close LearnHarness and run git pull in this folder before syncing.`, status: await inspect(t, false) };
		}
		await restore();
		throw new Error(`${gh.owner}/${gh.name} already has different history, so it wasn't connected. Choose an empty repo or create a new one.`);
	}));

	ctx.handle("create", (input) => exclusive("creating the GitHub repo", async () => {
		if (!GH) throw new Error("The GitHub CLI (gh) isn't installed.");
		const t = target(input && input.id);
		const name = String((input && input.name) || "").trim();
		if (!REPO_NAME.test(name)) throw new Error("Repo names may use letters, digits, '.', '-' and '_' only.");
		const visibility = input && input.visibility === "public" ? "--public" : "--private";
		if (!fs.existsSync(path.join(t.dir, ".git"))) { await git(t.dir, ["init", "-q", "-b", "main"]); await ensureGitignore(t); }
		await commitAll(t, "Initial commit");
		let hasOrigin = true;
		try { await git(t.dir, ["remote", "get-url", "origin"]); } catch { hasOrigin = false; }
		if (hasOrigin) throw new Error("This folder is already connected. Disconnect it first.");
		const args = ["repo", "create", name, visibility, "--source", ".", "--remote", "origin", "--push"];
		const desc = String((input && input.description) || "").trim().slice(0, 300);
		if (desc) args.push("--description", desc);
		await run(GH, t.dir, args, 600000);
		return { message: `Created ${visibility === "--public" ? "public" : "private"} repo ${name} and pushed.`, status: await inspect(t, false) };
	}));

	ctx.handle("disconnect", (input) => exclusive("disconnecting", async () => {
		const t = target(input && input.id);
		await git(t.dir, ["remote", "remove", "origin"]);
		return inspect(t, false);
	}));

	ctx.handle("sync", (input) => exclusive("syncing", async () => {
		const only = input && input.id ? [target(input.id)] : targets().filter((t) => fs.existsSync(path.join(t.dir, ".git")));
		const results = [];
		for (const t of only) {
			if (ctx.signal.aborted) break;
			try {
				let s = await inspect(t, true);
				if (s.fetchError) { results.push({ name: t.name, outcome: "error", message: "Couldn't reach GitHub: " + s.fetchError }); continue; }
				if (s.behind > 0) { results.push({ name: t.name, outcome: "behind", message: `GitHub has ${s.behind} newer commit(s). Close LearnHarness, run git pull in this folder, then reopen.` }); continue; }
				const changed = await commitAll(t, input && input.message);
				if (changed) s = await inspect(t, false);
				if (s.upstream && s.ahead > 0) {
					await git(t.dir, ["push", "--quiet"], 600000);
					results.push({ name: t.name, outcome: "pushed", message: changed ? `${changed} changed file(s) committed and pushed` : "Pushed earlier commits" });
				} else if (!s.remote) {
					results.push({ name: t.name, outcome: changed ? "committed" : "unchanged", message: (changed ? `${changed} file(s) committed. ` : "") + "Not connected to GitHub (see Harness Sync settings)." });
				} else {
					results.push({ name: t.name, outcome: "unchanged", message: "Up to date" });
				}
			} catch (e) {
				results.push({ name: t.name, outcome: "error", message: e.message });
			}
		}
		return { results };
	}));
};
