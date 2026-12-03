/**
 * Config + token resolution for the (future) slack extension. Stays
 * pi-free: `warn` is an injected callback, `cwd`/`env` are explicit
 * parameters, so callers (extensions/slack.ts, tests) control everything
 * this module reads.
 *
 * Config ladder: `resolveConfigFrom` (shared, `lib/settings-core.ts`) for the
 * settings.json layers (pi-home, repo `.pi/settings.json`), then a
 * slack-local `PI_QUIVER_SLACK_*` env-var overlay applied on top.
 */

import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { lstat, mkdir, mkdtemp, open, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { ReadableStream } from "node:stream/web";
import { resolveConfigFrom, settingsPathsFor } from "./settings-core.ts";

export interface SlackConfig {
	enabled: boolean;
	cachePath: string | undefined;
	policyPath: string | undefined;
	userTokenEnv: string;
	userTokenCommand: string[] | undefined;
	userTokenCommandTimeoutSeconds: number;
	botTokenEnv: string;
	uploadThresholdChars: number;
}

export const DEFAULT_SLACK_CONFIG: SlackConfig = {
	enabled: false,
	cachePath: undefined,
	policyPath: undefined,
	userTokenEnv: "SLACK_USER_TOKEN",
	userTokenCommand: undefined,
	userTokenCommandTimeoutSeconds: 10,
	botTokenEnv: "SLACK_BOT_TOKEN",
	uploadThresholdChars: 4000,
};

export class SlackError extends Error {
	code: string;
	data?: Record<string, unknown>;
	constructor(code: string, message: string, data?: Record<string, unknown>) {
		super(message);
		this.code = code;
		this.data = data;
	}
}

const MAX_TIMER_SECONDS = 2_147_483.647;

export function coerce(raw: unknown, warn?: (message: string) => void): Partial<SlackConfig> | undefined {
	if (typeof raw === "boolean") return { enabled: raw };
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
	const o = raw as Record<string, unknown>;
	const patch: Partial<SlackConfig> = {};
	if (typeof o.enabled === "boolean") patch.enabled = o.enabled;
	if (typeof o.cachePath === "string") patch.cachePath = o.cachePath;
	if (typeof o.policyPath === "string") patch.policyPath = o.policyPath;
	if (typeof o.userTokenEnv === "string") patch.userTokenEnv = o.userTokenEnv;
	if (
		Array.isArray(o.userTokenCommand) &&
		typeof o.userTokenCommand[0] === "string" &&
		o.userTokenCommand[0].length > 0 &&
		o.userTokenCommand.every((part) => typeof part === "string")
	) {
		patch.userTokenCommand = [...o.userTokenCommand];
	}
	if (o.userTokenCommandTimeoutSeconds !== undefined) {
		if (
			typeof o.userTokenCommandTimeoutSeconds === "number" &&
			Number.isFinite(o.userTokenCommandTimeoutSeconds) &&
			o.userTokenCommandTimeoutSeconds > 0 &&
			o.userTokenCommandTimeoutSeconds <= MAX_TIMER_SECONDS
		) {
			patch.userTokenCommandTimeoutSeconds = o.userTokenCommandTimeoutSeconds;
		} else {
			warn?.(
				`pi-quiver: quiver.slack.userTokenCommandTimeoutSeconds must be a positive finite number no greater than ${MAX_TIMER_SECONDS}; ignored.`,
			);
		}
	}
	if (typeof o.botTokenEnv === "string") patch.botTokenEnv = o.botTokenEnv;
	if (typeof o.uploadThresholdChars === "number" && Number.isInteger(o.uploadThresholdChars) && o.uploadThresholdChars > 0) {
		patch.uploadThresholdChars = o.uploadThresholdChars;
	}
	return patch;
}

const emittedEnvWarnings = new Set<string>();

function emitEnvWarning(warn: ((message: string) => void) | undefined, key: string, message: string): void {
	if (!warn || emittedEnvWarnings.has(key)) return;
	emittedEnvWarnings.add(key);
	warn(message);
}

function parseBooleanEnv(value: string): boolean | undefined {
	if (value === "true" || value === "1") return true;
	if (value === "false" || value === "0") return false;
	return undefined;
}

function parsePositiveIntEnv(value: string): number | undefined {
	if (!/^\d+$/.test(value)) return undefined;
	const n = Number.parseInt(value, 10);
	return n > 0 ? n : undefined;
}

export function applyEnvOverrides(
	cfg: SlackConfig,
	env: Record<string, string | undefined>,
	warn?: (message: string) => void,
): SlackConfig {
	const result = { ...cfg };

	const enabledRaw = env.PI_QUIVER_SLACK_ENABLED;
	if (enabledRaw !== undefined && enabledRaw !== "") {
		const parsed = parseBooleanEnv(enabledRaw);
		if (parsed !== undefined) result.enabled = parsed;
		else emitEnvWarning(warn, "PI_QUIVER_SLACK_ENABLED", `pi-quiver: env var PI_QUIVER_SLACK_ENABLED has an unrecognized value; ignored.`);
	}

	const cachePathRaw = env.PI_QUIVER_SLACK_CACHE_PATH;
	if (cachePathRaw !== undefined && cachePathRaw !== "") result.cachePath = cachePathRaw;

	const userTokenEnvRaw = env.PI_QUIVER_SLACK_USER_TOKEN_ENV;
	if (userTokenEnvRaw !== undefined && userTokenEnvRaw !== "") result.userTokenEnv = userTokenEnvRaw;

	const botTokenEnvRaw = env.PI_QUIVER_SLACK_BOT_TOKEN_ENV;
	if (botTokenEnvRaw !== undefined && botTokenEnvRaw !== "") result.botTokenEnv = botTokenEnvRaw;

	const uploadThresholdRaw = env.PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS;
	if (uploadThresholdRaw !== undefined && uploadThresholdRaw !== "") {
		const parsed = parsePositiveIntEnv(uploadThresholdRaw);
		if (parsed !== undefined) result.uploadThresholdChars = parsed;
		else
			emitEnvWarning(
				warn,
				"PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS",
				`pi-quiver: env var PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS has an unrecognized value; ignored.`,
			);
	}

	return result;
}

export function resolveSlackConfig(cwd: string, env: Record<string, string | undefined>, warn: ((message: string) => void) | undefined, agentDir: string): SlackConfig {
	return applyEnvOverrides(resolveConfigFrom(settingsPathsFor(agentDir, cwd), "slack", DEFAULT_SLACK_CONFIG, coerce, warn), env, warn);
}

export function discoverRepoRoot(cwd: string): string {
	try {
		return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" }).trim();
	} catch {
		return cwd;
	}
}

export function primaryCheckoutRoot(cwd: string): string | undefined {
	try {
		const gitCommonDir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
			cwd,
			encoding: "utf8",
		}).trim();
		return dirname(gitCommonDir);
	} catch {
		return undefined;
	}
}

export function parseEnvFile(content: string): Map<string, string> {
	// Deliberate: inline `#` comments after unquoted values are NOT stripped - a token may
	// legitimately contain `#`. Quote the value if you need a trailing comment.
	const result = new Map<string, string>();
	for (const line of content.split(/\r?\n/)) {
		const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
		if (!match) continue;
		const [, key, rawValue] = match;
		let value = rawValue;
		if (value.length >= 2) {
			const first = value[0];
			const last = value[value.length - 1];
			if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
				value = value.slice(1, -1);
			}
		}
		result.set(key, value);
	}
	return result;
}

export function userConfigEnvPath(
	env: Record<string, string | undefined>,
	platform: NodeJS.Platform = process.platform,
): string | undefined {
	if (platform === "win32") {
		return env.APPDATA ? join(env.APPDATA, "pi-quiver", ".env") : undefined;
	}
	if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "pi-quiver", ".env");
	if (env.HOME) return join(env.HOME, ".config", "pi-quiver", ".env");
	return undefined;
}

