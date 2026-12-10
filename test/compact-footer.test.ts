import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import compactFooter, {
	DEFAULT_CONFIG,
	WorktreeTracker,
	canonicalPath,
	coerce,
	computeUsagePrefixData,
	inspectGitWorktree,
	listLinkedWorktrees,
	renderCompactFooterLines,
} from "../extensions/compact-footer.ts";

interface MockHarnessOptions {
	cwd: string;
	mode?: "tui" | "rpc" | "json" | "print";
	sessionName?: string;
	branch?: string | null;
	entries?: unknown[];
	leafId?: string | null;
	contextUsage?: { tokens: number | null; contextWindow: number; percent: number | null } | undefined;
	model?: { id: string; provider: string; reasoning: boolean } | undefined;
	thinkingLevel?: string;
	availableProviderCount?: number;
	isUsingOAuth?: boolean;
	statuses?: Map<string, string>;
}

function withTempSettings(
	globalSettings: Record<string, unknown> | undefined,
	projectSettings: Record<string, unknown> | undefined,
	fn: (projectDir: string) => Promise<void> | void,
): Promise<void> {
	const agentDir = mkdtempSync(join(tmpdir(), "compact-footer-agent-"));
	const projectDir = mkdtempSync(join(tmpdir(), "compact-footer-project-"));
	const previous = process.env.PI_CODING_AGENT_DIR;
	return Promise.resolve()
		.then(async () => {
			process.env.PI_CODING_AGENT_DIR = agentDir;
			if (globalSettings !== undefined) {
				writeFileSync(join(agentDir, "settings.json"), JSON.stringify(globalSettings));
			}
			if (projectSettings !== undefined) {
				mkdirSync(join(projectDir, ".pi"), { recursive: true });
				writeFileSync(join(projectDir, ".pi", "settings.json"), JSON.stringify(projectSettings));
			}
			await fn(projectDir);
		})
		.finally(() => {
			if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
			else process.env.PI_CODING_AGENT_DIR = previous;
			rmSync(agentDir, { recursive: true, force: true });
			rmSync(projectDir, { recursive: true, force: true });
		});
}

function createHarness(options: MockHarnessOptions) {
	const hooks = new Map<string, Array<(event: any, ctx: any) => any>>();
	const eventListeners = new Map<string, Set<(data: unknown) => void>>();
	const setFooterCalls: unknown[] = [];
	const notifications: Array<[string, string | undefined]> = [];
	let renderRequests = 0;

	const pi: any = {
		on(event: string, handler: (event: any, ctx: any) => any) {
			const list = hooks.get(event) ?? [];
			list.push(handler);
			hooks.set(event, list);
		},
		getThinkingLevel: () => options.thinkingLevel ?? "medium",
		events: {
			on(channel: string, handler: (data: unknown) => void) {
				const set = eventListeners.get(channel) ?? new Set();
				set.add(handler);
				eventListeners.set(channel, set);
				return () => {
					set.delete(handler);
				};
			},
			emit(channel: string, data: unknown) {
				for (const handler of eventListeners.get(channel) ?? []) handler(data);
			},
		},
	};

	const entries = options.entries ?? [];
	const ctx: any = {
		mode: options.mode ?? "tui",
		hasUI: (options.mode ?? "tui") === "tui" || options.mode === "rpc",
		cwd: options.cwd,
		model: options.model,
		thinkingLevel: options.thinkingLevel ?? "medium",
		modelRegistry: {
			isUsingOAuth: () => options.isUsingOAuth ?? false,
		},
		sessionManager: {
			getSessionName: () => options.sessionName,
			getEntries: () => entries,
			getBranch: () => entries,
			getLeafId: () => options.leafId ?? "leaf-1",
		},
		getContextUsage: () => options.contextUsage,
		ui: {
			setFooter(factory: unknown) {
				setFooterCalls.push(factory);
			},
			notify(message: string, level?: string) {
				notifications.push([message, level]);
			},
		},
	};

	const tui: any = {
		requestRender() {
			renderRequests += 1;
		},
	};
	const theme: any = {
		fg: (_color: string, text: string) => text,
	};
	const footerData: any = {
		getGitBranch: () => options.branch ?? null,
		getExtensionStatuses: () => options.statuses ?? new Map<string, string>(),
		getAvailableProviderCount: () => options.availableProviderCount ?? 1,
		onBranchChange: (_cb: () => void) => () => {},
	};

	async function emitHook(name: string, event: any = {}) {
		for (const handler of hooks.get(name) ?? []) {
			await handler(event, ctx);
		}
	}

	return { pi, ctx, tui, theme, footerData, setFooterCalls, notifications, emitHook, getRenderRequests: () => renderRequests };
}

