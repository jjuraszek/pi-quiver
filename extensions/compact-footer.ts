import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
	ReadonlyFooterDataProvider,
	SessionEntry,
	Theme,
} from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { resolveConfig } from "../lib/extension-config.ts";

export interface CompactFooterConfig {
	enabled: boolean;
	showUsagePrefix: boolean;
}

export const DEFAULT_CONFIG: CompactFooterConfig = {
	enabled: false,
	showUsagePrefix: false,
};

export function coerce(raw: unknown): Partial<CompactFooterConfig> | undefined {
	if (typeof raw === "boolean") {
		return { enabled: raw };
	}
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
		return undefined;
	}
	const record = raw as Record<string, unknown>;
	const patch: Partial<CompactFooterConfig> = {};
	if ("enabled" in record && record.enabled !== undefined) {
		if (typeof record.enabled !== "boolean") return undefined;
		patch.enabled = record.enabled;
	}
	if ("showUsagePrefix" in record && record.showUsagePrefix !== undefined) {
		if (typeof record.showUsagePrefix !== "boolean") return undefined;
		patch.showUsagePrefix = record.showUsagePrefix;
	}
	return patch;
}

export interface GitWorktreeInfo {
	worktreeRoot: string;
	commonGitDir: string;
	isLinkedWorktree: boolean;
	worktreeName: string | null;
	branch: string | null;
	detached: boolean;
}

export interface WorktreeRecord {
	kind: "primary" | "linked";
	path: string;
	branch: string | null;
	detached: boolean;
	worktreeName: string | null;
}

export function canonicalPath(targetPath: string): string {
	try {
		return typeof realpathSync.native === "function" ? realpathSync.native(targetPath) : realpathSync(targetPath);
	} catch {
		try {
			return realpathSync(targetPath);
		} catch {
			return resolve(targetPath);
		}
	}
}

function parseHeadFile(gitdir: string): { branch: string | null; detached: boolean } {
	try {
		const raw = readFileSync(join(gitdir, "HEAD"), "utf8").trim();
		if (raw.startsWith("ref:")) {
			const ref = raw.slice(4).trim();
			if (ref === "refs/heads/.invalid") {
				return { branch: null, detached: false };
			}
			if (ref.startsWith("refs/heads/")) {
				const branch = ref.slice("refs/heads/".length);
				return { branch: branch || null, detached: false };
			}
			return { branch: null, detached: false };
		}
		if (/^[0-9a-f]{40}([0-9a-f]{24})?$/i.test(raw)) {
			return { branch: null, detached: true };
		}
		return { branch: null, detached: false };
	} catch {
		return { branch: null, detached: false };
	}
}

export function inspectGitWorktree(startPath: string): GitWorktreeInfo | null {
	let current = resolve(startPath);
	try {
		if (statSync(current).isFile()) {
			current = dirname(current);
		}
	} catch {
		// Walk ancestors even if startPath does not exist yet.
	}

	while (true) {
		const dotGit = join(current, ".git");
		try {
			const st = statSync(dotGit);
			if (st.isDirectory()) {
				const head = parseHeadFile(dotGit);
				return {
					worktreeRoot: canonicalPath(current),
					commonGitDir: canonicalPath(dotGit),
					isLinkedWorktree: false,
					worktreeName: null,
					branch: head.branch,
					detached: head.detached,
				};
			}
			if (st.isFile()) {
				const text = readFileSync(dotGit, "utf8");
				const match = text.match(/^gitdir:\s*(.+)$/m);
				if (match) {
					const gitdir = resolve(current, match[1].trim());
					const head = parseHeadFile(gitdir);
					let commonGitDir: string | null = null;
					try {
						const commonText = readFileSync(join(gitdir, "commondir"), "utf8").trim();
						if (commonText) {
							commonGitDir = canonicalPath(resolve(gitdir, commonText));
						}
					} catch {
						// Separate gitdir or submodule gitfile without commondir.
					}
					if (commonGitDir !== null) {
						return {
							worktreeRoot: canonicalPath(current),
							commonGitDir,
							isLinkedWorktree: true,
							worktreeName: basename(gitdir),
							branch: head.branch,
							detached: head.detached,
						};
					}
					return {
						worktreeRoot: canonicalPath(current),
						commonGitDir: canonicalPath(gitdir),
						isLinkedWorktree: false,
						worktreeName: null,
						branch: head.branch,
						detached: head.detached,
					};
				}
			}
		} catch {
			// Continue walking upward.
		}
		const parent = dirname(current);
		if (parent === current) return null;
		current = parent;
	}
}