function readEnvFile(path: string): Map<string, string> | undefined {
	try {
		return parseEnvFile(readFileSync(path, "utf8"));
	} catch (err) {
		// Deliberate: a genuinely absent .env degrades to "token not found". Anything else (permissions,
		// a directory at that path) is a misconfiguration the caller must see, so it propagates raw.
		if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
		throw err;
	}
}

export function resolveToken(
	identity: "user" | "bot",
	cfg: SlackConfig,
	env: Record<string, string | undefined>,
	repoRoot: string,
	platform: NodeJS.Platform = process.platform,
): string {
	const envVar = identity === "user" ? cfg.userTokenEnv : cfg.botTokenEnv;

	const fromEnv = env[envVar];
	if (fromEnv) return fromEnv;

	const candidates = [join(repoRoot, ".env")];
	const primaryRoot = primaryCheckoutRoot(repoRoot);
	if (primaryRoot !== undefined && primaryRoot !== repoRoot) candidates.push(join(primaryRoot, ".env"));
	const userPath = userConfigEnvPath(env, platform);
	if (userPath !== undefined) candidates.push(userPath);

	for (const path of candidates) {
		const parsed = readEnvFile(path);
		// An empty (after quote-strip) value is treated as missing, not a usable empty token.
		const value = parsed?.get(envVar);
		if (value) return value;
	}

	throw new SlackError(
		"missing_token",
		`No Slack ${identity} token: env var ${envVar} is empty and no entry found in ${candidates.join(", ")}.`,
	);
}

export function pickCacheRefreshIdentity(
	cfg: SlackConfig,
	env: Record<string, string | undefined>,
	repoRoot: string,
): "user" | "bot" {
	if (cfg.userTokenCommand) return "user";
	try {
		resolveToken("user", cfg, env, repoRoot);
		return "user";
	} catch (err) {
		if (err instanceof SlackError && err.code === "missing_token") return "bot";
		throw err;
	}
}

function runCredentialCommand(command: string[], timeoutMs: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const [file, ...args] = command;
		execFile(file, args, { timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 64 * 1024, encoding: "utf8" }, (err, stdout) => {
			if (err) {
				const childError = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null };
				if (childError.killed) {
					reject(new SlackError("credential_command_failed", `Slack user credential command timed out after ${timeoutMs}ms.`));
					return;
				}
				const status = typeof childError.code === "number" ? ` (status ${childError.code})` : "";
				reject(new SlackError("credential_command_failed", `Slack user credential command failed${status}.`));
				return;
			}
			const token = stdout.trim();
			if (!token) {
				reject(new SlackError("missing_token", "Slack user credential command returned no token."));
				return;
			}
			resolve(token);
		});
	});
}

export async function resolveCredential(
	identity: "user" | "bot",
	cfg: SlackConfig,
	env: Record<string, string | undefined>,
	repoRoot: string,
	platform: NodeJS.Platform = process.platform,
): Promise<string> {
	if (identity === "user" && cfg.userTokenCommand) {
		return runCredentialCommand(cfg.userTokenCommand, Math.ceil(cfg.userTokenCommandTimeoutSeconds * 1000));
	}
	return resolveToken(identity, cfg, env, repoRoot, platform);
}

/**
 * The JSON and byte transports are injectable so tests can script responses without network.
 * Retry policy lives with the caller (`opts.retry`), not the transport.
 */

export const REQUEST_TIMEOUT_MS = 20_000;
export const MAX_RETRY_AFTER_MS = 30_000;
const RETRY_AFTER_DEFAULT_S = 2;

export interface ApiOpts {
	readBody?: (response: Response) => Promise<Record<string, unknown>>;
	retry?: boolean;
	signal?: AbortSignal;
}

export type ApiCall = (
	method: string,
	token: string,
	params: Record<string, unknown>,
	opts?: ApiOpts,
) => Promise<Record<string, unknown>>;

export type UploadBytes = (url: string, bytes: Uint8Array, opts?: { signal?: AbortSignal }) => Promise<void>;

export const DOWNLOAD_MAX_BYTES = 50_000_000;
export const DOWNLOAD_TIMEOUT_MS = 120_000;

export type DownloadBytes = (url: string, token: string, opts?: { signal?: AbortSignal }) => Promise<{
	contentType: string | undefined;
	body: AsyncIterable<Uint8Array>;
	cancel: () => Promise<void>;
}>;

const JSON_METHODS = new Set(["chat.postMessage", "chat.update", "canvases.edit"]);

export const ERROR_HINTS: Record<string, string> = {
	not_in_channel: "invite the bot to the channel",
	msg_too_long: "message exceeds Slack's length ceiling",
	is_archived: "the channel is archived",
	edit_window_closed: "Slack's edit window for this message has closed",
	already_pinned: "the message is already pinned",
	not_pinnable: "this message type cannot be pinned",
	too_many_pins: "the channel has reached Slack's pin limit",
};

function mapSlackApiError(data: Record<string, unknown>): SlackError {
	const code = typeof data.error === "string" ? data.error : "unknown_error";
	if (code === "missing_scope") {
		const needed = typeof data.needed === "string" ? data.needed : "unknown";
		return new SlackError(
			code,
			`missing_scope: the token passed to this call does not have the "${needed}" scope.`,
			data,
		);
	}
	const hint = ERROR_HINTS[code];
	const message = hint ? `${code}: ${hint}` : code;
	return new SlackError(code, message, data);
}

function buildRequest(
	baseUrl: string,
	method: string,
	token: string,
	params: Record<string, unknown>,
): { url: string; init: RequestInit } {
	const url = `${baseUrl}/api/${method}`;
	const headers: Record<string, string> = { authorization: `Bearer ${token}` };
	if (JSON_METHODS.has(method)) {
		headers["content-type"] = "application/json";
		return { url, init: { method: "POST", headers, body: JSON.stringify(params) } };
	}
	const body = new URLSearchParams();
	for (const [key, value] of Object.entries(params)) {
		if (value !== undefined) body.set(key, String(value));
	}
	headers["content-type"] = "application/x-www-form-urlencoded";
	return { url, init: { method: "POST", headers, body: body.toString() } };
}

async function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
	return new Promise((resolve, reject) => {
		let timer: ReturnType<typeof setTimeout>;
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal!.reason ?? new DOMException("Aborted", "AbortError"));
		};
		timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/**
 * Shared fetch wrapper for apiCall and uploadBytes: builds the caller-signal + timeout-signal
 * combo, runs the fetch, and maps any failure to a SlackError. Caller-initiated cancellation
 * (opts.signal aborted) gets its own "aborted" code. A timeout is deliberately NOT a distinct
 * code - it stays "transport", because a later wave treats "transport" as "outcome unknown, the
 * request may have reached Slack", which is true for timeouts too - only the message changes.
 */
async function fetchOrTransportError(
	url: string,
	init: RequestInit,
	callerSignal: AbortSignal | undefined,
	timeoutMs: number,
	describe: (detail: string) => string,
): Promise<Response> {
	if (callerSignal?.aborted) throw new SlackError("aborted", "Request was cancelled.");
	const timeoutSignal = AbortSignal.timeout(timeoutMs);
	const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
	try {
		return await fetch(url, { ...init, signal });
	} catch (err) {
		if (callerSignal?.aborted) throw new SlackError("aborted", "Request was cancelled.");
		const detail = timeoutSignal.aborted ? `timed out after ${timeoutMs}ms` : (err as Error).message;
		throw new SlackError("transport", describe(detail));
	}
}