test("default-off and opt-in prefix-hidden lifecycle", async () => {
	assert.deepEqual(DEFAULT_CONFIG, { enabled: false, showUsagePrefix: false });
	assert.deepEqual(coerce(true), { enabled: true });
	assert.deepEqual(coerce(false), { enabled: false });

	// Default unset and explicit false leave built-in footer active (setFooter uncalled)
	for (const projectSettings of [undefined, { quiver: { compactFooter: false } }, { quiver: { compactFooter: { enabled: false } } }]) {
		await withTempSettings(undefined, projectSettings, async (projectDir) => {
			const h = createHarness({ cwd: projectDir });
			compactFooter(h.pi);
			await h.emitHook("session_start", { reason: "startup" });
			assert.equal(h.setFooterCalls.length, 0);
			await h.emitHook("session_shutdown");
		});
	}

	// Enabled in TUI installs custom footer, omits token/cache/cost prefix, preserves %/window
	for (const projectSettings of [{ quiver: { compactFooter: true } }, { quiver: { compactFooter: { enabled: true } } }]) {
		await withTempSettings(undefined, projectSettings, async (projectDir) => {
			const h = createHarness({
				cwd: projectDir,
				branch: "main",
				sessionName: "Footer check",
				model: { id: "claude-sonnet-4-5", provider: "anthropic", reasoning: true },
				thinkingLevel: "high",
				contextUsage: { tokens: 104_000, contextWindow: 1_000_000, percent: 10.4 },
				entries: [
					{
						type: "message",
						message: {
							role: "assistant",
							usage: {
								input: 291_000,
								output: 25_000,
								cacheRead: 1_700_000,
								cacheWrite: 10_000,
								cost: { total: 1.506 },
							},
						},
					},
				],
			});
			compactFooter(h.pi);
			await h.emitHook("session_start", { reason: "startup" });
			assert.equal(h.setFooterCalls.length, 1);
			const factory = h.setFooterCalls[0] as (tui: any, theme: any, footerData: any) => { render(w: number): string[]; dispose?(): void };
			assert.equal(typeof factory, "function");

			const component = factory(h.tui, h.theme, h.footerData);
			const lines = component.render(120);
			assert.ok(lines.length >= 2);
			assert.ok(lines[1].includes("10.4%/1.0M"), `expected context usage in line 2, got: ${lines[1]}`);
			for (const forbidden of ["↑", "↓", "R1.7M", "CH", "$1.506"]) {
				assert.ok(!lines[1].includes(forbidden), `unexpected usage prefix token ${forbidden} in: ${lines[1]}`);
			}

			component.dispose?.();
			await h.emitHook("session_shutdown");
		});
	}
});

test("malformed-only settings warn once across sessions and leave the footer off", async () => {
	await withTempSettings(undefined, { quiver: { compactFooter: "yes" } }, async (cwd) => {
		for (const expectedWarnings of [1, 0]) {
			const h = createHarness({ cwd });
			compactFooter(h.pi);
			await h.emitHook("session_start");
			assert.equal(h.notifications.length, expectedWarnings);
			if (expectedWarnings) assert.equal(h.notifications[0][1], "warning");
			assert.equal(h.setFooterCalls.length, 0);
			await h.emitHook("session_shutdown");
		}
	});
});