export function listLinkedWorktrees(commonGitDir: string): Map<string, GitWorktreeInfo> {
	const result = new Map<string, GitWorktreeInfo>();
	const worktreesDir = join(commonGitDir, "worktrees");
	const canonCommon = canonicalPath(commonGitDir);
	let entries: Array<{ name: string; isDirectory: () => boolean }>;
	try {
		entries = readdirSync(worktreesDir, { withFileTypes: true });
	} catch {
		return result;
	}
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		try {
			const gitfileText = readFileSync(join(worktreesDir, entry.name, "gitdir"), "utf8").trim();
			if (!gitfileText) continue;
			const gitfilePath = resolve(worktreesDir, entry.name, gitfileText);
			const worktreeDir = dirname(gitfilePath);
			const info = inspectGitWorktree(worktreeDir);
			if (info && info.isLinkedWorktree && info.commonGitDir === canonCommon) {
				result.set(info.worktreeRoot, info);
			}
		} catch {
			// Skip unreadable or stale worktree entries.
		}
	}
	return result;
}

export function extractTouchedPathFromToolResult(event: unknown, cwd: string): string | null {
	if (!event || typeof event !== "object") return null;
	const rec = event as { toolName?: unknown; input?: unknown };
	if (rec.toolName !== "write" && rec.toolName !== "edit") return null;
	if (!rec.input || typeof rec.input !== "object") return null;
	const inputPath = (rec.input as { path?: unknown }).path;
	if (typeof inputPath !== "string" || inputPath.trim() === "") return null;
	return resolve(cwd, inputPath);
}

function isPathInside(childPath: string, parentDir: string): boolean {
	const rel = relative(canonicalPath(parentDir), canonicalPath(childPath));
	return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function recordsEqual(a: WorktreeRecord | null, b: WorktreeRecord | null): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return (
		a.kind === b.kind &&
		a.path === b.path &&
		a.branch === b.branch &&
		a.detached === b.detached &&
		a.worktreeName === b.worktreeName
	);
}

function parseExplicitPayload(payload: unknown): { path: string; branch: string | null } | null {
	if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
	const rec = payload as { path?: unknown; branch?: unknown };
	if (typeof rec.path !== "string" || rec.path.trim() === "") return null;
	const branch = typeof rec.branch === "string" && rec.branch.trim() !== "" ? rec.branch.trim() : null;
	return { path: rec.path, branch };
}

export class WorktreeTracker {
	sessionCommonGitDir: string | null = null;
	sessionPrimaryRoot: string | null = null;
	startupCwd = "";
	startupInfo: GitWorktreeInfo | null = null;
	knownLinkedRoots = new Set<string>();
	explicitSelection: WorktreeRecord | null = null;
	passiveWorktree: WorktreeRecord | null = null;
	private explicitFallbackBranch: string | null = null;

	reset(cwd: string): void {
		this.clear();
		this.startupCwd = cwd;
		const initialInfo = inspectGitWorktree(cwd);
		this.startupInfo = initialInfo;
		this.sessionCommonGitDir = initialInfo?.commonGitDir ?? null;

		if (initialInfo) {
			if (!initialInfo.isLinkedWorktree) {
				this.sessionPrimaryRoot = initialInfo.worktreeRoot;
			} else if (basename(initialInfo.commonGitDir) === ".git") {
				const primaryCandidate = canonicalPath(dirname(initialInfo.commonGitDir));
				const primaryInfo = inspectGitWorktree(primaryCandidate);
				if (primaryInfo && !primaryInfo.isLinkedWorktree && primaryInfo.commonGitDir === initialInfo.commonGitDir) {
					this.sessionPrimaryRoot = primaryInfo.worktreeRoot;
				}
			}
		}

		if (this.sessionCommonGitDir) {
			for (const root of listLinkedWorktrees(this.sessionCommonGitDir).keys()) {
				this.knownLinkedRoots.add(root);
			}
		}
	}

	clear(): void {
		this.sessionCommonGitDir = null;
		this.sessionPrimaryRoot = null;
		this.startupCwd = "";
		this.startupInfo = null;
		this.knownLinkedRoots.clear();
		this.explicitSelection = null;
		this.passiveWorktree = null;
		this.explicitFallbackBranch = null;
	}

	getActiveRecord(): WorktreeRecord | null {
		return this.explicitSelection ?? this.passiveWorktree;
	}

	hasNonStartupCheckout(): boolean {
		return this.explicitSelection !== null || this.passiveWorktree !== null;
	}

