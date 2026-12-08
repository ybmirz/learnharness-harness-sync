"use strict";
// Harness Sync: commit and push the learning-data folder and each local plugin repo
// to GitHub. One writer at a time: it never pulls while the app runs; when a remote
// has newer commits it stops and says so. Uses the user's own git credentials.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function git(cwd, args, timeout = 60000) {
	return new Promise((resolve, reject) => {
		execFile("git", args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (err, stdout, stderr) => {
			if (err) reject(new Error((stderr || err.message).trim().split("\n").slice(-3).join("\n")));
			else resolve(stdout.trim());
		});
	});
}

exports.activate = function activate(ctx) {
	const dataDir = ctx.learning.directory;
	let busy = false;

	function repos() {
		const list = [];
		if (fs.existsSync(path.join(dataDir, ".git"))) list.push({ name: "learning data", dir: dataDir });
		const pluginsDir = path.join(dataDir, "plugins");
		for (const id of fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir).sort() : []) {
			const dir = path.join(pluginsDir, id);
			if (fs.existsSync(path.join(dir, ".git"))) list.push({ name: id, dir });
		}
		return list;
	}

	async function inspect(repo, fetch) {
		const branch = await git(repo.dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
		const changed = (await git(repo.dir, ["status", "--porcelain"])).split("\n").filter(Boolean).length;
		let upstream = null, ahead = 0, behind = 0, fetchError = null;
		try { upstream = await git(repo.dir, ["rev-parse", "--abbrev-ref", "@{u}"]); } catch { /* no upstream */ }
		if (upstream) {
			if (fetch) { try { await git(repo.dir, ["fetch", "--quiet"]); } catch (e) { fetchError = e.message; } }
			const counts = (await git(repo.dir, ["rev-list", "--left-right", "--count", "HEAD...@{u}"])).split(/\s+/).map(Number);
			[ahead, behind] = counts;
		}
		let last = "";
		try { last = await git(repo.dir, ["log", "-1", "--format=%cr — %s"]); } catch { /* no commits */ }
		return { name: repo.name, branch, upstream, changed, ahead, behind, last, fetchError };
	}

	ctx.handle("status", async (input) => {
		const fetch = !!(input && input.fetch);
		return { repos: await Promise.all(repos().map((r) => inspect(r, fetch).catch((e) => ({ name: r.name, error: e.message })))) };
	});

	ctx.handle("sync", async () => {
		if (busy) throw new Error("A sync is already running.");
		busy = true;
		try {
			const results = [];
			for (const repo of repos()) {
				if (ctx.signal.aborted) break;
				try {
					let s = await inspect(repo, true);
					if (s.fetchError) { results.push({ name: repo.name, outcome: "error", message: "Couldn't reach GitHub: " + s.fetchError }); continue; }
					if (s.behind > 0) {
						results.push({ name: repo.name, outcome: "behind", message: `GitHub has ${s.behind} newer commit(s). Close LearnHarness, run git pull in ${repo.dir}, then reopen.` });
						continue;
					}
					let committed = false;
					const changed = s.changed;
					if (changed > 0) {
						await git(repo.dir, ["add", "-A"]);
						const stamp = new Date().toISOString().replace("T", " ").slice(0, 16);
						await git(repo.dir, ["commit", "--quiet", "-m", `LearnHarness sync ${stamp}`]);
						committed = true;
						s = await inspect(repo, false);
					}
					if (s.upstream && s.ahead > 0) {
						await git(repo.dir, ["push", "--quiet"], 120000);
						results.push({ name: repo.name, outcome: "pushed", message: committed ? `${changed} changed file(s) committed and pushed` : "Pushed earlier commits" });
					} else if (!s.upstream) {
						results.push({ name: repo.name, outcome: committed ? "committed" : "unchanged", message: "No GitHub remote set, so nothing was pushed." });
					} else {
						results.push({ name: repo.name, outcome: "unchanged", message: "Up to date" });
					}
				} catch (e) {
					results.push({ name: repo.name, outcome: "error", message: e.message });
				}
			}
			return { results };
		} finally {
			busy = false;
		}
	});
};