test("showUsagePrefix opt-back, session accounting, coercion, and disabling restores built-in footer", async () => {
	// Malformed layer warns and preserves inherited global config
	await withTempSettings(
		{ quiver: { compactFooter: { enabled: true, showUsagePrefix: true } } },
		{ quiver: { compactFooter: { enabled: "yes" } } },
		async (projectDir) => {
			const h = createHarness({
				cwd: projectDir,
				branch: "main",
				model: { id: "claude-sonnet-4-5", provider: "anthropic", reasoning: false },
				contextUsage: { tokens: 104_000, contextWindow: 1_000_000, percent: 10.4 },
				isUsingOAuth: true,
				entries: [
					{ type: "usage", usage: { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0, cost: { total: 0.01 } } },
					{
						type: "message",
						message: {
							role: "assistant",
							usage: { input: 200_000, output: 20_000, cacheRead: 1_000_000, cacheWrite: 5_000, cost: { total: 1.0 } },
						},
					},
					{
						type: "message",
						message: {
							role: "toolResult",
							usage: { input: 50_000, output: 2_000, cacheRead: 200_000, cacheWrite: 1_000, cost: { total: 0.25 } },
						},
					},
					{ type: "branch_summary", usage: { input: 20_000, output: 1_500, cacheRead: 300_000, cacheWrite: 2_000, cost: { total: 0.1 } } },
					{ type: "compaction", usage: { input: 20_000, output: 1_000, cacheRead: 200_000, cacheWrite: 2_000, cost: { total: 0.146 } } },
				],
			});
			compactFooter(h.pi);
			await h.emitHook("session_start", { reason: "startup" });
			assert.equal(h.notifications.length, 1, "malformed project layer should emit one warning");
			assert.equal(h.setFooterCalls.length, 1, "inherited global enabled:true should stay active");

			const factory = h.setFooterCalls[0] as any;
			const component = factory(h.tui, h.theme, h.footerData);
			const wideLines = component.render(120);
			assert.ok(wideLines[1].includes("↑291k"), `expected ↑291k in ${wideLines[1]}`);
			assert.ok(wideLines[1].includes("↓25k"), `expected ↓25k in ${wideLines[1]}`);
			assert.ok(wideLines[1].includes("R1.7M"), `expected R1.7M in ${wideLines[1]}`);
			assert.ok(wideLines[1].includes("W10k"), `expected W10k in ${wideLines[1]}`);
			// latest assistant: cacheRead 1_000_000 / (200_000 + 1_000_000 + 5_000) = 82.987% -> 83.0%
			assert.ok(wideLines[1].includes("CH83.0%"), `expected CH83.0% in ${wideLines[1]}`);
			assert.ok(wideLines[1].includes("$1.506 (sub)"), `expected $1.506 (sub) in ${wideLines[1]}`);
			assert.ok(wideLines[1].includes("10.4%/1.0M"), `expected 10.4%/1.0M in ${wideLines[1]}`);
			for (const line of wideLines) assert.ok(visibleWidth(line) <= 120);

			// At 48 columns with opt-back prefix, %/window is still never clipped
			const narrowLines = component.render(48);
			assert.ok(narrowLines[1].includes("10.4%/1.0M"), `expected unclipped 10.4%/1.0M at 48 cols, got: ${narrowLines[1]}`);
			for (const line of narrowLines) assert.ok(visibleWidth(line) <= 48, `line exceeded 48 cols: ${line}`);

			h.ctx.sessionManager.getEntries = () => [];
			assert.doesNotMatch(component.render(120)[1], /\$|\(sub\)/);

			component.dispose?.();
			await h.emitHook("session_shutdown");
		},
	);

	// Cache hit rate is omitted when latest assistant has no cacheRead/cacheWrite
	const noCache = computeUsagePrefixData([
		{
			type: "message",
			message: { role: "assistant", usage: { input: 500, output: 100, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } },
		} as any,
	]);
	assert.equal(noCache.latestCacheHitRate, null);

	// Coercion rejects non-plain objects and non-boolean fields
	assert.equal(coerce(null), undefined);
	assert.equal(coerce([]), undefined);
	assert.equal(coerce("true"), undefined);
	assert.equal(coerce({ showUsagePrefix: "yes" }), undefined);
	assert.deepEqual(coerce({ enabled: true, showUsagePrefix: false }), { enabled: true, showUsagePrefix: false });

	// Disabling compactFooter in project layer overrides global enabled:true and leaves built-in footer active
	await withTempSettings(
		{ quiver: { compactFooter: { enabled: true, showUsagePrefix: true } } },
		{ quiver: { compactFooter: { enabled: false } } },
		async (projectDir) => {
			const h = createHarness({ cwd: projectDir });
			compactFooter(h.pi);
			await h.emitHook("session_start", { reason: "startup" });
			assert.equal(h.setFooterCalls.length, 0);
			await h.emitHook("session_shutdown");
		},
	);
});