	applyExplicitEvent(payload: unknown): boolean {
		const parsed = parseExplicitPayload(payload);
		if (!parsed) return false;

		const prevActive = this.getActiveRecord();
		const resolvedPath = resolve(this.startupCwd, parsed.path);
		const canonResolved = canonicalPath(resolvedPath);
		const info = existsSync(resolvedPath) ? inspectGitWorktree(resolvedPath) : null;

		if (info && info.commonGitDir !== this.sessionCommonGitDir) {
			return false;
		}
		if (
			this.sessionCommonGitDir !== null &&
			info?.commonGitDir !== this.sessionCommonGitDir &&
			!(this.sessionPrimaryRoot !== null && canonResolved === this.sessionPrimaryRoot)
		) {
			return false;
		}

		const isPrimary =
			(info !== null && !info.isLinkedWorktree && info.commonGitDir === this.sessionCommonGitDir) ||
			(this.sessionPrimaryRoot !== null && canonResolved === this.sessionPrimaryRoot);

		const liveBranch = info?.branch ?? null;
		const liveDetached = info?.detached ?? false;
		const fallbackBranch = liveBranch === null && !liveDetached ? parsed.branch : null;
		this.explicitFallbackBranch = fallbackBranch;

		this.passiveWorktree = null;
		if (isPrimary) {
			this.explicitSelection = {
				kind: "primary",
				path: info?.worktreeRoot ?? this.sessionPrimaryRoot ?? canonResolved,
				branch: liveBranch ?? fallbackBranch,
				detached: liveDetached,
				worktreeName: null,
			};
		} else {
			this.explicitSelection = {
				kind: "linked",
				path: info?.worktreeRoot ?? canonResolved,
				branch: liveBranch ?? fallbackBranch,
				detached: liveDetached,
				worktreeName: info?.worktreeName ?? (basename(resolvedPath) || null),
			};
			if (info?.isLinkedWorktree) {
				this.knownLinkedRoots.add(info.worktreeRoot);
			}
		}

		return !recordsEqual(prevActive, this.getActiveRecord());
	}

	onToolResult(event: { toolName?: string; input?: unknown; isError?: boolean }): boolean {
		if (event.isError) return false;
		const prevActive = this.getActiveRecord();

		if (event.toolName === "write" || event.toolName === "edit") {
			const touchedPath = extractTouchedPathFromToolResult(event, this.startupCwd);
			if (touchedPath && this.sessionCommonGitDir !== null && !isPathInside(touchedPath, this.sessionCommonGitDir)) {
				const info = inspectGitWorktree(touchedPath);
				if (info && info.commonGitDir === this.sessionCommonGitDir) {
					if (info.isLinkedWorktree) {
						this.knownLinkedRoots.add(info.worktreeRoot);
						this.passiveWorktree = {
							kind: "linked",
							path: info.worktreeRoot,
							branch: info.branch,
							detached: info.detached,
							worktreeName: info.worktreeName,
						};
					} else {
						this.passiveWorktree = null;
					}
				}
			}
		} else if (event.toolName === "bash" && this.sessionCommonGitDir !== null) {
			const current = listLinkedWorktrees(this.sessionCommonGitDir);
			const added: GitWorktreeInfo[] = [];
			for (const [root, info] of current) {
				if (!this.knownLinkedRoots.has(root)) {
					added.push(info);
				}
			}
			this.knownLinkedRoots = new Set(current.keys());
			if (added.length === 1) {
				const info = added[0];
				this.passiveWorktree = {
					kind: "linked",
					path: info.worktreeRoot,
					branch: info.branch,
					detached: info.detached,
					worktreeName: info.worktreeName,
				};
			}
		}

		const refreshed = this.refreshActiveMetadata();
		return refreshed || !recordsEqual(prevActive, this.getActiveRecord());
	}

	refreshActiveMetadata(): boolean {
		let changed = false;

		const refreshRecord = (rec: WorktreeRecord | null, isExplicit: boolean): WorktreeRecord | null => {
			if (!rec) return null;
			try {
				if (!existsSync(rec.path) || !existsSync(join(rec.path, ".git"))) {
					if (isExplicit) this.explicitFallbackBranch = null;
					changed = true;
					return null;
				}
				const info = inspectGitWorktree(rec.path);
				if (!info) return rec;
				let branch = info.branch;
				if (isExplicit) {
					if (info.branch !== null || info.detached) {
						this.explicitFallbackBranch = null;
					} else if (this.explicitFallbackBranch !== null) {
						branch = this.explicitFallbackBranch;
					}
				}
				const next: WorktreeRecord = {
					kind: info.isLinkedWorktree ? "linked" : "primary",
					path: rec.path,
					branch,
					detached: info.detached,
					worktreeName: info.isLinkedWorktree ? info.worktreeName : null,
				};
				if (!recordsEqual(rec, next)) {
					changed = true;
					return next;
				}
			} catch {
				// Keep last known metadata on transient filesystem errors.
			}
			return rec;
		};

		this.explicitSelection = refreshRecord(this.explicitSelection, true);
		this.passiveWorktree = refreshRecord(this.passiveWorktree, false);

		if (this.startupInfo?.isLinkedWorktree && this.startupCwd) {
			try {
				const fresh = inspectGitWorktree(this.startupCwd);
				if (
					fresh &&
					(fresh.branch !== this.startupInfo.branch ||
						fresh.detached !== this.startupInfo.detached ||
						fresh.worktreeName !== this.startupInfo.worktreeName)
				) {
					this.startupInfo = fresh;
					changed = true;
				}
			} catch {
				// Ignore transient errors.
			}
		}

		return changed;
	}
}

export interface UsagePrefixData {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
	cost: number;
	latestCacheHitRate: number | null;
}

