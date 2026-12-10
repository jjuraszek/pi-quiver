import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import compactFooter, { DEFAULT_CONFIG, coerce } from "../extensions/compact-footer.ts";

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