export function makeApiCall(
	baseUrl: string = "https://slack.com",
	sleep: (ms: number, signal?: AbortSignal) => Promise<void> = defaultSleep,
	timeoutMs: number = REQUEST_TIMEOUT_MS,
): ApiCall {
	async function performCall(
		method: string,
		token: string,
		params: Record<string, unknown>,
		opts: ApiOpts,
		isRetry: boolean,
	): Promise<Record<string, unknown>> {
		const { url, init } = buildRequest(baseUrl, method, token, params);
		const res = await fetchOrTransportError(
			url,
			init,
			opts.signal,
			timeoutMs,
			(detail) => `Slack API request to ${method} failed: ${detail}`,
		);
		if (res.status === 429) {
			const rawRetryAfter = Number(res.headers.get("retry-after") ?? String(RETRY_AFTER_DEFAULT_S));
			const retryAfterSec = Number.isFinite(rawRetryAfter) && rawRetryAfter > 0 ? rawRetryAfter : RETRY_AFTER_DEFAULT_S;
			if (opts.retry && !isRetry) {
				const waitMs = Math.min(retryAfterSec * 1000, MAX_RETRY_AFTER_MS);
				await sleep(waitMs, opts.signal);
				return performCall(method, token, params, opts, true);
			}
			throw new SlackError("rate_limited", `Slack rate-limited ${method}; retry after ${retryAfterSec}s.`);
		}
		if (!res.ok) {
			throw new SlackError(`http_${res.status}`, `Slack API ${method} returned HTTP ${res.status}.`);
		}
		const data = opts.readBody ? await opts.readBody(res) : (await res.json()) as Record<string, unknown>;
		if (data.ok === false) throw mapSlackApiError(data);
		return data;
	}

	return (method, token, params, opts = {}) => performCall(method, token, params, opts, false);
}

export const defaultApiCall: ApiCall = makeApiCall();

export const defaultUploadBytes: UploadBytes = async (url, bytes, opts) => {
	const res = await fetchOrTransportError(
		url,
		{ method: "POST", body: bytes as BodyInit },
		opts?.signal,
		REQUEST_TIMEOUT_MS,
		(detail) => `Upload request failed: ${detail}`,
	);
	if (!res.ok) {
		throw new SlackError(`http_${res.status}`, `Upload returned HTTP ${res.status}.`);
	}
};

export const defaultDownloadBytes: DownloadBytes = async (url, token, opts) => {
	const res = await fetchOrTransportError(
		url, { method: "GET", headers: { authorization: `Bearer ${token}` }, redirect: "manual" },
		opts?.signal, DOWNLOAD_TIMEOUT_MS, () => "Slack file request failed or timed out.",
	);
	const stream = res.body ?? ReadableStream.from<Uint8Array>([]);
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	const cancel = async () => {
		const cancelling = reader ? reader.cancel() : stream.cancel();
		reader?.releaseLock();
		reader = undefined;
		await cancelling.catch(() => {});
	};
	if (res.status !== 200) {
		await cancel();
		if (res.status >= 300 && res.status < 400) {
			const location = res.headers.get("location");
			const host = location ? URL.parse(location, url)?.host : undefined;
			throw new SlackError("file_auth_redirect", `Slack file host returned a redirect${host ? ` to ${host}` : ""}.`);
		}
		throw new SlackError(`http_${res.status}`, `Slack file host returned HTTP ${res.status}.`);
	}
	const body = (async function* () {
		reader = stream.getReader();
		try {
			while (reader) {
				const chunk = await reader.read();
				if (chunk.done) return;
				yield chunk.value;
			}
		} finally {
			await cancel();
		}
	})();
	return { contentType: res.headers.get("content-type") ?? undefined, body, cancel };
};

/**
 * Size gating for slack_search / slack_thread output: same thresholds as
 * fetch-core, defined locally to avoid a cross-module dependency. Output
 * under both caps is returned inline; over either cap, the full text is
 * written once to a timestamped+hashed file under tmpdir()/pi-slack (never
 * deleted by the tool) and a bounded preview + the file path is returned.
 */

export const INLINE_MAX_BYTES = 32_000;
export const INLINE_MAX_LINES = 1_000;
export const PREVIEW_MAX_LINES = 60;
export const PREVIEW_MAX_BYTES = 4_000;

function writeSpill(text: string, slug: string): string {
	const dir = join(tmpdir(), "pi-slack");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const parent = lstatSync(dir);
	if (!parent.isDirectory() || (process.getuid && (parent.uid !== process.getuid() || (parent.mode & 0o022) !== 0))) {
		throw new Error(`Unsafe Slack spill directory: ${dir}`);
	}
	const hash = createHash("sha256").update(text).digest("hex").slice(0, 8);
	const timestamp = Date.now();
	for (let i = 0; ; i++) {
		const path = join(dir, `${timestamp}${i ? `-${i}` : ""}-${hash}-${slug}.md`);
		try {
			writeFileSync(path, text, { flag: "wx", mode: 0o600 });
			return path;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
		}
	}
}

export function gateOutput(text: string, slug: string): { output: string; spilled: boolean; path?: string } {
	const byteLength = Buffer.byteLength(text, "utf8");
	const lineCount = text === "" ? 1 : text.split("\n").length;
	if (byteLength <= INLINE_MAX_BYTES && lineCount <= INLINE_MAX_LINES) {
		return { output: text, spilled: false };
	}

	const path = writeSpill(text, slug);

	let preview = text.split("\n").slice(0, PREVIEW_MAX_LINES).join("\n");
	if (Buffer.byteLength(preview, "utf8") > PREVIEW_MAX_BYTES) {
		const truncated = Buffer.from(preview, "utf8").subarray(0, PREVIEW_MAX_BYTES).toString("utf8");
		// A byte-boundary cut can land mid multi-byte char, which toString("utf8") replaces with
		// U+FFFD - strip a trailing one so the preview never ends on a mangled character.
		preview = truncated.endsWith("\uFFFD") ? truncated.slice(0, -1) : truncated;
	}
	const output = `${preview}\n\n[truncated - full output written to ${path}]`;
	return { output, spilled: true, path };
}

/**
 * slack_search / slack_thread data plane. Both tools accept only a user
 * token (search.messages is a user-token-only method; thread reads follow
 * the same identity for consistency) and always pass {retry: false} - the
 * generic 429-retry-once policy (lib-level, opts.retry) is for mutations;
 * search/thread reads surface the throttle instead of spinning.
 */

type UserNames = ReadonlyMap<string, string>;

export interface CoreDeps {
	apiCall: ApiCall;
	token: string;
	signal?: AbortSignal;
	/** User ID -> display name for compact read output. */
	userNames?: UserNames;
}

const CODE_OR_MENTION = /```[\s\S]*?(?:```|$)|`[^`\r\n]*`|<@([UW][A-Z0-9]+)(?:\|[^>]*)?>|<!subteam\^[A-Z0-9]+(?:\|@?([^>]+))?>/g;

function compactUserMention(id: string, names: UserNames | undefined, token = `<@${id}>`): string {
	const name = names?.get(id);
	return name === undefined ? token : `@${name}`;
}

export function renderMentionTokens(text: string, userNames?: UserNames): string {
	return text.replace(CODE_OR_MENTION, (token, userId: string | undefined, handle: string | undefined) => {
		if (userId !== undefined) return compactUserMention(userId, userNames, token);
		return handle === undefined ? token : `@${handle}`;
	});
}

export const THREAD_PAGE_CAP = 50;
export const THREAD_MESSAGE_CAP = 5_000;

export interface SearchResult {
	matches: Record<string, unknown>[];
	output: string;
	spilled: boolean;
	path?: string;
	total: number;
	page: number;
	pageCount: number;
}

export interface ThreadResult {
	messages: Record<string, unknown>[];
	output: string;
	spilled: boolean;
	path?: string;
	complete: boolean;
	nextCursor?: string;
	caveat?: string;
	messageCount: number;
}

export function searchResultText(result: Omit<SearchResult, "matches">): string {
	return `${result.output}\n\ntotal: ${result.total} | page: ${result.page} of ${result.pageCount}`;
}

export function threadResultText(result: Omit<ThreadResult, "messages">, raw = false): string {
	if (raw) return result.output;
	const lines = [result.output, "", `complete: ${result.complete}`];
	if (!result.complete && result.nextCursor) lines.push(`next_cursor: ${result.nextCursor}`);
	if (result.caveat) lines.push(result.caveat);
	return lines.join("\n");
}

const THREAD_THROTTLE_CAVEAT =
	"Since 2025-05-29, conversations.replies is rate limited to ~1 request/minute with limit capped at 15 for apps that are neither Marketplace-listed nor classified internal.";

export function parsePermalink(url: string): { channel: string; ts: string } | undefined {
	const match = /\/archives\/([A-Za-z0-9]+)\/p(\d+)/.exec(url);
	if (!match) return undefined;
	const [, channel, digits] = match;
	if (digits.length <= 6) return undefined;
	return { channel, ts: `${digits.slice(0, -6)}.${digits.slice(-6)}` };
}

function compactMessageText({ text, mrkdwn }: Record<string, unknown>, userNames?: UserNames): string {
	if (typeof text !== "string") return "";
	return (mrkdwn === false ? text : renderMentionTokens(text, userNames)).replace(/\r?\n/g, " ");
}

function renderSearchLine(match: Record<string, unknown>, userNames?: UserNames): string {
	const author = typeof match.username === "string" ? match.username : String(match.user ?? "unknown");
	const channelObj = match.channel as Record<string, unknown> | undefined;
	const channelName = typeof channelObj?.name === "string" ? channelObj.name : String(channelObj?.id ?? "unknown");
	const ts = String(match.ts ?? "");
	const permalink = String(match.permalink ?? "");
	return `${author} | #${channelName} | ${ts} | ${permalink} | ${compactMessageText(match, userNames)}`;
}