export function computeUsagePrefixData(entries: readonly SessionEntry[]): UsagePrefixData {
	let input = 0;
	let output = 0;
	let cacheRead = 0;
	let cacheWrite = 0;
	let cost = 0;
	let latestAssistantUsage: { input: number; cacheRead: number; cacheWrite: number } | null = null;

	const addUsage = (usage: unknown) => {
		if (!usage || typeof usage !== "object") return;
		const u = usage as {
			input?: number;
			output?: number;
			cacheRead?: number;
			cacheWrite?: number;
			cost?: { total?: number };
		};
		input += u.input ?? 0;
		output += u.output ?? 0;
		cacheRead += u.cacheRead ?? 0;
		cacheWrite += u.cacheWrite ?? 0;
		cost += u.cost?.total ?? 0;
	};

	for (const entry of entries) {
		if (entry.type === "usage") {
			addUsage((entry as { usage?: unknown }).usage);
		} else if (entry.type === "message") {
			const msg = entry.message as { role?: string; usage?: unknown };
			if (msg.role === "assistant" && msg.usage) {
				addUsage(msg.usage);
				const u = msg.usage as { input?: number; cacheRead?: number; cacheWrite?: number };
				latestAssistantUsage = {
					input: u.input ?? 0,
					cacheRead: u.cacheRead ?? 0,
					cacheWrite: u.cacheWrite ?? 0,
				};
			} else if (msg.role === "toolResult" && msg.usage) {
				addUsage(msg.usage);
			}
		} else if (entry.type === "branch_summary" || entry.type === "compaction") {
			const u = (entry as { usage?: unknown }).usage;
			if (u) addUsage(u);
		}
	}

	let latestCacheHitRate: number | null = null;
	if (latestAssistantUsage && (latestAssistantUsage.cacheRead > 0 || latestAssistantUsage.cacheWrite > 0)) {
		const denom = latestAssistantUsage.input + latestAssistantUsage.cacheRead + latestAssistantUsage.cacheWrite;
		if (denom > 0) {
			latestCacheHitRate = (latestAssistantUsage.cacheRead / denom) * 100;
		}
	}

	return { input, output, cacheRead, cacheWrite, cost, latestCacheHitRate };
}

export function formatTokens(count: number): string {
	if (count < 1000) return count.toString();
	if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
	if (count < 1000000) return `${Math.round(count / 1000)}k`;
	if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
	return `${Math.round(count / 1000000)}M`;
}

export function formatCwdForFooter(dirPath: string, homeDir = homedir()): string {
	if (!homeDir) return dirPath;
	if (dirPath === homeDir) return "~";
	const prefix = homeDir.endsWith(sep) ? homeDir : `${homeDir}${sep}`;
	if (dirPath.startsWith(prefix)) {
		return `~${sep}${dirPath.slice(prefix.length)}`;
	}
	return dirPath;
}

function truncateBadge(badge: string, maxWidth: number): string {
	if (visibleWidth(badge) <= maxWidth) return badge;
	const prefix = badge.startsWith("(wt:") ? "(wt:" : "(";
	const suffix = ")";
	const inner = badge.slice(prefix.length, badge.length - suffix.length);
	const innerBudget = maxWidth - visibleWidth(prefix) - visibleWidth(suffix);
	if (innerBudget >= 4) {
		return `${prefix}${truncateToWidth(inner, innerBudget, "...")}${suffix}`;
	}
	return truncateToWidth(badge, maxWidth, "...");
}

export interface CompactFooterRenderInput {
	width: number;
	theme: Pick<Theme, "fg">;
	cwd: string;
	homeDir?: string;
	isLinkedWorktree: boolean;
	worktreeName: string | null;
	branch: string | null;
	detached: boolean;
	sessionName: string | null | undefined;
	contextUsage: { percent: number | null; contextWindow: number } | null | undefined;
	showUsagePrefix: boolean;
	usagePrefix?: UsagePrefixData | null;
	usingOAuth?: boolean;
	model: { id: string; provider: string; reasoning?: boolean } | null | undefined;
	availableProviderCount: number;
	thinkingLevel: string;
	extensionStatuses: ReadonlyMap<string, string>;
}

const PRIORITY_STATUS_KEYS = ["message-timestamps", "pi-cohort-grand-total"] as const;