test("width budgeting at 48 and 120 columns, context thresholds, statuses, and caching", async () => {
	const taggedTheme = {
		fg: (color: string, text: string) => `<${color}:${text}>`,
	};
	const plainTheme = {
		fg: (_color: string, text: string) => text,
	};

	// 48-column and 120-column rendering in default prefix-hidden mode
	const homeDir = homedir();
	const checkout = join("repos", "pi-quiver", ".worktrees", "compact-footer");
	const baseInput = {
		theme: plainTheme,
		cwd: join(homeDir, checkout),
		homeDir,
		isLinkedWorktree: true,
		worktreeName: "compact-footer",
		branch: "compact-footer",
		detached: false,
		sessionName: "Add custom footer for #53",
		contextUsage: { percent: 10.4, contextWindow: 1_000_000 },
		showUsagePrefix: false,
		model: { id: "claude-sonnet-4-5", provider: "anthropic", reasoning: true },
		availableProviderCount: 2,
		thinkingLevel: "high",
		extensionStatuses: new Map<string, string>([
			["message-timestamps", "2026-12-10 12:22"],
			["pi-cohort-grand-total", "Σ$3.42"],
			["context-prune", "pruned 12 tools\n(48k saved)"],
		]),
	};

	for (const width of [5, 19]) {
		for (const line of renderCompactFooterLines({ ...baseInput, width })) {
			assert.ok(visibleWidth(line) <= width, `line exceeded ${width} cols: ${line}`);
		}
	}

	const lines48 = renderCompactFooterLines({ ...baseInput, width: 48 });
	assert.equal(lines48.length, 3);
	for (const line of lines48) {
		assert.ok(visibleWidth(line) <= 48, `line exceeded 48 cols (${visibleWidth(line)}): ${line}`);
	}
	assert.ok(lines48[0].includes("compact-footer"), `worktree name missing at 48 cols: ${lines48[0]}`);
	assert.ok(lines48[0].includes("(wt)"), `worktree badge missing at 48 cols: ${lines48[0]}`);
	assert.ok(lines48[0].includes("Add custom footer"), `session name missing at 48 cols: ${lines48[0]}`);
	assert.ok(lines48[1].includes("10.4%/1.0M"), `context usage clipped at 48 cols: ${lines48[1]}`);
	assert.ok(lines48[1].includes("claude-sonnet-4-5"), `model missing at 48 cols: ${lines48[1]}`);
	assert.ok(lines48[1].includes("• high"), `thinking suffix missing at 48 cols: ${lines48[1]}`);
	assert.ok(lines48[2].includes("2026-12-10 12:22"), `timestamp status clipped at 48 cols: ${lines48[2]}`);
	assert.ok(lines48[2].includes("Σ$3.42"), `cohort total clipped at 48 cols: ${lines48[2]}`);
	assert.ok(!lines48[2].includes("\n"), `newlines must be sanitized in line 3: ${lines48[2]}`);

	// When model + provider overflows 48 cols, provider prefix drops first while keeping model and thinking
	const providerDrop48 = renderCompactFooterLines({
		...baseInput,
		width: 48,
		model: { id: "claude-opus-4-6-extended", provider: "openrouter", reasoning: true },
		extensionStatuses: new Map(),
	});
	assert.ok(visibleWidth(providerDrop48[1]) <= 48);
	assert.ok(!providerDrop48[1].includes("(openrouter)"), `provider prefix should drop first: ${providerDrop48[1]}`);
	assert.ok(providerDrop48[1].includes("claude-opus-4-6-extended"), `model should remain intact: ${providerDrop48[1]}`);
	assert.ok(providerDrop48[1].includes("• high"), `thinking suffix should remain intact: ${providerDrop48[1]}`);

	const lines120 = renderCompactFooterLines({ ...baseInput, width: 120 });
	assert.equal(lines120.length, 3);
	for (const line of lines120) {
		assert.ok(visibleWidth(line) <= 120, `line exceeded 120 cols (${visibleWidth(line)}): ${line}`);
	}
	assert.ok(lines120[0].includes(join("~", checkout)), `full tilde path expected at 120 cols: ${lines120[0]}`);
	assert.ok(lines120[0].includes("(wt:compact-footer)"), `wide wt badge expected at 120 cols: ${lines120[0]}`);
	assert.ok(lines120[1].includes("(anthropic) claude-sonnet-4-5 • high"), `provider + model + thinking expected at 120 cols: ${lines120[1]}`);
	assert.ok(lines120[2].includes("pruned 12 tools (48k saved)"), `sanitized status expected at 120 cols: ${lines120[2]}`);

	const [primary48] = renderCompactFooterLines({
		...baseInput,
		width: 48,
		cwd: join(homeDir, "repos", "primary-checkout-with-a-very-long-basename"),
		isLinkedWorktree: false,
		worktreeName: null,
		branch: "main",
		sessionName: "Audit footer layout",
	});
	assert.ok(visibleWidth(primary48) <= 48, `line exceeded 48 cols: ${primary48}`);
	assert.match(primary48, /^primary-.* \(main\) • Audit/);

	// Long directory + long branch + long session at 48 columns keeps all three readable
	const longLines48 = renderCompactFooterLines({
		...baseInput,
		width: 48,
		cwd: join(homeDir, "repos", "very-long-worktree-directory-name"),
		worktreeName: "very-long-worktree-directory-name",
		branch: "feature/very-long-branch-name",
		sessionName: "Very long session title here",
		extensionStatuses: new Map(),
	});
	assert.equal(longLines48.length, 2, "2 lines when extension statuses are empty");
	for (const line of longLines48) {
		assert.ok(visibleWidth(line) <= 48, `long line exceeded 48 cols (${visibleWidth(line)}): ${line}`);
	}
	assert.ok(longLines48[0].includes("(wt:"), `expected wt badge prefix at 48 cols: ${longLines48[0]}`);
	assert.ok(longLines48[0].includes("• Very"), `expected session name prefix at 48 cols: ${longLines48[0]}`);

	// Context thresholds and null/missing contextUsage
	const warnLines = renderCompactFooterLines({
		...baseInput,
		width: 80,
		theme: taggedTheme,
		contextUsage: { percent: 75.0, contextWindow: 200_000 },
		extensionStatuses: new Map(),
	});
	assert.ok(warnLines[1].includes("<warning:75.0%/200k>"), `expected warning color at 75%: ${warnLines[1]}`);

	const errLines = renderCompactFooterLines({
		...baseInput,
		width: 80,
		theme: taggedTheme,
		contextUsage: { percent: 91.2, contextWindow: 200_000 },
		extensionStatuses: new Map(),
	});
	assert.ok(errLines[1].includes("<error:91.2%/200k>"), `expected error color at 91.2%: ${errLines[1]}`);

	const unknownPctLines = renderCompactFooterLines({
		...baseInput,
		width: 80,
		theme: plainTheme,
		contextUsage: { percent: null, contextWindow: 1_000_000 },
		extensionStatuses: new Map(),
	});
	assert.ok(unknownPctLines[1].includes("?/1.0M"), `expected ?/1.0M for null percent: ${unknownPctLines[1]}`);

	const missingCtxLines = renderCompactFooterLines({
		...baseInput,
		width: 80,
		theme: plainTheme,
		contextUsage: undefined,
		extensionStatuses: new Map(),
	});
	assert.ok(!missingCtxLines[1].includes("%/"), `expected no placeholder when contextUsage missing: ${missingCtxLines[1]}`);

	// Per-frame caching and invalidation on lifecycle hooks
	await withTempSettings(undefined, { quiver: { compactFooter: { enabled: true, showUsagePrefix: true } } }, async (projectDir) => {
		let ctxCalls = 0;
		let entryCalls = 0;
		let sessionNameCalls = 0;
		let currentSessionName: string | undefined;
		const h = createHarness({
			cwd: projectDir,
			branch: "main",
			model: { id: "claude-sonnet-4-5", provider: "anthropic", reasoning: true },
			contextUsage: { tokens: 10_000, contextWindow: 200_000, percent: 5.0 },
		});
		h.ctx.getContextUsage = () => {
			ctxCalls += 1;
			return { tokens: 10_000, contextWindow: 200_000, percent: 5.0 };
		};
		h.ctx.sessionManager.getEntryCount = () => 1;
		h.ctx.sessionManager.getEntries = () => {
			entryCalls += 1;
			return [];
		};
		h.ctx.sessionManager.getSessionName = () => {
			sessionNameCalls += 1;
			return currentSessionName;
		};

		compactFooter(h.pi);
		await h.emitHook("session_start", { reason: "startup" });
		const factory = h.setFooterCalls[0] as any;
		const component = factory(h.tui, h.theme, h.footerData);

		const firstRender = component.render(120);
		component.render(120);
		component.render(48);
		assert.equal(ctxCalls, 1, "unchanged frames should reuse cached contextUsage");
		assert.equal(entryCalls, 1, "unchanged frames should reuse cached usage totals");
		assert.equal(sessionNameCalls, 1, "unchanged frames should reuse cached undefined sessionName");
		assert.ok(!firstRender[0].includes("• "), "unnamed session should not render session separator");

		await h.emitHook("model_select");
		assert.equal(h.getRenderRequests(), 1);
		component.render(120);
		assert.equal(ctxCalls, 2, "model_select should invalidate metrics cache");
		assert.equal(entryCalls, 2);
		assert.equal(sessionNameCalls, 1, "model_select should not re-scan session name");

		await h.emitHook("thinking_level_select");
		assert.equal(h.getRenderRequests(), 2);
		component.render(120);
		assert.equal(ctxCalls, 3, "thinking_level_select should invalidate metrics cache");
		assert.equal(entryCalls, 3);
		assert.equal(sessionNameCalls, 1, "thinking_level_select should not re-scan session name");

		component.invalidate();
		component.render(120);
		assert.equal(ctxCalls, 4, "invalidate() should invalidate metrics cache");
		assert.equal(entryCalls, 4);
		assert.equal(sessionNameCalls, 1, "invalidate() should not re-scan session name");

		currentSessionName = "Renamed session";
		await h.emitHook("session_info_changed");
		assert.equal(h.getRenderRequests(), 3);
		const renamedRender = component.render(120);
		component.render(120);
		assert.equal(sessionNameCalls, 2, "session_info_changed should refresh cached sessionName once");
		assert.ok(renamedRender[0].includes("• Renamed session"), `expected updated session name: ${renamedRender[0]}`);

		component.dispose?.();
		await h.emitHook("session_shutdown");
	});
});

