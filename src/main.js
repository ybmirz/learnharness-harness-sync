// Harness Sync: a sidebar button that commits and pushes the learning data and local
// plugin repos, and a startup check that warns when GitHub has newer commits.
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 21v-5h5"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5"/></svg>';

export function activate(ctx) {
	let el = null, timer = 0;
	function toast(lines, isError, ms = 10000) {
		if (!el) {
			el = document.createElement("div");
			el.className = "hs-toast";
			el.setAttribute("role", "status");
			el.addEventListener("click", () => { el.hidden = true; });
			document.body.appendChild(el);
		}
		el.replaceChildren(...[].concat(lines).map((t) => { const d = document.createElement("div"); d.textContent = t; return d; }));
		el.classList.toggle("hs-error", !!isError);
		el.hidden = false;
		clearTimeout(timer);
		timer = setTimeout(() => { if (el) el.hidden = true; }, ms);
	}

	ctx.registerAction({
		id: "sync",
		name: "Sync to GitHub",
		icon: ICON,
		run: async () => {
			toast("Syncing to GitHub…", false, 60000);
			let res;
			try { res = await ctx.call("sync", {}); }
			catch (e) { toast(String(e && e.message || e), true); return; }
			if (!res.results.length) { toast("No git repositories set up yet.", true); return; }
			const bad = res.results.some((r) => r.outcome === "error" || r.outcome === "behind");
			const lines = res.results.filter((r) => bad ? r.outcome !== "unchanged" : true).map((r) => `${r.name}: ${r.message}`);
			toast(bad ? lines : ["Synced.", ...lines.filter((l) => !l.endsWith("Up to date"))], bad, bad ? 20000 : 6000);
		},
	});
	ctx.placeAction({ id: "sync-sidebar", actionId: "sync", location: "sidebar" });

	// Startup check: warn if another computer pushed newer work.
	ctx.call("status", { fetch: true }).then((s) => {
		const behind = s.repos.filter((r) => r.behind > 0).map((r) => r.name);
		if (behind.length) toast([`GitHub has newer work for: ${behind.join(", ")}.`, "Close LearnHarness and pull before studying here."], true, 30000);
	}).catch(() => {});

	return () => { clearTimeout(timer); el?.remove(); el = null; };
}