function buildLine1(input: CompactFooterRenderInput): string {
	const { width, theme, cwd, isLinkedWorktree, worktreeName, branch, detached } = input;
	const tildePath = formatCwdForFooter(cwd, input.homeDir);
	const dirBase = basename(cwd) || cwd;

	let wideBadge = "";
	let narrowBadge = "";
	if (isLinkedWorktree) {
		const wtName = worktreeName || dirBase;
		if (wtName !== dirBase && branch && branch !== wtName) {
			wideBadge = `(wt:${wtName}:${branch})`;
		} else if (branch) {
			wideBadge = `(wt:${branch})`;
		} else {
			wideBadge = `(wt:${wtName})`;
		}

		const dedupLabel = branch ?? wtName;
		if (dirBase === dedupLabel) {
			narrowBadge = "(wt)";
		} else if (branch) {
			narrowBadge = `(wt:${branch})`;
		} else {
			narrowBadge = `(wt:${wtName})`;
		}
	} else if (branch) {
		wideBadge = `(${branch})`;
		narrowBadge = `(${branch})`;
	} else if (detached) {
		wideBadge = "(detached)";
		narrowBadge = "(detached)";
	}

	const cleanSession = input.sessionName?.trim() || "";
	const sessionSuffix = cleanSession ? ` • ${cleanSession}` : "";

	const wideLoc = wideBadge ? `${tildePath} ${wideBadge}` : tildePath;
	const wideLine = `${wideLoc}${sessionSuffix}`;
	if (visibleWidth(wideLine) <= width) {
		return theme.fg("dim", wideLine);
	}

	const narrowLoc = narrowBadge ? `${dirBase} ${narrowBadge}` : dirBase;
	const narrowLine = `${narrowLoc}${sessionSuffix}`;
	if (visibleWidth(narrowLine) <= width) {
		return theme.fg("dim", narrowLine);
	}

	if (width < 20) {
		return truncateToWidth(theme.fg("dim", narrowLine), width, theme.fg("dim", "..."));
	}

	const minSessionBudget = cleanSession ? 3 + Math.min(visibleWidth(cleanSession), 8) : 0;
	const locationBudget = Math.max(0, width - minSessionBudget);

	let locationChunk: string;
	if (!narrowBadge) {
		locationChunk = truncateToWidth(dirBase, locationBudget, "...");
	} else {
		const badgeW = visibleWidth(narrowBadge);
		const dirW = visibleWidth(dirBase);
		const isDedupWt = narrowBadge === "(wt)";
		const minDirKeep = isDedupWt ? Math.min(dirW, 8) : Math.min(dirW, 6);
		const maxDirForFullBadge = locationBudget - badgeW - 1;

		if (maxDirForFullBadge >= minDirKeep) {
			const dirPart = dirW <= maxDirForFullBadge ? dirBase : truncateToWidth(dirBase, maxDirForFullBadge, "...");
			locationChunk = `${dirPart} ${narrowBadge}`;
		} else {
			const dirPart = dirW <= minDirKeep ? dirBase : truncateToWidth(dirBase, minDirKeep, "...");
			const badgeBudget = locationBudget - visibleWidth(dirPart) - 1;
			if (badgeBudget >= 4) {
				locationChunk = `${dirPart} ${truncateBadge(narrowBadge, badgeBudget)}`;
			} else {
				locationChunk = truncateToWidth(narrowLoc, locationBudget, "...");
			}
		}
	}

	let line1 = locationChunk;
	if (cleanSession) {
		const remainingForSession = width - visibleWidth(locationChunk) - 3;
		if (remainingForSession > 0) {
			const sessionPart =
				visibleWidth(cleanSession) <= remainingForSession
					? cleanSession
					: truncateToWidth(cleanSession, remainingForSession, "...");
			line1 = `${locationChunk} • ${sessionPart}`;
		}
	}

	const dimmed = theme.fg("dim", line1);
	return visibleWidth(dimmed) <= width ? dimmed : truncateToWidth(dimmed, width, theme.fg("dim", "..."));
}

function fitRightModel(
	rightFull: string,
	rightNoProvider: string,
	modelId: string,
	thinkingSuffix: string,
	maxWidth: number,
): string {
	if (maxWidth <= 0 || !rightFull) return "";
	if (visibleWidth(rightFull) <= maxWidth) return rightFull;
	if (visibleWidth(rightNoProvider) <= maxWidth) return rightNoProvider;
	if (thinkingSuffix) {
		const suffixW = visibleWidth(thinkingSuffix);
		const modelBudget = maxWidth - suffixW;
		if (modelBudget >= 4) {
			return `${truncateToWidth(modelId, modelBudget, "...")}${thinkingSuffix}`;
		}
	}
	return truncateToWidth(rightNoProvider, maxWidth, "...");
}

