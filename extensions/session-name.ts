/**
 * Session naming.
 *
 * - /session-name [name]  : manually set or show the session name.
 * - Auto-naming           : after three rounds (or a shorter run), derive a name
 *                           from the conversation (unless one is already set).
 * - Revisiting            : re-derive the name later in a long session, once
 *                           the work has revealed what it actually is.
 * - Deny list             : keep chosen words out of every name, whatever set
 *                           it - the model, /session-name, or pi's builtin.
 * - Ghostty tab rename     : whenever the name changes, rename the current
 *                           Ghostty tab - but only if the active terminal is
 *                           really Ghostty.
 * - Rex tab title         : use Pi's title setter for the short label in Rex.
 *
 * OFF BY DEFAULT. The automatic behaviors (auto-naming + tab restore on
 * resume) do nothing until explicitly enabled via settings.json. The manual
 * /session-name command always works.
 *
 * Config (settings.json, project overrides global). Defaults shown:
 *   "sessionAutoName": {
 *     "enabled": false,
 *     "ghosttyTab": true,
 *     "herdrTab": true,
 *     "rexTab": true,
 *     "rules": [],              // extra naming rules appended to the prompt
 *     "deny": [],               // phrases stripped from any name
 *     "revisitFirstTurn": 0,    // re-derive once at this round trip (0 = off)
 *     "revisitEveryTurns": 0    // and at every multiple of this (0 = off)
 *   }
 * Boolean shorthand: "sessionAutoName": true  // enables naming + tab sync
 *
 * Revisiting is opt-in and costs one short LLM call each time it fires, so
 * both cadence knobs default to 0. `revisitFirstTurn: 10` with
 * `revisitEveryTurns: 100` fires at round trips 10, 100, 200, 300 - early
 * once, because the first turn rarely knows what the session is, then rarely.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveConfig } from "../lib/extension-config.ts";

// ExtensionMode ("tui" | "rpc" | "json" | "print") isn't among the package's
// public exports; derive it from ExtensionContext, which is, instead of
// duplicating the union here.
type Mode = ExtensionContext["mode"];
import { getTab, isHerdrActive, listTabs, renameTab } from "../lib/herdr-tab.ts";

// `complete` moved between pi-ai layouts: older builds re-export it from the
// package index, newer ones expose it only via the `/compat` subpath. A static
// import that targets one breaks at load time on the other (and a missing
// export aborts the whole extension, killing the manual command too). Resolve
// it lazily at call time, trying the index first then `/compat`.
type CompleteFn = typeof import("@earendil-works/pi-ai/compat").complete;

async function loadComplete(): Promise<CompleteFn> {
	const index = (await import("@earendil-works/pi-ai")) as Record<string, unknown>;
	if (typeof index.complete === "function") return index.complete as CompleteFn;
	return (await import("@earendil-works/pi-ai/compat")).complete;
}

type Config = {
	enabled: boolean;
	ghosttyTab: boolean;
	herdrTab: boolean;
	rexTab: boolean;
	rules: string[];
	deny: string[];
	revisitFirstTurn: number;
	revisitEveryTurns: number;
};
export const DEFAULT_CONFIG: Config = {
	enabled: false,
	ghosttyTab: true,
	herdrTab: true,
	rexTab: true,
	rules: [],
	deny: [],
	revisitFirstTurn: 0,
	revisitEveryTurns: 0,
};

const stringList = (v: unknown): string[] | undefined =>
	Array.isArray(v) && v.every((s) => typeof s === "string")
		? v.map((s) => s.trim()).filter(Boolean)
		: undefined;

const turnCount = (v: unknown): number | undefined =>
	typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;

export function coerce(raw: unknown): Partial<Config> | undefined {
	if (raw === undefined) return undefined;
	if (typeof raw === "boolean") return { enabled: raw, ghosttyTab: raw, herdrTab: raw, rexTab: raw };
	if (raw && typeof raw === "object") {
		const o = raw as Record<string, unknown>;
		const out: Partial<Config> = {};
		if (typeof o.enabled === "boolean") out.enabled = o.enabled;
		if (typeof o.ghosttyTab === "boolean") out.ghosttyTab = o.ghosttyTab;
		if (typeof o.herdrTab === "boolean") out.herdrTab = o.herdrTab;
		if (typeof o.rexTab === "boolean") out.rexTab = o.rexTab;
		const rules = stringList(o.rules);
		if (rules) out.rules = rules;
		const deny = stringList(o.deny);
		if (deny) out.deny = deny;
		const first = turnCount(o.revisitFirstTurn);
		if (first !== undefined) out.revisitFirstTurn = first;
		const every = turnCount(o.revisitEveryTurns);
		if (every !== undefined) out.revisitEveryTurns = every;
		return out;
	}
	return undefined;
}

function loadConfig(ctx: ExtensionContext): Config {
	return resolveConfig(ctx.cwd, "sessionAutoName", DEFAULT_CONFIG, coerce, (m) => ctx.hasUI ? ctx.ui.notify(m, "warning") : console.warn(m));
}

type ContentBlock = { type?: string; text?: string };

function extractText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (part && typeof part === "object") {
			const block = part as ContentBlock;
			if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
		}
	}
	return parts.join("\n");
}

/**
 * Skill invocations are stored as `<skill name="x" ...>...16KB body...</skill>`
 * with the user's actual argument appended after the close tag. The boilerplate
 * body is naming poison, so collapse it to `[skill: x] <args>` and keep the args.
 */
