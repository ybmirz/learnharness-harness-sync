// Harness Sync (frontend): a sidebar "Sync to GitHub" button, a startup warning when
// GitHub has newer work, and a settings page to connect, create and commit repos.
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/></svg>';

function h(tag, props, ...children) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(props || {})) {
		if (k === "class") el.className = v;
		else if (k === "text") el.textContent = v;
		else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
		else if (v === true) el.setAttribute(k, "");
		else if (v !== false && v != null) el.setAttribute(k, v);
	}
	for (const c of children.flat()) if (c != null && c !== false) el.append(c);
	return el;
}

export function activate(ctx) {
	let el = null, timer = 0;
	function toast(lines, isError, ms = 10000) {
		if (!el) {
			el = h("div", { class: "hs-toast", role: "status", onclick: () => { el.hidden = true; } });
			document.body.appendChild(el);
		}
		el.replaceChildren(...[].concat(lines).map((t) => h("div", { text: t })));
		el.classList.toggle("hs-error", !!isError);
		el.hidden = false;
		clearTimeout(timer);
		timer = setTimeout(() => { if (el) el.hidden = true; }, ms);
	}

	function summarize(res) {
		const bad = res.results.some((r) => r.outcome === "error" || r.outcome === "behind");
		const lines = res.results.filter((r) => bad ? r.outcome !== "unchanged" : r.outcome !== "unchanged").map((r) => `${r.name}: ${r.message}`);
		toast(bad ? lines : ["Synced.", ...lines], bad, bad ? 20000 : 6000);
	}

	ctx.registerAction({
		id: "sync",
		name: "Sync to GitHub",
		icon: ICON,
		run: async () => {
			toast("Syncing to GitHub…", false, 600000);
			try {
				const res = await ctx.call("sync", {});
				if (!res.results.length) { toast("Nothing is tracked yet. Open Harness Sync settings to connect a GitHub repo.", true); return; }
				summarize(res);
			} catch (e) { toast(String(e && e.message || e), true); }
		},
	});
	ctx.placeAction({ id: "sync-sidebar", actionId: "sync", location: "sidebar" });

	ctx.call("status", { fetch: true }).then((s) => {
		const behind = s.repos.filter((r) => r.behind > 0).map((r) => r.name);
		if (behind.length) toast([`GitHub has newer work for: ${behind.join(", ")}.`, "Close LearnHarness and pull before studying here."], true, 30000);
	}).catch(() => {});

	// ---------- settings page ----------
	ctx.registerSettings((container, signal) => {
		const root = h("div", { class: "hs-settings" });
		container.append(root);
		let gh = null;

		async function act(button, fn) {
			const label = button.textContent;
			button.disabled = true; button.textContent = "Working…";
			try { const msg = await fn(); if (msg) toast(msg); }
			catch (e) { toast(String(e && e.message || e), true, 20000); }
			finally { button.disabled = false; button.textContent = label; if (!signal.aborted) render(false); }
		}

		function card(r) {
			const box = h("section", { class: "hs-card" });
			const title = h("div", { class: "hs-title" }, h("b", { text: r.name }));
			if (r.error) { box.append(title, h("p", { class: "hs-err", text: r.error })); return box; }
			if (!r.tracked) {
				const btn = h("button", { class: "hs-btn", text: "Start tracking" });
				btn.addEventListener("click", () => act(btn, async () => { await ctx.call("init", { id: r.id }); return `${r.name} is now tracked with git.`; }));
				box.append(title, h("p", { class: "hs-muted", text: "Not tracked yet." }), btn);
				return box;
			}
			const state = [
				r.changed ? `${r.changed} uncommitted change${r.changed === 1 ? "" : "s"}` : "no uncommitted changes",
				r.ahead ? `${r.ahead} commit${r.ahead === 1 ? "" : "s"} to push` : null,
				r.behind ? `GitHub is ${r.behind} commit${r.behind === 1 ? "" : "s"} ahead — close the app and pull` : null,
			].filter(Boolean).join(" · ");
			box.append(title,
				h("p", { class: "hs-muted" }, r.web ? h("span", { class: "hs-url", text: r.web.replace("https://", "") }) : "Not connected to GitHub", r.last ? ` · last commit ${r.last}` : ""),
				h("p", { class: r.behind ? "hs-err" : "hs-muted", text: state }));

			// Commit with a message, and push when connected.
			const msg = h("input", { class: "hs-input", type: "text", placeholder: "Commit message (optional)", maxlength: "500" });
			const commitBtn = h("button", { class: "hs-btn", text: "Commit" });
			commitBtn.addEventListener("click", () => act(commitBtn, async () => {
				const res = await ctx.call("commit", { id: r.id, message: msg.value });
				msg.value = "";
				return res.committed ? `Committed ${res.committed} file(s) in ${r.name}.` : "Nothing to commit.";
			}));
			const row = h("div", { class: "hs-row" }, msg, commitBtn);
			if (r.remote) {
				const pushBtn = h("button", { class: "hs-btn hs-primary", text: "Commit and push" });
				pushBtn.addEventListener("click", () => act(pushBtn, async () => { const res = await ctx.call("sync", { id: r.id, message: msg.value }); msg.value = ""; summarize(res); }));
				const discBtn = h("button", { class: "hs-btn hs-quiet", text: "Disconnect" });
				discBtn.addEventListener("click", () => act(discBtn, async () => {
					if (!confirm(`Disconnect ${r.name} from ${r.web || r.remote}? Nothing is deleted on GitHub or here.`)) return null;
					await ctx.call("disconnect", { id: r.id }); return "Disconnected.";
				}));
				row.append(pushBtn, discBtn);
				box.append(row);
				return box;
			}
			box.append(row);

			// Not connected: connect an existing repo, or create one with gh.
			const repoIn = h("input", { class: "hs-input", type: "text", placeholder: "owner/name or https://github.com/owner/name" });
			const connectBtn = h("button", { class: "hs-btn", text: "Connect" });
			connectBtn.addEventListener("click", () => act(connectBtn, async () => (await ctx.call("connect", { id: r.id, repo: repoIn.value })).message));

			const nameIn = h("input", { class: "hs-input", type: "text", value: r.suggested || "", "aria-label": "New repo name" });
			const vis = h("select", { class: "hs-input hs-select", "aria-label": "Visibility" }, h("option", { value: "private", text: "Private" }), h("option", { value: "public", text: "Public" }));
			const createBtn = h("button", { class: "hs-btn hs-primary", text: "Create on GitHub" });
			createBtn.addEventListener("click", () => act(createBtn, async () => {
				if (vis.value === "public" && !confirm("Public repos are visible to everyone. Your chats and notes would be public. Continue?")) return null;
				return (await ctx.call("create", { id: r.id, name: nameIn.value, visibility: vis.value })).message;
			}));
			const ghNote = !gh ? "Checking the GitHub CLI…"
				: !gh.installed ? "Install the GitHub CLI (gh) to create repos from here."
				: !gh.loggedIn ? "Run `gh auth login` in a terminal, then reopen this page."
				: `Creates the repo under ${gh.account || "your account"} with gh.`;
			box.append(
				h("div", { class: "hs-sub", text: "Connect an existing GitHub repo" }),
				h("div", { class: "hs-row" }, repoIn, connectBtn),
				h("div", { class: "hs-sub", text: "Or create a new one" }),
				h("div", { class: "hs-row" }, nameIn, vis, createBtn),
				h("p", { class: "hs-muted", text: ghNote }));
			if (!gh || !gh.installed || !gh.loggedIn) createBtn.disabled = true;
			return box;
		}

		async function render(fetch) {
			let s;
			try { s = await ctx.call("status", { fetch }); }
			catch (e) { root.replaceChildren(h("p", { class: "hs-err", text: String(e.message || e) })); return; }
			if (signal.aborted) return;
			root.replaceChildren(
				h("p", { class: "hs-muted", text: "Each folder below is its own git repository. Sync commits and pushes all connected ones. Use one computer at a time: close LearnHarness before pulling on another machine." }),
				...(s.git ? s.repos.map(card) : [h("p", { class: "hs-err", text: "git isn't installed or couldn't be found." })]));
		}
		render(true);
		ctx.call("gh.status", {}).then((g) => { gh = g; if (!signal.aborted) render(false); }).catch(() => { gh = { installed: false }; });
	});

	return () => { clearTimeout(timer); el?.remove(); el = null; };
}