function buildLine2(input: CompactFooterRenderInput): string {
	const { width, theme, contextUsage, showUsagePrefix, usagePrefix, usingOAuth, model, availableProviderCount } = input;

	let leftCore = "";
	if (contextUsage && contextUsage.contextWindow > 0) {
		if (contextUsage.percent === null) {
			leftCore = theme.fg("dim", `?/${formatTokens(contextUsage.contextWindow)}`);
		} else {
			const display = `${contextUsage.percent.toFixed(1)}%/${formatTokens(contextUsage.contextWindow)}`;
			if (contextUsage.percent > 90) {
				leftCore = theme.fg("error", display);
			} else if (contextUsage.percent > 70) {
				leftCore = theme.fg("warning", display);
			} else {
				leftCore = theme.fg("dim", display);
			}
		}
	}

	const leftCoreW = visibleWidth(leftCore);
	if (leftCoreW > width) {
		return truncateToWidth(leftCore, width, theme.fg("dim", "..."));
	}

	let rightFull = "";
	let rightNoProvider = "";
	let modelId = "";
	let thinkingSuffix = "";
	if (model) {
		modelId = model.id;
		const providerPrefix = availableProviderCount > 1 ? `(${model.provider}) ` : "";
		if (model.reasoning) {
			thinkingSuffix = input.thinkingLevel === "off" ? " • thinking off" : ` • ${input.thinkingLevel}`;
		}
		rightNoProvider = `${modelId}${thinkingSuffix}`;
		rightFull = `${providerPrefix}${rightNoProvider}`;
	}

	const prefixSegments: string[] = [];
	if (showUsagePrefix && usagePrefix) {
		if (usagePrefix.input > 0) prefixSegments.push(`↑${formatTokens(usagePrefix.input)}`);
		if (usagePrefix.output > 0) prefixSegments.push(`↓${formatTokens(usagePrefix.output)}`);
		if (usagePrefix.cacheRead > 0) prefixSegments.push(`R${formatTokens(usagePrefix.cacheRead)}`);
		if (usagePrefix.cacheWrite > 0) prefixSegments.push(`W${formatTokens(usagePrefix.cacheWrite)}`);
		if (usagePrefix.latestCacheHitRate !== null) {
			prefixSegments.push(`CH${usagePrefix.latestCacheHitRate.toFixed(1)}%`);
		}
		if (usagePrefix.cost > 0) {
			prefixSegments.push(`$${usagePrefix.cost.toFixed(3)}${usingOAuth ? " (sub)" : ""}`);
		}
	}

	if (prefixSegments.length === 0) {
		if (!rightFull) return leftCore;
		if (!leftCore) {
			return theme.fg("dim", fitRightModel(rightFull, rightNoProvider, modelId, thinkingSuffix, width));
		}
		const availableRight = width - leftCoreW - 2;
		const fittedRight = fitRightModel(rightFull, rightNoProvider, modelId, thinkingSuffix, availableRight);
		if (!fittedRight) return leftCore;
		const padCount = Math.max(2, width - leftCoreW - visibleWidth(fittedRight));
		const combined = leftCore + theme.fg("dim", " ".repeat(padCount) + fittedRight);
		return visibleWidth(combined) <= width ? combined : truncateToWidth(combined, width, theme.fg("dim", "..."));
	}

	const fullPrefix = prefixSegments.join(" ");
	const leftWithFullPrefix = leftCore ? `${theme.fg("dim", fullPrefix)} ${leftCore}` : theme.fg("dim", fullPrefix);
	const leftW = visibleWidth(leftWithFullPrefix);

	if (leftW <= width) {
		if (!rightFull) return leftWithFullPrefix;
		const availableRight = width - leftW - 2;
		const fittedRight = fitRightModel(rightFull, rightNoProvider, modelId, thinkingSuffix, availableRight);
		if (!fittedRight) return leftWithFullPrefix;
		const padCount = Math.max(2, width - leftW - visibleWidth(fittedRight));
		const combined = leftWithFullPrefix + theme.fg("dim", " ".repeat(padCount) + fittedRight);
		return visibleWidth(combined) <= width ? combined : truncateToWidth(combined, width, theme.fg("dim", "..."));
	}

	// Prefix + context overflows width: reserve context usage in full, shorten prefix before touching context.
	const prefixBudget = leftCore ? width - leftCoreW - 1 : width;
	if (prefixBudget <= 0) return leftCore;

	let fittedPrefix = "";
	for (const seg of prefixSegments) {
		const candidate = fittedPrefix ? `${fittedPrefix} ${seg}` : seg;
		if (visibleWidth(candidate) <= prefixBudget) {
			fittedPrefix = candidate;
		} else {
			break;
		}
	}
	if (!fittedPrefix) {
		fittedPrefix = truncateToWidth(fullPrefix, prefixBudget, "...");
	}

	const result = leftCore ? `${theme.fg("dim", fittedPrefix)} ${leftCore}` : theme.fg("dim", fittedPrefix);
	return visibleWidth(result) <= width ? result : truncateToWidth(result, width, theme.fg("dim", "..."));
}

