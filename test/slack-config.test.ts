import { test } from "node:test";
import assert from "node:assert/strict";
import { Value } from "@sinclair/typebox/value";
import type { TSchema } from "@sinclair/typebox";
import fs, { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, chmodSync, realpathSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import {
	DEFAULT_SLACK_CONFIG,
	SlackError,
	makeApiCall,
	coerce,
	applyEnvOverrides,
	resolveSlackConfig,
	discoverRepoRoot,
	parseEnvFile,
	resolveToken,
	resolveCredential,
	pickCacheRefreshIdentity,
	userConfigEnvPath,
	type SlackConfig,
	type SearchResult,
	type ThreadResult,
	threadResultText,
	searchResultText,
} from "../lib/slack-core.ts";

function withSettings(
	global: Record<string, unknown>,
	project: Record<string, unknown>,
	fn: (cwd: string, files: { globalFile: string; projectFile: string }) => void,
): void {
	const agentDir = mkdtempSync(join(tmpdir(), "quiver-slack-agent-"));
	const projectDir = mkdtempSync(join(tmpdir(), "quiver-slack-project-"));
	const previous = process.env.PI_CODING_AGENT_DIR;
	try {
		process.env.PI_CODING_AGENT_DIR = agentDir;
		const globalFile = join(agentDir, "settings.json");
		writeFileSync(globalFile, JSON.stringify(global));
		mkdirSync(join(projectDir, ".pi"), { recursive: true });
		const projectFile = join(projectDir, ".pi", "settings.json");
		writeFileSync(projectFile, JSON.stringify(project));
		fn(projectDir, { globalFile, projectFile });
	} finally {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
		rmSync(agentDir, { recursive: true, force: true });
		rmSync(projectDir, { recursive: true, force: true });
	}
}

const NO_ENV: Record<string, string | undefined> = {};

// --- 1: no settings anywhere -> defaults ---

test("no settings anywhere resolves to DEFAULT_SLACK_CONFIG", () => {
	withSettings({}, {}, (cwd, { globalFile }) => {
		assert.deepEqual(resolveSlackConfig(cwd, NO_ENV, undefined, dirname(globalFile)), DEFAULT_SLACK_CONFIG);
	});
});

// --- 2: per-field merge across layers ---

test("pi-home enabled + repo cachePath merge per field", () => {
	withSettings({ quiver: { slack: { enabled: true } } }, { quiver: { slack: { cachePath: "x.json" } } }, (cwd, { globalFile }) => {
		const cfg = resolveSlackConfig(cwd, NO_ENV, undefined, dirname(globalFile));
		assert.equal(cfg.enabled, true);
		assert.equal(cfg.cachePath, "x.json");
	});
});

// --- 3: repo wins over pi-home for same field ---

test("repo uploadThresholdChars beats pi-home", () => {
	withSettings(
		{ quiver: { slack: { uploadThresholdChars: 2000 } } },
		{ quiver: { slack: { uploadThresholdChars: 3000 } } },
		(cwd, { globalFile }) => {
			assert.equal(resolveSlackConfig(cwd, NO_ENV, undefined, dirname(globalFile)).uploadThresholdChars, 3000);
		},
	);
});

// --- 4: boolean shorthand ---

test("boolean shorthand quiver.slack = true sets enabled, defaults elsewhere", () => {
	withSettings({}, { quiver: { slack: true } }, (cwd, { globalFile }) => {
		const cfg = resolveSlackConfig(cwd, NO_ENV, undefined, dirname(globalFile));
		assert.equal(cfg.enabled, true);
		assert.equal(cfg.userTokenEnv, DEFAULT_SLACK_CONFIG.userTokenEnv);
		assert.equal(cfg.botTokenEnv, DEFAULT_SLACK_CONFIG.botTokenEnv);
		assert.equal(cfg.uploadThresholdChars, DEFAULT_SLACK_CONFIG.uploadThresholdChars);
		assert.equal(cfg.cachePath, DEFAULT_SLACK_CONFIG.cachePath);
	});
});

// --- 5: flat top-level "slack" is ignored (nested-only) ---

test("flat top-level slack key is ignored", () => {
	withSettings({}, { slack: { enabled: true } }, (cwd, { globalFile }) => {
		assert.equal(resolveSlackConfig(cwd, NO_ENV, undefined, dirname(globalFile)).enabled, false);
	});
});

// --- 6: env rung beats repo ---

test("PI_QUIVER_SLACK_ENABLED beats repo enabled:true", () => {
	withSettings({}, { quiver: { slack: { enabled: true } } }, (cwd, { globalFile }) => {
		const cfg = resolveSlackConfig(cwd, { PI_QUIVER_SLACK_ENABLED: "false" }, undefined, dirname(globalFile));
		assert.equal(cfg.enabled, false);
	});
});

test("PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS overrides", () => {
	withSettings({}, {}, (cwd, { globalFile }) => {
		const cfg = resolveSlackConfig(cwd, { PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS: "2500" }, undefined, dirname(globalFile));
		assert.equal(cfg.uploadThresholdChars, 2500);
	});
});

test("userTokenCommand config accepts a non-empty argv array", () => {
	withSettings({}, { quiver: { slack: { userTokenCommand: ["credential-helper", "get"] } } }, (cwd, { globalFile }) => {
		assert.deepEqual(resolveSlackConfig(cwd, NO_ENV, undefined, dirname(globalFile)).userTokenCommand, ["credential-helper", "get"]);
	});
});

test("userTokenCommandTimeoutSeconds defaults to 10 and accepts positive finite seconds", () => {
	assert.equal(DEFAULT_SLACK_CONFIG.userTokenCommandTimeoutSeconds, 10);
	withSettings({}, { quiver: { slack: { userTokenCommandTimeoutSeconds: 60 } } }, (cwd, { globalFile }) => {
		assert.equal(resolveSlackConfig(cwd, NO_ENV, undefined, dirname(globalFile)).userTokenCommandTimeoutSeconds, 60);
	});
});

test("userTokenCommandTimeoutSeconds rejects invalid timer delays with a warning", () => {
	for (const invalid of [0, -1, 2_147_483.648, Number.POSITIVE_INFINITY, Number.NaN, "60"]) {
		const warnings: string[] = [];
		assert.equal(coerce({ userTokenCommandTimeoutSeconds: invalid }, (message) => warnings.push(message))?.userTokenCommandTimeoutSeconds, undefined);
		assert.deepEqual(warnings, ["pi-quiver: quiver.slack.userTokenCommandTimeoutSeconds must be a positive finite number no greater than 2147483.647; ignored."]);
	}
});

test("userTokenCommand config rejects shell strings and empty argv arrays", () => {
	assert.equal(coerce({ userTokenCommand: "credential-helper get" })?.userTokenCommand, undefined);
	assert.equal(coerce({ userTokenCommand: [] })?.userTokenCommand, undefined);
	assert.equal(coerce({ userTokenCommand: [""] })?.userTokenCommand, undefined);
	assert.equal(coerce({ userTokenCommand: ["credential-helper", 1] })?.userTokenCommand, undefined);
});

test("PI_QUIVER_SLACK_CACHE_PATH / USER_TOKEN_ENV / BOT_TOKEN_ENV override", () => {
	withSettings({}, {}, (cwd, { globalFile }) => {
		const cfg = resolveSlackConfig(cwd, {
			PI_QUIVER_SLACK_CACHE_PATH: "/tmp/cache.json",
			PI_QUIVER_SLACK_USER_TOKEN_ENV: "MY_USER_TOKEN",
			PI_QUIVER_SLACK_BOT_TOKEN_ENV: "MY_BOT_TOKEN",
		}, undefined, dirname(globalFile));
		assert.equal(cfg.cachePath, "/tmp/cache.json");
		assert.equal(cfg.userTokenEnv, "MY_USER_TOKEN");
		assert.equal(cfg.botTokenEnv, "MY_BOT_TOKEN");
	});
});

// --- 7: boolean env parse ---

test("boolean env parse: true/1 -> true, false/0 -> false", () => {
	const base: SlackConfig = { ...DEFAULT_SLACK_CONFIG };
	assert.equal(applyEnvOverrides(base, { PI_QUIVER_SLACK_ENABLED: "true" }).enabled, true);
	assert.equal(applyEnvOverrides(base, { PI_QUIVER_SLACK_ENABLED: "1" }).enabled, true);
	assert.equal(applyEnvOverrides({ ...base, enabled: true }, { PI_QUIVER_SLACK_ENABLED: "false" }).enabled, false);
	assert.equal(applyEnvOverrides({ ...base, enabled: true }, { PI_QUIVER_SLACK_ENABLED: "0" }).enabled, false);
});

test("malformed boolean env warns once, rung skipped, deduped across calls", () => {
	const warnings: string[] = [];
	const warn = (m: string) => warnings.push(m);
	const cfgWithRepoTrue: SlackConfig = { ...DEFAULT_SLACK_CONFIG, enabled: true };
	const result1 = applyEnvOverrides(cfgWithRepoTrue, { PI_QUIVER_SLACK_ENABLED: "yes" }, warn);
	assert.equal(result1.enabled, true, "repo value wins when env is malformed");
	assert.equal(warnings.length, 1);
	const result2 = applyEnvOverrides(cfgWithRepoTrue, { PI_QUIVER_SLACK_ENABLED: "yes" }, warn);
	assert.equal(result2.enabled, true);
	assert.equal(warnings.length, 1, "no second warning");
});

// --- 8: malformed number env ---

test("malformed number env warns once, rung skipped", () => {
	const warnings: string[] = [];
	const warn = (m: string) => warnings.push(m);
	for (const bad of ["-5", "abc", "0"]) {
		const cfg: SlackConfig = { ...DEFAULT_SLACK_CONFIG, uploadThresholdChars: 4000 };
		const result = applyEnvOverrides(cfg, { PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS: bad }, warn);
		assert.equal(result.uploadThresholdChars, 4000, `bad value ${bad} should not apply`);
	}
	assert.equal(warnings.length, 1, "only one warning across all malformed attempts (deduped per env var)");
});

// --- 9: unknown subkey dropped silently ---

test("unknown subkey is dropped from the config and reported by the settings lint", () => {
	withSettings({}, { quiver: { slack: { enabled: true, bogus: 1 } } }, (cwd, { globalFile }) => {
		const warnings: string[] = [];
		const cfg = resolveSlackConfig(cwd, NO_ENV, (m) => warnings.push(m), dirname(globalFile));
		assert.equal(cfg.enabled, true);
		assert.equal(warnings.length, 1);
		assert.ok(warnings[0].includes(`"quiver.slack.bogus" - unknown; accepted: enabled, cachePath, policyPath, userTokenEnv, userTokenCommand, userTokenCommandTimeoutSeconds, botTokenEnv, uploadThresholdChars`));
	});
});

test("coerce: unrecognized shape returns undefined", () => {
	assert.equal(coerce("bogus"), undefined);
	assert.equal(coerce(42), undefined);
	assert.equal(coerce([]), undefined);
	assert.equal(coerce(null), undefined);
});

// --- 10: user token from env ---

test("user token resolves from env without reading .env", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	try {
		const token = resolveToken("user", DEFAULT_SLACK_CONFIG, { SLACK_USER_TOKEN: "xoxp-fromenv" }, dir);
		assert.equal(token, "xoxp-fromenv");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- 11: bot token absent everywhere -> SlackError ---

test("missing bot token throws SlackError naming the env var, never a value", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	try {
		assert.throws(
			() => resolveToken("bot", DEFAULT_SLACK_CONFIG, {}, dir),
			(err: unknown) => {
				assert.ok(err instanceof SlackError);
				assert.equal(err.code, "missing_token");
				assert.match(err.message, /SLACK_BOT_TOKEN/);
				assert.doesNotMatch(err.message, /xox/);
				assert.ok(err.message.includes(join(dir, ".env")));

				return true;
			},
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- 12: .env fallback ---

test(".env fallback provides the token", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	try {
		writeFileSync(join(dir, ".env"), "SLACK_USER_TOKEN=xoxp-abc\n");
		const token = resolveToken("user", DEFAULT_SLACK_CONFIG, {}, dir);
		assert.equal(token, "xoxp-abc");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- 13: .env parse details ---

test("parseEnvFile: whitespace, export prefix, quotes, last-match-wins, comments/others ignored", () => {
	const content = [
		"  export SLACK_USER_TOKEN=\"xoxp-q\"",
		"# comment line",
		"OTHER=x",
		"SLACK_USER_TOKEN=xoxp-first",
		"SLACK_USER_TOKEN=xoxp-last",
	].join("\n");
	const parsed = parseEnvFile(content);
	assert.equal(parsed.get("SLACK_USER_TOKEN"), "xoxp-last");
	assert.equal(parsed.has("OTHER"), true);
	assert.equal(parsed.get("OTHER"), "x");
});

test("parseEnvFile: strips one surrounding quote pair", () => {
	const parsed = parseEnvFile('KEY="value"\nKEY2=\'value2\'\nKEY3=plain');
	assert.equal(parsed.get("KEY"), "value");
	assert.equal(parsed.get("KEY2"), "value2");
	assert.equal(parsed.get("KEY3"), "plain");
});

test("parseEnvFile: inline '#' in an unquoted value is not stripped as a comment", () => {
	const parsed = parseEnvFile("SLACK_USER_TOKEN=xoxp-a#b");
	assert.equal(parsed.get("SLACK_USER_TOKEN"), "xoxp-a#b");
});

test("empty .env value (after quote-strip) is treated as missing, not a usable empty token", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	try {
		writeFileSync(join(dir, ".env"), "SLACK_USER_TOKEN=\n");
		assert.throws(
			() => resolveToken("user", DEFAULT_SLACK_CONFIG, {}, dir),
			(err: unknown) => {
				assert.ok(err instanceof SlackError);
				assert.equal(err.code, "missing_token");
				assert.match(err.message, /SLACK_USER_TOKEN/);
				return true;
			},
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- 13b: userConfigEnvPath ---

test("userConfigEnvPath: linux with XDG_CONFIG_HOME", () => {
	assert.equal(userConfigEnvPath({ XDG_CONFIG_HOME: "/xdg", HOME: "/home/u" }, "linux"), join("/xdg", "pi-quiver", ".env"));
});

test("userConfigEnvPath: linux with HOME only", () => {
	assert.equal(userConfigEnvPath({ HOME: "/home/u" }, "linux"), join("/home/u", ".config", "pi-quiver", ".env"));
});

test("userConfigEnvPath: darwin with HOME only", () => {
	assert.equal(userConfigEnvPath({ HOME: "/Users/u" }, "darwin"), join("/Users/u", ".config", "pi-quiver", ".env"));
});

test("userConfigEnvPath: win32 with APPDATA; XDG_CONFIG_HOME ignored", () => {
	assert.equal(
		userConfigEnvPath({ APPDATA: "C:\\Users\\u\\AppData\\Roaming", XDG_CONFIG_HOME: "/xdg" }, "win32"),
		join("C:\\Users\\u\\AppData\\Roaming", "pi-quiver", ".env"),
	);
});

test("userConfigEnvPath: win32 without APPDATA -> undefined even when HOME is set", () => {
	assert.equal(userConfigEnvPath({ HOME: "C:\\Users\\u" }, "win32"), undefined);
});

test("userConfigEnvPath: linux with neither XDG_CONFIG_HOME nor HOME -> undefined", () => {
	assert.equal(userConfigEnvPath({}, "linux"), undefined);
});

test("userConfigEnvPath: empty-string bases count as unset", () => {
	assert.equal(userConfigEnvPath({ XDG_CONFIG_HOME: "", HOME: "/home/u" }, "linux"), join("/home/u", ".config", "pi-quiver", ".env"));
	assert.equal(userConfigEnvPath({ HOME: "" }, "linux"), undefined);
	assert.equal(userConfigEnvPath({ APPDATA: "" }, "win32"), undefined);
});

// --- 14: no cross-identity fallback ---

test("no cross-identity fallback: user token present does not satisfy bot request", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	try {
		assert.throws(
			() => resolveToken("bot", DEFAULT_SLACK_CONFIG, { SLACK_USER_TOKEN: "xoxp-abc" }, dir),
			(err: unknown) => {
				assert.ok(err instanceof SlackError);
				assert.equal(err.code, "missing_token");
				return true;
			},
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- 15/16/17: root discovery via real git fixtures ---

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" } }).trim();
}

function initRepo(dir: string): void {
	git(dir, ["init", "-q"]);
	git(dir, ["config", "user.email", "test@example.com"]);
	git(dir, ["config", "user.name", "Test"]);
	writeFileSync(join(dir, "README.md"), "hello\n");
	git(dir, ["add", "."]);
	git(dir, ["commit", "-q", "-m", "init"]);
}

// Writes the linux/darwin user file under a fake HOME; callers pass { HOME: home } and "linux".
function writeUserEnv(home: string, content: string): string {
	const dir = join(home, ".config", "pi-quiver");
	mkdirSync(dir, { recursive: true });
	const path = join(dir, ".env");
	writeFileSync(path, content);
	return path;
}

test("discoverRepoRoot: nested subdir of a git repo returns toplevel", () => {
	const repo = mkdtempSync(join(tmpdir(), "quiver-slack-repo-"));
	try {
		initRepo(repo);
		const nested = join(repo, "a", "b", "c");
		mkdirSync(nested, { recursive: true });
		const root = discoverRepoRoot(nested);
		assert.equal(root, git(repo, ["rev-parse", "--show-toplevel"]));
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test("discoverRepoRoot: non-git dir returns cwd itself", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-nogit-"));
	try {
		assert.equal(discoverRepoRoot(dir), dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("worktree without its own .env: primary checkout .env is consulted", () => {
	const repo = mkdtempSync(join(tmpdir(), "quiver-slack-primary-"));
	const worktreeParent = mkdtempSync(join(tmpdir(), "quiver-slack-wt-"));
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	const worktree = join(worktreeParent, "wt");
	try {
		initRepo(repo);
		writeFileSync(join(repo, ".env"), "SLACK_USER_TOKEN=xoxp-primary\n");
		writeUserEnv(home, "SLACK_USER_TOKEN=xoxp-user\n");
		git(repo, ["branch", "wt-branch"]);
		git(repo, ["worktree", "add", worktree, "wt-branch"]);

		const token = resolveToken("user", DEFAULT_SLACK_CONFIG, {}, realpathSync(worktree));
		assert.equal(token, "xoxp-primary");
		const competingToken = resolveToken(
			"user",
			DEFAULT_SLACK_CONFIG,
			{ HOME: home },
			realpathSync(worktree),
			"linux",
		);
		assert.equal(competingToken, "xoxp-primary");
	} finally {
		rmSync(home, { recursive: true, force: true });
		rmSync(worktreeParent, { recursive: true, force: true });
		rmSync(repo, { recursive: true, force: true });
	}
});

test("worktree .env unreadable: raw EACCES propagates, primary checkout is not consulted", (t) => {
	if (process.platform === "win32") {
		t.skip("chmod 000 is not enforced on win32");
		return;
	}
	if (typeof process.getuid === "function" && process.getuid() === 0) {
		t.skip("root bypasses file permission modes");
		return;
	}
	const repo = mkdtempSync(join(tmpdir(), "quiver-slack-primary-"));
	const worktreeParent = mkdtempSync(join(tmpdir(), "quiver-slack-wt-"));
	const worktree = join(worktreeParent, "wt");
	try {
		initRepo(repo);
		writeFileSync(join(repo, ".env"), "SLACK_USER_TOKEN=xoxp-primary\n");
		git(repo, ["branch", "wt-branch"]);
		git(repo, ["worktree", "add", worktree, "wt-branch"]);
		const localEnvPath = join(worktree, ".env");
		writeFileSync(localEnvPath, "OTHER=1\n");
		chmodSync(localEnvPath, 0o000);

		assert.throws(
			() => resolveToken("user", DEFAULT_SLACK_CONFIG, {}, realpathSync(worktree)),
			(err: unknown) => {
				assert.ok(!(err instanceof SlackError));
				assert.equal((err as NodeJS.ErrnoException).code, "EACCES");
				return true;
			},
		);
	} finally {
		chmodSync(join(worktree, ".env"), 0o644);
		rmSync(worktreeParent, { recursive: true, force: true });
		rmSync(repo, { recursive: true, force: true });
	}
});

test("primary checkout .env unreadable: raw EACCES propagates even when the user file has the key", (t) => {
	if (process.platform === "win32") {
		t.skip("chmod 000 is not enforced on win32");
		return;
	}
	if (typeof process.getuid === "function" && process.getuid() === 0) {
		t.skip("root bypasses file permission modes");
		return;
	}
	const repo = mkdtempSync(join(tmpdir(), "quiver-slack-primary-"));
	const worktreeParent = mkdtempSync(join(tmpdir(), "quiver-slack-wt-"));
	const worktree = join(worktreeParent, "wt");
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	try {
		initRepo(repo);
		const primaryEnvPath = join(repo, ".env");
		writeFileSync(primaryEnvPath, "SLACK_USER_TOKEN=xoxp-primary\n");
		chmodSync(primaryEnvPath, 0o000);
		git(repo, ["branch", "wt-branch"]);
		git(repo, ["worktree", "add", worktree, "wt-branch"]);
		writeUserEnv(home, "SLACK_USER_TOKEN=xoxp-user\n");

		assert.throws(
			() => resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, realpathSync(worktree), "linux"),
			(err: unknown) => {
				assert.ok(!(err instanceof SlackError));
				assert.equal((err as NodeJS.ErrnoException).code, "EACCES");
				return true;
			},
		);
	} finally {
		chmodSync(join(repo, ".env"), 0o644);
		rmSync(worktreeParent, { recursive: true, force: true });
		rmSync(repo, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

// --- 17b: fall-through ladder + user file ---

test("fall-through: repo .env with only the bot key, user file supplies the user key", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	try {
		writeFileSync(join(dir, ".env"), "SLACK_BOT_TOKEN=xoxb-repo\n");
		writeUserEnv(home, "SLACK_USER_TOKEN=xoxp-user\n");
		assert.equal(resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, dir, "linux"), "xoxp-user");
		assert.equal(resolveToken("bot", DEFAULT_SLACK_CONFIG, { HOME: home }, dir, "linux"), "xoxb-repo");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

test("precedence: repo .env beats the user file; process env beats both", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	try {
		writeFileSync(join(dir, ".env"), "SLACK_USER_TOKEN=xoxp-repo\n");
		writeUserEnv(home, "SLACK_USER_TOKEN=xoxp-user\n");
		assert.equal(resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, dir, "linux"), "xoxp-repo");
		assert.equal(
			resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home, SLACK_USER_TOKEN: "xoxp-env" }, dir, "linux"),
			"xoxp-env",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

test("empty repo .env value falls through to the user file", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	try {
		writeFileSync(join(dir, ".env"), "SLACK_USER_TOKEN=\n");
		writeUserEnv(home, "SLACK_USER_TOKEN=xoxp-user\n");
		assert.equal(resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, dir, "linux"), "xoxp-user");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

test("user file via XDG_CONFIG_HOME on linux and via APPDATA on win32", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	const base = mkdtempSync(join(tmpdir(), "quiver-slack-base-"));
	try {
		mkdirSync(join(base, "pi-quiver"), { recursive: true });
		writeFileSync(join(base, "pi-quiver", ".env"), "SLACK_USER_TOKEN=xoxp-base\n");
		assert.equal(resolveToken("user", DEFAULT_SLACK_CONFIG, { XDG_CONFIG_HOME: base }, dir, "linux"), "xoxp-base");
		assert.equal(resolveToken("user", DEFAULT_SLACK_CONFIG, { APPDATA: base }, dir, "win32"), "xoxp-base");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(base, { recursive: true, force: true });
	}
});

test("remapped key name is honored in the user file", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	try {
		writeUserEnv(home, "MY_TOKEN=xoxp-mapped\n");
		const cfg: SlackConfig = { ...DEFAULT_SLACK_CONFIG, userTokenEnv: "MY_TOKEN" };
		assert.equal(resolveToken("user", cfg, { HOME: home }, dir, "linux"), "xoxp-mapped");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

test("user file present but lacking the key (or with an empty value) -> missing_token naming every checked path", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	try {
		const userPath = writeUserEnv(home, "SLACK_BOT_TOKEN=xoxb-user\nSLACK_USER_TOKEN=\n");
		assert.throws(
			() => resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, dir, "linux"),
			(err: unknown) => {
				assert.ok(err instanceof SlackError);
				assert.equal(err.code, "missing_token");
				assert.match(err.message, /SLACK_USER_TOKEN/);
				assert.ok(err.message.includes(join(dir, ".env")));
				assert.ok(err.message.includes(userPath));
				assert.doesNotMatch(err.message, /xox/);
				return true;
			},
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

test("non-git repoRoot with HOME unset: missing_token lists the repo path only", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	try {
		assert.throws(
			() => resolveToken("user", DEFAULT_SLACK_CONFIG, {}, dir, "linux"),
			(err: unknown) => {
				assert.ok(err instanceof SlackError);
				assert.equal(err.code, "missing_token");
				assert.ok(err.message.endsWith(`no entry found in ${join(dir, ".env")}.`));
				return true;
			},
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("linked worktree, key missing everywhere: missing_token lists repo, primary, and user paths in order", () => {
	const repo = mkdtempSync(join(tmpdir(), "quiver-slack-primary-"));
	const worktreeParent = mkdtempSync(join(tmpdir(), "quiver-slack-wt-"));
	const worktree = join(worktreeParent, "wt");
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	try {
		initRepo(repo);
		git(repo, ["branch", "wt-branch"]);
		git(repo, ["worktree", "add", worktree, "wt-branch"]);
		const worktreeRoot = realpathSync(worktree);
		const expected = [join(worktreeRoot, ".env"), join(realpathSync(repo), ".env"), join(home, ".config", "pi-quiver", ".env")];
		assert.throws(
			() => resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, worktreeRoot, "linux"),
			(err: unknown) => {
				assert.ok(err instanceof SlackError);
				assert.equal(err.code, "missing_token");
				// On Windows the candidate list mixes path forms: the worktree path arrives
				// realpath-resolved while the primary checkout path comes back from git in
				// the form recorded at `worktree add` time (8.3 short names in TEMP). Compare
				// canonicalized paths rather than raw strings. The .env files (and the user
				// config directory) do not exist, so realpath the deepest existing ancestor
				// and rejoin the remainder.
				const listed = /no entry found in (.+)\.$/.exec(err.message)?.[1].split(", ");
				assert.ok(listed);
				const canonicalize = (p: string): string => {
					let ancestor = p;
					const rest: string[] = [];
					while (true) {
						try {
							return join(realpathSync.native(ancestor), ...rest.reverse());
						} catch {
							rest.push(basename(ancestor));
							ancestor = dirname(ancestor);
						}
					}
				};
				assert.deepEqual(listed.map(canonicalize), expected.map(canonicalize));
				return true;
			},
		);
	} finally {
		rmSync(worktreeParent, { recursive: true, force: true });
		rmSync(repo, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

test("worktree .env lacking the key falls through to the primary checkout, then to the user file", () => {
	const repo = mkdtempSync(join(tmpdir(), "quiver-slack-primary-"));
	const worktreeParent = mkdtempSync(join(tmpdir(), "quiver-slack-wt-"));
	const worktree = join(worktreeParent, "wt");
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	try {
		initRepo(repo);
		git(repo, ["branch", "wt-branch"]);
		git(repo, ["worktree", "add", worktree, "wt-branch"]);
		const worktreeRoot = realpathSync(worktree);
		writeFileSync(join(worktree, ".env"), "OTHER=1\n");
		writeUserEnv(home, "SLACK_USER_TOKEN=xoxp-user\n");

		assert.equal(resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, worktreeRoot, "linux"), "xoxp-user");

		writeFileSync(join(repo, ".env"), "SLACK_USER_TOKEN=xoxp-primary\n");
		assert.equal(resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, worktreeRoot, "linux"), "xoxp-primary");
	} finally {
		rmSync(worktreeParent, { recursive: true, force: true });
		rmSync(repo, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

test("user file unreadable: raw EACCES propagates", (t) => {
	if (process.platform === "win32") {
		t.skip("chmod 000 is not enforced on win32");
		return;
	}
	if (typeof process.getuid === "function" && process.getuid() === 0) {
		t.skip("root bypasses file permission modes");
		return;
	}
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	const home = mkdtempSync(join(tmpdir(), "quiver-slack-home-"));
	const userPath = writeUserEnv(home, "SLACK_USER_TOKEN=xoxp-user\n");
	try {
		chmodSync(userPath, 0o000);
		assert.throws(
			() => resolveToken("user", DEFAULT_SLACK_CONFIG, { HOME: home }, dir, "linux"),
			(err: unknown) => {
				assert.ok(!(err instanceof SlackError));
				assert.equal((err as NodeJS.ErrnoException).code, "EACCES");
				return true;
			},
		);
	} finally {
		chmodSync(userPath, 0o644);
		rmSync(dir, { recursive: true, force: true });
		rmSync(home, { recursive: true, force: true });
	}
});

test("resolveCredential forwards platform to the ladder for the bot identity", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-token-"));
	const base = mkdtempSync(join(tmpdir(), "quiver-slack-base-"));
	try {
		mkdirSync(join(base, "pi-quiver"), { recursive: true });
		writeFileSync(join(base, "pi-quiver", ".env"), "SLACK_BOT_TOKEN=xoxb-appdata\n");
		assert.equal(await resolveCredential("bot", DEFAULT_SLACK_CONFIG, { APPDATA: base }, dir, "win32"), "xoxb-appdata");
		await assert.rejects(
			resolveCredential("bot", DEFAULT_SLACK_CONFIG, { APPDATA: base }, dir, "linux"),
			(err: unknown) => err instanceof SlackError && err.code === "missing_token",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(base, { recursive: true, force: true });
	}
});

test("user credential command is executed for every resolution so running sessions see replacements", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-command-"));
	try {
		const tokenFile = join(dir, "token");
		const helper = join(dir, "helper.mjs");
		writeFileSync(helper, 'import { readFileSync } from "node:fs"; process.stdout.write(readFileSync(process.argv[2], "utf8"));');
		writeFileSync(tokenFile, "xoxp-first\n");
		const cfg = { ...DEFAULT_SLACK_CONFIG, userTokenCommand: [process.execPath, helper, tokenFile] };
		assert.equal(await resolveCredential("user", cfg, { SLACK_USER_TOKEN: "xoxp-stale" }, dir), "xoxp-first");
		writeFileSync(tokenFile, "xoxp-replacement\n");
		assert.equal(await resolveCredential("user", cfg, { SLACK_USER_TOKEN: "xoxp-stale" }, dir), "xoxp-replacement");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("explicit user credential command does not fall back to stale env when output is empty", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-command-"));
	try {
		const cfg = { ...DEFAULT_SLACK_CONFIG, userTokenCommand: [process.execPath, "-e", ""] };
		await assert.rejects(resolveCredential("user", cfg, { SLACK_USER_TOKEN: "xoxp-stale" }, dir), (err: unknown) => {
			assert.ok(err instanceof SlackError);
			assert.equal(err.code, "missing_token");
			assert.doesNotMatch(err.message, /xoxp-stale/);
			return true;
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("credential command errors are sanitized and never expose stdout, stderr, or stale env tokens", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-command-"));
	try {
		const cfg = {
			...DEFAULT_SLACK_CONFIG,
			userTokenCommand: [process.execPath, "-e", 'process.stdout.write("xoxp-command-secret"); process.stderr.write("expired xoxp-error-secret"); process.exit(7)'],
		};
		await assert.rejects(resolveCredential("user", cfg, { SLACK_USER_TOKEN: "xoxp-stale-secret" }, dir), (err: unknown) => {
			assert.ok(err instanceof SlackError);
			assert.equal(err.code, "credential_command_failed");
			assert.match(err.message, /status 7/);
			assert.doesNotMatch(err.message, /xoxp|expired/);
			return true;
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("credential command uses the configured timeout in seconds", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-command-"));
	try {
		const cfg = {
			...DEFAULT_SLACK_CONFIG,
			userTokenCommand: [process.execPath, "-e", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'],
			userTokenCommandTimeoutSeconds: 0.05,
		};
		const startedAt = Date.now();
		await assert.rejects(resolveCredential("user", cfg, {}, dir), (err: unknown) => {
			assert.ok(err instanceof SlackError);
			assert.equal(err.code, "credential_command_failed");
			assert.match(err.message, /timed out/);
			return true;
		});
		assert.ok(Date.now() - startedAt < 2_000);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("credential command rounds fractional milliseconds up to a valid timeout", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-command-"));
	try {
		const cfg = {
			...DEFAULT_SLACK_CONFIG,
			userTokenCommand: [process.execPath, "-e", "setInterval(() => {}, 1000)"],
			userTokenCommandTimeoutSeconds: 0.0005,
		};
		await assert.rejects(resolveCredential("user", cfg, {}, dir), (err: unknown) => {
			assert.ok(err instanceof SlackError);
			assert.equal(err.code, "credential_command_failed");
			assert.match(err.message, /timed out after 1ms/);
			return true;
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("credential command terminated by SIGTERM is a failure, not a timeout", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-command-"));
	try {
		const cfg = {
			...DEFAULT_SLACK_CONFIG,
			userTokenCommand: [process.execPath, "-e", 'process.kill(process.pid, "SIGTERM")'],
		};
		await assert.rejects(resolveCredential("user", cfg, {}, dir), (err: unknown) => {
			assert.ok(err instanceof SlackError);
			assert.equal(err.code, "credential_command_failed");
			assert.doesNotMatch(err.message, /timed out/);
			return true;
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("bot credential resolution ignores userTokenCommand and keeps the env workflow", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-command-"));
	try {
		const marker = join(dir, "called");
		const cfg = {
			...DEFAULT_SLACK_CONFIG,
			userTokenCommand: [process.execPath, "-e", 'require("node:fs").writeFileSync(process.argv[1], "yes")', marker],
		};
		assert.equal(await resolveCredential("bot", cfg, { SLACK_BOT_TOKEN: "xoxb-env" }, dir), "xoxb-env");
		assert.equal(existsSync(marker), false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- 18: registration gate (conditional tool registration from session_start) ---

import type { ExtensionAPI, ExtensionContext, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { existsSync } from "node:fs";
import slackExtension, {
	formatToolError,
	channelLine,
	renderToolResult,
} from "../extensions/slack.ts";

const EXPECTED_TOOL_NAMES = [
	"slack_search",
	"slack_thread",
	"slack_download",
	"slack_post",
	"slack_update",
	"slack_delete",
	"slack_pin",
	"slack_upload",
	"slack_cache_refresh",
];

function makeMockApi(): { api: ExtensionAPI; defs: ToolDefinition[]; handlers: Record<string, (event: unknown, ctx: ExtensionContext) => unknown> } {
	const defs: ToolDefinition[] = [];
	const handlers: Record<string, (event: unknown, ctx: ExtensionContext) => unknown> = {};
	const api = {
		registerTool: (d: ToolDefinition) => defs.push(d),
		on: (ev: string, fn: (event: unknown, ctx: ExtensionContext) => unknown) => {
			handlers[ev] = fn;
		},
	} as unknown as ExtensionAPI;
	return { api, defs, handlers };
}

function makeFakeCtx(cwd: string, notify: (m: string, type?: string) => void = () => {}): ExtensionContext {
	return { cwd, hasUI: true, ui: { notify } } as unknown as ExtensionContext;
}

// Async sibling of withSettings: session_start handlers are declared async, so callers must
// await the fixture body before withSettings's own cleanup (env restore + temp-dir removal) runs.
// HOME/XDG_CONFIG_HOME/APPDATA are redirected too: the extension passes process.env into the token
// ladder, and a developer's real ~/.config/pi-quiver/.env must never satisfy a test.
const USER_CONFIG_ENV_VARS = ["HOME", "XDG_CONFIG_HOME", "APPDATA"] as const;

async function withSettingsAsync(
	global: Record<string, unknown>,
	project: Record<string, unknown>,
	fn: (cwd: string) => Promise<void>,
	projectDir: string = mkdtempSync(join(tmpdir(), "quiver-slack-project-")),
): Promise<void> {
	const agentDir = mkdtempSync(join(tmpdir(), "quiver-slack-agent-"));
	const previous = process.env.PI_CODING_AGENT_DIR;
	const previousUserEnv = USER_CONFIG_ENV_VARS.map((name) => [name, process.env[name]] as const);
	try {
		process.env.PI_CODING_AGENT_DIR = agentDir;
		for (const name of USER_CONFIG_ENV_VARS) process.env[name] = join(agentDir, "home");
		writeFileSync(join(agentDir, "settings.json"), JSON.stringify(global));
		mkdirSync(join(projectDir, ".pi"), { recursive: true });
		writeFileSync(join(projectDir, ".pi", "settings.json"), JSON.stringify(project));
		await fn(projectDir);
	} finally {
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
		for (const [name, value] of previousUserEnv) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		rmSync(agentDir, { recursive: true, force: true });
		rmSync(projectDir, { recursive: true, force: true });
	}
}

test("registration gate: no settings anywhere -> zero registerTool calls", async () => {
	await withSettingsAsync({}, {}, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		assert.equal(defs.length, 0);
	});
});

test("registration gate: quiver.slack object without enabled -> zero registerTool calls", async () => {
	await withSettingsAsync({}, { quiver: { slack: { cachePath: "x" } } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		assert.equal(defs.length, 0);
	});
});

test("registration gate: quiver.slack.enabled = false -> zero registerTool calls", async () => {
	await withSettingsAsync({}, { quiver: { slack: { enabled: false } } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		assert.equal(defs.length, 0);
	});
});

test("registration gate: quiver.slack.enabled = true -> exactly 9 tools, self-sufficient", async () => {
	await withSettingsAsync({}, { quiver: { slack: { enabled: true } } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		assert.equal(defs.length, 9);
		assert.deepEqual(
			defs.map((d) => d.name),
			EXPECTED_TOOL_NAMES,
		);
		for (const d of defs) {
			assert.ok(d.promptSnippet && d.promptSnippet.length > 0, `${d.name} missing promptSnippet`);
			assert.ok(d.description && d.description.length > 0, `${d.name} missing description`);
		}
	});
});

test("Slack posting tools share conditional formatting guidance without policyPath", async () => {
	await withSettingsAsync({}, { quiver: { slack: { enabled: true } } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		const post = defs.find((d) => d.name === "slack_post")!;
		const update = defs.find((d) => d.name === "slack_update")!;
		assert.ok(post.promptGuidelines?.length);
		assert.deepEqual(post.promptGuidelines, update.promptGuidelines);
		const deliveryRule = post.promptGuidelines.find((rule) => rule.includes("MAX_TEXT_LENGTH"));
		assert.ok(deliveryRule);
		assert.match(deliveryRule, /never use threshold-based or msg_too_long upload fallback/);
		assert.equal(post.promptGuidelines.filter((rule) => /recover|recovery|artifact|pending/.test(rule)).length, 0);
		assert.match(post.description, /Recovery: re-invoke with `thread_ts` set/);
		assert.match(post.description, /the returned error supplies recovery-artifact details/);
		for (const tool of [post, update]) {
			const guidelines = tool.promptGuidelines!;
			const rules = guidelines.slice(0, -1);
			assert.equal(rules.length, 7);
			for (const rule of rules) {
				assert.match(rule, /^For slack_post and slack_update, /);
				assert.ok(!tool.description.includes(rule));
			}
			const guidance = guidelines.join("\n");
			assert.doesNotMatch(tool.description, /For slack_post and slack_update, |Native list example:/);
			for (const fragment of [
				"calling skill", "Keep otherwise plain content plain", 'style: "bullet"', 'style: "ordered"',
				"rich_text_section", "rich_text_quote", "attribution", "bold", "italic", "strike", "code",
				"rich_text_preformatted", "link elements", "*bold*", "_italic_", "~strike~", "<url|label>",
				"backticks", "quoted lines", "code alone", "echo \\@alice", "echo @alice",
				"text and thread_body", "@name in blocks", "item boundaries", "commentary",
				"thread_body ?? text", "without thread_ts", "MAX_TEXT_LENGTH", "msg_too_long",
			]) assert.ok(guidance.includes(fragment), `${tool.name} missing ${fragment}`);
			assert.equal(guidance.split("Native list example:").length, 2);
			assert.doesNotMatch(tool.description, /when useful|when appropriate|thread_blocks/);
			assert.doesNotMatch(guidance, /when useful|when appropriate|thread_blocks/);
		}
		assert.equal(handlers.before_agent_start, undefined);
	});
});

test("registration gate: boolean shorthand quiver.slack = true -> 9 tools", async () => {
	await withSettingsAsync({}, { quiver: { slack: true } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		assert.equal(defs.length, 9);
	});
});

test("registration gate: disabled session performs no fs side effects", async () => {
	const canaryDir = mkdtempSync(join(tmpdir(), "quiver-slack-canary-"));
	rmSync(canaryDir, { recursive: true, force: true });
	try {
		await withSettingsAsync({}, { quiver: { slack: { enabled: false, cachePath: join(canaryDir, "cache.json") } } }, async (cwd) => {
			const { api, defs, handlers } = makeMockApi();
			slackExtension(api);
			await handlers.session_start({}, makeFakeCtx(cwd));
			assert.equal(defs.length, 0);
			assert.equal(existsSync(canaryDir), false, "disabled session must not touch the cache directory");
		});
	} finally {
		rmSync(canaryDir, { recursive: true, force: true });
	}
});

test("registration gate: second session_start with enabled config still yields exactly 9 registrations (guard)", async () => {
	await withSettingsAsync({}, { quiver: { slack: { enabled: true } } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		await handlers.session_start({}, makeFakeCtx(cwd));
		assert.equal(defs.length, 9);
	});
});

// --- 19: adapter helper units (formatToolError, channelLine, renderMutationResult) ---

test("formatToolError: SlackError with data renders 'code: message' plus JSON data", () => {
	const err = new SlackError("already_pinned", "message is already pinned", { channel: "C123" });
	const formatted = formatToolError(err);
	assert.ok(formatted instanceof Error);
	assert.equal(formatted.message, 'already_pinned: message is already pinned\n{"channel":"C123"}');
});

test("formatToolError: SlackError without data omits the JSON suffix", () => {
	const err = new SlackError("missing_token", "SLACK_BOT_TOKEN not found");
	const formatted = formatToolError(err);
	assert.equal(formatted.message, "missing_token: SLACK_BOT_TOKEN not found");
});

test("formatToolError: plain Error passes through unchanged", () => {
	const original = new Error("boom");
	assert.equal(formatToolError(original), original);
});

test("formatToolError: non-Error throwable falls back to String(err)", () => {
	const formatted = formatToolError("just a string");
	assert.ok(formatted instanceof Error);
	assert.equal(formatted.message, "just a string");
});

test("formatToolError: missing_scope names the acting identity when provided", () => {
	const err = new SlackError("missing_scope", 'the token passed to this call does not have the "chat:write" scope.');
	const formatted = formatToolError(err, "bot");
	assert.equal(
		formatted.message,
		'missing_scope: the token passed to this call does not have the "chat:write" scope. (identity: bot)',
	);
});

test("formatToolError: missing_scope without an identity omits the suffix", () => {
	const err = new SlackError("missing_scope", 'the token passed to this call does not have the "chat:write" scope.');
	const formatted = formatToolError(err);
	assert.equal(formatted.message, 'missing_scope: the token passed to this call does not have the "chat:write" scope.');
});

test("formatToolError: mapped channel_not_found names script recovery and whitelists raw data", async () => {
	await withFakeFetch({ "conversations.info": () => ({
		ok: false,
		error: "channel_not_found",
		channel: "C123",
		response_metadata: { warnings: ["internal_detail"] },
	}) }, async () => {
		await assert.rejects(makeApiCall()("conversations.info", "synthetic-token", { channel: "C123" }), (err: unknown) => {
			assert.ok(err instanceof SlackError);
			assert.equal(err.message, "channel_not_found");
			const formatted = formatToolError(err);
			assert.equal(formatted.message, 'channel_not_found: channel_not_found; check the name, or run `tools.slack_cache_refresh({})` from a codemode script to refresh the name cache\n{"channel":"C123"}');
			return true;
		});
	});
});

test("formatToolError: recovery fields (ts, channel, permalink, detailPath, thread_ts) all pass the whitelist", () => {
	const err = new SlackError("detail_failed", "boom", {
		ts: "1.1",
		channel: "C1",
		permalink: "https://x.slack.com/archives/C1/p1",
		detailPath: "/tmp/pi-slack/detail.md",
		thread_ts: "1.1",
	});
	const formatted = formatToolError(err);
	assert.equal(
		formatted.message,
		'detail_failed: boom\n{"ts":"1.1","channel":"C1","permalink":"https://x.slack.com/archives/C1/p1","detailPath":"/tmp/pi-slack/detail.md","thread_ts":"1.1"}',
	);
});

test("channelLine: renders channel/ts/permalink/warning/fileId when all present", () => {
	const line = channelLine({
		channel: "C123",
		ts: "1700000000.000100",
		permalink: "https://example.slack.com/archives/C123/p1700000000000100",
		warning: "rate limited",
		fileId: "F123",
	} as never);
	assert.match(line, /channel C123/);
	assert.match(line, /ts 1700000000\.000100/);
	assert.match(line, /https:\/\/example\.slack\.com\/archives\/C123\/p1700000000000100/);
	assert.match(line, /file F123/);
	assert.match(line, /warning: rate limited/);
});

test("channelLine: omits optional fields that are absent", () => {
	const line = channelLine({ channel: "C123" } as never);
	assert.equal(line, "channel C123");
});

function fakeTheme(): import("@earendil-works/pi-coding-agent").Theme {
	return {
		fg: (_role: string, text: string) => text,
		bold: (text: string) => text,
	} as unknown as import("@earendil-works/pi-coding-agent").Theme;
}

// Text is constructed with paddingX=0, paddingY=0 by renderMutationResult; rendering at a wide
// width and trimming each wrapped line recovers the plain text content for assertions.
function renderedLines(text: import("@earendil-works/pi-tui").Text): string[] {
	return text.render(200).map((line) => line.trimEnd());
}

test("renderToolResult: partial call renders a working indicator", () => {
	const text = renderToolResult({ content: [{ type: "text", text: "channel C123" }] }, { expanded: false, isPartial: true }, fakeTheme(), { isError: false });
	assert.deepEqual(renderedLines(text), ["Working..."]);
});

test("renderToolResult: error result renders the first line of the error text", () => {
	const text = renderToolResult(
		{ content: [{ type: "text", text: "missing_token: SLACK_BOT_TOKEN not found\nmore detail" }] },
		{ expanded: false, isPartial: false },
		fakeTheme(),
		{ isError: true },
	);
	assert.deepEqual(renderedLines(text), ["missing_token: SLACK_BOT_TOKEN not found"]);
});

test("renderToolResult: collapsed success shows only the first line; expanded shows all lines", () => {
	const result = { content: [{ type: "text" as const, text: "channel C123 | ts 1.1\nfile F123" }] };
	const collapsed = renderToolResult(result, { expanded: false, isPartial: false }, fakeTheme(), { isError: false });
	assert.deepEqual(renderedLines(collapsed), ["channel C123 | ts 1.1"]);
	const expanded = renderToolResult(result, { expanded: true, isPartial: false }, fakeTheme(), { isError: false });
	assert.deepEqual(renderedLines(expanded), ["channel C123 | ts 1.1", "file F123"]);
});

// --- 20: pickCacheRefreshIdentity (slack_cache_refresh's user-else-bot pick) ---

test("pickCacheRefreshIdentity: configured user credential command -> user without executing it", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-pick-"));
	try {
		const cfg = { ...DEFAULT_SLACK_CONFIG, userTokenCommand: ["does-not-exist"] };
		assert.equal(pickCacheRefreshIdentity(cfg, {}, dir), "user");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("pickCacheRefreshIdentity: user token present -> user", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-pick-"));
	try {
		const identity = pickCacheRefreshIdentity(DEFAULT_SLACK_CONFIG, { SLACK_USER_TOKEN: "xoxp-x" }, dir);
		assert.equal(identity, "user");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("pickCacheRefreshIdentity: only bot token present -> falls back to bot", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-pick-"));
	try {
		const identity = pickCacheRefreshIdentity(DEFAULT_SLACK_CONFIG, { SLACK_BOT_TOKEN: "xoxb-x" }, dir);
		assert.equal(identity, "bot");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("pickCacheRefreshIdentity: neither token present -> bot pick surfaces at resolveToken time (missing_token), not here", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-pick-"));
	try {
		const identity = pickCacheRefreshIdentity(DEFAULT_SLACK_CONFIG, {}, dir);
		assert.equal(identity, "bot");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- 21: searchResultText / threadResultText (G4: total/page + complete/next_cursor metadata) ---

test("searchResultText: appends total/page/pageCount metadata", () => {
	const text = searchResultText({ output: "line1", spilled: false, total: 42, page: 2, pageCount: 5 });
	assert.equal(text, "line1\n\ntotal: 42 | page: 2 of 5");
});

test("threadResultText: complete true omits next_cursor", () => {
	const text = threadResultText({ output: "line1", spilled: false, complete: true, messageCount: 1 });
	assert.equal(text, "line1\n\ncomplete: true");
});

test("threadResultText: incomplete appends next_cursor and caveat when present", () => {
	const text = threadResultText({
		output: "line1",
		spilled: false,
		complete: false,
		nextCursor: "CUR1",
		caveat: "rate limited caveat",
		messageCount: 1,
	});
	assert.equal(text, "line1\n\ncomplete: false\nnext_cursor: CUR1\nrate limited caveat");
});

test("threadResultText: raw mode returns output alone, omitting the status trailer", () => {
	const text = threadResultText(
		{ output: "[{\"ts\":\"1.1\"}]", spilled: false, complete: false, nextCursor: "CUR1", caveat: "c", messageCount: 1 },
		true,
	);
	assert.equal(text, "[{\"ts\":\"1.1\"}]");
});

// --- 22: G9 markdown_text rejection (registration-level, no tokens needed - guard fires first) ---

test("slack_post: markdown_text field is rejected before any token resolution", async () => {
	await withSettingsAsync({}, { quiver: { slack: { enabled: true } } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		const def = defs.find((d) => d.name === "slack_post")!;
		await assert.rejects(
			() =>
				def.execute(
					"tc1",
					{ as: "user", channel: "#general", markdown_text: "nope" } as never,
					new AbortController().signal,
					() => {},
					undefined as never,
				),
			(err: unknown) => err instanceof Error && /markdown_text is not supported/.test(err.message),
		);
	});
});

test("slack_update: markdown_text field is rejected before any token resolution", async () => {
	await withSettingsAsync({}, { quiver: { slack: { enabled: true } } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		const def = defs.find((d) => d.name === "slack_update")!;
		await assert.rejects(
			() =>
				def.execute(
					"tc1",
					{ as: "user", channel: "#general", ts: "1.1", markdown_text: "nope" } as never,
					new AbortController().signal,
					() => {},
					undefined as never,
				),
			(err: unknown) => err instanceof Error && /markdown_text is not supported/.test(err.message),
		);
	});
});

// --- (c) end-to-end execute through the mock ExtensionAPI ---
// extensions/slack.ts calls defaultApiCall (a real network fetch) directly inside resolveCall,
// with no deps-injection seam threaded through registration - so the tests below stub the one
// thing defaultApiCall is built on: the global fetch. Each handler is keyed by Slack method name
// (the /api/<method> path segment); an unscripted method throws loudly instead of hitting the
// network.

test("slack_thread structured results preserve raw objects, pagination and independent spill gates", async (t) => {
	t.mock.method(Date, "now", () => 1800000000000);
	const small = { ts: "1.1", text: "fallback", user: "U1", channel: { name: "general", future: true },
		blocks: [{ type: "section", text: { type: "mrkdwn", text: "body" } }], evolving: { nested: [1, true] } };
	const scenarios = [
		{ name: "inline", messages: [small], textSpilled: false, spilled: false },
		{ name: "empty", messages: [], textSpilled: false, spilled: false },
		{ name: "structured only", messages: [{ ...small, evolving: "x".repeat(33000) }], textSpilled: false, spilled: true },
		{ name: "text only", messages: Array.from({ length: 1001 }, () => ({ ts: "", text: "" })), textSpilled: true, spilled: false },
		{ name: "both", messages: [{ ts: "1.1", text: "x".repeat(33000) }], textSpilled: true, spilled: true },
		{ name: "page cap", messages: [small], textSpilled: false, spilled: false, cap: true },
		{ name: "throttle", messages: [small], textSpilled: false, spilled: false, throttle: true },
		{ name: "spilled throttle", messages: [{ ...small, evolving: "x".repeat(33000) }], textSpilled: false, spilled: true, throttle: true },
	];
	await withEnvToken("SLACK_USER_TOKEN", "dummy-typed-thread", async () => {
		await withSettingsAsync({}, { quiver: { slack: { enabled: true } } }, async (cwd) => {
			const { api, defs, handlers } = makeMockApi();
			slackExtension(api);
			await handlers.session_start({}, makeFakeCtx(cwd));
			const tool = defs.find((d) => d.name === "slack_thread")!;
			const schema = tool.outputSchema as TSchema | undefined;
			assert.ok(schema, "thread must declare outputSchema");
			for (const scenario of scenarios) {
				let compact: unknown;
				let compactFile: string | undefined;
				for (const raw of [false, true]) {
					let calls = 0;
					await withFakeFetch({
						"auth.test": () => ({ ok: true, team_id: "T-typed" }),
						"conversations.replies": (params) => {
							calls++;
							if (calls > 1) assert.equal(params.cursor, "NEXT");
							if (scenario.throttle && calls > 1) return new Response("", { status: 429, headers: { "retry-after": "60" } });
							return { ok: true, messages: scenario.messages, has_more: !!(scenario.cap || scenario.throttle),
								response_metadata: { next_cursor: "NEXT" } };
						},
					}, async () => {
						const result = await tool.execute("typed", { channel: "C12345678", ts: "1.1", raw }, undefined, () => {}, undefined as never);
						assert.equal(result.content[0].type, "text");
						if (result.content[0].type !== "text") throw new Error("expected text content");
						const details = result.details as ThreadResult;
						const data = result.structuredContent as Record<string, any>;
						assert.ok(Value.Check(schema, data), scenario.name);
						const messages = scenario.cap ? Array.from({ length: 50 }, () => scenario.messages).flat() : scenario.messages;
						assert.equal(data.message_count, messages.length);
						assert.equal(data.complete, !(scenario.cap || scenario.throttle));
						assert.equal(Object.hasOwn(data, "next_cursor"), !!(scenario.cap || scenario.throttle));
						if (scenario.cap || scenario.throttle) assert.equal(data.next_cursor, "NEXT");
						assert.equal(Object.hasOwn(data, "caveat"), !!scenario.throttle);
						if (scenario.throttle) assert.match(data.caveat, /rate limited/);
						assert.deepEqual(details.messages, messages);
						let payload = data;
						if (scenario.spilled) {
							assert.equal(Object.hasOwn(data, "messages"), false);
							assert.match(data.file, /pi-slack[/\\].*-thread\.json$/);
							payload = { ...data, file: JSON.parse(readFileSync(data.file, "utf8")) };
							assert.deepEqual(payload.file, messages);
							if (process.platform !== "win32") assert.equal(fs.statSync(data.file).mode & 0o077, 0);
							if (raw) assert.notEqual(data.file, compactFile);
							assert.notEqual(data.file, details.path);
						} else {
							assert.deepEqual(data.messages, messages);
							assert.equal(Object.hasOwn(data, "file"), false);
						}
						if (!raw) assert.equal(details.spilled, scenario.textSpilled, scenario.name);
						if (details.spilled) {
							assert.ok(details.path);
							assert.match(details.path, /\.md$/);
						}
						if (raw) {
							assert.deepEqual(payload, compact, scenario.name);
							const text = details.path ? readFileSync(details.path, "utf8") : result.content[0].text;
							assert.equal(text, JSON.stringify(messages, null, 2));
						} else {
							compact = payload;
							compactFile = data.file;
							if (scenario.name === "inline") assert.equal(result.content[0].text, "U1 | 1.1 | body\n\ncomplete: true");
						}
					});
				}
			}
			for (const message of [{ ts: "1" }, { text: "missing ts" }]) {
				assert.equal(Value.Check(schema, { messages: [message], complete: true, message_count: 1 }), false);
			}
			await withFakeFetch({ "auth.test": () => ({ ok: true, team_id: "T-typed" }),
				"conversations.replies": () => ({ ok: false, error: "channel_not_found" }) }, async () => {
				await assert.rejects(tool.execute("error", { channel: "C12345678", ts: "1.1" }, undefined, () => {}, undefined as never), {
					message: "channel_not_found: channel_not_found; check the name, or run `tools.slack_cache_refresh({})` from a codemode script to refresh the name cache",
				});
			});
		});
	});
});

test("slack_search structured results preserve matches, paging and independent spill gates", async () => {
	const small = { ts: "1.1", text: "hello", user: "U1", channel: { name: "general", future: true },
		permalink: "https://example.test/p/11", blocks: [{ type: "divider" }], evolving: { nested: [1, true] } };
	const scenarios = [
		{ name: "inline", matches: [small], textSpilled: false, spilled: false },
		{ name: "empty", matches: [], textSpilled: false, spilled: false },
		{ name: "structured only", matches: [{ ...small, evolving: "x".repeat(33000) }], textSpilled: false, spilled: true },
		{ name: "text only", matches: Array.from({ length: 1001 }, () => ({ ts: "", text: "" })), textSpilled: true, spilled: false },
		{ name: "both", matches: [{ ...small, text: "x".repeat(33000) }], textSpilled: true, spilled: true },
	];
	await withEnvToken("SLACK_USER_TOKEN", "dummy-typed-search", async () => {
		await withSettingsAsync({}, { quiver: { slack: { enabled: true } } }, async (cwd) => {
			const { api, defs, handlers } = makeMockApi();
			slackExtension(api);
			await handlers.session_start({}, makeFakeCtx(cwd));
			const tool = defs.find((d) => d.name === "slack_search")!;
			const schema = tool.outputSchema as TSchema | undefined;
			assert.ok(schema, "search must declare outputSchema");
			for (const scenario of scenarios) {
				let calls = 0;
				const total = scenario.matches.length === 0 ? 0 : 2042;
				await withFakeFetch({
					"auth.test": () => ({ ok: true, team_id: "T-typed-search" }),
					"search.messages": (params) => {
						calls++;
						assert.deepEqual(params, { query: "hello in:#general", count: "100", page: "2" });
						return { ok: true, messages: { matches: scenario.matches, paging: { total, page: 2, pages: 21 } } };
					},
				}, async () => {
					const result = await tool.execute("typed", { query: "hello in:#general", count: 100, page: 2 }, undefined, () => {}, undefined as never);
					const details = result.details as SearchResult;
					const data = result.structuredContent as Record<string, any>;
					assert.ok(Value.Check(schema, data), scenario.name);
					assert.deepEqual([data.total, data.page, data.page_count], [total, 2, 21]);
					assert.deepEqual(details.matches, scenario.matches);
					assert.equal(Object.hasOwn(data, "messages"), false);
					if (scenario.spilled) {
						assert.equal(Object.hasOwn(data, "matches"), false);
						assert.match(data.file, /pi-slack[/\\].*-search\.json$/);
						assert.deepEqual(JSON.parse(readFileSync(data.file, "utf8")), scenario.matches);
						assert.notEqual(data.file, details.path);
					} else {
						assert.deepEqual(data.matches, scenario.matches);
						assert.equal(Object.hasOwn(data, "file"), false);
					}
					assert.equal(details.spilled, scenario.textSpilled, scenario.name);
					const rendered = scenario.matches.map((m) =>
						`${"user" in m ? m.user : "unknown"} | #${"channel" in m ? m.channel.name : "unknown"} | ${m.ts} | ${"permalink" in m ? m.permalink : ""} | ${m.text}`).join("\n");
					assert.equal(result.content[0].type, "text");
					if (result.content[0].type !== "text") throw new Error("expected text content");
					if (scenario.textSpilled) {
						assert.ok(details.path);
						assert.match(details.path, /\.md$/);
						assert.equal(readFileSync(details.path, "utf8"), rendered);
						assert.match(result.content[0].text, /\[truncated - full output written to /);
					} else {
						assert.equal(result.content[0].text, `${rendered}\n\ntotal: ${total} | page: 2 of 21`);
					}
				});
				assert.equal(calls, 1, "search fetches exactly one page");
			}
			if (process.platform !== "win32") {
				await withEnvToken("TMPDIR", cwd, async () => {
					const dir = join(cwd, "pi-slack");
					mkdirSync(dir);
					chmodSync(dir, 0o777);
					await withFakeFetch({ "auth.test": () => ({ ok: true, team_id: "T-typed-search" }),
						"search.messages": () => ({ ok: true, messages: { matches: [{ ...small, evolving: "x".repeat(33000) }] } }) }, async () => {
						await assert.rejects(tool.execute("unsafe", { query: "hello" }, undefined, () => {}, undefined as never), /Unsafe Slack spill directory/);
						assert.deepEqual(fs.readdirSync(dir), []);
					});
				});
			}
			for (const match of [{ ts: "1" }, { text: "missing ts" }]) {
				assert.equal(Value.Check(schema, { matches: [match], total: 1, page: 1, page_count: 1 }), false);
			}
			await withFakeFetch({ "auth.test": () => ({ ok: true, team_id: "T-typed-search" }),
				"search.messages": () => ({ ok: false, error: "invalid_auth" }) }, async () => {
				await assert.rejects(tool.execute("error", { query: "hello" }, undefined, () => {}, undefined as never), /invalid_auth/);
			});
		});
	});
});

test("slack_download: permalink to thread read to saved contents", async (t) => {
	const id = "F0ABC123";
	const permalink = "https://example.slack.com/archives/C12345678/p1712345678000100";
	const url = "https://files.slack.com/files-pri/T1-F0ABC123/download/query.sql";
	const bytes = Buffer.from("select 42;\r\n");
	const file = { id, name: "query\u2028.sql", size: bytes.length, url_private_download: url, mimetype: "text/plain;\r\ncharset=utf-8" };
	const relativeDir = process.platform === "win32" ? "down\u2029loads" : "down\nloads";
	const displayedDir = process.platform === "win32" ? "down\\u2029loads" : "down\\u000aloads";
	const calls = t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
		assert.equal(new Headers(init.headers).get("authorization"), "Bearer fixture-download");
		switch (input) {
			case "https://slack.com/api/auth.test": return Response.json({ ok: true, team_id: "T1" });
			case "https://slack.com/api/conversations.replies": {
				const params = new URLSearchParams(String(init.body));
				assert.equal(params.get("channel"), "C12345678");
				assert.equal(params.get("ts"), "1712345678.000100");
				return Response.json({ ok: true, messages: [{ text: "try this", ts: params.get("ts"), files: [file] }] });
			}
			case "https://slack.com/api/files.info":
				assert.equal(new URLSearchParams(String(init.body)).get("file"), id);
				return Response.json({ ok: true, file });
			case url:
				assert.equal(init.method, "GET");
				assert.equal(init.redirect, "manual");
				return new Response(bytes);
			default: throw new Error("unexpected fetch");
		}
	});
	const config = { enabled: true, userTokenEnv: "DOWNLOAD_USER_FIXTURE", botTokenEnv: "ABSENT_BOT_FIXTURE" };
	await withSettingsAsync({}, { quiver: { slack: config } }, async (cwd) => {
		const { api, defs, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		const download = defs.find((d) => d.name === "slack_download");
		assert.ok(download, "the download tool must be registered");
		const ctx: ExtensionToolContext = {
			...makeFakeCtx(cwd),
			tools: [],
			executeTool: async () => { throw new Error("unexpected nested tool call"); },
		};
		const run = (tool: ToolDefinition, params: Record<string, unknown>) => tool.execute("test", params, undefined, () => {}, ctx);
		await assert.rejects(run(download, { file: permalink }), /invalid_file_ref: .*slack_thread/);
		assert.equal(calls.mock.callCount(), 0);
		await withEnvToken(config.userTokenEnv, "fixture-download", async () => {
			const thread = await run(defs.find((d) => d.name === "slack_thread")!, { permalink });
			assert.equal(thread.content[0].type, "text");
			const listed = /files: query \.sql \((F[A-Z0-9]+)\)/.exec(thread.content[0].text);
			assert.ok(listed);
			for (const params of [{ file: listed[1] }, { file: `https://slack-files.com/T1-${id}-secret`, dir: relativeDir }]) {
				const result = await run(download, params);
				const data = result.structuredContent as { path: string };
				assert.ok(Value.Check(download.outputSchema as TSchema, data));
				if (params.dir) assert.equal(data.path, join(cwd, params.dir, file.name));
				else {
					assert.equal(dirname(dirname(data.path)), join(tmpdir(), "pi-slack"));
					assert.match(basename(dirname(data.path)), /^download-/);
					t.after(() => rmSync(dirname(data.path), { recursive: true, force: true }));
				}
				assert.deepEqual(readFileSync(data.path), bytes);
				assert.deepEqual(data, { path: data.path, file_id: id, name: file.name, size: bytes.length, mimetype: file.mimetype });
				const displayedPath = join(params.dir ? join(cwd, displayedDir) : dirname(data.path), "query\\u2028.sql");
				assert.deepEqual(result.content, [{ type: "text", text: `Saved query .sql (${id}, text/plain;\\u000d\\u000acharset=utf-8, ${bytes.length}B) to ${displayedPath}` }]);
			}
		});
	});
});

type FetchHandlers = Record<string, (params: Record<string, unknown>) => Record<string, unknown> | Response>;

async function withFakeFetch(handlers: FetchHandlers, fn: () => Promise<void>): Promise<void> {
	const original = globalThis.fetch;
	globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
		const method = new URL(String(url)).pathname.replace(/^\/api\//, "");
		const handler = handlers[method];
		if (!handler) throw new Error(`unscripted Slack API call in test: ${method}`);
		let params: Record<string, unknown> = {};
		const body = init?.body;
		if (typeof body === "string") {
			try {
				params = JSON.parse(body);
			} catch {
				params = Object.fromEntries(new URLSearchParams(body));
			}
		}
		const result = handler(params);
		return result instanceof Response ? result : new Response(JSON.stringify(result), { status: 200, headers: { "content-type": "application/json" } });
	}) as typeof fetch;
	try {
		await fn();
	} finally {
		globalThis.fetch = original;
	}
}

test("slack_search and slack_thread use valid names from the authenticated workspace; raw permalinks skip the cache", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-names-"));
	const cacheFile = join(dir, "cache.json");
	const text = "<@U01ALICE> and <!subteam^S01OPS|@ops-oncall> ping <@U09GHOST>";
	const message = { user: "U02BOB", ts: "1.1", text };
	try {
		await withEnvToken("SLACK_USER_TOKEN", "xoxp-e2e-names", async () => {
			await withSettingsAsync({}, { quiver: { slack: { enabled: true, cachePath: cacheFile } } }, async (cwd) => {
				await withFakeFetch({
					"auth.test": () => ({ ok: true, team_id: "T2" }),
					"search.messages": () => ({
						ok: true,
						messages: { matches: [{ ...message, username: "bob", channel: { name: "general" }, permalink: "p" }], paging: { total: 1, page: 1, pages: 1 } },
					}),
					"conversations.replies": () => ({ ok: true, messages: [message], has_more: false, response_metadata: { next_cursor: "" } }),
				}, async () => {
					const { api, defs, handlers } = makeMockApi();
					slackExtension(api);
					await handlers.session_start({}, makeFakeCtx(cwd));
					const run = async (name: string, params: Record<string, unknown>) => {
						const result = await defs.find((d) => d.name === name)!.execute("tc1", params as never, undefined, () => {}, undefined as never);
						return result.content[0].type === "text" ? result.content[0].text : "";
					};
					for (const [cacheTeam, alice] of [["T1", "<@U01ALICE>"], ["T2", "@Alice"]]) {
						writeMentionCache(cacheFile, cacheTeam, { broken: null });
						const rendered = `${alice} and @ops-oncall ping <@U09GHOST>`;
						assert.equal(await run("slack_search", { query: "ping" }), `bob | #general | 1.1 | p | ${rendered}\n\ntotal: 1 | page: 1 of 1`);
						assert.equal(await run("slack_thread", { channel: "C12345678", ts: "1.1" }), `U02BOB | 1.1 | ${rendered}\n\ncomplete: true`);
					}
					const reads = t.mock.method(fs, "readFileSync");
					syncBuiltinESMExports();
					const permalink = "https://example.slack.com/archives/C12345678/p1100000";
					assert.equal(await run("slack_thread", { permalink, raw: true }), JSON.stringify([message], null, 2));
					assert.ok(!reads.mock.calls.some((call) => call.arguments[0] === cacheFile), "raw permalink must not read the cache");
				});
			});
		});
	} finally {
		t.mock.restoreAll();
		syncBuiltinESMExports();
		rmSync(dir, { recursive: true, force: true });
	}
});

test("bot tool calls do not execute userTokenCommand for the team cross-check", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-bot-command-"));
	const marker = join(dir, "called");
	const cacheFile = join(dir, "cache.json");
	writeMentionCache(cacheFile);
	const command = [
		process.execPath,
		"-e",
		'require("node:fs").writeFileSync(process.argv[1], "yes"); process.stdout.write("dummy-user")',
		marker,
	];
	try {
		await withEnvToken("SLACK_BOT_TOKEN", "dummy-bot", async () => {
			await withSettingsAsync(
				{},
				{ quiver: { slack: { enabled: true, cachePath: cacheFile, userTokenCommand: command } } },
				async (cwd) => {
					await withFakeFetch(
						{
							"auth.test": () => ({ ok: true, team_id: "T1" }),
							"chat.postMessage": () => ({ ok: true, ts: "1111.1" }),
							"chat.getPermalink": () => ({ ok: true, permalink: "https://x.slack.com/archives/C123/p11111" }),
						},
						async () => {
							const { api, defs, handlers } = makeMockApi();
							slackExtension(api);
							await handlers.session_start({}, makeFakeCtx(cwd));
							const post = defs.find((definition) => definition.name === "slack_post")!;
							await post.execute(
								"tc1",
								{ as: "bot", channel: "C12345678", text: "hello" },
								new AbortController().signal,
								() => {},
								undefined as never,
							);
						},
					);
				},
			);
		});
		assert.equal(existsSync(marker), false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("native tool calls re-run userTokenCommand so an active session sees token replacement", async () => {
	const credentialDir = mkdtempSync(join(tmpdir(), "quiver-slack-native-command-"));
	const tokenFile = join(credentialDir, "token");
	const helper = join(credentialDir, "helper.mjs");
	writeFileSync(helper, 'import { readFileSync } from "node:fs"; process.stdout.write(readFileSync(process.argv[2], "utf8"));');
	writeFileSync(tokenFile, "dummy-one\n");
	const authorizations: string[] = [];
	const originalFetch = globalThis.fetch;
	const previousToken = process.env.SLACK_USER_TOKEN;
	process.env.SLACK_USER_TOKEN = "dummy-stale-env";
	globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
		authorizations.push(new Headers(init?.headers).get("authorization") ?? "");
		const method = new URL(String(url)).pathname.replace(/^\/api\//, "");
		if (method === "auth.test") return Response.json({ ok: true, team_id: "T1" });
		if (method === "search.messages") {
			return Response.json({ ok: true, messages: { matches: [], total: 0, paging: { page: 1, pages: 1 } } });
		}
		throw new Error(`unscripted Slack API call in test: ${method}`);
	}) as typeof fetch;
	try {
		await withSettingsAsync(
			{},
			{ quiver: { slack: { enabled: true, userTokenCommand: [process.execPath, helper, tokenFile] } } },
			async (cwd) => {
				const { api, defs, handlers } = makeMockApi();
				slackExtension(api);
				await handlers.session_start({}, makeFakeCtx(cwd));
				const search = defs.find((definition) => definition.name === "slack_search")!;
				await search.execute("tc1", { query: "first" }, new AbortController().signal, () => {}, undefined as never);
				writeFileSync(tokenFile, "dummy-two\n");
				await search.execute("tc2", { query: "second" }, new AbortController().signal, () => {}, undefined as never);
			},
		);
		assert.deepEqual(authorizations, ["Bearer dummy-one", "Bearer dummy-one", "Bearer dummy-two", "Bearer dummy-two"]);
		assert.doesNotMatch(authorizations.join(" "), /dummy-stale-env/);
	} finally {
		globalThis.fetch = originalFetch;
		if (previousToken === undefined) delete process.env.SLACK_USER_TOKEN;
		else process.env.SLACK_USER_TOKEN = previousToken;
		rmSync(credentialDir, { recursive: true, force: true });
	}
});

async function withEnvToken(envVar: string, value: string, fn: () => Promise<void>): Promise<void> {
	const previous = process.env[envVar];
	process.env[envVar] = value;
	try {
		await fn();
	} finally {
		if (previous === undefined) delete process.env[envVar];
		else process.env[envVar] = previous;
	}
}

function writeMentionCache(filePath: string, teamId = "T1", extraUsers: Record<string, unknown> = {}): void {
	writeFileSync(
		filePath,
		JSON.stringify({
			team_id: teamId,
			channels: { general: "C123" },
			users: { alice: { id: "U01ALICE", display_name: "Alice", real_name: "Alice A" }, ...extraUsers },
			refreshed_at: new Date().toISOString(),
			snapshot_at: new Date().toISOString(),
		}),
	);
}

const MENTION_FETCH_HANDLERS: FetchHandlers = {
	"auth.test": () => ({ ok: true, team_id: "T1" }),
	"chat.postMessage": () => ({ ok: true, ts: "1111.1" }),
	"chat.getPermalink": () => ({ ok: true, permalink: "https://x.slack.com/archives/C123/p11111" }),
};

async function runSlackPost(
	dir: string,
	params: Record<string, unknown>,
): Promise<{ content: { type: string; text: string }[]; details: Record<string, unknown> }> {
	const cacheFile = join(dir, "cache.json");
	writeMentionCache(cacheFile);
	let result!: { content: { type: string; text: string }[]; details: Record<string, unknown> };
	await withEnvToken("SLACK_BOT_TOKEN", "xoxb-e2e-mentions", async () => {
		await withSettingsAsync({}, { quiver: { slack: { enabled: true, cachePath: cacheFile } } }, async (cwd) => {
			await withFakeFetch(MENTION_FETCH_HANDLERS, async () => {
				const { api, defs, handlers } = makeMockApi();
				slackExtension(api);
				await handlers.session_start({}, makeFakeCtx(cwd));
				const def = defs.find((d) => d.name === "slack_post")!;
				result = (await def.execute(
					"tc1",
					{ as: "bot", channel: "#general", ...params } as never,
					new AbortController().signal,
					() => {},
					undefined as never,
				)) as never;
			});
		});
	});
	return result;
}

test("slack_post execute: announce mode scans both text and thread_body for mentions", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-announce-"));
	try {
		const result = await runSlackPost(dir, { text: "hi @alice", thread_body: "cc @bob for detail" });
		assert.match(result.content[0].text, /unresolved mentions: @bob/);
		assert.deepEqual(result.details.unresolvedMentions, [{ field: "thread_body", name: "@bob" }]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("slack_post execute: threaded reply via thread_body scans only thread_body, never the bare text param", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-reply-body-"));
	try {
		const result = await runSlackPost(dir, { thread_ts: "1111.1", text: "@carol note", thread_body: "loop in @bob please" });
		assert.match(result.content[0].text, /unresolved mentions: @bob/);
		assert.ok(!/@carol/.test(result.content[0].text));
		assert.deepEqual(result.details.unresolvedMentions, [{ field: "thread_body", name: "@bob" }]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("slack_post execute: threaded reply via bare text (no thread_body) scans text", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-reply-text-"));
	try {
		const result = await runSlackPost(dir, { thread_ts: "1111.1", text: "loop in @bob please" });
		assert.match(result.content[0].text, /unresolved mentions: @bob/);
		assert.deepEqual(result.details.unresolvedMentions, [{ field: "text", name: "@bob" }]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("slack_post execute: plain post scans text", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-plain-"));
	try {
		const result = await runSlackPost(dir, { text: "hi @bob" });
		assert.match(result.content[0].text, /unresolved mentions: @bob/);
		assert.deepEqual(result.details.unresolvedMentions, [{ field: "text", name: "@bob" }]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("slack_post execute: blocks-only plain post omits text from chat.postMessage params", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-blocks-plain-"));
	try {
		const cacheFile = join(dir, "cache.json");
		writeMentionCache(cacheFile);
		const captured: Record<string, unknown>[] = [];
		const handlers: FetchHandlers = {
			"auth.test": () => ({ ok: true, team_id: "T1" }),
			"chat.postMessage": (params) => {
				captured.push(params);
				return { ok: true, ts: "1111.1" };
			},
			"chat.getPermalink": () => ({ ok: true, permalink: "https://x.slack.com/archives/C123/p11111" }),
		};
		await withEnvToken("SLACK_BOT_TOKEN", "xoxb-e2e-blocks-plain", async () => {
			await withSettingsAsync({}, { quiver: { slack: { enabled: true, cachePath: cacheFile } } }, async (cwd) => {
				await withFakeFetch(handlers, async () => {
					const { api, defs, handlers: extHandlers } = makeMockApi();
					slackExtension(api);
					await extHandlers.session_start({}, makeFakeCtx(cwd));
					const def = defs.find((d) => d.name === "slack_post")!;
					await def.execute(
						"tc1",
						{ as: "bot", channel: "#general", blocks: [{ type: "section", text: { type: "mrkdwn", text: "hi" } }] } as never,
						new AbortController().signal,
						() => {},
						undefined as never,
					);
				});
			});
		});
		assert.equal(captured.length, 1);
		assert.ok(!("text" in captured[0]), "chat.postMessage params should not include a text key");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("slack_post execute: blocks-only threaded reply (no thread_body, no text) omits text from chat.postMessage params", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-blocks-reply-"));
	try {
		const cacheFile = join(dir, "cache.json");
		writeMentionCache(cacheFile);
		const captured: Record<string, unknown>[] = [];
		const handlers: FetchHandlers = {
			"auth.test": () => ({ ok: true, team_id: "T1" }),
			"chat.postMessage": (params) => {
				captured.push(params);
				return { ok: true, ts: "1111.1" };
			},
			"chat.getPermalink": () => ({ ok: true, permalink: "https://x.slack.com/archives/C123/p11111" }),
		};
		await withEnvToken("SLACK_BOT_TOKEN", "xoxb-e2e-blocks-reply", async () => {
			await withSettingsAsync({}, { quiver: { slack: { enabled: true, cachePath: cacheFile } } }, async (cwd) => {
				await withFakeFetch(handlers, async () => {
					const { api, defs, handlers: extHandlers } = makeMockApi();
					slackExtension(api);
					await extHandlers.session_start({}, makeFakeCtx(cwd));
					const def = defs.find((d) => d.name === "slack_post")!;
					await def.execute(
						"tc1",
						{
							as: "bot",
							channel: "#general",
							thread_ts: "1111.1",
							blocks: [{ type: "section", text: { type: "mrkdwn", text: "hi" } }],
						} as never,
						new AbortController().signal,
						() => {},
						undefined as never,
					);
				});
			});
		});
		assert.equal(captured.length, 1);
		assert.ok(!("text" in captured[0]), "chat.postMessage params should not include a text key");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

type DmRun = {
	calls: { method: string; params: Record<string, unknown> }[];
	result?: { content: { type: string; text: string }[] };
	error?: Error;
};

async function runDmTool(
	tool: "slack_post" | "slack_thread",
	identityEnv: "SLACK_USER_TOKEN" | "SLACK_BOT_TOKEN",
	params: Record<string, unknown>,
	overrides: FetchHandlers,
): Promise<DmRun> {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-dm-"));
	const cacheFile = join(dir, "cache.json");
	writeMentionCache(cacheFile);
	const run: DmRun = { calls: [] };
	const record =
		(method: string, respond: FetchHandlers[string]) =>
		(params: Record<string, unknown>) => {
			run.calls.push({ method, params });
			return respond(params);
		};
	const base: FetchHandlers = {
		"auth.test": () => ({ ok: true, team_id: "T1" }),
		"users.list": () => ({
			ok: true,
			members: [{ id: "U000BOB", name: "bob", profile: {} }],
			response_metadata: { next_cursor: "" },
		}),
		"conversations.open": () => ({ ok: true, channel: { id: "D000XYZ" } }),
		"chat.postMessage": (postParams) => ({ ok: true, ts: "1111.1", channel: postParams.channel }),
		"chat.getPermalink": () => ({ ok: true, permalink: "https://x.slack.com/archives/D000XYZ/p11111" }),
		"conversations.replies": () => ({
			ok: true,
			messages: [{ ts: "1111.1", user: "U000BOB", text: "hi" }],
			has_more: false,
			response_metadata: { next_cursor: "" },
		}),
		...overrides,
	};
	const handlers = Object.fromEntries(Object.entries(base).map(([method, handler]) => [method, record(method, handler)]));
	try {
		await withEnvToken(identityEnv, identityEnv === "SLACK_USER_TOKEN" ? "xoxp-e2e-dm" : "xoxb-e2e-dm", async () => {
			await withSettingsAsync({}, { quiver: { slack: { enabled: true, cachePath: cacheFile } } }, async (cwd) => {
				await withFakeFetch(handlers, async () => {
					const { api, defs, handlers: extensionHandlers } = makeMockApi();
					slackExtension(api);
					await extensionHandlers.session_start({}, makeFakeCtx(cwd));
					const def = defs.find((definition) => definition.name === tool)!;
					try {
						run.result = (await def.execute(
							"tc1",
							params as never,
							new AbortController().signal,
							() => {},
							undefined as never,
						)) as never;
					} catch (err) {
						run.error = err as Error;
					}
				});
			});
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
	return run;
}

function methodsOf(run: DmRun, ...names: string[]): string[] {
	return run.calls.map((call) => call.method).filter((method) => names.includes(method));
}

test("slack_post as user with a raw user ID opens the DM and posts to the returned D... id", async () => {
	const run = await runDmTool("slack_post", "SLACK_USER_TOKEN", { as: "user", channel: "U000ABC", text: "hello" }, {});
	assert.equal(run.error, undefined, run.error?.message ?? "expected no error");
	assert.deepEqual(methodsOf(run, "users.list", "conversations.open", "chat.postMessage"), [
		"conversations.open",
		"chat.postMessage",
	]);
	assert.equal(run.calls.find((call) => call.method === "conversations.open")!.params.users, "U000ABC");
	assert.equal(run.calls.find((call) => call.method === "chat.postMessage")!.params.channel, "D000XYZ");
	assert.match(run.result!.content[0].text, /channel D000XYZ \| ts 1111\.1/);
});

test("slack_post as bot with @name surfaces Slack's missing_scope from conversations.open unchanged", async () => {
	const run = await runDmTool(
		"slack_post",
		"SLACK_BOT_TOKEN",
		{ as: "bot", channel: "@bob", text: "hello" },
		{ "conversations.open": () => ({ ok: false, error: "missing_scope", needed: "im:write" }) },
	);
	assert.ok(run.error, "expected the tool to throw");
	assert.equal(
		run.error.message,
		'missing_scope: missing_scope: the token passed to this call does not have the "im:write" scope. (identity: bot)',
	);
	assert.deepEqual(methodsOf(run, "chat.postMessage"), []);
});

test("slack_thread with @name resolves the user, opens the DM, and reads replies from the D... id", async () => {
	const run = await runDmTool("slack_thread", "SLACK_USER_TOKEN", { channel: "@bob", ts: "1111.1" }, {});
	assert.equal(run.error, undefined, run.error?.message ?? "expected no error");
	assert.deepEqual(methodsOf(run, "users.list", "conversations.open", "conversations.replies"), [
		"users.list",
		"conversations.open",
		"conversations.replies",
	]);
	assert.equal(run.calls.find((call) => call.method === "conversations.replies")!.params.channel, "D000XYZ");
});

test("slack_thread with a permalink ignores channel entirely - no users.list, no conversations.open", async () => {
	const run = await runDmTool(
		"slack_thread",
		"SLACK_USER_TOKEN",
		{ channel: "@bob", permalink: "https://x.slack.com/archives/C123/p1111100000" },
		{},
	);
	assert.equal(run.error, undefined, run.error?.message ?? "expected no error");
	assert.deepEqual(methodsOf(run, "users.list", "conversations.open"), []);
	assert.equal(run.calls.find((call) => call.method === "conversations.replies")!.params.channel, "C123");
});

test("slack_thread raw -> slack_update round trip: edited blocks reach chat.update (AC4)", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-thread-raw-"));
	try {
		const cacheFile = join(dir, "cache.json");
		writeMentionCache(cacheFile);
		const blocks = [
			{ type: "section", text: { type: "mrkdwn", text: "old body" } },
			{ type: "context", elements: [{ type: "mrkdwn", text: "meta" }] },
		];
		const captured: Record<string, unknown>[] = [];
		const handlers: FetchHandlers = {
			"auth.test": () => ({ ok: true, team_id: "T1" }),
			"conversations.replies": () => ({
				ok: true,
				messages: [{ user: "U1", ts: "1.1", text: "old body", blocks }],
				has_more: false,
				response_metadata: { next_cursor: "" },
			}),
			"chat.update": (params) => {
				captured.push(params);
				return { ok: true, ts: "1.1" };
			},
		};
		await withEnvToken("SLACK_USER_TOKEN", "xoxp-e2e-thread-raw", async () => {
			await withSettingsAsync({}, { quiver: { slack: { enabled: true, cachePath: cacheFile } } }, async (cwd) => {
				await withFakeFetch(handlers, async () => {
					const { api, defs, handlers: extHandlers } = makeMockApi();
					slackExtension(api);
					await extHandlers.session_start({}, makeFakeCtx(cwd));

					const threadDef = defs.find((d) => d.name === "slack_thread")!;
					const threadResult = await threadDef.execute(
						"tc1",
						{ channel: "C12345678", ts: "1.1", raw: true } as never,
						new AbortController().signal,
						() => {},
						undefined as never,
					);
					const rawText = threadResult.content[0];
					if (rawText.type !== "text") throw new Error("expected text content");
					const parsed = JSON.parse(rawText.text) as { blocks: unknown[] }[];
					const edited = structuredClone(parsed[0].blocks) as {
						type: string;
						text?: { type: string; text: string };
					}[];
					edited[0].text!.text = "new body";

					const updateDef = defs.find((d) => d.name === "slack_update")!;
					await updateDef.execute(
						"tc2",
						{ as: "user", channel: "C12345678", ts: "1.1", blocks: edited } as never,
						new AbortController().signal,
						() => {},
						undefined as never,
					);
				});
			});
		});
		assert.equal(captured.length, 1);
		assert.deepEqual(captured[0].blocks, [
			{ type: "section", text: { type: "mrkdwn", text: "new body" } },
			{ type: "context", elements: [{ type: "mrkdwn", text: "meta" }] },
		]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("slack_cache_refresh execute: zero emails out of N users names the missing scope in the content string", async () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-slack-e2e-cache-refresh-"));
	try {
		const cacheFile = join(dir, "cache.json");
		await withEnvToken("SLACK_BOT_TOKEN", "xoxb-e2e-refresh", async () => {
			await withSettingsAsync({}, { quiver: { slack: { enabled: true, cachePath: cacheFile } } }, async (cwd) => {
				await withFakeFetch(
					{
						"auth.test": () => ({ ok: true, team_id: "T1" }),
						"conversations.list": () => ({
							channels: [{ id: "C1", name: "general" }],
							response_metadata: { next_cursor: "" },
						}),
						"users.list": () => ({
							members: [{ id: "U1", name: "bob", profile: { display_name: "Bob", real_name: "Bob B" } }],
							response_metadata: { next_cursor: "" },
						}),
					},
					async () => {
						const { api, defs, handlers } = makeMockApi();
						slackExtension(api);
						await handlers.session_start({}, makeFakeCtx(cwd));
						const def = defs.find((d) => d.name === "slack_cache_refresh")!;
						assert.match(def.description, /channel_not_found/);
						assert.match(def.description, /rename/);
						assert.match(def.description, /only from codemode scripts/);
						assert.ok(def.description.includes("tools.slack_cache_refresh({})"));
						const result = (await def.execute("tc1", {}, new AbortController().signal, () => {}, undefined as never)) as {
							content: { type: string; text: string }[];
						};
						assert.equal(result.content[0].text, "channels: 1, users: 1 | emails: 0/1 (users:read.email scope may be missing)");
					},
				);
			});
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

// --- gh-9: policyPath ---

test("coerce: policyPath string is accepted, non-string ignored", () => {
	assert.equal(coerce({ policyPath: "doc/SLACK.md" })?.policyPath, "doc/SLACK.md");
	assert.equal(coerce({ policyPath: 42 })?.policyPath, undefined);
});

test("DEFAULT_SLACK_CONFIG: policyPath is undefined by default", () => {
	assert.equal(DEFAULT_SLACK_CONFIG.policyPath, undefined);
});

test("applyEnvOverrides: no env var can set policyPath", () => {
	const out = applyEnvOverrides({ ...DEFAULT_SLACK_CONFIG }, {
		PI_QUIVER_SLACK_POLICY_PATH: "doc/OTHER.md",
	});
	assert.equal(out.policyPath, undefined);
});

// --- gh-9: policy injection ---

async function withPolicyRepo(
	policy: string | undefined,
	fn: (repoDir: string) => Promise<void>,
): Promise<void> {
	const repoDir = mkdtempSync(join(tmpdir(), "quiver-slack-policy-"));
	try {
		execFileSync("git", ["init", "-q"], { cwd: repoDir });
		if (policy !== undefined) writeFileSync(join(repoDir, "SLACK.md"), policy);
		await fn(repoDir);
	} finally {
		rmSync(repoDir, { recursive: true, force: true });
	}
}

test("policy injection: no handler registered when policyPath is unset", async () => {
	await withSettingsAsync({}, { quiver: { slack: { enabled: true } } }, async (cwd) => {
		const { api, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		assert.equal(handlers.before_agent_start, undefined);
	});
});

test("policy injection: no handler registered when slack is disabled", async () => {
	await withSettingsAsync({}, { quiver: { slack: { enabled: false, policyPath: "SLACK.md" } } }, async (cwd) => {
		const { api, handlers } = makeMockApi();
		slackExtension(api);
		await handlers.session_start({}, makeFakeCtx(cwd));
		assert.equal(handlers.before_agent_start, undefined);
	});
});

test("policy injection: appends the policy block to the incoming systemPrompt", async () => {
	await withPolicyRepo("Confirm exact text before posting.", async (repoDir) => {
		await withSettingsAsync({}, { quiver: { slack: { enabled: true, policyPath: "SLACK.md" } } }, async () => {
			const { api, handlers } = makeMockApi();
			slackExtension(api);
			await handlers.session_start({}, makeFakeCtx(repoDir));
			const out = (await handlers.before_agent_start(
				{ systemPrompt: "BASE" },
				makeFakeCtx(repoDir),
			)) as { systemPrompt: string };
			assert.match(out.systemPrompt, /^BASE\n\n<slack-policy source="SLACK\.md">\n/);
			assert.match(out.systemPrompt, /Confirm exact text before posting\./);
		}, repoDir);
	});
});

test("policy injection: re-reads the file every turn", async () => {
	await withPolicyRepo("first", async (repoDir) => {
		await withSettingsAsync({}, { quiver: { slack: { enabled: true, policyPath: "SLACK.md" } } }, async () => {
			const { api, handlers } = makeMockApi();
			slackExtension(api);
			await handlers.session_start({}, makeFakeCtx(repoDir));
			const one = (await handlers.before_agent_start({ systemPrompt: "B" }, makeFakeCtx(repoDir))) as { systemPrompt: string };
			assert.match(one.systemPrompt, /first/);
			writeFileSync(join(repoDir, "SLACK.md"), "second");
			const two = (await handlers.before_agent_start({ systemPrompt: "B" }, makeFakeCtx(repoDir))) as { systemPrompt: string };
			assert.match(two.systemPrompt, /second/);
		}, repoDir);
	});
});

test("policy injection: missing file injects status=unreadable and warns exactly once", async () => {
	await withPolicyRepo(undefined, async (repoDir) => {
		await withSettingsAsync({}, { quiver: { slack: { enabled: true, policyPath: "SLACK.md" } } }, async () => {
			const warnings: string[] = [];
			const ctx = makeFakeCtx(repoDir, (m) => warnings.push(m));
			const { api, handlers } = makeMockApi();
			slackExtension(api);
			await handlers.session_start({}, ctx);
			for (let i = 0; i < 3; i++) {
				const out = (await handlers.before_agent_start({ systemPrompt: "B" }, ctx)) as { systemPrompt: string };
				assert.match(out.systemPrompt, /status="unreadable"/);
			}
			assert.equal(warnings.filter((w) => /policy/i.test(w)).length, 1);
		}, repoDir);
	});
});

test("policy injection: empty file injects status=empty", async () => {
	await withPolicyRepo("   \n", async (repoDir) => {
		await withSettingsAsync({}, { quiver: { slack: { enabled: true, policyPath: "SLACK.md" } } }, async () => {
			const { api, handlers } = makeMockApi();
			slackExtension(api);
			await handlers.session_start({}, makeFakeCtx(repoDir));
			const out = (await handlers.before_agent_start({ systemPrompt: "B" }, makeFakeCtx(repoDir))) as { systemPrompt: string };
			assert.match(out.systemPrompt, /status="empty"/);
		}, repoDir);
	});
});

test("policy injection: an absolute policyPath is used verbatim, not joined onto repoRoot", async () => {
	await withPolicyRepo("Confirm exact text before posting.", async (repoDir) => {
		const policyDir = mkdtempSync(join(tmpdir(), "quiver-slack-policy-abs-"));
		try {
			const absolutePolicyPath = join(policyDir, "OUTSIDE.md");
			writeFileSync(absolutePolicyPath, "Absolute policy body.");
			await withSettingsAsync({}, { quiver: { slack: { enabled: true, policyPath: absolutePolicyPath } } }, async () => {
				const { api, handlers } = makeMockApi();
				slackExtension(api);
				await handlers.session_start({}, makeFakeCtx(repoDir));
				const out = (await handlers.before_agent_start({ systemPrompt: "B" }, makeFakeCtx(repoDir))) as { systemPrompt: string };
				assert.match(out.systemPrompt, /Absolute policy body\./);
				assert.ok(
					out.systemPrompt.includes(`<slack-policy source="${absolutePolicyPath}">`),
					"source attribute should carry the absolute path verbatim",
				);
			}, repoDir);
		} finally {
			rmSync(policyDir, { recursive: true, force: true });
		}
	});
});

test("policy injection: a relative policyPath resolves against repoRoot even when cwd is a subdirectory", async () => {
	await withPolicyRepo("Confirm exact text before posting.", async (repoDir) => {
		const subDir = join(repoDir, "a", "b");
		mkdirSync(subDir, { recursive: true });
		await withSettingsAsync({}, { quiver: { slack: { enabled: true, policyPath: "SLACK.md" } } }, async () => {
			const { api, handlers } = makeMockApi();
			slackExtension(api);
			await handlers.session_start({}, makeFakeCtx(subDir));
			const out = (await handlers.before_agent_start({ systemPrompt: "B" }, makeFakeCtx(subDir))) as { systemPrompt: string };
			assert.match(out.systemPrompt, /Confirm exact text before posting\./);
			assert.ok(
				out.systemPrompt.includes('<slack-policy source="SLACK.md">'),
				"source attribute should carry the configured relative path as written",
			);
		}, subDir);
	});
});