export function stripSkillBodies(text: string): string {
	return text.replace(
		/<skill\s+name="([^"]+)"[^>]*>[\s\S]*?<\/skill>/g,
		(_m, name) => `[skill: ${name}]`,
	);
}

export function buildConversationText(
	ctx: ExtensionContext,
	maxChars = 4000,
	mostRecent = false,
): string {
	const sections: string[] = [];
	for (const entry of ctx.sessionManager.getEntries()) {
		const e = entry as { type?: string; message?: { role?: string; content?: unknown } };
		if (e.type !== "message") continue;
		const role = e.message?.role;
		if (role === "user" || role === "assistant") {
			const text = stripSkillBodies(extractText(e.message?.content)).replace(/\s+/g, " ").trim();
			if (text.length > 0) sections.push(`${role === "user" ? "User" : "Assistant"}: ${text}`);
		} else if (role === "toolResult") {
			// Tool results carry strong signal (e.g. the fetched ticket identifier
			// and title). Include a trimmed snippet.
			const text = extractText(e.message?.content).replace(/\s+/g, " ").trim();
			if (text.length > 0) sections.push(`Result: ${text.slice(0, 400)}`);
		}
	}
	const conversation = sections.join("\n\n");
	return mostRecent ? conversation.slice(-maxChars) : conversation.slice(0, maxChars);
}

export function isGhosttyActive(
	env: NodeJS.ProcessEnv = process.env,
	isTTY: boolean = Boolean(process.stdout.isTTY),
): boolean {
	if (!isTTY) return false;
	return (
		env.TERM_PROGRAM === "ghostty" ||
		env.TERM === "xterm-ghostty" ||
		env.GHOSTTY_RESOURCES_DIR != null ||
		env.GHOSTTY_BIN_DIR != null
	);
}

export function isRexActive(
	env: NodeJS.ProcessEnv = process.env,
	isTTY: boolean = Boolean(process.stdout.isTTY),
): boolean {
	return isTTY && (env.TERM_PROGRAM === "rex" || Boolean(env.REX_BLOCK));
}

export function toTabLabel(name: string, maxWords = 4): string {
	const label = name
		.replace(/[\u0000-\u001f\u007f]/g, " ")
		.split(/\s+/)
		.filter(Boolean)
		.slice(0, maxWords)
		.join(" ");
	// A bare number is Herdr's "unnamed tab" vocabulary; our own label must
	// never look like one or a successor session would treat it as claimable.
	return /^\d+$/.test(label) ? `#${label}` : label;
}

/**
 * Compile a deny phrase to a matcher. Phrases are literal, not regex: metachars
 * are escaped so a user can't crash naming with a bad pattern from settings.
 * Interior whitespace matches loosely, so one entry covers the spaced and
 * jammed spellings alike (`acme corp` catches `AcmeCorp` and `Acme  Corp`).
 * Word boundaries are added only where the phrase itself starts/ends on a word
 * character, since `\b` next to punctuation asserts the opposite of what a
 * reader expects.
 */
function denyMatcher(phrase: string): RegExp | undefined {
	const escaped = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	if (!escaped) return undefined;
	const body = escaped.replace(/\s+/g, "\\s*");
	const trimmed = phrase.trim();
	const word = /[\p{L}\p{N}_]/u;
	const lead = word.test(trimmed[0] ?? "") ? "(?<![\\p{L}\\p{N}_])" : "";
	const tail = word.test(trimmed.at(-1) ?? "") ? "(?![\\p{L}\\p{N}_])" : "";
	return new RegExp(`${lead}${body}${tail}`, "giu");
}