function buildLine3(input: CompactFooterRenderInput): string | null {
	const { width, theme, extensionStatuses } = input;
	if (extensionStatuses.size === 0) return null;

	const sanitized = new Map<string, string>();
	for (const [key, rawText] of extensionStatuses) {
		const clean = rawText
			.replace(/[\r\n\t]+/g, " ")
			.replace(/ +/g, " ")
			.trim();
		if (clean) sanitized.set(key, clean);
	}
	if (sanitized.size === 0) return null;

	const included: Array<[string, string]> = [];
	const prioritySet = new Set<string>(PRIORITY_STATUS_KEYS);
	let usedWidth = 0;

	for (const key of PRIORITY_STATUS_KEYS) {
		const text = sanitized.get(key);
		if (!text) continue;
		const sepW = included.length > 0 ? 1 : 0;
		included.push([key, text]);
		usedWidth += sepW + visibleWidth(text);
	}

	const otherKeys = Array.from(sanitized.keys())
		.filter((k) => !prioritySet.has(k))
		.sort((a, b) => a.localeCompare(b));

	for (const key of otherKeys) {
		const text = sanitized.get(key)!;
		const sepW = included.length > 0 ? 1 : 0;
		const remaining = width - usedWidth - sepW;
		if (remaining <= 0) continue;
		const textW = visibleWidth(text);
		if (textW <= remaining) {
			included.push([key, text]);
			usedWidth += sepW + textW;
		} else if (remaining >= 4) {
			const truncated = truncateToWidth(text, remaining, theme.fg("dim", "..."));
			included.push([key, truncated]);
			usedWidth += sepW + visibleWidth(truncated);
		}
	}

	included.sort(([a], [b]) => a.localeCompare(b));
	const line = included.map(([, text]) => text).join(" ");
	return visibleWidth(line) <= width ? line : truncateToWidth(line, width, theme.fg("dim", "..."));
}

export function renderCompactFooterLines(input: CompactFooterRenderInput): string[] {
	const line1 = buildLine1(input);
	const line2 = buildLine2(input);
	const line3 = buildLine3(input);
	return line3 === null ? [line1, line2] : [line1, line2, line3];
}

const REFRESH_INTERVAL_MS = 2000;