export async function searchMessages(
	args: { query: string; count?: number; page?: number },
	deps: CoreDeps,
): Promise<SearchResult> {
	const count = Math.min(Math.max(Math.trunc(args.count ?? 20), 1), 100);
	const params: Record<string, unknown> = { query: args.query, count };
	if (args.page !== undefined) params.page = args.page;

	const data = await deps.apiCall("search.messages", deps.token, params, { retry: false, signal: deps.signal });
	const messagesBlock = (data.messages as Record<string, unknown> | undefined) ?? {};
	const matches = (messagesBlock.matches as Record<string, unknown>[] | undefined) ?? [];
	const paging = (messagesBlock.paging as Record<string, unknown> | undefined) ?? {};
	const total = typeof paging.total === "number" ? paging.total : matches.length;
	const page = typeof paging.page === "number" ? paging.page : (args.page ?? 1);
	const pageCount = typeof paging.pages === "number" ? paging.pages : 1;

	const rendered = matches.map((match) => renderSearchLine(match, deps.userNames)).join("\n");
	const gated = gateOutput(rendered, "search");
	return { ...gated, matches, total, page, pageCount };
}

function inlineElementText(element: unknown, userNames: UserNames | undefined, preformatted: boolean): string {
	if (typeof element !== "object" || element === null) return "[unknown]";
	const el = element as Record<string, unknown>;
	const type = typeof el.type === "string" ? el.type : "unknown";
	switch (type) {
		case "text":
			return typeof el.text === "string" ? el.text : "[text]";
		case "user": {
			if (typeof el.user_id !== "string") return "[user]";
			const code = (el.style as { code?: boolean } | undefined)?.code;
			return preformatted || code ? `<@${el.user_id}>` : compactUserMention(el.user_id, userNames);
		}
		case "channel":
			return typeof el.channel_id === "string" ? `<#${el.channel_id}>` : "[channel]";
		case "usergroup":
			return typeof el.usergroup_id === "string" ? `<!subteam^${el.usergroup_id}>` : "[usergroup]";
		case "link":
			if (typeof el.text === "string" && el.text.length > 0) return el.text;
			return typeof el.url === "string" ? el.url : "[link]";
		case "emoji":
			return typeof el.name === "string" ? `:${el.name}:` : "[emoji]";
		default:
			return `[${type}]`;
	}
}

function richTextContainerText(element: unknown, userNames?: UserNames): string {
	if (typeof element !== "object" || element === null) return "[unknown]";
	const el = element as Record<string, unknown>;
	const type = typeof el.type === "string" ? el.type : "unknown";
	switch (type) {
		case "rich_text_section":
		case "rich_text_quote":
		case "rich_text_preformatted": {
			const preformatted = type === "rich_text_preformatted";
			return Array.isArray(el.elements) ? el.elements.map((item) => inlineElementText(item, userNames, preformatted)).join("") : "";
		}
		case "rich_text_list":
			return Array.isArray(el.elements)
				? el.elements.map((item) => richTextContainerText(item, userNames)).filter((s) => s.length > 0).join(" ")
				: "";
		default:
			return `[${type}]`;
	}
}

function textObjectText(element: unknown, userNames?: UserNames): string | undefined {
	const el = element as { type?: unknown; text?: unknown } | undefined;
	if (typeof el?.text !== "string") return undefined;
	return el.type === "mrkdwn" ? renderMentionTokens(el.text, userNames) : el.text;
}

function contextElementText(element: unknown, userNames?: UserNames): string {
	if (typeof element !== "object" || element === null) return "[unknown]";
	const el = element as Record<string, unknown>;
	const type = typeof el.type === "string" ? el.type : "unknown";
	if (type === "plain_text" || type === "mrkdwn") {
		return textObjectText(el, userNames) ?? `[${type}]`;
	}
	return `[${type}]`;
}

function blockText(block: unknown, userNames?: UserNames): string {
	if (typeof block !== "object" || block === null) return "[unknown]";
	const b = block as Record<string, unknown>;
	const type = typeof b.type === "string" ? b.type : "unknown";
	switch (type) {
		case "header": {
			const text = (b.text as Record<string, unknown> | undefined)?.text;
			return typeof text === "string" ? text : "";
		}
		case "section":
			return [b.text, ...(Array.isArray(b.fields) ? b.fields : [])]
				.map((field) => textObjectText(field, userNames))
				.filter(Boolean)
				.join(" ");
		case "context":
			return Array.isArray(b.elements)
				? b.elements.map((el) => contextElementText(el, userNames)).filter((s) => s.length > 0).join(" ")
				: "";
		case "rich_text":
			return Array.isArray(b.elements)
				? b.elements.map((el) => richTextContainerText(el, userNames)).filter((s) => s.length > 0).join(" ")
				: "";
		default:
			return `[${type}]`;
	}
}

export function renderBlocks(blocks: unknown[], userNames?: UserNames): string {
	return blocks
		.map((block) => blockText(block, userNames))
		.filter((s) => s.length > 0)
		.join(" / ")
		.replace(/\r?\n/g, " ");
}

function threadFilesSuffix(files: unknown): string {
	if (!Array.isArray(files)) return "";
	const labels: string[] = [];
	for (const file of files) {
		if (typeof file?.id !== "string" || !file.id) continue;
		const name = [file.name, file.title].find((s) => typeof s === "string" && s.length > 0) ?? "untitled";
		labels.push(`${name.replace(/[\s\p{Cc}]+/gu, " ")} (${file.id})`);
	}
	return labels.length ? ` | files: ${labels.join(", ")}` : "";
}

function renderThreadLine(message: Record<string, unknown>, userNames?: UserNames): string {
	const author = typeof message.user === "string"
		? compactUserMention(message.user, userNames, message.user).replace(/[\s\p{Cc}]+/gu, " ")
		: String(message.username ?? "unknown");
	const ts = String(message.ts ?? "");
	const flattened = Array.isArray(message.blocks) ? renderBlocks(message.blocks, userNames) : "";
	const body = flattened || compactMessageText(message, userNames);
	return `${author} | ${ts} | ${body}${threadFilesSuffix(message.files)}`;
}