/**
 * Strip every deny phrase from a name and tidy the seam left behind: doubled
 * spaces, brackets emptied by the removal, and separators stranded against each
 * other. Structure the author intended is preserved - dropping the middle of
 * `Fix - Acme - login` leaves `Fix - login`, not `Fix login`.
 *
 * Returns `Session` when stripping would empty the name. A generic fallback is
 * less informative, but unlike either a blank or the original it actually
 * honors the deny-list contract.
 */
export function applyDenyList(name: string, deny: string[]): string {
	if (deny.length === 0) return name;
	let out = name;
	for (const phrase of deny) {
		const re = denyMatcher(phrase);
		if (re) out = out.replace(re, " ");
	}
	out = out
		.replace(/\s+/g, " ")
		.replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, "")
		.replace(/([-:|/])(?:\s*[-:|/])+/g, "$1")
		.replace(/^[\s\-:|/]+|[\s\-:|/]+$/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return out || "Session";
}

/**
 * Whether a revisit point lies in `(prev, n]`. Points are `revisitFirstTurn`
 * once, then every multiple of `revisitEveryTurns` - so 10/100 gives 10, 100,
 * 200. Interval semantics rather than exact-hit because the check only runs
 * when the agent settles: a 30-round-trip automated run never stops exactly on
 * round trip 10, but it does cross it. Either knob at 0 disables its own
 * trigger.
 */
export function shouldRevisit(
	prev: number,
	n: number,
	cfg: { revisitFirstTurn: number; revisitEveryTurns: number },
): boolean {
	if (n <= 0 || n <= prev) return false;
	const from = Math.max(prev, 0);
	if (cfg.revisitFirstTurn > 0 && from < cfg.revisitFirstTurn && n >= cfg.revisitFirstTurn) {
		return true;
	}
	return (
		cfg.revisitEveryTurns > 0 &&
		Math.floor(n / cfg.revisitEveryTurns) > Math.floor(from / cfg.revisitEveryTurns)
	);
}

/**
 * Assistant messages so far, i.e. completed model round trips. Derived from the
 * transcript rather than tallied in memory so a resumed session keeps counting
 * where it left off instead of restarting the revisit cadence.
 */
export function countRoundTrips(ctx: ExtensionContext): number {
	let n = 0;
	for (const entry of ctx.sessionManager.getEntries()) {
		const e = entry as { type?: string; message?: { role?: string } };
		if (e.type === "message" && e.message?.role === "assistant") n++;
	}
	return n;
}

function renameGhosttyTab(label: string, enabled: boolean): void {
	if (!enabled || !isGhosttyActive()) return;
	// OSC 2: set window/tab title. Ghostty shows this as the tab title and
	// replaces it entirely.
	const clean = label.trim();
	if (clean) process.stdout.write(`\u001b]2;${clean}\u0007`);
}

type TitleSetter = ExtensionContext["ui"]["setTitle"];

function titleSetter(ctx: ExtensionContext): TitleSetter | undefined {
	return ctx.hasUI && typeof ctx.ui?.setTitle === "function" ? ctx.ui.setTitle.bind(ctx.ui) : undefined;
}

function renameRexTab(label: string, enabled: boolean, mode: Mode | undefined, setTitle?: TitleSetter): void {
	if (!enabled || mode !== "tui" || !setTitle || !isRexActive()) return;
	const clean = label.trim();
	if (clean) setTitle(clean);
}

type GeneratedName = { sessionName: string; tabLabel: string };

/**
 * Parse the model's two-line reply (`SESSION: ...` / `TAB: ...`). Tolerant of
 * surrounding prose, casing, and quotes; caps each field and derives the tab
 * label from the session name when the TAB line is missing. Returns undefined
 * when there is no usable SESSION line.
 */