export default function compactFooterExtension(pi: ExtensionAPI) {
	const tracker = new WorktreeTracker();
	let initialized = false;
	let active = false;
	let activeCtx: ExtensionContext | null = null;
	let activeTui: { requestRender: () => void } | null = null;
	let pendingEvent: unknown = null;
	let refreshTimer: ReturnType<typeof setInterval> | null = null;

	// Per-frame caches for derived metrics
	let cachedContextKey: string | null = null;
	let cachedContextUsage: { percent: number | null; contextWindow: number } | undefined;
	let cachedUsageKey: string | null = null;
	let cachedUsagePrefix: UsagePrefixData | null = null;
	let cachedSessionNameValid = false;
	let cachedSessionNameId = "";
	let cachedSessionNameManager: unknown = null;
	let cachedSessionName: string | undefined;

	const invalidateMetricsCache = () => {
		cachedContextKey = null;
		cachedContextUsage = undefined;
		cachedUsageKey = null;
		cachedUsagePrefix = null;
	};

	const invalidateSessionNameCache = () => {
		cachedSessionNameValid = false;
		cachedSessionNameId = "";
		cachedSessionNameManager = null;
		cachedSessionName = undefined;
	};

	const stopRefreshTimer = () => {
		if (refreshTimer !== null) {
			clearInterval(refreshTimer);
			refreshTimer = null;
		}
	};

	const syncRefreshTimer = () => {
		if (active && activeTui && tracker.hasNonStartupCheckout()) {
			if (refreshTimer === null) {
				refreshTimer = setInterval(() => {
					if (tracker.refreshActiveMetadata()) {
						syncRefreshTimer();
						activeTui?.requestRender();
					}
				}, REFRESH_INTERVAL_MS);
				refreshTimer.unref?.();
			}
		} else {
			stopRefreshTimer();
		}
	};

	const unsubWorktreeEvent = pi.events.on("workspace:worktree", (payload) => {
		if (!initialized) {
			if (parseExplicitPayload(payload)) {
				pendingEvent = payload;
			}
			return;
		}
		if (!active) return;
		if (tracker.applyExplicitEvent(payload)) {
			syncRefreshTimer();
			activeTui?.requestRender();
		}
	});

	pi.on("session_start", (_event, ctx) => {
		stopRefreshTimer();
		invalidateMetricsCache();
		invalidateSessionNameCache();
		activeTui = null;

		if (ctx.mode !== "tui") {
			initialized = true;
			active = false;
			activeCtx = null;
			pendingEvent = null;
			return;
		}

		const config = resolveConfig(ctx.cwd, "compactFooter", DEFAULT_CONFIG, coerce, (msg) =>
			ctx.ui.notify(msg, "warning"),
		);

		initialized = true;
		if (!config.enabled) {
			active = false;
			activeCtx = null;
			pendingEvent = null;
			return;
		}

		active = true;
		activeCtx = ctx;
		tracker.reset(ctx.cwd);
		if (pendingEvent !== null) {
			tracker.applyExplicitEvent(pendingEvent);
			pendingEvent = null;
		}

		ctx.ui.setFooter((tui, theme, footerData: ReadonlyFooterDataProvider) => {
			activeTui = tui;
			const unsubBranch = footerData.onBranchChange(() => {
				tracker.refreshActiveMetadata();
				syncRefreshTimer();
				tui.requestRender();
			});
			syncRefreshTimer();

			return {
				dispose() {
					unsubBranch();
					stopRefreshTimer();
					if (activeTui === tui) {
						activeTui = null;
					}
				},
				invalidate() {
					invalidateMetricsCache();
				},
				render(width: number): string[] {
					const currentCtx = activeCtx ?? ctx;
					const sm = currentCtx.sessionManager as {
						getSessionId?: () => string;
						getEntryCount?: () => number;
						getEntries: () => readonly SessionEntry[];
						getLeafId: () => string | null;
						getSessionName: () => string | undefined;
					};
					const sessionId = typeof sm.getSessionId === "function" ? sm.getSessionId() : "";
					if (!cachedSessionNameValid || cachedSessionNameId !== sessionId || cachedSessionNameManager !== sm) {
						cachedSessionName = sm.getSessionName();
						cachedSessionNameValid = true;
						cachedSessionNameId = sessionId;
						cachedSessionNameManager = sm;
					}
					const leafId = sm.getLeafId() ?? "";
					const hasEntryCount = typeof sm.getEntryCount === "function";
					const entryCount = hasEntryCount ? sm.getEntryCount!() : -1;
					const modelId = currentCtx.model?.id ?? "";

					const ctxKey = `${sessionId}|${leafId}|${entryCount}|${modelId}`;
					if (cachedContextKey !== ctxKey) {
						cachedContextUsage = currentCtx.getContextUsage();
						cachedContextKey = ctxKey;
					}

					let usagePrefix: UsagePrefixData | null = null;
					if (config.showUsagePrefix) {
						if (hasEntryCount) {
							if (cachedUsageKey !== ctxKey) {
								cachedUsagePrefix = computeUsagePrefixData(sm.getEntries());
								cachedUsageKey = ctxKey;
							}
							usagePrefix = cachedUsagePrefix;
						} else {
							const entries = sm.getEntries();
							const fallbackKey = `${sessionId}|${leafId}|${entries.length}|${modelId}`;
							if (cachedUsageKey !== fallbackKey) {
								cachedUsagePrefix = computeUsagePrefixData(entries);
								cachedUsageKey = fallbackKey;
							}
							usagePrefix = cachedUsagePrefix;
						}
					}

					const activeRecord = tracker.getActiveRecord();
					let renderCwd: string;
					let isLinkedWorktree: boolean;
					let worktreeName: string | null;
					let branch: string | null;
					let detached: boolean;

					if (activeRecord) {
						renderCwd = activeRecord.path;
						isLinkedWorktree = activeRecord.kind === "linked";
						worktreeName = activeRecord.worktreeName;
						branch = activeRecord.branch;
						detached = activeRecord.detached;
					} else if (tracker.startupInfo?.isLinkedWorktree) {
						renderCwd = currentCtx.cwd;
						isLinkedWorktree = true;
						worktreeName = tracker.startupInfo.worktreeName;
						branch = tracker.startupInfo.branch;
						detached = tracker.startupInfo.detached;
					} else {
						renderCwd = currentCtx.cwd;
						isLinkedWorktree = false;
						worktreeName = null;
						const footerBranch = footerData.getGitBranch();
						detached = footerBranch === "detached";
						branch = detached || footerBranch === ".invalid" ? null : footerBranch;
					}

					const usingOAuth = currentCtx.model ? currentCtx.modelRegistry.isUsingOAuth(currentCtx.model) : false;

					return renderCompactFooterLines({
						width,
						theme,
						cwd: renderCwd,
						isLinkedWorktree,
						worktreeName,
						branch,
						detached,
						sessionName: cachedSessionName,
						contextUsage: cachedContextUsage,
						showUsagePrefix: config.showUsagePrefix,
						usagePrefix,
						usingOAuth,
						model: currentCtx.model,
						availableProviderCount: footerData.getAvailableProviderCount(),
						thinkingLevel: pi.getThinkingLevel(),
						extensionStatuses: footerData.getExtensionStatuses(),
					});
				},
			};
		});
	});

	const onMetricsChange = (_event: unknown, ctx: ExtensionContext) => {
		if (!active || ctx.mode !== "tui") return;
		activeCtx = ctx;
		invalidateMetricsCache();
		activeTui?.requestRender();
	};
	pi.on("session_info_changed", (_event, ctx) => {
		if (!active || ctx.mode !== "tui") return;
		activeCtx = ctx;
		invalidateMetricsCache();
		invalidateSessionNameCache();
		activeTui?.requestRender();
	});
	pi.on("model_select", onMetricsChange);
	pi.on("thinking_level_select", onMetricsChange);

	pi.on("tool_result", (event, ctx) => {
		if (!active || ctx.mode !== "tui") return;
		activeCtx = ctx;
		if (tracker.onToolResult(event)) {
			syncRefreshTimer();
			activeTui?.requestRender();
		}
	});

	pi.on("session_shutdown", () => {
		unsubWorktreeEvent();
		stopRefreshTimer();
		initialized = false;
		active = false;
		activeCtx = null;
		activeTui = null;
		pendingEvent = null;
		invalidateMetricsCache();
		invalidateSessionNameCache();
		tracker.clear();
	});
}