export async function readThread(
	args: { channel?: string; ts?: string; permalink?: string; cursor?: string; raw?: boolean },
	deps: CoreDeps,
): Promise<ThreadResult> {
	let channel = args.channel;
	let ts = args.ts;
	if (args.permalink !== undefined) {
		const parsed = parsePermalink(args.permalink);
		if (!parsed) throw new SlackError("invalid_permalink", "Could not parse a channel/ts pair out of that Slack permalink.");
		channel = parsed.channel;
		ts = parsed.ts;
	}
	if (!channel || !ts) {
		throw new SlackError("invalid_args", "slack_thread requires either channel+ts or a permalink.");
	}

	const messages: Record<string, unknown>[] = [];
	let cursor: string | undefined = args.cursor;
	let complete = false;
	let nextCursor: string | undefined;
	let caveat: string | undefined;

	for (let page = 1; page <= THREAD_PAGE_CAP; page++) {
		let data: Record<string, unknown>;
		try {
			data = await deps.apiCall(
				"conversations.replies",
				deps.token,
				{ channel, ts, cursor },
				{ retry: false, signal: deps.signal },
			);
		} catch (err) {
			if (err instanceof SlackError && err.code === "rate_limited") {
				nextCursor = cursor;
				caveat = THREAD_THROTTLE_CAVEAT;
				break;
			}
			throw err;
		}

		const batch = (data.messages as Record<string, unknown>[] | undefined) ?? [];
		messages.push(...batch);
		const hasMore = data.has_more === true;
		const meta = data.response_metadata as Record<string, unknown> | undefined;
		const fetchedCursor = typeof meta?.next_cursor === "string" && meta.next_cursor !== "" ? meta.next_cursor : undefined;

		if (messages.length > THREAD_MESSAGE_CAP) {
			// Hard 5,000-message bound: slice off this page's overshoot so messages.length never
			// exceeds THREAD_MESSAGE_CAP. Resuming means refetching this same page from `cursor`
			// (its start) - the sliced-off remainder came from this page, so a resume re-fetch will
			// duplicate the already-emitted messages, which is acceptable per the cap contract.
			messages.length = THREAD_MESSAGE_CAP;
			nextCursor = cursor;
			break;
		}

		if (!hasMore) {
			complete = true;
			break;
		}
		if (messages.length >= THREAD_MESSAGE_CAP || page === THREAD_PAGE_CAP) {
			nextCursor = fetchedCursor;
			break;
		}
		cursor = fetchedCursor;
	}

	const rendered =
		args.raw === true
			? JSON.stringify(messages, null, 2)
			: messages.map((message) => renderThreadLine(message, deps.userNames)).join("\n");
	const gated = gateOutput(rendered, "thread");
	return { ...gated, messages, complete, nextCursor, caveat, messageCount: messages.length };
}

/**
 * slack_post_plain / slack_update / slack_delete / slack_pin / slack_upload
 * data plane. Mutation success is authoritative: a chat.getPermalink
 * failure never fails the call, it degrades to `warning` on the result.
 * All mutating calls pass {retry: true} (429 gets one retry); the
 * decorative getPermalink lookup passes {retry: false} - it is never worth
 * a sleep.
 */

export interface MutationResult {
	channel: string;
	ts?: string;
	permalink?: string;
	warning?: string;
	// Set only when an upload-fallback path posted a threaded intro reply (deliverDetailUpload) -
	// its own message coordinate, distinct from the headline/reply `ts` above.
	detailTs?: string;
}

// Headline discipline is separate from Slack's hard ceiling and the configurable upload threshold.
export const MAX_TEXT_LENGTH = 4_000;
export const SLACK_TEXT_HARD_LIMIT = 40_000;

export function assertTextWithinLimit(text: string | undefined, limit = MAX_TEXT_LENGTH): void {
	if (text !== undefined && text.length > limit) {
		throw new SlackError(
			"text_too_long",
			`text is ${text.length} UTF-16 code units, over the ${limit} limit; use thread_body for announcements or slack_upload for documents.`,
		);
	}
}

function requireResponseString(data: Record<string, unknown>, method: string, field: string): string {
	const value = data[field];
	if (typeof value !== "string" || value === "") {
		throw new SlackError("unexpected_response", `${method} returned an unexpected response: missing "${field}".`);
	}
	return value;
}

async function withPermalink(deps: CoreDeps, channel: string, ts: string): Promise<{ permalink?: string; warning?: string }> {
	try {
		const data = await deps.apiCall("chat.getPermalink", deps.token, { channel, message_ts: ts }, { retry: false, signal: deps.signal });
		return { permalink: typeof data.permalink === "string" ? data.permalink : undefined };
	} catch (err) {
		const detail = err instanceof Error ? err.message : String(err);
		return { warning: `Could not fetch a permalink for this message: ${detail}` };
	}
}

export async function postPlain(
	args: {
		channel: string;
		text?: string;
		blocks?: unknown[];
		thread_ts?: string;
		unfurl_links?: boolean;
		unfurl_media?: boolean;
	},
	deps: CoreDeps & { identity?: "user" | "bot" },
): Promise<MutationResult> {
	if (deps.identity === "bot") assertTextWithinLimit(args.text, SLACK_TEXT_HARD_LIMIT);
	else if (!(args.blocks && args.thread_ts !== undefined)) assertTextWithinLimit(args.text);

	const params: Record<string, unknown> = { channel: args.channel };
	if (args.text !== undefined) params.text = args.text;
	if (args.blocks !== undefined) params.blocks = args.blocks;
	if (args.thread_ts !== undefined) params.thread_ts = args.thread_ts;
	if (args.unfurl_links !== undefined) params.unfurl_links = args.unfurl_links;
	if (args.unfurl_media !== undefined) params.unfurl_media = args.unfurl_media;

	const data = await deps.apiCall("chat.postMessage", deps.token, params, { retry: true, signal: deps.signal });
	const channel = typeof data.channel === "string" ? data.channel : args.channel;
	const ts = requireResponseString(data, "chat.postMessage", "ts");
	const { permalink, warning } = await withPermalink(deps, channel, ts);
	return { channel, ts, permalink, warning };
}

export async function updateMessage(
	args: { channel: string; ts: string; text?: string; blocks?: unknown[] },
	deps: CoreDeps,
): Promise<MutationResult> {
	assertTextWithinLimit(args.text);

	const params: Record<string, unknown> = { channel: args.channel, ts: args.ts };
	if (args.text !== undefined) params.text = args.text;
	if (args.blocks !== undefined) params.blocks = args.blocks;

	const data = await deps.apiCall("chat.update", deps.token, params, { retry: true, signal: deps.signal });
	const channel = typeof data.channel === "string" ? data.channel : args.channel;
	const ts = requireResponseString(data, "chat.update", "ts");
	const { permalink, warning } = await withPermalink(deps, channel, ts);
	return { channel, ts, permalink, warning };
}

export async function deleteMessage(args: { channel: string; ts: string }, deps: CoreDeps): Promise<MutationResult> {
	await deps.apiCall("chat.delete", deps.token, { channel: args.channel, ts: args.ts }, { retry: true, signal: deps.signal });
	return { channel: args.channel, ts: args.ts };
}

export async function pinMessage(args: { channel: string; ts: string }, deps: CoreDeps): Promise<MutationResult> {
	await deps.apiCall("pins.add", deps.token, { channel: args.channel, timestamp: args.ts }, { retry: true, signal: deps.signal });
	const { permalink, warning } = await withPermalink(deps, args.channel, args.ts);
	return { channel: args.channel, ts: args.ts, permalink, warning };
}

export function parseFileRef(input: string): string {
	const ref = input.trim();
	if (/^F[A-Z0-9]+$/.test(ref)) return ref;
	const url = URL.parse(ref);
	if (url?.protocol === "https:") {
		const path = url.pathname;
		if (url.host === "slack.com" || url.host.endsWith(".slack.com")) {
			const id = /^\/files\/[^/]+\/(F[A-Z0-9]+)(?:\/|$)/.exec(path)?.[1]
				?? /^\/files-pri\/[^/-]+-(F[A-Z0-9]+)(?:\/|$)/.exec(path)?.[1];
			if (id) return id;
		} else if (url.host === "slack-files.com") {
			const id = /^\/[^/-]+-(F[A-Z0-9]+)-[^/]+/.exec(path)?.[1];
			if (id) return id;
		}
	}
	throw new SlackError("invalid_file_ref", "Expected a Slack file ID or file link. For a message permalink, use slack_thread first.");
}