export function parseGeneratedName(raw: string): GeneratedName | undefined {
	const clean = (s: string) => s.replace(/["']/g, "").replace(/\s+/g, " ").trim();
	const pick = (re: RegExp) => {
		const m = raw.match(re);
		return m ? clean(m[1]) : "";
	};
	const sessionName = pick(/SESSION:\s*(.+)/i).slice(0, 60);
	let tabLabel = pick(/TAB:\s*(.+)/i).slice(0, 30);
	if (!sessionName) return undefined;
	if (!tabLabel) tabLabel = toTabLabel(sessionName);
	return { sessionName, tabLabel: toTabLabel(tabLabel) };
}

/**
 * A revisit may conclude the existing name still fits, which is the common case
 * and must not cost a rename.
 */
export const KEEP = "keep" as const;

/**
 * Parse a revisit reply: either the KEEP verdict or a fresh two-line name.
 * Checked before {@link parseGeneratedName} because a KEEP reply has no SESSION
 * line and would otherwise be indistinguishable from a failed generation.
 */
export function parseRevisitReply(raw: string): typeof KEEP | GeneratedName | undefined {
	if (/^\W*KEEP\W*$/i.test(raw.trim())) return KEEP;
	return parseGeneratedName(raw);
}

type NameAuthor = "auto" | "human";
type NameAuthorEntry = { name: string; author: NameAuthor };
const NAME_AUTHOR_ENTRY = "pi-quiver.session-name-author";

type PromptOptions = { rules?: string[]; currentName?: string };

/**
 * Build the naming prompt. With `currentName` set this is a revisit: the model
 * is told what the session is already called and given the option to keep it,
 * because a long session usually earns its name early and churning it on every
 * revisit would be worse than not revisiting at all.
 *
 * User `rules` land after the built-in ones so they win on conflict - that is
 * the point of exposing them, since house naming conventions routinely
 * contradict a general-purpose default.
 */
export function buildNamingPrompt(conversation: string, opts: PromptOptions = {}): string {
	const { rules = [], currentName } = opts;
	const lines = [
		"Name this work session based on the concrete task being done below.",
		"Reply with EXACTLY two lines:",
		"SESSION: <3-6 word descriptive title>",
		"TAB: <1-4 word terse label, need not be a sentence>",
		"Rules:",
		"- Describe the actual task, NOT the tool/skill/command used to start it.",
		"- Lead with an action verb (e.g. refine, fix, add, rework).",
		"- Preserve ticket/issue IDs (e.g. ABC-123, PROJ-42, #99) verbatim.",
		"- If the whole TAB would be just an ID, say what it is: PR 1234, issue 123, ticket ABC-123. Include the PR's referenced ticket in SESSION and TAB: PR#123 for A-123. Never reply with digits only.",
		"- No quotes, no trailing punctuation, plain ASCII.",
		...rules.map((r) => `- ${r}`),
		"Example -> SESSION: Refine Linear Ticket ABC-123 / TAB: Refine ABC-123",
	];
	if (currentName) {
		lines.push(
			"",
			`This session is already named: ${currentName}`,
			"That name may have been chosen by a human, so prefer keeping it.",
			"Reply with the single word KEEP if it still describes the work below,",
			"even loosely. Only propose a new name if the session has clearly moved",
			"on to different work, or the rules above are now plainly violated.",
		);
	}
	lines.push("", "<conversation>", conversation, "</conversation>");
	return lines.join("\n");
}

// Copilot business/enterprise credentials pin requests to an account-specific
// endpoint reported by getApiKeyAndHeaders as auth.baseUrl; the catalog model
// still carries the individual endpoint, and hitting it with such a token
// fails with 421 Misdirected Request. Mirror pi's own request path: prefer the
// credential's endpoint when present.
export function withAuthBaseUrl<M extends { baseUrl: string }>(
	model: M,
	auth: { baseUrl?: string },
): M {
	return auth.baseUrl ? { ...model, baseUrl: auth.baseUrl } : model;
}

export async function generateName(
	ctx: ExtensionContext,
	opts: PromptOptions = {},
	signal?: AbortSignal,
	getComplete: () => Promise<CompleteFn> = loadComplete,
): Promise<typeof KEEP | GeneratedName | undefined> {
	if (signal?.aborted) return undefined;
	const conversation = buildConversationText(ctx, 4000, Boolean(opts.currentName));
	if (conversation.length < 8) return undefined;

	const model = ctx.model;
	if (!model) return undefined;
	const prompt = buildNamingPrompt(conversation, opts);
	const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
	if (signal?.aborted) return undefined;
	// ok=true with apiKey=undefined is the env-key path: the key lives in
	// process.env (e.g. ANTHROPIC_API_KEY), not auth.json. getApiKeyAndHeaders
	// deliberately opts out of the env fallback (includeFallback: false), so it
	// reports no apiKey. Don't bail on that - complete() resolves the env key
	// itself via withEnvApiKey/getEnvApiKey. Only bail when auth genuinely failed.
	if (!auth?.ok) return undefined;

	const complete = await getComplete();
	if (signal?.aborted) return undefined;
	const response = await complete(
		withAuthBaseUrl(model, auth),
		{
			messages: [
				{ role: "user" as const, content: [{ type: "text" as const, text: prompt }], timestamp: Date.now() },
			],
		},
		{ apiKey: auth.apiKey, headers: auth.headers, env: auth.env, reasoningEffort: "low", signal },
	);

	if (signal?.aborted) return undefined;
	const raw = response.content
		.filter((c): c is { type: "text"; text: string } => c.type === "text")
		.map((c) => c.text)
		.join("\n");

	return opts.currentName ? parseRevisitReply(raw) : parseGeneratedName(raw);
}

type NameGenerator = (
	ctx: ExtensionContext,
	opts?: PromptOptions,
	signal?: AbortSignal,
) => Promise<typeof KEEP | GeneratedName | undefined>;

export function installSessionName(pi: ExtensionAPI, generate: NameGenerator = generateName) {
	let autoNameTried = false;
	let activation = 0;
	let initialRounds = 0;
	let initialDone: Promise<void> = Promise.resolve();
	let initialAttempt: { cancel: () => void } | null = null;
	const invalidateInitial = (): void => { initialAttempt?.cancel(); };
	// Who chose the current name. A human's wording is never overwritten by a
	// revisit - at most we suggest - so unknown provenance (a resumed session, a
	// rename from outside this extension) is treated as human.
	let nameAuthor: NameAuthor = "human";
	// Round trips already acted on; the next check covers (lastRevisitAt, n].
	let lastRevisitAt = 0;
	let revisitInFlight = false;
	// Last detached revisit, exposed so tests (and a curious host) can await
	// completion of work that deliberately outlives the agent_settled handler.
	let revisitDone: Promise<void> = Promise.resolve();
	// The next name-change event expected from our own write. Tracking the value
	// rather than a synchronous flag also covers hosts that emit the event later.
	let expectedInternalName: string | null = null;
	// Pi writes its own title after startup handlers. Retry the short Rex label
	// on the next tick and keep the curated label for turn_start in case Pi
	// writes even later.
	let lastSyncedName: string | null = null;
	let currentTabLabel: string | null = null;
	let startupTitleTimer: ReturnType<typeof setTimeout> | undefined;
	const clearStartupTitleTimer = (): void => {
		if (startupTitleTimer === undefined) return;
		clearTimeout(startupTitleTimer);
		startupTitleTimer = undefined;
	};
	let herdrClaim: { lastWritten: string } | "backed-off" | null = null;
	let herdrChain: Promise<void> = Promise.resolve();

	// Adopt a name we set ourselves, keeping any curated tab label (auto-naming
	// produces a separate TAB line that need not match the first words of the
	// session name), then write the tab.
	const recordNameAuthor = (name: string, author: NameAuthor): void => {
		nameAuthor = author;
		pi.appendEntry<NameAuthorEntry>(NAME_AUTHOR_ENTRY, { name, author });
	};

	const restoredNameAuthor = (ctx: ExtensionContext, name: string): NameAuthor => {
		const entries = ctx.sessionManager.getEntries();
		for (let i = entries.length - 1; i >= 0; i--) {
			const entry = entries[i] as {
				type?: string;
				customType?: string;
				data?: Partial<NameAuthorEntry>;
			};
			if (entry.type !== "custom" || entry.customType !== NAME_AUTHOR_ENTRY) continue;
			if (entry.data?.name === name && (entry.data.author === "auto" || entry.data.author === "human")) {
				return entry.data.author;
			}
			break;
		}
		return "human";
	};

	const setName = async (
		cfg: Config,
		name: string,
		tabLabel?: string,
		author?: NameAuthor,
		mode?: Mode,
		setTitle?: TitleSetter,
		ownsName?: () => boolean,
	) => {
		clearStartupTitleTimer();
		const clean = applyDenyList(name, cfg.deny);
		if (author) recordNameAuthor(clean, author);
		expectedInternalName = clean;
		pi.setSessionName(clean);
		lastSyncedName = clean;
		currentTabLabel = toTabLabel(applyDenyList(tabLabel ?? clean, cfg.deny));
		renameGhosttyTab(currentTabLabel, cfg.ghosttyTab);
		renameRexTab(currentTabLabel, cfg.rexTab, mode, setTitle);
		await syncHerdrTab(cfg, currentTabLabel, mode, ownsName);
		return { name: clean, label: currentTabLabel };
	};

	// Re-assert the tab from the current session name. Self-heals when the name
	// changed outside setName (builtin/manual rename we didn't author): the
	// curated label no longer applies, so re-derive from the name. The Ghostty
	// write is already internally gated by renameGhosttyTab's own cfg.ghosttyTab
	// check, which lets turn_start re-derive currentTabLabel for the Herdr sink
	// even with the Ghostty sink off.
	const syncTab = (cfg: Config, mode: Mode, setTitle?: TitleSetter): void => {
		clearStartupTitleTimer();
		if (!cfg.enabled) return;
		const name = pi.getSessionName();
		if (!name) return;
		const drifted = name !== lastSyncedName;
		if (drifted) {
			// Until session_info_changed, only Rex filters the external name.
			lastSyncedName = null;
			currentTabLabel = toTabLabel(name);
		}
		if (!currentTabLabel) return;
		renameGhosttyTab(currentTabLabel, cfg.ghosttyTab);
		const rexLabel = drifted && cfg.rexTab ? toTabLabel(applyDenyList(name, cfg.deny)) : currentTabLabel;
		renameRexTab(rexLabel, cfg.rexTab, mode, setTitle);
	};

	// Herdr sink. A tab is claimable while its label is a bare number - Herdr's
	// vocabulary for "unnamed", and the only label this extension or
	// herdr-ntfy-notify ever write back - regardless of position: Herdr stores a
	// renamed number as a permanent custom label that reorders never update. A
	// non-numeric label is a human's and is never overwritten; it is re-checked
	// each turn so a tab renumbered by hand becomes claimable again. Exactly one
	// leading "* " is herdr-ntfy-notify's armed marker, ignored for ownership and
	// carried through on every write. All syncs serialize on one chain so
	// overlapping hooks never interleave a read with a rename.
	// Used both for turn_start syncs (bounds a wedged-but-accepting Herdr so it
	// can't stall the turn) and for the session_end restore.
	const HERDR_TIMEOUT_MS = 500;

	const positionOf = (tabs: { tab_id: string; workspace_id: string }[], tabId: string): number => {
		const own = tabs.find((t) => t.tab_id === tabId);
		if (!own) return -1;
		const siblings = tabs.filter((t) => t.workspace_id === own.workspace_id);
		return siblings.findIndex((t) => t.tab_id === tabId) + 1;
	};

	const ARMED_PREFIX = "* ";
	const NUMERIC = /^\d+$/;
	const matchOwned = (live: string, expected: string): { owned: boolean; armed: boolean } => {
		if (live === expected) return { owned: true, armed: false };
		if (live === ARMED_PREFIX + expected) return { owned: true, armed: true };
		return { owned: false, armed: false };
	};
	const matchClaimable = (live: string): { claimable: boolean; armed: boolean } => {
		if (NUMERIC.test(live)) return { claimable: true, armed: false };
		if (live.startsWith(ARMED_PREFIX) && NUMERIC.test(live.slice(ARMED_PREFIX.length))) return { claimable: true, armed: true };
		return { claimable: false, armed: false };
	};

	const syncHerdrTab = (cfg: Config, label: string | null, mode: Mode | undefined, ownsName?: () => boolean): Promise<void> => {
		const run = async (): Promise<void> => {
			if (ownsName && !ownsName()) return;
			if (!cfg.herdrTab || mode !== "tui" || !label) return;
			if (!isHerdrActive()) return;
			const sock = process.env.HERDR_SOCKET_PATH as string;
			const tabId = process.env.HERDR_TAB_ID as string;
			const live = await getTab(sock, tabId, HERDR_TIMEOUT_MS);
			if (ownsName && !ownsName()) return;
			if (!live) return; // transient or stale tab id; a failed read is never a human rename
			if (typeof herdrClaim === "object" && herdrClaim !== null) {
				const owned = matchOwned(live.label, herdrClaim.lastWritten);
				if (owned.owned) {
					if (label === herdrClaim.lastWritten) return;
					if (await renameTab(sock, tabId, (owned.armed ? ARMED_PREFIX : "") + label, HERDR_TIMEOUT_MS)) {
						herdrClaim.lastWritten = label;
					}
					return;
				}
			}
			const claim = matchClaimable(live.label);
			if (!claim.claimable) {
				herdrClaim = "backed-off"; // human owns it until the label is numeric again
				return;
			}
			if (await renameTab(sock, tabId, (claim.armed ? ARMED_PREFIX : "") + label, HERDR_TIMEOUT_MS)) {
				herdrClaim = { lastWritten: label };
			}
		};
		herdrChain = herdrChain.then(run, run);
		return herdrChain;
	};

	// No mode gate needed here: herdrClaim can only become an object via
	// syncHerdrTab, which itself gates on mode === "tui".
	const restoreHerdrTab = (): Promise<void> => {
		const run = async (): Promise<void> => {
			if (typeof herdrClaim !== "object" || herdrClaim === null) return;
			if (!isHerdrActive()) return;
			const sock = process.env.HERDR_SOCKET_PATH as string;
			const tabId = process.env.HERDR_TAB_ID as string;
			const live = await getTab(sock, tabId, HERDR_TIMEOUT_MS);
			if (!live) return;
			const owned = matchOwned(live.label, herdrClaim.lastWritten);
			if (!owned.owned) return; // human's label wins
			const tabs = await listTabs(sock, HERDR_TIMEOUT_MS);
			if (!tabs) return;
			const position = positionOf(tabs, tabId);
			if (position === -1) return;
			await renameTab(sock, tabId, (owned.armed ? ARMED_PREFIX : "") + String(position), HERDR_TIMEOUT_MS);
		};
		herdrChain = herdrChain.then(run, run);
		return herdrChain;
	};

	pi.registerCommand("session-name", {
		description: "Set or show session name (usage: /session-name [new name])",
		handler: async (args, ctx) => {
			const name = args.trim();
			if (name) {
				invalidateInitial();
				autoNameTried = true; // manual name wins; don't auto-overwrite later
				await setName(loadConfig(ctx), name, undefined, "human", ctx.mode, titleSetter(ctx));
				ctx.ui.notify(`Session named: ${pi.getSessionName()}`, "info");
			} else {
				const current = pi.getSessionName();
				ctx.ui.notify(current ? `Session: ${current}` : "No session name set", "info");
			}
		},
	});

	pi.on("session_start", async (_event, ctx) => {
		clearStartupTitleTimer();
		invalidateInitial();
		activation++;
		autoNameTried = false;
		initialRounds = 0;
		nameAuthor = "human";
		lastRevisitAt = 0;
		expectedInternalName = null;
		lastSyncedName = null;
		currentTabLabel = null;
		// Every session claims afresh, exactly like a fresh process: /new, resume,
		// and fork each tear the previous session down (restore included) first.
		// Before loadConfig so `enabled: false, herdrTab: true` resets too.
		herdrClaim = null;
		const cfg = loadConfig(ctx);
		if (!cfg.enabled) return; // off by default; opt in via settings.json
		const current = pi.getSessionName();
		if (current?.trim()) {
			// A loaded/resumed/reloaded session already carries a name; reflect it.
			// The curated tab label is not persisted, so derive from the name.
			autoNameTried = true;
			nameAuthor = restoredNameAuthor(ctx, current);
			const identity = activation;
			const mode = ctx.mode;
			const setTitle = titleSetter(ctx);
			const { name, label } = await setName(cfg, current, undefined, undefined, mode, setTitle);
			if (identity !== activation) return;
			if (cfg.rexTab && mode === "tui" && setTitle && isRexActive() && label && pi.getSessionName() === name) {
				startupTitleTimer = setTimeout(() => {
					startupTitleTimer = undefined;
					if (identity !== activation || pi.getSessionName() !== name) return;
					renameRexTab(label, cfg.rexTab, mode, setTitle);
				}, 0);
				startupTitleTimer.unref?.();
			}
		} else {
			// Fresh session: clear carryover so a new name re-derives cleanly and
			// auto-naming can run again.
			autoNameTried = false;
			nameAuthor = "human";
			lastSyncedName = null;
			currentTabLabel = null;
		}
		lastRevisitAt = countRoundTrips(ctx);
	});

	// The deny gate. setName cleans everything this extension writes, but pi's
	// builtin rename and any other extension bypass it, so re-clean whatever the
	// name ends up as. session_info_changed cannot veto a change - it only
	// reports one - so the correction is a second write, guarded against the
	// echo of our own.
	pi.on("session_info_changed", async (_event, ctx) => {
		const current = pi.getSessionName();
		if (current === expectedInternalName) {
			expectedInternalName = null;
			return;
		}
		expectedInternalName = null;
		clearStartupTitleTimer();
		const cfg = loadConfig(ctx);
		if (!cfg.enabled) return;
		invalidateInitial();
		autoNameTried = true;
		if (!current) {
			lastSyncedName = null;
			currentTabLabel = null;
			return;
		}
		recordNameAuthor(current, "human");
		const clean = applyDenyList(current, cfg.deny);
		if (clean !== current) {
			await setName(cfg, clean, undefined, "human", ctx.mode, titleSetter(ctx));
			return;
		}
		lastSyncedName = current;
		currentTabLabel = toTabLabel(current);
		renameRexTab(currentTabLabel, cfg.rexTab, ctx.mode, titleSetter(ctx));
	});

	// Re-assert at the start of every turn. This is the only signal we get that
	// fires after pi's own OS-title writer on session replacement, so it keeps
	// the tab pinned to the session name and picks up external renames.
	pi.on("turn_start", async (_event, ctx) => {
		const cfg = loadConfig(ctx);
		syncTab(cfg, ctx.mode, titleSetter(ctx));
		if (cfg.enabled) await syncHerdrTab(cfg, currentTabLabel, ctx.mode);
	});

	// Restore the numeric label on every teardown reason (quit/reload/new/
	// resume/fork) so the pane reads as unnamed again. The restored label is
	// internally a custom name - Herdr has no clear-to-auto API - so it won't
	// renumber on reorders; the successor claims any numeric label regardless.
	pi.on("session_shutdown", async () => {
		clearStartupTitleTimer();
		invalidateInitial();
		activation++;
		await restoreHerdrTab();
	});

	const startInitial = (ctx: ExtensionContext): void => {
		if (autoNameTried || pi.getSessionName()) return;
		const cfg = loadConfig(ctx);
		if (!cfg.enabled) return;
		autoNameTried = true;
		const identity = activation;
		const mode = ctx.mode;
		const setTitle = titleSetter(ctx);
		const notify = ctx.hasUI ? ctx.ui.notify.bind(ctx.ui) : undefined;
		const controller = new AbortController();
		let active = true;
		let settle!: () => void;
		initialDone = new Promise<void>((resolve) => { settle = resolve; });
		const finish = (): void => {
			if (!active) return;
			active = false;
			clearTimeout(timer);
			if (initialAttempt === attempt) initialAttempt = null;
			settle();
		};
		const attempt = { cancel: (): void => { finish(); controller.abort(); } };
		const timer = setTimeout(attempt.cancel, 30_000);
		timer.unref();
		initialAttempt = attempt;
		void (async () => {
			try {
				const generated = await generate(ctx, { rules: cfg.rules }, controller.signal);
				if (!active || identity !== activation || controller.signal.aborted) return;
				if (!generated || generated === KEEP || pi.getSessionName()) return;
				clearTimeout(timer);
				const applied = applyDenyList(generated.sessionName, cfg.deny);
				await setName(cfg, generated.sessionName, generated.tabLabel, "auto", mode, setTitle,
					() => active && identity === activation && !controller.signal.aborted && pi.getSessionName() === applied);
				if (active && identity === activation && !controller.signal.aborted && pi.getSessionName() === applied) {
					notify?.(`Auto-named session: ${applied}`, "info");
				}
			} catch {
				// Naming is best-effort, including late failures after cancellation.
			} finally {
				finish();
			}
		})();
	};

	pi.on("agent_start", () => { initialRounds = 0; });
	pi.on("turn_end", (_event, ctx) => {
		initialRounds++;
		if (initialRounds >= 3) startInitial(ctx);
	});
	pi.on("agent_end", (_event, ctx) => { startInitial(ctx); });

	// Revisit. A name derived from the first turn describes the opening move,
	// which is frequently not what the session turns out to be about - the work
	// only reveals itself after the agent has been at it a while. Re-deriving at
	// a couple of points catches that drift.
	//
	// agent_settled, not turn_end: it fires only once the run is fully idle (no
	// retry, compaction, or queued continuation pending), so an automated
	// multi-turn workflow - a subagent chain, a gauntlet phase - is never
	// renamed mid-flight and never waits on a naming call. Cadence points the
	// run crossed fire once, at the settle. The LLM call still runs detached so
	// the freed-up UI is not held hostage by a slow provider.
	pi.on("agent_settled", (_event, ctx) => {
		if (revisitInFlight) return;
		const cfg = loadConfig(ctx);
		if (!cfg.enabled) return;
		if (cfg.revisitFirstTurn === 0 && cfg.revisitEveryTurns === 0) return;
		const current = pi.getSessionName();
		if (!current) return; // unnamed; auto-naming owns that case
		const n = countRoundTrips(ctx);
		if (!shouldRevisit(lastRevisitAt, n, cfg)) return;
		lastRevisitAt = n;
		revisitInFlight = true;
		revisitDone = (async () => {
			try {
				const result = await generate(ctx, { rules: cfg.rules, currentName: current });
				if (!result || result === KEEP) return;
				if (pi.getSessionName() !== current) return; // renamed under us mid-call
				if (nameAuthor === "auto") {
					await setName(cfg, result.sessionName, result.tabLabel, "auto", ctx.mode, titleSetter(ctx));
					if (ctx.hasUI) ctx.ui.notify(`Renamed session: ${pi.getSessionName()}`, "info");
				} else if (ctx.hasUI) {
					// Human wording is theirs to change; surface the drift and stop.
					const suggestion = applyDenyList(result.sessionName, cfg.deny);
					ctx.ui.notify(
						`Session name looks stale. Suggested: ${suggestion} - /session-name to apply`,
						"info",
					);
				}
			} catch {
				// best-effort; ignore failures
			} finally {
				revisitInFlight = false;
			}
		})();
	});

	return { initialSettled: () => initialDone, revisitSettled: () => revisitDone };
}

export default function (pi: ExtensionAPI) {
	installSessionName(pi);
}