test("worktree inspection and tracker follow explicit, passive write/edit/bash, and deletion", () => {
	const root = mkdtempSync(join(tmpdir(), "compact-footer-git-"));
	try {
		const primaryRepo = join(root, "repo");
		const commonGitDir = join(primaryRepo, ".git");
		mkdirSync(join(commonGitDir, "worktrees", "wt-a"), { recursive: true });
		writeFileSync(join(commonGitDir, "HEAD"), "ref: refs/heads/main\n");

		const wtA = join(root, "wt-a");
		mkdirSync(wtA, { recursive: true });
		writeFileSync(join(wtA, ".git"), `gitdir: ${join(commonGitDir, "worktrees", "wt-a")}\n`);
		writeFileSync(join(commonGitDir, "worktrees", "wt-a", "gitdir"), `${join(wtA, ".git")}\n`);
		writeFileSync(join(commonGitDir, "worktrees", "wt-a", "commondir"), "../..\n");
		writeFileSync(join(commonGitDir, "worktrees", "wt-a", "HEAD"), "ref: refs/heads/feat-a\n");

		// Unrelated repo
		const otherRepo = join(root, "other");
		mkdirSync(join(otherRepo, ".git"), { recursive: true });
		writeFileSync(join(otherRepo, ".git", "HEAD"), "ref: refs/heads/other\n");

		const primaryInfo = inspectGitWorktree(primaryRepo);
		assert.equal(primaryInfo?.isLinkedWorktree, false);
		assert.equal(primaryInfo?.branch, "main");

		const wtInfo = inspectGitWorktree(wtA);
		assert.equal(wtInfo?.isLinkedWorktree, true);
		assert.equal(wtInfo?.worktreeName, "wt-a");
		assert.equal(wtInfo?.branch, "feat-a");
		assert.equal(wtInfo?.commonGitDir, primaryInfo?.commonGitDir);

		const linked = listLinkedWorktrees(commonGitDir);
		assert.equal(linked.size, 1);

		const tracker = new WorktreeTracker();
		tracker.reset(primaryRepo);

		// Passive write in linked worktree adopts it
		assert.equal(tracker.onToolResult({ toolName: "write", input: { path: join(wtA, "a.ts") }, isError: false }), true);
		assert.equal(tracker.getActiveRecord()?.kind, "linked");
		assert.equal(tracker.getActiveRecord()?.branch, "feat-a");

		// Passive write back in primary clears passive worktree
		assert.equal(tracker.onToolResult({ toolName: "edit", input: { path: join(primaryRepo, "b.ts") }, isError: false }), true);
		assert.equal(tracker.getActiveRecord(), null);

		// Unrelated explicit event is ignored
		assert.equal(tracker.applyExplicitEvent({ path: otherRepo, branch: "other" }), false);
		assert.equal(tracker.getActiveRecord(), null);

		// Explicit worktree event wins over passive edits in primary
		assert.equal(tracker.applyExplicitEvent({ path: wtA }), true);
		assert.equal(tracker.getActiveRecord()?.kind, "linked");
		tracker.onToolResult({ toolName: "write", input: { path: join(primaryRepo, "c.ts") }, isError: false });
		assert.equal(tracker.getActiveRecord()?.kind, "linked", "explicit selection outranks passive edits");

		// Explicit return to primary switches active record to primary
		assert.equal(tracker.applyExplicitEvent({ path: primaryRepo }), true);
		assert.equal(tracker.getActiveRecord()?.kind, "primary");
		assert.equal(tracker.getActiveRecord()?.branch, "main");

		// Passive bash detects a single newly created worktree
		const wtB = join(root, "wt-b");
		mkdirSync(wtB, { recursive: true });
		mkdirSync(join(commonGitDir, "worktrees", "wt-b"), { recursive: true });
		writeFileSync(join(wtB, ".git"), `gitdir: ${join(commonGitDir, "worktrees", "wt-b")}\n`);
		writeFileSync(join(commonGitDir, "worktrees", "wt-b", "gitdir"), `${join(wtB, ".git")}\n`);
		writeFileSync(join(commonGitDir, "worktrees", "wt-b", "commondir"), "../..\n");
		writeFileSync(join(commonGitDir, "worktrees", "wt-b", "HEAD"), "0123456789abcdef0123456789abcdef01234567\n");

		tracker.explicitSelection = null;
		assert.equal(tracker.onToolResult({ toolName: "bash", isError: false }), true);
		assert.equal(tracker.getActiveRecord()?.worktreeName, "wt-b");
		assert.equal(tracker.getActiveRecord()?.detached, true);

		// Deleting tracked worktree clears it on refresh
		rmSync(wtB, { recursive: true, force: true });
		assert.equal(tracker.refreshActiveMetadata(), true);
		assert.equal(tracker.getActiveRecord(), null);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("enabled footer follows early and live worktree events and stops refreshing on teardown", async (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	const refresh = t.mock.method(WorktreeTracker.prototype, "refreshActiveMetadata");
	await withTempSettings({ quiver: { compactFooter: true } }, undefined, async (root) => {
		const primary = join(root, "primary");
		const nested = join(primary, ".worktrees", "nested");
		const sibling = join(root, "sibling");
		execFileSync("git", ["init", "-q", "-b", "release", primary]);
		execFileSync("git", ["-C", primary, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgSign=false", "commit", "-qm", "init", "--allow-empty"]);
		const separate = join(root, "separate");
		const metadata = join(root, "metadata");
		execFileSync("git", ["init", "-q", "-b", "main", "--separate-git-dir", metadata, separate]);
		assert.deepEqual(inspectGitWorktree(separate), {
			worktreeRoot: canonicalPath(separate), commonGitDir: canonicalPath(metadata), isLinkedWorktree: false,
			worktreeName: null, branch: "main", detached: false,
		});

		const tracker = new WorktreeTracker();
		tracker.reset(primary);
		execFileSync("git", ["-C", primary, "worktree", "add", "-q", nested, "-b", "nested"]);
		const bash = { toolName: "bash", isError: false, input: { command: 'git -C "$ROOT" worktree add "$ROOT/.worktrees/$NAME" -b "$BRANCH"' } };
		tracker.onToolResult(bash);
		assert.equal(tracker.getActiveRecord()?.path, canonicalPath(nested));
		for (const branch of ["sibling", "other"]) {
			execFileSync("git", ["-C", primary, "worktree", "add", "-q", "-b", branch, join(root, branch)]);
		}
		tracker.onToolResult(bash);
		assert.equal(tracker.getActiveRecord()?.path, canonicalPath(nested));
		tracker.onToolResult({ toolName: "write", input: { path: join(sibling, "file") } });
		assert.equal(tracker.getActiveRecord()?.path, canonicalPath(sibling));
		const metadataFile = join(primary, ".git", "worktrees", "sibling", "note");
		writeFileSync(metadataFile, "note");
		tracker.onToolResult({ toolName: "write", input: { path: metadataFile } });
		assert.equal(tracker.getActiveRecord()?.path, canonicalPath(sibling));
		tracker.onToolResult({ toolName: "edit", input: { path: join(primary, "file") } });
		assert.equal(tracker.getActiveRecord(), null);

		for (const early of [false, true]) {
			if (early) execFileSync("git", ["-C", sibling, "checkout", "-q", "--detach"]);
			const h = createHarness({ cwd: early ? primary : nested, branch: "main" });
			compactFooter(h.pi);
			const select = (path: string) => h.pi.events.emit("workspace:worktree", { path });
			if (early) select(nested);
			await h.emitHook("session_start");
			const component = (h.setFooterCalls[0] as any)(h.tui, h.theme, h.footerData);
			const identity = () => component.render(1024)[0] as string;
			assert.ok(identity().endsWith(join("primary", ".worktrees", "nested") + " (wt:nested)"));
			select(sibling);
			assert.ok(identity().endsWith("sibling (wt:sibling)"));
			select(separate);
			assert.ok(identity().endsWith("sibling (wt:sibling)"));
			for (const payload of [null, "invalid", { path: 42 }, { path: " " }]) {
				h.pi.events.emit("workspace:worktree", payload);
				assert.ok(identity().endsWith("sibling (wt:sibling)"));
			}
			select(primary);
			assert.ok(identity().endsWith("primary (release)"));
			select(sibling);

			const before = refresh.mock.callCount();
			t.mock.timers.tick(2000);
			assert.ok(refresh.mock.callCount() > before);
			if (early) component.dispose();
			else await h.emitHook("session_shutdown");
			const after = refresh.mock.callCount();
			t.mock.timers.tick(4000);
			assert.equal(refresh.mock.callCount(), after);
			if (early) await h.emitHook("session_shutdown");
			else component.dispose();
		}

		tracker.applyExplicitEvent({ path: nested });
		const head = join(primary, ".git", "worktrees", "nested", "HEAD");
		rmSync(head);
		mkdirSync(head);
		assert.doesNotThrow(() => tracker.refreshActiveMetadata());
	});
});

test("primary branch badge follows the live provider when the branch disappears", async () => {
	await withTempSettings({ quiver: { compactFooter: true } }, undefined, async (cwd) => {
		mkdirSync(join(cwd, ".git"));
		writeFileSync(join(cwd, ".git", "HEAD"), "ref: refs/heads/main\n");
		const h = createHarness({ cwd, branch: "main" });
		compactFooter(h.pi);
		await h.emitHook("session_start");
		const component = (h.setFooterCalls[0] as any)(h.tui, h.theme, h.footerData);
		const named = component.render(1024)[0];
		assert.match(named, / \(main\)$/);
		h.footerData.getGitBranch = () => null;
		const pathOnly = named.slice(0, -" (main)".length);
		assert.equal(component.render(1024)[0], pathOnly);
		for (const [head, badge] of [["a".repeat(40), " (detached)"], ["ref: refs/heads/.invalid", ""]]) {
			writeFileSync(join(cwd, ".git", "HEAD"), `${head}\n`);
			h.pi.events.emit("workspace:worktree", { path: cwd });
			assert.equal(basename(component.render(1024)[0]), basename(cwd) + badge);
		}
		component.dispose();
		await h.emitHook("session_shutdown");
	});
});

test("explicit fallback branch survives refresh timer tick until live branch or detachment", async (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	await withTempSettings({ quiver: { compactFooter: true } }, undefined, async (cwd) => {
		mkdirSync(join(cwd, ".git"));
		writeFileSync(join(cwd, ".git", "HEAD"), "ref: refs/heads/.invalid\n");
		const h = createHarness({ cwd, branch: null });
		compactFooter(h.pi);
		await h.emitHook("session_start");
		const component = (h.setFooterCalls[0] as any)(h.tui, h.theme, h.footerData);

		h.pi.events.emit("workspace:worktree", { path: cwd, branch: "release" });
		assert.equal(basename(component.render(1024)[0]), `${basename(cwd)} (release)`);

		t.mock.timers.tick(2000);
		assert.equal(basename(component.render(1024)[0]), `${basename(cwd)} (release)`);

		const rendersBefore = h.getRenderRequests();
		writeFileSync(join(cwd, ".git", "HEAD"), "ref: refs/heads/hotfix\n");
		t.mock.timers.tick(2000);
		assert.ok(h.getRenderRequests() > rendersBefore);
		assert.equal(basename(component.render(1024)[0]), `${basename(cwd)} (hotfix)`);

		writeFileSync(join(cwd, ".git", "HEAD"), "ref: refs/heads/.invalid\n");
		h.pi.events.emit("workspace:worktree", { path: cwd, branch: "release" });
		t.mock.timers.tick(2000);
		assert.equal(basename(component.render(1024)[0]), `${basename(cwd)} (release)`);

		writeFileSync(join(cwd, ".git", "HEAD"), `${"b".repeat(40)}\n`);
		t.mock.timers.tick(2000);
		assert.equal(basename(component.render(1024)[0]), `${basename(cwd)} (detached)`);

		component.dispose();
		await h.emitHook("session_shutdown");
	});
});

test("canonicalPath prefers realpathSync.native and falls back to realpathSync and path.resolve", (t) => {
	const dir = mkdtempSync(join(tmpdir(), "compact-footer-canon-"));
	try {
		const nativeMock = t.mock.method(realpathSync, "native", () => "C:\\Users\\runneradmin\\repo");
		assert.equal(canonicalPath("C:\\Users\\RUNNER~1\\repo"), "C:\\Users\\runneradmin\\repo");
		assert.equal(nativeMock.mock.callCount(), 1);

		nativeMock.mock.mockImplementation(() => {
			throw new Error("ENOSYS");
		});
		assert.equal(canonicalPath(dir), realpathSync(dir));

		const missing = join(dir, "does-not-exist", "..", "target");
		assert.equal(canonicalPath(missing), resolve(missing));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("non-TUI modes make no footer changes and complete without error", async () => {
	for (const mode of ["print", "json", "rpc", undefined] as const) {
		await withTempSettings(undefined, { quiver: { compactFooter: { enabled: true, showUsagePrefix: true } } }, async (projectDir) => {
			const h = createHarness({ cwd: projectDir, mode: mode as any });
			h.ctx.mode = mode;
			compactFooter(h.pi);
			h.pi.events.emit("workspace:worktree", { path: projectDir, branch: "main" });
			await h.emitHook("session_start", { reason: "startup" });
			await h.emitHook("session_info_changed");
			await h.emitHook("model_select");
			await h.emitHook("thinking_level_select");
			await h.emitHook("tool_result", { toolName: "write", input: { path: "foo.ts" }, isError: false });
			h.pi.events.emit("workspace:worktree", { path: projectDir, branch: "main" });
			await h.emitHook("session_shutdown");
			assert.equal(h.setFooterCalls.length, 0, `expected zero setFooter calls in mode=${String(mode)}`);
		});
	}
});