function checkedFileUrl(file: Record<string, unknown>): string {
	const refuse = (reason: string): never => {
		const permalink = file.permalink;
		const page = typeof permalink === "string" && URL.canParse(permalink) ? ` (${permalink})` : "";
		throw new SlackError("file_not_downloadable", `${reason}${page}`);
	};
	if (file.mode === "external" || file.is_external === true) refuse("Slack does not host this external file.");
	if (file.is_hidden_by_limit) refuse("Slack hides this file under the workspace plan limit.");
	const address = [file.url_private_download, file.url_private].find((v): v is string => typeof v === "string" && v.length > 0);
	if (!address) return refuse("Slack returned no content address.");
	const url = URL.parse(address);
	if (url?.protocol !== "https:" || url.host !== "files.slack.com" || url.username || url.password) {
		return refuse(`Expected HTTPS on files.slack.com, got ${url?.host || "an invalid address"}.`);
	}
	return url.href;
}

function safeDownloadName(name: string, id: string): string {
	const segment = name.replace(/[/\\<>:"|?*\p{Cc}]/gu, "_").replace(/[. ]+$/, "");
	// Windows device names stay reserved even with an extension.
	return !segment || /^(?:CON|PRN|AUX|NUL|(?:COM|LPT)[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(segment) ? id : segment;
}

function writeError(err: unknown): SlackError {
	return new SlackError("write_failed", `Could not save Slack file: ${(err as Error).message}`);
}

async function createDownload(dir: string, name: string, id: string, reportUnusableDir?: boolean) {
	const ext = extname(name);
	for (const filename of [name, `${name.slice(0, name.length - ext.length)}-${id}${ext}`]) {
		const path = join(dir, filename);
		try {
			return { path, handle: await open(path, "wx", 0o600) };
		} catch (err) {
			const code = (err as NodeJS.ErrnoException).code;
			if (code === "EEXIST") continue;
			if (reportUnusableDir && (code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "ENOENT" || code === "ENOTDIR")) {
				throw new SlackError("invalid_dir", `Cannot use download directory: ${(err as Error).message}`);
			}
			throw writeError(err);
		}
	}
	throw new SlackError("file_exists", "Both download names are taken. Choose another dir.");
}

export async function downloadFile(
	args: { fileId: string; dir?: string }, deps: CoreDeps & { downloadBytes: DownloadBytes; reportUnusableDir?: boolean },
) {
	const { fileId } = args;
	const data = await deps.apiCall("files.info", deps.token, { file: fileId }, { retry: true, signal: deps.signal });
	const file = (data.file ?? {}) as Record<string, unknown>;
	const url = checkedFileUrl(file);
	const tooLarge = () => new SlackError("file_too_large", `Slack file exceeds ${DOWNLOAD_MAX_BYTES} bytes.`);
	if (typeof file.size === "number" && file.size > DOWNLOAD_MAX_BYTES) throw tooLarge();
	const name = [file.name, file.title].find((v): v is string => typeof v === "string" && v.length > 0) ?? fileId;
	const mimetype = typeof file.mimetype === "string" ? file.mimetype : undefined;
	let dir = args.dir ?? resolve(tmpdir(), "pi-slack");
	try {
		if (args.dir === undefined) {
			try {
				await mkdir(dir, { mode: 0o700 });
			} catch (err) {
				if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
			}
			const parent = await lstat(dir);
			if (!parent.isDirectory() || (process.getuid && (parent.uid !== process.getuid() || (parent.mode & 0o002) !== 0))) {
				throw new Error(`Unsafe temp parent: ${dir} must be a real directory and, on POSIX, owned by the current user and not world-writable.`);
			}
			dir = await mkdtemp(join(dir, "download-"));
		} else {
			await mkdir(dir, { recursive: true });
		}
	} catch (err) {
		throw new SlackError("invalid_dir", `Cannot create download directory: ${(err as Error).message}`);
	}

	let response: Awaited<ReturnType<DownloadBytes>> | undefined;
	let completeBody = false;
	let ownedPath: string | undefined;
	try {
		response = await deps.downloadBytes(url, deps.token, { signal: deps.signal });
		const isHtml = (type?: string) => type?.split(";", 1)[0].trim().toLowerCase() === "text/html";
		if (isHtml(response.contentType) && !isHtml(mimetype)) {
			throw new SlackError("file_auth_redirect", "Slack returned an HTML page instead of the requested file.");
		}
		const { path, handle } = await createDownload(dir, safeDownloadName(name, fileId), fileId, deps.reportUnusableDir);
		ownedPath = path;
		let size = 0;
		try {
			for await (const chunk of response.body) {
				size += chunk.byteLength;
				if (size > DOWNLOAD_MAX_BYTES) throw tooLarge();
				await handle.writeFile(chunk).catch((err) => { throw writeError(err); });
			}
			completeBody = true;
		} catch (err) {
			if (err instanceof SlackError) throw err;
			if (deps.signal?.aborted) throw new SlackError("aborted", "Request was cancelled.");
			throw new SlackError("transport", "Slack file transfer failed or timed out.");
		} finally {
			await handle.close().catch((err) => { throw writeError(err); });
		}
		if (typeof file.size === "number" && Number.isInteger(file.size) && file.size >= 0 && size !== file.size) {
			throw new SlackError("transport", `Expected ${file.size} bytes, received ${size}.`);
		}
		return { path, file_id: fileId, name, ...(mimetype !== undefined ? { mimetype } : {}), size };
	} catch (err) {
		if (!completeBody && response) await response.cancel();
		if (ownedPath) await rm(ownedPath, { force: true });
		if (args.dir === undefined) await rmdir(dir);
		throw err;
	}
}

export async function uploadFile(
	args: { channel: string; bytes: Uint8Array; filename: string; title?: string; thread_ts?: string; initial_comment?: string },
	deps: CoreDeps & { uploadBytes: UploadBytes },
): Promise<MutationResult & { fileId: string }> {
	const urlData = await deps.apiCall(
		"files.getUploadURLExternal",
		deps.token,
		{ filename: args.filename, length: args.bytes.length },
		{ retry: true, signal: deps.signal },
	);
	const uploadUrl = requireResponseString(urlData, "files.getUploadURLExternal", "upload_url");
	const fileId = requireResponseString(urlData, "files.getUploadURLExternal", "file_id");

	await deps.uploadBytes(uploadUrl, args.bytes, { signal: deps.signal });

	const fileEntry: Record<string, unknown> = { id: fileId };
	if (args.title !== undefined) fileEntry.title = args.title;

	const completeParams: Record<string, unknown> = {
		files: JSON.stringify([fileEntry]),
		channel_id: args.channel,
	};
	if (args.thread_ts !== undefined) completeParams.thread_ts = args.thread_ts;
	if (args.initial_comment !== undefined) completeParams.initial_comment = args.initial_comment;

	// One-shot per spec ("the complete call is one-shot"): retry:false, unlike getUploadURLExternal
	// above, which is idempotent and safe to retry.
	const completeData = await deps.apiCall("files.completeUploadExternal", deps.token, completeParams, {
		retry: false,
		signal: deps.signal,
	});

	// permalink is not reliably present on completeUploadExternal's response - degrade to a warning
	// like withPermalink does, rather than requireResponseString (which would hard-fail the call).
	const completedFiles = completeData.files as Record<string, unknown>[] | undefined;
	const permalink = typeof completedFiles?.[0]?.permalink === "string" ? (completedFiles[0].permalink as string) : undefined;
	const warning = permalink === undefined ? "Could not find a permalink on the completed upload response." : undefined;

	return { channel: args.channel, fileId, permalink, warning };
}

/**
 * Announce protocol (doc/specs/2026-08-29-gh-7-slack-extension.md § Announce protocol):
 * `slack_post` with `thread_body` and no `thread_ts` posts a headline plus its detail as a
 * threaded reply in one call. The headline posts exactly once - `retry: false`, because a
 * transport failure after send leaves the outcome genuinely unknown and a retry could double-post
 * a notification. The detail leg gets the transport's own single Retry-After retry (`retry:
 * true`); if it still fails, the headline is edited with a frozen "pending" marker and the detail
 * is persisted to disk so nothing is lost. Recovery (`thread_ts` supplied) never re-enters this
 * function - it is a plain threaded reply, so a second headline can never reach the transport.
 */

export const DETAIL_PENDING_MARKER = " _(detail pending)_";
export const DETAIL_INTRO = "Detail attached.";
export const DETAIL_FILENAME = "slack-detail.md";

export function linkCollapsedLength(text: string): number {
	return text.replace(/<([^|>]+)\|([^>]+)>/g, "$2").replace(/<[^>]+>/g, "x").length;
}

function escapeAttr(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Pure: the handler in extensions/slack.ts owns readFileSync and maps the outcome to this input. */
export function buildPolicyBlock(input: {
	source: string;
	status: "ok" | "unreadable" | "empty";
	body?: string;
	code?: string;
}): string {
	const source = escapeAttr(input.source);
	if (input.status === "ok") {
		return `<slack-policy source="${source}">\n${input.body ?? ""}</slack-policy>`;
	}
	const reason =
		input.status === "empty"
			? `Configured Slack policy file is empty.`
			: `Configured Slack policy file could not be read (${input.code ?? "unknown error"}).`;
	return `<slack-policy source="${source}" status="${input.status}">\n${reason} Slack tools are available but the repository's posting policy is unknown - ask the operator before posting.\n</slack-policy>`;
}

export interface UnresolvedMention {
	field: "text" | "thread_body";
	name: string;
}

/** Pure: the `channelLine` suffix segment for unresolved mentions. Empty string means "append nothing". */
export function formatUnresolvedSuffix(
	unresolved: UnresolvedMention[],
	opts: { lookupError?: string; detailUploaded?: boolean },
): string {
	if (unresolved.length === 0) return "";
	const names: string[] = [];
	for (const u of unresolved) if (!names.includes(u.name)) names.push(u.name);
	let suffix = `unresolved mentions: ${names.join(", ")}`;
	if (opts.lookupError !== undefined) suffix += ` (lookup failed: ${opts.lookupError})`;
	if (opts.detailUploaded && unresolved.some((u) => u.field === "thread_body")) {
		suffix += ` (detail uploaded as a file - slack_update cannot repair it; repost to fix)`;
	}
	return suffix;
}

export function persistDetail(body: string, format: "md" | "json" = "md"): string {
	const dir = join(tmpdir(), "pi-slack");
	mkdirSync(dir, { recursive: true });
	const hash = createHash("sha256").update(body).digest("hex").slice(0, 8);
	// Same-millisecond re-invocation with identical content hashes to the same filename and
	// overwrites with byte-identical bytes - harmless, so no collision handling is needed here.
	const path = join(dir, `${Date.now()}-${hash}-detail.${format}`);
	writeFileSync(path, body, "utf8");
	return path;
}

export function assertHeadline(text: string): void {
	if (text.length === 0) {
		throw new SlackError("invalid_headline", "text is empty; announce requires a non-empty single-line headline.");
	}
	if (/\r?\n/.test(text)) {
		throw new SlackError("invalid_headline", "text must be a single line for an announce headline; use thread_body for the detail.");
	}
	assertTextWithinLimit(text);
}

export interface AnnounceResult extends MutationResult {
	detailTs?: string;
	// Set only when the detail leg took the file-upload path (deliverDetailUpload) rather than the
	// inline threaded chat.postMessage reply - detailTs alone can't distinguish the two, since both
	// paths set it. slack_update can edit the headline or the "Detail attached." stub, never an
	// uploaded file's contents, so callers need this to know a mention-repair edit won't reach it.
	detailUploaded?: true;
}

async function deliverDetailUpload(
	channel: string,
	threadTs: string,
	body: string,
	deps: CoreDeps & { uploadBytes: UploadBytes },
): Promise<{ detailTs?: string }> {
	const introData = await deps.apiCall(
		"chat.postMessage",
		deps.token,
		{ channel, text: DETAIL_INTRO, thread_ts: threadTs },
		{ retry: true, signal: deps.signal },
	);
	const detailTs = typeof introData.ts === "string" ? introData.ts : undefined;
	const bytes = new TextEncoder().encode(body);
	await uploadFile({ channel, bytes, filename: DETAIL_FILENAME, thread_ts: threadTs }, deps);
	return { detailTs };
}

function capitalize(s: string): string {
	return s.length === 0 ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * postMessage's plain threaded-reply leg has no headline to mark pending, so on upload failure it
 * just persists the reply body (F2-guarded) and rethrows a structured detail_failed SlackError.
 */
async function deliverDetailUploadOrPersist(
	channel: string,
	threadTs: string,
	body: string,
	deps: CoreDeps & { uploadBytes: UploadBytes; persist?: (body: string, format?: "md" | "json") => string },
): Promise<{ detailTs?: string }> {
	try {
		return await deliverDetailUpload(channel, threadTs, body, deps);
	} catch (err) {
		const causeMessage = err instanceof Error ? err.message : String(err);
		const { detailPath, note } = persistOrDescribe(body, deps.persist ?? persistDetail);
		throw new SlackError(
			"detail_failed",
			`Threaded reply upload to ${channel} (thread_ts ${threadTs}) failed (${causeMessage}). ${capitalize(note)}.`,
			{ channel, thread_ts: threadTs, ...(detailPath ? { detailPath } : {}) },
		);
	}
}

/**
 * F2 guard: persistDetail (or an injected replacement) can itself throw (disk full, permissions,
 * ...). Never let that mask the primary failure - degrade to a message that states persistence
 * also failed and the (now unrecoverable) detail body's length, and omit detailPath from the
 * caller's structured error data.
 */
function persistOrDescribe(
	body: string,
	persist: (body: string, format?: "md" | "json") => string,
	format: "md" | "json" = "md",
	knownHeadline = true,
): { detailPath?: string; note: string } {
	try {
		const detailPath = persist(body, format);
		const recovery = format === "json"
			? `${knownHeadline ? "; recover with saved text as thread_body and saved blocks using the known thread_ts" : "; locate the headline in the channel and obtain its ts before recovering with saved text as thread_body and saved blocks using that thread_ts"}; correct rejected blocks before recovery, preserving the original artifact`
			: "";
		return { detailPath, note: `the full detail was saved to ${detailPath}${format === "json" ? " (json)" : ""}${recovery}` };
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return {
			note: `persisting the ${body.length}-char detail ${format === "json" ? "payload" : "body"} ALSO failed (${msg}) - the detail is unrecoverable`,
		};
	}
}

/**
 * F1: single recovery path for every detail-delivery failure (direct threaded post, oversized
 * upload, msg_too_long fallback upload) - persists the detail (F2-guarded), best-effort edits the
 * headline with the "detail pending" marker, and throws a structured detail_failed SlackError.
 * Always throws; declared Promise<never> so callers can `return recoverFromDetailFailure(...)`
 * and keep TS's definite-assignment analysis happy across the try/catch that precedes it.
 */
async function recoverFromDetailFailure(
	causeMessage: string,
	headlineText: string,
	detailBody: string,
	channel: string,
	ts: string,
	permalink: string | undefined,
	deps: CoreDeps,
	persist: (body: string, format?: "md" | "json") => string,
	format: "md" | "json" = "md",
): Promise<never> {
	const { detailPath, note } = persistOrDescribe(detailBody, persist, format);

	let markerFailureMessage: string | undefined;
	try {
		await deps.apiCall(
			"chat.update",
			deps.token,
			{ channel, ts, text: `${headlineText}${DETAIL_PENDING_MARKER}` },
			{ retry: true, signal: deps.signal },
		);
	} catch (markerErr) {
		markerFailureMessage = markerErr instanceof Error ? markerErr.message : String(markerErr);
	}
	const markerSuffix = markerFailureMessage
		? ` The headline marker edit also failed: ${markerFailureMessage}.`
		: "";

	const data: Record<string, unknown> = { ts, channel, permalink };
	if (detailPath) data.detailPath = detailPath;

	throw new SlackError(
		"detail_failed",
		`Detail post to the thread failed (${causeMessage}); the headline was marked "detail pending" and ${note}.${markerSuffix}`,
		data,
	);
}

export async function announce(
	args: { channel: string; text: string; thread_body: string; blocks?: unknown[] },
	deps: CoreDeps & {
		uploadBytes: UploadBytes;
		thresholdChars: number;
		persist?: (body: string, format?: "md" | "json") => string;
		unfurl_links?: boolean;
		unfurl_media?: boolean;
	},
): Promise<AnnounceResult> {
	assertHeadline(args.text);
	const persist = deps.persist ?? persistDetail;
	const detailFormat = args.blocks ? "json" : "md";
	const detailBody = args.blocks ? JSON.stringify({ text: args.thread_body, blocks: args.blocks }) : args.thread_body;
	const unfurl: Record<string, unknown> = {};
	if (deps.unfurl_links !== undefined) unfurl.unfurl_links = deps.unfurl_links;
	if (deps.unfurl_media !== undefined) unfurl.unfurl_media = deps.unfurl_media;

	let headlineData: Record<string, unknown>;
	try {
		headlineData = await deps.apiCall("chat.postMessage", deps.token, { channel: args.channel, text: args.text, ...unfurl }, { retry: false, signal: deps.signal });
	} catch (err) {
		if (err instanceof SlackError && err.code === "transport") {
			const { detailPath, note } = persistOrDescribe(detailBody, persist, detailFormat, false);
			throw new SlackError(
				"outcome_unknown",
				`Headline post to ${args.channel} may or may not have reached Slack (${err.message}); check the channel before re-invoking slack_post. ${capitalize(note)}.`,
				{ channel: args.channel, ...(detailPath ? { detailPath } : {}) },
			);
		}
		throw err;
	}

	const channel = typeof headlineData.channel === "string" ? headlineData.channel : args.channel;

	// F3: chat.postMessage can return ok:true with a malformed/missing ts. That is indistinguishable
	// from "never posted" to a naive caller, inviting a duplicate re-invoke of a real channel post.
	// Treat it as "accepted, response unparseable" instead: never re-invoke, persist the detail, and
	// tell the operator to thread it manually.
	let ts: string;
	try {
		ts = requireResponseString(headlineData, "chat.postMessage", "ts");
	} catch (err) {
		const { detailPath, note } = persistOrDescribe(detailBody, persist, detailFormat, false);
		const detail = err instanceof Error ? err.message : String(err);
		throw new SlackError(
			"outcome_unknown",
			`Headline post to ${channel} WAS accepted by Slack (ok:true) but the response was unparseable (${detail}); ${args.blocks ? "do NOT repost the headline - recover only into its thread" : "do NOT re-invoke slack_post - thread the detail manually"}. ${capitalize(note)}.`,
			{ channel, ...(detailPath ? { detailPath } : {}) },
		);
	}

	const { permalink, warning } = await withPermalink(deps, channel, ts);

	if (!args.blocks && linkCollapsedLength(args.thread_body) > deps.thresholdChars) {
		let detailTs: string | undefined;
		try {
			({ detailTs } = await deliverDetailUpload(channel, ts, args.thread_body, deps));
		} catch (err) {
			const causeMessage = err instanceof Error ? err.message : String(err);
			return recoverFromDetailFailure(causeMessage, args.text, detailBody, channel, ts, permalink, deps, persist, detailFormat);
		}
		return { channel, ts, permalink, warning, detailTs, detailUploaded: true };
	}

	let detailData: Record<string, unknown>;
	try {
		detailData = await deps.apiCall(
			"chat.postMessage",
			deps.token,
			{ channel, text: args.thread_body, thread_ts: ts, ...(args.blocks ? { blocks: args.blocks } : {}), ...unfurl },
			{ retry: true, signal: deps.signal },
		);
	} catch (err) {
		if (!args.blocks && err instanceof SlackError && err.code === "msg_too_long") {
			try {
				const { detailTs } = await deliverDetailUpload(channel, ts, args.thread_body, deps);
				return { channel, ts, permalink, warning, detailTs, detailUploaded: true };
			} catch (uploadErr) {
				const causeMessage = uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
				return recoverFromDetailFailure(causeMessage, args.text, detailBody, channel, ts, permalink, deps, persist, detailFormat);
			}
		}
		const causeMessage = args.blocks && err instanceof SlackError && !err.message.startsWith(`${err.code}:`) ? `${err.code}: ${err.message}` : err instanceof Error ? err.message : String(err);
		return recoverFromDetailFailure(causeMessage, args.text, detailBody, channel, ts, permalink, deps, persist, detailFormat);
	}

	const detailTs = requireResponseString(detailData, "chat.postMessage", "ts");
	return { channel, ts, permalink, warning, detailTs };
}

export async function postMessage(
	args: {
		channel: string;
		text?: string;
		blocks?: unknown[];
		thread_ts?: string;
		thread_body?: string;
		unfurl_links?: boolean;
		unfurl_media?: boolean;
	},
	deps: CoreDeps & { identity?: "user" | "bot"; uploadBytes: UploadBytes; thresholdChars: number; persist?: (body: string, format?: "md" | "json") => string },
): Promise<MutationResult | AnnounceResult> {
	if (deps.identity === "bot" && args.thread_body === undefined) return postPlain(args, deps);

	if (args.thread_body !== undefined && args.thread_ts === undefined) {
		return announce(
			{ channel: args.channel, text: args.text ?? "", thread_body: args.thread_body, blocks: args.blocks },
			{ ...deps, unfurl_links: args.unfurl_links, unfurl_media: args.unfurl_media },
		);
	}

	if (args.thread_ts !== undefined) {
		// Caller-supplied blocks bypass upload-fallback logic entirely (spec: Announce protocol) -
		// the threshold/upload path only applies when composing plain mrkdwn from thread_body/text.
		if (args.blocks !== undefined) {
			return postPlain(
				{
					channel: args.channel,
					text: args.thread_body ?? args.text,
					blocks: args.blocks,
					thread_ts: args.thread_ts,
					unfurl_links: args.unfurl_links,
					unfurl_media: args.unfurl_media,
				},
				deps,
			);
		}

		const body = args.thread_body ?? args.text ?? "";
		if (linkCollapsedLength(body) > deps.thresholdChars) {
			const { detailTs } = await deliverDetailUploadOrPersist(args.channel, args.thread_ts, body, deps);
			return { channel: args.channel, ts: args.thread_ts, detailTs };
		}
		// F4: the collapsed-length gate above can still admit a link-heavy body whose raw length
		// trips postPlain's hard MAX_TEXT_LENGTH assert (client-side) or Slack's own msg_too_long
		// (server-side). This body is extension-composed detail, same as announce's detail leg, so
		// it gets the same upload fallback instead of a bare throw.
		try {
			return await postPlain(
				{ channel: args.channel, text: body, thread_ts: args.thread_ts, unfurl_links: args.unfurl_links, unfurl_media: args.unfurl_media },
				deps,
			);
		} catch (err) {
			if (err instanceof SlackError && (err.code === "text_too_long" || err.code === "msg_too_long")) {
				const { detailTs } = await deliverDetailUploadOrPersist(args.channel, args.thread_ts, body, deps);
				return { channel: args.channel, ts: args.thread_ts, detailTs };
			}
			throw err;
		}
	}

	return postPlain(
		{ channel: args.channel, text: args.text, blocks: args.blocks, unfurl_links: args.unfurl_links, unfurl_media: args.unfurl_media },
		deps,
	);
}
