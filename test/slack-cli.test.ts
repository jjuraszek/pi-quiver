import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "../bin/pi-quiver.ts";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as cli from "../bin/pi-quiver.ts";
import { SlackError, makeApiCall, userConfigEnvPath, type ApiCall, type ApiOpts } from "../lib/slack-core.ts";

test("Slack parser accepts commands and offline variants", () => {
	for (const args of [
		...["#name", "c1", "C"].map(channel => ["post", "--channel", channel, "--text", "hi"]),
		["dm", "--user", "@name", "--text", "hi"],
		["post", "--channel", "C123456", "--text", "hello"],
		["post", "--channel", "G1", "--text", "hello", "--as", "user"],
		["reply", "--channel", "D1", "--thread-ts", "100.1", "--text-file", "body"],
		["dm", "--user", "U123456", "--text", "@literal", "--as", "bot"],
		["canvas", "--id", "F123456", "--markdown-file", "body"],
		["post", "--channel", "C1", "--text", "hi", "--no-unfurl", "--token-from-env", "--dry-run"],
		["dm", "--user", "U1", "--text", "hi", "--blocks-file", "blocks", "--no-unfurl"],
		["reply", "--channel", "C1", "--thread-ts", "100.1", "--text", "hi", "--no-unfurl", "--dry-run"],
		["canvas", "--id", "F1", "--markdown-file", "body", "--token-from-env", "--dry-run"],
	]) {
		const r = parseCliArgs(["slack", ...args]);
		assert.ok(r.ok && r.cmd === "slack", JSON.stringify(args));
		assert.equal(r.as, args.includes("bot") ? "bot" : "user");
		assert.equal(r.noUnfurl, args.includes("--no-unfurl") ? true : undefined);
		assert.equal(r.tokenFromEnv, args.includes("--token-from-env") ? true : undefined);
		assert.equal(r.dryRun, args.includes("--dry-run") ? true : undefined);
	}
	assert.deepEqual(parseCliArgs(["slack", "--help"]), { ok: true, cmd: "slack-help" });
	assert.deepEqual(parseCliArgs(["--version"]), { ok: true, cmd: "version" });
});

test("Slack parser rejects malformed and out-of-scope inputs", () => {
	for (const args of [[], ["search"], ["post"], ["post", "--channel"],
		["post", "--channel", "C1", "--text", "hi", "--text-file", "x"],
		["post", "--channel", "C1", "--text", "hi", "--detail", "a", "--detail-file", "b"],
		["post", "--channel", "C1", "--text", "hi", "--as", "other"],
		["post", "--channel", "C1", "--text", "hi", "extra"],
		["post", "--channel", "C1", "--text", "hi", "--wat"],
		["reply", "--channel", "C1", "--text", "hi"],
		["dm", "--user", "U1", "--text", "hi", "--text-file", "x"],
		["canvas", "--id", "F1", "--markdown-file", "x", "--text", "hi"],
		["canvas", "--id", "F1", "--markdown-file", "x", "--no-unfurl"],
		["post", "--channel", "C1", "--text", "hi", "--dry-run=true"],
		["post", "--channel", "C1", "--text", "hi", "--no-unfurl", "false"],
		["post", "--channel", "C1", "--text", "hi", "--token-from-env", "true"],
	]) assert.equal(parseCliArgs(["slack", ...args]).ok, false, JSON.stringify(args));
});


interface ScriptEntry { method: string; result?: Record<string, unknown>; error?: Error }
function scriptedApiCall(script: ScriptEntry[]) {
	const calls: { method: string; token: string; params: Record<string, unknown>; opts?: ApiOpts }[] = [];
	const apiCall: ApiCall = async (method, token, params, opts) => {
		calls.push({ method, token, params, opts });
		const entry = script.shift();
		assert.ok(entry, `unexpected ${method}`);
		assert.equal(method, entry.method);
		if (entry.error) throw entry.error;
		return entry.result ?? {};
	};
	return { apiCall, calls, exhausted: () => assert.equal(script.length, 0) };
}
function fixture(t?: { after: (fn: () => void) => void }) {
	const cwd = mkdtempSync(join(tmpdir(), "quiver-slack-cli-"));
	const close = () => rmSync(cwd, { recursive: true, force: true });
	t?.after(close);
	execFileSync("git", ["init", "--quiet", cwd]);
	const env: NodeJS.ProcessEnv = { HOME: join(cwd, "home"), USERPROFILE: join(cwd, "home"), XDG_CONFIG_HOME: join(cwd, "xdg"), APPDATA: join(cwd, "appdata"), PI_CODING_AGENT_DIR: join(cwd, "agent"), SLACK_USER_TOKEN: "synthetic-user", SLACK_BOT_TOKEN: "synthetic-bot" };
	function file(path: string, text: string) { const full = join(cwd, path); mkdirSync(join(full, ".."), { recursive: true }); writeFileSync(full, text); return full; }
	async function run(args: string[], script: ScriptEntry[], overrides: Partial<Parameters<typeof cli.runSlack>[1]> = {}) {
		const parsed = parseCliArgs(["slack", ...args]);
		assert.ok(parsed.ok && parsed.cmd === "slack", parsed.ok ? "expected a Slack command" : parsed.error);
		const transport = scriptedApiCall(script);
		let stdout = "", stderr = "";
		const code = await cli.runSlack(parsed, { cwd, env, apiCall: transport.apiCall, uploadBytes: async () => {}, downloadBytes: async () => assert.fail("unexpected download"), stdout: (s) => { stdout += s; }, stderr: (s) => { stderr += s; }, ...overrides });
		transport.exhausted();
		for (const token of [env.SLACK_USER_TOKEN, env.SLACK_BOT_TOKEN]) if (token) assert.ok(!stdout.includes(token) && !stderr.includes(token));
		return { code, stdout, stderr, calls: transport.calls };
	}
	return { cwd, env, file, run, close };
}
const post = ["post", "--channel", "C123456", "--text", "hello"];
const sent = { method: "chat.postMessage", result: { ts: "100.1" } };
const link = { method: "chat.getPermalink", result: { permalink: "https://example.test/p/1001" } };

const auth = { method: "auth.test", result: { team_id: "T1" } };
const openDm = { method: "conversations.open", result: { channel: { id: "D1" } } };

test("name lookup saves live hits and reuses them without a second channel scan", async (t) => {
	for (const envOnly of [false, true]) {
		const f = fixture(t);
		const token = f.env.SLACK_BOT_TOKEN = `channel-reader-${envOnly}`;
		f.env.LOCALAPPDATA = join(f.cwd, "local"); f.env.XDG_CACHE_HOME = join(f.cwd, "cache");
		const args = ["post", "--channel", "#general", "--text", "hello", "--as", "bot", ...(envOnly ? ["--token-from-env"] : [])];
		for (const cached of [false, true]) {
			const r = await f.run(args, [...(cached ? [] : [auth, { method: "conversations.list", result: { channels: [{ name: "general", id: "C2" }] } }]), sent, link]);
			assert.equal(r.code, 0, r.stderr);
			assert.equal(r.calls.at(-2)?.params.channel, "C2");
			assert.ok(r.calls.every(c => c.token === token));
		}
		const dir = process.platform === "win32" ? f.env.LOCALAPPDATA : process.platform === "darwin" ? join(f.env.HOME!, "Library", "Caches") : f.env.XDG_CACHE_HOME;
		assert.deepEqual(JSON.parse(readFileSync(join(dir, "pi-quiver", "slack-T1.json"), "utf8")).channels, { general: "C2" });
	}
});

test("name lookup opens person targets and stops on a missing, ambiguous or failed lookup", async (t) => {
	const f = fixture(t);
	f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "cache.json" } } }));
	f.env.SLACK_USER_TOKEN = "target-reader";
	const members = ["alice", "bob"].map((name, i) => ({ name, id: `U00000${i}`, profile: { display_name: "pair" } }));
	const users = { method: "users.list", result: { members } };
	for (const [args, script] of [
		[["dm", "--user", "@alice"], [auth, users]],
		[["post", "--channel", "@alice"], []],
		[["post", "--channel", "U000000"], []],
	] as const) {
		const r = await f.run([...args, "--text", "hi"], [...script, openDm, sent, link]);
		assert.equal(r.code, 0, r.stderr);
		assert.deepEqual(r.calls.at(-3)?.params, { users: "U000000" });
		assert.equal(r.calls.at(-2)?.params.channel, "D1");
	}
	for (const [target, code, call] of [
		["#missing", "name_not_found", { method: "conversations.list", result: { channels: [] } }],
		["@pair", "ambiguous_user", users],
		["#general", "missing_scope", { method: "conversations.list", error: new SlackError("missing_scope", "denied") }],
	] as const) {
		const r = await f.run(["delete", "--channel", target, "--ts", "1"], [call]);
		assert.equal(r.code, 4, r.stderr);
		assert.equal(r.stdout, `error=${code}\n`);
		assert.deepEqual(r.calls.map(c => c.method), [call.method]);
	}
});

test("name lookup stops before mutation when a lookup reply is malformed", async (t) => {
	for (const [name, sub, flags, lookup, response] of [
		["empty DM channel ID", "delete", ["--channel", "@alice", "--ts", "1"], "conversations.open", { channel: { id: "" } }],
		["missing channel ID", "delete", ["--channel", "#general", "--ts", "1"], "conversations.list", { channels: [{ name: "general" }] }],
		["empty user ID", "dm", ["--user", "@alice", "--text", "hi"], "users.list", { members: [{ name: "alice", id: "" }] }],
	] as const) {
		await t.test(name, async (row) => {
			const f = fixture(row);
			f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "cache.json" } } }));
			const original = lookup === "conversations.open"
				? JSON.stringify({ team_id: "T1", channels: {}, users: { alice: { id: "U1" } } }) : undefined;
			if (original !== undefined) f.file("cache.json", original);
			f.env.SLACK_USER_TOKEN = `malformed-lookup-${lookup}`;
			const responses: Record<string, unknown> = {
				"/api/auth.test": { ok: true, ...auth.result },
				[`/api/${lookup}`]: { ok: true, ...response },
			};
			const fetch = row.mock.method(globalThis, "fetch", async (url: string) => Response.json(responses[new URL(url).pathname]));
			const r = await f.run([sub, ...flags], [], { apiCall: cli.cliApiCall(sub) });
			assert.equal(r.code, 4, r.stdout + r.stderr);
			assert.equal(r.stdout, "error=unexpected_response\n");
			assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => new URL(String(url)).pathname), ["/api/auth.test", `/api/${lookup}`]);
			const saved = join(f.cwd, "cache.json");
			if (original === undefined) assert.equal(existsSync(saved), false);
			else assert.equal(readFileSync(saved, "utf8"), original);
		});
	}
});

test("mentions in sent text use one scan across headline and detail", async (t) => {
	const f = fixture(t);
	f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "cache.json" } } }));
	f.env.SLACK_USER_TOKEN = "mention-reader";
	const members = ["alice", "bob"].map(name => ({ name, id: `U${name.toUpperCase()}`, profile: { display_name: "pair" } }));
	const r = await f.run(["post", "--channel", "C1", "--text", "@alice \\@bob @here @channel @everyone", "--detail", "@bob @missing @pair"], [auth, { method: "users.list", result: { members } }, sent, link, sent]);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(r.calls.filter(c => c.method === "chat.postMessage").map(c => c.params.text), ["<@UALICE> @bob @here @channel @everyone", "<@UBOB> @missing @pair"]);
	assert.match(r.stderr, /@missing/);
	assert.match(r.stderr, /@pair/);
	for (const [args, script] of [
		[["reply", "--channel", "C1", "--thread-ts", "1"], [sent, link]],
		[["dm", "--user", "U1"], [openDm, sent, link]],
		[["update", "--channel", "C1", "--ts", "1"], [{ method: "chat.update", result: { ts: "1" } }, link]],
	] as const) {
		const hit = await f.run([...args, "--text", "@alice"], [...script]);
		assert.equal(hit.code, 0, hit.stderr);
		assert.equal(hit.calls.at(-2)?.params.text, "<@UALICE>");
	}
	const limit = await f.run(["update", "--channel", "C1", "--ts", "1", "--text", "x".repeat(3993) + " @alice"], []);
	assert.equal(limit.code, 4);
	assert.equal(limit.stdout, "error=text_too_long\n");
});

test("workspace failures stop named targets but only warn for mentions", async (t) => {
	const f = fixture(t);
	f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "cache.json" } } }));
	f.file("cache.json", JSON.stringify({ channels: { named: "C1" }, users: { bob: { id: "U1" } } }));
	const responses: Record<string, unknown> = {
		[`/api/${sent.method}`]: { ok: true, ...sent.result },
		[`/api/${link.method}`]: { ok: true, ...link.result },
	};
	for (const [name, channel, authReply, error] of [
		["named-missing-team", "#named", { ok: true }, "unexpected_response"],
		["named-empty-team", "#named", { ok: true, team_id: "" }, "unexpected_response"],
		["named-rejected", "#named", { ok: false, error: "missing_scope" }, "missing_scope"],
		["mention-missing-team", "C1", { ok: true }, undefined],
		["mention-rejected", "C1", { ok: false, error: "missing_scope" }, undefined],
	] as const) {
		await t.test(name, async (row) => {
			f.env.SLACK_USER_TOKEN = `workspace-${name}`;
			const fetch = row.mock.method(globalThis, "fetch", async (url: string) => {
				const path = new URL(url).pathname;
				return Response.json(path === "/api/auth.test" ? authReply : responses[path]);
			});
			const r = await f.run(["post", "--channel", channel, "--text", "\\@alice @bob"], [], { apiCall: cli.cliApiCall("post") });
			const paths = fetch.mock.calls.map(({ arguments: [url] }) => new URL(String(url)).pathname);
			assert.equal(r.code, error === undefined ? 0 : 4, r.stdout + r.stderr);
			if (error !== undefined) {
				assert.equal(r.stdout, `error=${error}\n`);
				assert.deepEqual(paths, ["/api/auth.test"]);
			} else {
				assert.deepEqual(paths, ["/api/auth.test", `/api/${sent.method}`, `/api/${link.method}`]);
				assert.equal(JSON.parse(String(fetch.mock.calls[1].arguments[1]?.body)).text, "@alice @bob");
				assert.match(r.stderr, /^warning: mention lookup unavailable: /m);
				assert.match(r.stderr, /^warning: unresolved mention @bob in text$/m);
			}
		});
	}
});

test("mentions degrade to warnings on lookup or cache write failures", async (t) => {
	for (const [failure, reply, text, sentText, warning, unresolved] of [
		["lookup", { error: new SlackError("missing_scope", "missing_scope") }, "\\@alice @bob", "@alice @bob", /missing_scope/, "@bob"],
		["write", { result: { members: [{ id: "U1", name: "bob" }] } }, "\\@alice @bob", "@alice <@U1>", /warning/i, undefined],
		["malformed page", { result: { members: [{ name: "alice" }] } }, "@alice", "@alice", /^warning: mention lookup: users\.list/m, "@alice"],
	] as const) {
		await t.test(failure, async (row) => {
			const f = fixture(row);
			f.env.SLACK_USER_TOKEN = `mention-${failure}`;
			const cachePath = failure === "write" ? "not-a-dir/cache.json" : "cache.json";
			f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath } } }));
			if (failure === "write") f.file("not-a-dir", "file");
			const r = await f.run(["post", "--channel", "C1", "--text", text], [auth, { method: "users.list", ...reply }, sent, link]);
			assert.equal(r.code, 0, r.stderr);
			assert.equal(r.calls.at(-2)?.params.text, sentText);
			assert.match(r.stderr, /^warning: /m);
			assert.match(r.stderr, warning);
			if (unresolved !== undefined) assert.ok(r.stderr.includes(`warning: unresolved mention ${unresolved} in text`));
			assert.equal(existsSync(join(f.cwd, cachePath)), false);
		});
	}
});

test("cache-refresh replaces the saved names using the user credential or the bot fallback", async (t) => {
	for (const source of ["user", "bot", "env-only"]) {
		const f = fixture(t);
		const envOnly = source === "env-only";
		f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "snapshot.json" } } }));
		const saved = f.file("snapshot.json", JSON.stringify({ channels: { stale: "C0" } }));
		const token = `refresh-${source}`;
		delete f.env.SLACK_USER_TOKEN;
		if (source !== "bot") f.file(".env", "SLACK_USER_TOKEN=refresh-user");
		if (source !== "user") f.env.SLACK_BOT_TOKEN = token;
		const r = await f.run(["cache-refresh", ...(envOnly ? ["--token-from-env"] : [])], [
			{ method: "auth.test", result: { team_id: "T1" } },
			{ method: "conversations.list", result: { channels: [{ name: "news", id: "C1" }], response_metadata: { next_cursor: "p2" } } },
			{ method: "conversations.list", result: { channels: [{ name: "general", id: "C2" }] } },
			{ method: "users.list", result: { members: [{ name: "a", id: "U1", profile: { email: "a@example.com" } }, { name: "gone", deleted: true }] } },
		]);
		assert.equal(r.code, 0, r.stderr);
		assert.ok(r.calls.every(c => c.token === token));
		assert.equal(r.calls[2].params.cursor, "p2");
		assert.equal(r.stdout, "channels=2 users=1 emails=1\n");
		const snapshot = JSON.parse(readFileSync(saved, "utf8"));
		assert.deepEqual(snapshot.channels, { news: "C1", general: "C2" });
		assert.deepEqual(Object.keys(snapshot.users), ["a"]);
		assert.equal(snapshot.users.a.id, "U1");
	}
});

test("cache-refresh preserves the saved snapshot when a list response is malformed", async (t) => {
	const f = fixture(t);
	f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "snapshot.json" } } }));
	const original = Buffer.from('{"team_id":"T1","channels":{},"users":{"saved":{"id":"U1"}}}\n');
	const channels = { ok: true, channels: [{ name: "news", id: "C1" }] };
	for (const [name, channelReply, userReply] of [
		["missing members array", channels, {}],
		["missing channels array", { ok: true }, undefined],
		["channel missing its ID", { ok: true, channels: [{ name: "news" }] }, undefined],
		["user missing its ID", channels, { ok: true, members: [{ name: "alice" }] }],
		["non-string cursor", { ...channels, response_metadata: { next_cursor: false } }, undefined],
	] as const) {
		await t.test(name, async (row) => {
			const saved = f.file("snapshot.json", original.toString());
			f.env.SLACK_USER_TOKEN = `refresh-${name}`;
			const responses: Record<string, unknown> = {
				"/api/auth.test": { ok: true, team_id: "T1" },
				"/api/conversations.list": channelReply,
				"/api/users.list": userReply ?? { ok: true, members: [] },
			};
			const fetch = row.mock.method(globalThis, "fetch", async (url: string) => Response.json(responses[new URL(url).pathname]));
			const r = await f.run(["cache-refresh"], [], { apiCall: cli.cliApiCall("cache-refresh") });
			assert.equal(r.code, 4, r.stdout + r.stderr);
			assert.equal(r.stdout, "error=unexpected_response\n");
			assert.deepEqual(readFileSync(saved), original);
			assert.deepEqual(fetch.mock.calls.map(call => new URL(String(call.arguments[0])).pathname), [
				"/api/auth.test", "/api/conversations.list", ...(userReply !== undefined ? ["/api/users.list"] : []),
			]);
		});
	}
});

test("download saves the fetched bytes at the printed absolute path without overwriting", async (t) => {
	const f = fixture(t);
	const url = "https://files.slack.com/files-pri/T1-F1/data";
	const info = { method: "files.info", result: { file: { name: "data.bin", size: 3, url_private: url } } };
	const bytes = Buffer.from([0, 0xff, 10]);
	// Windows chmod cannot make a directory read-only, and root can bypass POSIX mode bits.
	const readOnly = process.platform === "win32" || process.getuid?.() === 0 ? [] : ["read-only"];
	for (const dir of [undefined, "with spaces", ...(process.platform === "win32" ? [] : ["line\nbreak"]), "taken", "offline", "not-a-dir", ...readOnly]) {
		const lockedDir = dir === "read-only" ? join(f.cwd, dir) : undefined;
		if (lockedDir) mkdirSync(lockedDir, { mode: 0o500 });
		if (dir === "not-a-dir") f.file(dir, "occupied");
		if (dir === "taken") {
			f.file("taken/data.bin", "original");
			f.file("taken/data-F1.bin", "original");
		}
		let fetches = 0;
		const r = await f.run(["download", "--file", dir ? url : "F1", ...(dir ? ["--dir", dir] : [])], [info], {
			downloadBytes: async (target, token) => {
				fetches++;
				assert.equal(target, url);
				assert.equal(token, f.env.SLACK_USER_TOKEN);
				if (dir === "offline") throw new Error("offline");
				return { contentType: undefined, body: (async function* () { yield bytes; })(), cancel: async () => {} };
			},
		}).finally(() => {
			if (lockedDir) chmodSync(lockedDir, 0o700);
		});
		if (lockedDir) {
			assert.equal(r.code, 4);
			assert.equal(r.stdout, "error=invalid_dir\n");
			assert.deepEqual(readdirSync(lockedDir), []);
			continue;
		}
		if (dir === "not-a-dir") {
			assert.equal(fetches, 0);
			assert.equal(r.code, 4);
			assert.equal(r.stdout, "error=invalid_dir\n");
			continue;
		}
		assert.equal(fetches, 1);
		assert.equal(r.calls[0].token, f.env.SLACK_USER_TOKEN);
		assert.deepEqual(r.calls[0].params, { file: "F1" });
		if (dir === "taken" || dir === "offline") {
			assert.equal(r.code, 4, r.stderr);
			assert.equal(r.stdout, `error=${dir === "taken" ? "file_exists" : "transport"}\n`);
			if (dir === "taken") for (const name of ["data.bin", "data-F1.bin"]) assert.equal(readFileSync(join(f.cwd, dir, name), "utf8"), "original");
			continue;
		}
		assert.equal(r.code, 0, r.stderr);
		const encoded = /^file=F1 size=3 path=(.+)\n$/.exec(r.stdout)?.[1];
		assert.ok(encoded);
		const path = dir?.includes("\n") ? JSON.parse(encoded) as string : encoded;
		assert.ok(isAbsolute(path));
		if (dir) assert.equal(path, join(f.cwd, dir, "data.bin"));
		else t.after(() => rmSync(dirname(path), { recursive: true, force: true }));
		assert.deepEqual(readFileSync(path), bytes);
	}
});

test("search sends Slack's query unchanged and adds the page trailer after the size check", async (t) => {
	const f = fixture(t);
	f.env.SLACK_USER_TOKEN = "search-reader";
	f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "cache.json" } } }));
	f.file("cache.json", JSON.stringify({ team_id: "T1", users: { alice: { id: "U1", display_name: "Alice" } } }));
	const query = "from:@alice in:#general";
	const prefix = "U1 | #general | 1 | link | @Alice ";
	const body = "s".repeat(32000 - prefix.length);
	for (const paged of [false, true]) {
		const page = paged ? 2 : 1;
		const matches = [{ user: "U1", channel: { name: "general" }, ts: "1", permalink: "link", text: `<@U1> ${body}` }];
		const r = await f.run(["search", "--query", query, ...(paged ? ["--count", "200", "--page", "2"] : [])], [
			...(paged ? [] : [{ method: "auth.test", result: { team_id: "T1" } }]),
			{ method: "search.messages", result: { messages: { matches, paging: { total: 40, page, pages: 2 } } } },
		]);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.stdout, `${prefix}${body}\n\ntotal: 40 | page: ${page} of 2\n`);
		assert.deepEqual(r.calls.at(-1)?.params, { query, count: paged ? 100 : 20, ...(paged ? { page } : {}) });
		assert.ok(r.calls.every(c => c.token === f.env.SLACK_USER_TOKEN));
	}
});

test("thread prints compact or raw messages and resumes from the reported cursor", async (t) => {
	const f = fixture(t);
	f.env.SLACK_USER_TOKEN = "thread-reader";
	f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "cache.json" } } }));
	f.file("cache.json", JSON.stringify({ team_id: "T1", users: { alice: { id: "U1", display_name: "Alice" } } }));
	const target = ["thread", "--channel", "C1", "--ts", "1.000001"];
	const method = "conversations.replies";
	const msg = { user: "U1", ts: "1", text: "hello" };
	for (const raw of [false, true]) {
		const script: ScriptEntry[] = raw ? [] : [{ method: "auth.test", result: { team_id: "T1" } }];
		for (let i = 1; i <= 50; i++) script.push({ method, result: { messages: [msg], has_more: true, response_metadata: { next_cursor: `p${i}` } } });
		const args = raw ? [...target, "--raw"] : target;
		const r = await f.run(args, script);
		assert.equal(r.code, 0, r.stderr);
		assert.ok(r.calls.every(c => c.token === f.env.SLACK_USER_TOKEN));
		assert.equal(raw ? r.stderr : r.stdout.slice(r.stdout.indexOf("complete:")), "complete: false\nnext_cursor: p50\n");
		if (raw) assert.deepEqual(JSON.parse(r.stdout), Array(50).fill(msg));
		else assert.equal(r.stdout.split("\n\n")[0], Array(50).fill("@Alice | 1 | hello").join("\n"));
		const resume = await f.run([...args, "--permalink", "https://example.test/archives/C2/p2000002", "--cursor", "p50"], [{ method, result: { messages: [msg] } }]);
		assert.equal(resume.code, 0);
		assert.deepEqual(resume.calls[0].params, { channel: "C2", ts: "2.000002", cursor: "p50" });
		assert.equal(raw ? resume.stderr : resume.stdout, raw ? "complete: true\n" : "@Alice | 1 | hello\n\ncomplete: true\n");
	}
	const prefix = "@Alice | 1 | ";
	for (const [size, raw] of [[32000, false], [32001, false], [32001, true]] as const) {
		const text = "x".repeat(size - prefix.length);
		const message = { ...msg, text };
		const r = await f.run([...target, ...(raw ? ["--raw"] : [])], [{ method, result: { messages: [message] } }]);
		assert.equal(r.code, 0, r.stderr);
		if (size === 32000) assert.equal(r.stdout, `${prefix}${text}\n\ncomplete: true\n`);
		else {
			const path = /\[truncated - full output written to (.+)\]/.exec(r.stdout)?.[1];
			assert.ok(path);
			t.after(() => rmSync(path, { force: true }));
			assert.equal(readFileSync(path, "utf8"), raw ? JSON.stringify([message], null, 2) : prefix + text);
			assert.ok(r.stdout.length < size);
		}
	}
});

test("throttled raw threads print the caveat and any resume cursor on stderr", async (t) => {
	const f = fixture(t);
	const caveat = "Since 2025-05-29, conversations.replies is rate limited to ~1 request/minute with limit capped at 15 for apps that are neither Marketplace-listed nor classified internal.";
	for (const cursor of [undefined, "p2"]) {
		const r = await f.run(["thread", "--raw", "--channel", "C1", "--ts", "1", ...(cursor ? ["--cursor", cursor] : [])], [
			{ method: "conversations.replies", error: new SlackError("rate_limited", "Too many requests") },
		]);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.stdout, "[]\n");
		assert.equal(r.stderr, `complete: false\n${cursor ? `next_cursor: ${cursor}\n` : ""}${caveat}\n`);
	}
});

test("update sends only the supplied content and prints the edited message permalink", async (t) => {
	const f = fixture(t);
	const text = "replacement\nsecond line";
	const blocks = [{ type: "divider" }];
	f.file("body", text);
	f.file("blocks", JSON.stringify(blocks));
	const target = { channel: "C123456", ts: "100.1" };
	for (const { flags, content, identity } of [
		{ flags: ["--text", text], content: { text }, identity: "user" },
		{ flags: ["--text-file", "body"], content: { text }, identity: "bot" },
		{ flags: ["--blocks-file", "blocks"], content: { blocks }, identity: "user" },
		{ flags: ["--text", text, "--blocks-file", "blocks"], content: { text, blocks }, identity: "bot" },
		{ flags: ["--text-file", "body", "--blocks-file", "blocks"], content: { text, blocks }, identity: "user" },
	]) {
		const r = await f.run(["update", "--channel", target.channel, "--ts", target.ts, "--as", identity, ...flags], [
			{ method: "chat.update", result: { ok: true, ...target } }, link,
		]);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.stdout, "ts=100.1 permalink=https://example.test/p/1001\n");
		assert.deepEqual(r.calls.map(c => c.params), [{ ...target, ...content }, { channel: target.channel, message_ts: target.ts }]);
		assert.ok(r.calls.every(c => c.token === `synthetic-${identity}`));
	}
});

test("delete removes the message and prints its timestamp without a permalink lookup", async (t) => {
	const f = fixture(t);
	const target = { channel: "C1", ts: "100.1" };
	const r = await f.run(["delete", "--channel", target.channel, "--ts", target.ts], [{ method: "chat.delete", result: { ok: true } }]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout, "ts=100.1\n");
	assert.deepEqual(r.calls.map(c => c.params), [target]);
});

test("pin pins the message and prints its permalink", async (t) => {
	const f = fixture(t);
	const r = await f.run(["pin", "--channel", "C1", "--ts", "100.1"], [{ method: "pins.add", result: { ok: true } }, link]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout, "ts=100.1 permalink=https://example.test/p/1001\n");
	assert.deepEqual(r.calls.map(c => c.params), [{ channel: "C1", timestamp: "100.1" }, { channel: "C1", message_ts: "100.1" }]);
});

test("upload sends the file bytes between requesting a URL and completing the upload", async (t) => {
	const f = fixture(t);
	const bytes = Buffer.from([0, 0xff, 10]);
	writeFileSync(join(f.cwd, "image.bin"), bytes);
	const url = "https://example.test/upload";
	const permalink = "https://example.test/files/F1";
	const args = ["upload", "--channel", "C1", "--path", "image.bin"];
	for (const mode of ["full", "no permalink", "empty permalink", "rejected", "offline"]) {
		const full = mode === "full";
		const completedFile = full ? { permalink } : mode === "empty permalink" ? { permalink: "" } : {};
		const script: ScriptEntry[] = mode === "offline" ? [{ method: "files.getUploadURLExternal", error: new SlackError("transport", "offline") }] : [
			{ method: "files.getUploadURLExternal", result: { ok: true, upload_url: url, file_id: "F1" } },
			{ method: "files.completeUploadExternal", ...(mode === "rejected" ? { error: new SlackError("channel_not_found", "upload rejected") } : { result: { ok: true, files: [completedFile] } }) },
		];
		let uploads = 0;
		const r = await f.run([...args, ...(full ? ["--filename", "photo.bin", "--title", "Photo", "--thread-ts", "100.1", "--initial-comment", "@literal"] : [])], script, {
			uploadBytes: async (target, body) => {
				assert.equal(script[0]?.method, "files.completeUploadExternal");
				assert.equal(target, url);
				assert.deepEqual(Buffer.from(body), bytes);
				uploads++;
			},
		});
		assert.equal(uploads, mode === "offline" ? 0 : 1);
		assert.equal(r.code, mode === "offline" ? 5 : mode === "rejected" ? 4 : 0, r.stderr);
		assert.equal(r.stdout, mode === "offline" ? "" : mode === "rejected" ? "error=channel_not_found\n" : `file=F1${full ? ` permalink=${permalink}` : ""}\n`);
		if (mode === "no permalink" || mode === "empty permalink") {
			assert.equal(r.stderr, "Could not find a permalink on the completed upload response.\n");
		}
		assert.deepEqual(r.calls[0].params, { filename: full ? "photo.bin" : "image.bin", length: bytes.length });
		if (mode !== "offline") assert.deepEqual(r.calls[1].params, {
			channel_id: "C1", files: JSON.stringify([full ? { id: "F1", title: "Photo" } : { id: "F1" }]),
			...(full ? { thread_ts: "100.1", initial_comment: "@literal" } : {}),
		});
	}
});

test("Slack wire dispatch preserves text, blocks, thread coordinates, retries and result order", async (t) => {
	for (const kind of ["plain", "detail", "detail-file", "blocks", "reply", "canvas"]) {
		const f = fixture(t);
		if (["detail-file", "reply", "canvas"].includes(kind)) f.file("body", "detail\nunchanged\n");
		const blocks = [{ type: "section", text: { type: "mrkdwn", text: "@literal" } }];
		if (kind === "detail-file" || kind === "blocks") f.file("blocks", JSON.stringify(blocks));
		let args = [...post];
		let script: ScriptEntry[] = [sent, link];
		if (kind === "detail") args.push("--detail", "detail");
		if (kind === "detail-file") args.push("--detail-file", "body", "--blocks-file", "blocks");
		if (kind === "blocks") args.push("--blocks-file", "blocks");
		if (kind.startsWith("detail")) script.push({ method: "chat.postMessage", result: { ts: "100.2" } });
		if (kind === "reply") args = ["reply", "--channel", "C123456", "--thread-ts", "100.1", "--text-file", "body"];
		if (kind === "canvas") { f.file("body", "canvas @literal"); args = ["canvas", "--id", "F123456", "--markdown-file", "body"]; script = [{ method: "canvases.edit" }]; }
		const r = await f.run(args, script);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.stderr, "");
		assert.equal(r.stdout, kind === "canvas" ? "canvas=F123456\n" : `ts=100.1 permalink=https://example.test/p/1001${kind.startsWith("detail") ? " detail_ts=100.2" : ""}\n`);
		for (const c of r.calls) assert.equal(c.token, "synthetic-user");
		if (kind === "canvas") assert.deepEqual(r.calls[0].params, { canvas_id: "F123456", changes: [{ operation: "replace", document_content: { type: "markdown", markdown: "canvas @literal" } }] });
		else {
			const c = r.calls[0];
			assert.deepEqual(c.params, { channel: "C123456", text: kind === "reply" ? "detail\nunchanged\n" : "hello", ...(kind === "reply" ? { thread_ts: "100.1" } : {}), ...(kind === "blocks" ? { blocks } : {}) });
			assert.equal(c.opts?.retry, !kind.startsWith("detail"));
			if (kind.startsWith("detail")) { assert.deepEqual(r.calls[2].params, { channel: "C123456", text: kind === "detail" ? "detail" : "detail\nunchanged\n", thread_ts: "100.1", ...(kind === "detail-file" ? { blocks } : {}) }); assert.equal(r.calls[2].opts?.retry, true); }
		}
	}
});

test("DM wire dispatch sends an unresolved mention unchanged and warns after a live miss", async (t) => {
	const f = fixture(t);
	f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { cachePath: "cache.json" } } }));
	const token = f.env.SLACK_USER_TOKEN = "dm-unresolved-mention";
	const r = await f.run(["dm", "--user", "U123456", "--text", "@literal"], [
		auth,
		{ method: "conversations.open", result: { channel: { id: "D123456" } } },
		{ method: "users.list", result: { members: [] } },
		sent,
		link,
	]);
	assert.deepEqual(r.calls.map(c => c.method), ["auth.test", "conversations.open", "users.list", "chat.postMessage", "chat.getPermalink"]);
	for (const c of r.calls) assert.equal(c.token, token);
	assert.deepEqual(r.calls[1].params, { users: "U123456" });
	assert.deepEqual(r.calls[3].params, { channel: "D123456", text: "@literal" });
	assert.equal(r.calls[3].opts?.retry, true);
	assert.deepEqual(r.calls[4].params, { channel: "D123456", message_ts: "100.1" });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout, "ts=100.1 permalink=https://example.test/p/1001\n");
	assert.equal(r.stderr, "warning: unresolved mention @literal in text\n");
});

test("bot multiline dispatch and unfurl preserve parent, detail and DM blocks", async (t) => {
	for (const kind of ["plain", "detail", "detail-file", "blocks-detail", "upload", "dm", "reply", "announce"]) {
		const f = fixture(t);
		const blocks = [{ type: "divider" }];
		f.file("blocks", JSON.stringify(blocks)); f.file("detail", "detail body");
		const multiline = "first\nsecond";
		let args = ["post", "--channel", "C123456", "--text", multiline, "--as", "bot", "--no-unfurl"];
		let script: ScriptEntry[] = [{ ...sent }, { ...link }];
		const detail = ["detail", "detail-file", "blocks-detail", "upload", "announce"].includes(kind);
		if (detail) {
			args.push(...(kind === "detail-file" ? ["--detail-file", "detail"] : ["--detail", "detail body"]));
			script.push({ method: "chat.postMessage", result: { ts: "100.2" } });
		}
		if (kind === "announce") args[4] = "headline";
		if (kind === "plain" || kind === "blocks-detail") args.push("--blocks-file", "blocks");
		if (kind === "upload") {
			f.env.PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS = "3";
			script.push({ method: "files.getUploadURLExternal", result: { upload_url: "https://example.test/upload", file_id: "F1" } }, { method: "files.completeUploadExternal", result: { files: [] } });
		}
		if (kind === "dm") {
			args = ["dm", "--user", "U1", "--text", multiline, "--as", "bot", "--blocks-file", "blocks", "--no-unfurl"];
			script.unshift({ method: "conversations.open", result: { channel: { id: "D1" } } });
		}
		if (kind === "reply") args = ["reply", "--channel", "C1", "--thread-ts", "99.1", "--text", multiline, "--no-unfurl"];
		const r = await f.run(args, script);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.stdout, `ts=100.1 permalink=https://example.test/p/1001${detail ? " detail_ts=100.2" : ""}\n`);
		const messages = r.calls.filter((c) => c.method === "chat.postMessage");
		for (const c of kind === "upload" ? messages.slice(0, 1) : messages) { assert.equal(c.params.unfurl_links, false); assert.equal(c.params.unfurl_media, false); }
		if (kind === "upload") { assert.equal(messages[1].params.unfurl_links, undefined); assert.equal(messages[1].params.unfurl_media, undefined); }
		assert.equal(messages[0].params.text, kind === "announce" ? "headline" : multiline);
		if (detail) {
			assert.equal(messages[0].params.blocks, undefined);
			assert.equal(messages[1].params.thread_ts, "100.1");
			assert.equal(messages[1].params.text, kind === "upload" ? "Detail attached." : "detail body");
			assert.deepEqual(messages[1].params.blocks, kind === "blocks-detail" ? blocks : undefined);
		} else if (kind !== "reply") assert.deepEqual(messages[0].params.blocks, blocks);
	}
});

test("multiline bot detail failures keep only acknowledged parent and structured definitive code", async (t) => {
	for (const code of ["invalid_blocks", "transport", "outcome_unknown"]) {
		const f = fixture(t);
		const r = await f.run(["post", "--channel", "C1", "--text", "first\nsecond", "--as", "bot", "--detail", "body"], [
			{ ...sent }, { ...link }, { method: "chat.postMessage", error: new SlackError(code, "misleading invalid_auth", { ts: "untrusted" }) },
		]);
		assert.equal(r.code, code === "invalid_blocks" ? 4 : 5);
		assert.equal(r.stdout, code === "invalid_blocks" ? "ts=100.1 error=invalid_blocks\n" : "");
	}
	for (const code of ["transport", "invalid_auth"]) {
		const f = fixture(t);
		f.env.PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS = "3";
		const r = await f.run(["post", "--channel", "C1", "--text", "first\nsecond", "--as", "bot", "--detail", "body"], [
			{ ...sent }, { ...link }, { method: "chat.postMessage", result: { ts: "100.2" } },
			{ method: "files.getUploadURLExternal", result: { upload_url: "https://example.test/upload", file_id: "F1" } },
			{ method: "files.completeUploadExternal", error: new SlackError(code, "upload rejected") },
		]);
		assert.equal(r.code, code === "transport" ? 5 : 4);
		assert.equal(r.stdout, code === "transport" ? "" : "ts=100.1 error=invalid_auth\n");
		assert.match(r.stderr, new RegExp(code));
		assert.equal(r.stderr.includes("Check the channel before retrying."), code === "transport");
	}
	const redacted = fixture(t);
	const partial = await redacted.run(post, [{ method: "chat.postMessage", error: new SlackError("detail_failed", "detail failed", { ts: "synthetic-user" }) }]);
	assert.equal(partial.code, 4); assert.equal(partial.stdout, "ts=<redacted> error=detail_failed\n");
	const oversized = await redacted.run(["post", "--channel", "C1", "--text", "x".repeat(40001), "--as", "bot"], []);
	assert.equal(oversized.code, 4); assert.equal(oversized.stdout, "error=text_too_long\n");
	for (const code of ["invalid_auth", "missing_scope", "channel_not_found", "synthetic-user"]) {
		const f = fixture(t);
		const r = await f.run(post, [{ method: "chat.postMessage", error: new SlackError(code, "misleading detail_failed", { ts: "synthetic-user" }) }]);
		assert.equal(r.code, 4);
		assert.equal(r.stdout, `error=${code === "synthetic-user" ? "<redacted>" : code}\n`);
	}
});

test("dry-run covers every command and identity without API or upload", async (t) => {
	const f = fixture(t); f.file("body", "body");
	const cases = [
		["post", "--channel", "#general", "--text", "@alice"], ["reply", "--channel", "@alice", "--thread-ts", "1", "--text", "@bob"],
		["dm", "--user", "@alice", "--text-file", "body"], ["canvas", "--id", "F1", "--markdown-file", "body"],
		["update", "--channel", "#general", "--ts", "1", "--text", "@alice"], ["delete", "--channel", "@alice", "--ts", "1"],
		["pin", "--channel", "#general", "--ts", "1"], ["upload", "--channel", "@alice", "--path", "body"],
		["thread", "--channel", "#general", "--ts", "1"], ["search", "--query", "in:#general"], ["download", "--file", "F1"], ["cache-refresh"],
	];
	for (const args of cases) for (const envOnly of [false, true]) {
		const mutable = cli.SLACK_COMMANDS[args[0] as keyof typeof cli.SLACK_COMMANDS].includes("--as");
		for (const identity of mutable ? ["user", "bot"] : ["user"]) {
			const flags = [...(mutable ? ["--as", identity] : []), ...(envOnly ? ["--token-from-env"] : [])];
			const key = identity === "bot" ? "SLACK_BOT_TOKEN" : "SLACK_USER_TOKEN";
			for (const present of [true, false]) {
				const env = { ...f.env, [key]: present ? "dry-credential" : "" };
				if (args[0] === "cache-refresh") env.SLACK_BOT_TOKEN = "";
				const r = await f.run([...args, ...flags, "--dry-run"], [], { env });
				assert.equal(r.code, present ? 0 : 3, r.stderr);
				assert.equal(r.stdout, ""); assert.equal(r.calls.length, 0);
				if (present) assert.equal(r.stderr, "");
			}
		}
	}
});

test("env-only selects configured identity and never reads alternate files or commands", async (t) => {
	for (const identity of ["default", "user", "bot"]) for (const custom of [false, true]) for (const selected of ["present", "empty", "missing"]) {
		const f = fixture(t);
		const key = custom ? identity === "bot" ? "CUSTOM_BOT" : "CUSTOM_USER" : identity === "bot" ? "SLACK_BOT_TOKEN" : "SLACK_USER_TOKEN";
		f.env.CUSTOM_USER = "alternate-user"; f.env.CUSTOM_BOT = "alternate-bot";
		const marker = join(f.cwd, "command-ran");
		f.file("agent/settings.json", JSON.stringify({ quiver: { slack: {
			userTokenCommand: [process.execPath, "-e", `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran'); process.stdout.write('alternate')`],
			...(custom ? { userTokenEnv: "CUSTOM_USER", botTokenEnv: "CUSTOM_BOT" } : {}),
		} } }));
		mkdirSync(join(f.cwd, ".env"));
		const homeEnv = userConfigEnvPath(f.env)!; mkdirSync(homeEnv, { recursive: true });
		if (selected === "missing") delete f.env[key]; else f.env[key] = selected === "empty" ? "" : "chosen\nsecret";
		const args = [...post, ...(identity === "default" ? [] : ["--as", identity]), "--token-from-env"];
		const r = await f.run(args, selected === "present" ? [{ ...sent }, { ...link }] : []);
		assert.equal(r.code, selected === "present" ? 0 : 3, r.stderr);
		if (selected === "present") assert.equal(r.calls[0].token, "chosen\nsecret");
		assert.ok(!r.stderr.includes("chosen\nsecret"));
		assert.throws(() => readFileSync(marker));
	}
});

test("dry-run validates plain sizes but permits upload candidates before credentials", async (t) => {
	for (const row of [
		{ args: [...post, "--as", "user"], code: 0 },
		{ args: ["post", "--channel", "C1", "--text", "two\nlines"], code: 2 },
		{ args: ["post", "--channel", "C1", "--text", "", "--as", "bot"], code: 2 },
		{ args: ["post", "--channel", "C1", "--text", "x".repeat(4001), "--as", "bot"], code: 0 },
		{ args: ["dm", "--user", "U1", "--text", "x".repeat(4001)], code: 2 },
		{ args: ["reply", "--channel", "C1", "--thread-ts", "100.1", "--text", "x".repeat(4001)], code: 0 },
		{ args: [...post, "--detail", "x".repeat(4001)], code: 0 },
		{ args: ["post", "--channel", "C1", "--text", "two\nlines", "--as", "bot", "--detail", "x".repeat(4001)], code: 0 },
		{ args: ["dm", "--user", "U1", "--text", "hi", "--blocks-file", "bad"], code: 2 },
	]) {
		const f = fixture(t); f.file("bad", "{}");
		const r = await f.run([...row.args, "--dry-run"], []);
		assert.equal(r.code, row.code, r.stderr); assert.equal(r.stdout, "");
	}
});

const BIN = fileURLToPath(new URL("../bin/pi-quiver.ts", import.meta.url));

test("help and version are offline even with invalid settings and absent credentials", () => {
	const f = fixture();
	try {
		delete f.env.SLACK_USER_TOKEN; delete f.env.SLACK_BOT_TOKEN;
		mkdirSync(f.env.PI_CODING_AGENT_DIR!, { recursive: true });
		writeFileSync(join(f.env.PI_CODING_AGENT_DIR!, "settings.json"), "invalid");
		for (const args of [["slack", "--help"], ["--version"]]) {
			const result = spawnSync(process.execPath, [BIN, ...args], { env: f.env, cwd: f.cwd, encoding: "utf8" });
			assert.equal(result.status, 0);
			assert.equal(result.stderr, "");
			if (args[0] === "--version") assert.equal(result.stdout, JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version + "\n");
			else for (const flag of ["post", "reply", "dm", "canvas", "--channel", "--text", "--detail", "--detail-file", "--blocks-file", "--as", "--thread-ts", "--text-file", "--user", "--id", "--markdown-file", "--no-unfurl", "--token-from-env", "--dry-run"]) assert.ok(result.stdout.includes(flag));
		}
	} finally { f.close(); }
});

test("local file and headline usage failures precede credentials and transport", async () => {
	const cases = [
		["post", "--channel", "C1", "--text", ""],
		["post", "--channel", "C1", "--text", "two\nlines"],
		["post", "--channel", "C1", "--text", "two\nlines", "--as", "user"],
		["post", "--channel", "C1", "--text", "", "--as", "bot"],
		["post", "--channel", "C1", "--text", "x".repeat(4001)],
		["post", "--channel", "C1", "--text", "hi", "--detail-file", "missing"],
		["post", "--channel", "C1", "--text", "hi", "--blocks-file", "missing"],
		["reply", "--channel", "C1", "--thread-ts", "100.1", "--text-file", "missing"],
		["dm", "--user", "U1", "--text", ""],
		["dm", "--user", "U1", "--text-file", "empty"],
		["canvas", "--id", "F1", "--markdown-file", "missing"],
	];
	for (const args of cases) {
		const f = fixture();
		try {
			delete f.env.SLACK_USER_TOKEN;
			if (args.includes("empty")) f.file("empty", "");
			const r = await f.run(args, []);
			assert.equal(r.code, 2);
			assert.equal(r.stdout, "");
			assert.match(r.stderr, /^usage: /);
			if (args.includes("missing")) assert.match(r.stderr, /missing/);
		} finally { f.close(); }
	}
	for (const sub of ["post", "dm"]) for (const content of ["{}", "{bad"]) {
		const f = fixture();
		try {
			f.file("blocks", content);
			const r = await f.run([sub, ...(sub === "post" ? ["--channel", "C1"] : ["--user", "U1"]), "--text", "hi", "--blocks-file", "blocks"], []);
			assert.equal(r.code, 2);
			assert.match(r.stderr, /^usage: .*blocks/);
		} finally { f.close(); }
	}
});

test("error classification distinguishes definitive, unknown and non-mutating failures and redacts literal tokens", async () => {
	for (const row of [
		{ sub: "post", error: new SlackError("channel_not_found", "channel_not_found"), code: 4, err: "channel_not_found; check the channel ID and that the token's user is a member of it\n" },
		{ sub: "post", error: new SlackError("transport", "bad synthetic\nsecret"), code: 5, err: "transport: bad <redacted>\nCheck the channel before retrying.\n" },
		{ sub: "post", error: new SyntaxError("bad JSON"), code: 5, err: "slack failed: bad JSON\nCheck the channel before retrying.\n" },
		{ sub: "dm", error: new SlackError("transport", "offline"), code: 4, err: "transport: offline\n" },
		{ sub: "dm", error: new SlackError("unexpected_response", "malformed"), code: 4, err: "unexpected_response: malformed\n" },
		...['internal_error', 'fatal_error', 'transport', 'invalid_auth', 'http_500', 'rate_limited'].map((code) => ({ sub: "canvas", error: new SlackError(code, code), code: ["internal_error", "fatal_error", "transport"].includes(code) ? 5 : 4, err: code + "\n" + (["internal_error", "fatal_error", "transport"].includes(code) ? "Check the channel before retrying.\n" : "") })),
	]) {
		const f = fixture();
		try {
			f.env.SLACK_USER_TOKEN = "synthetic\nsecret";
			if (row.sub === "canvas") f.file("md", "markdown");
			const args = row.sub === "post" ? ["post", "--channel", "C1", "--text", "hi"] : row.sub === "dm" ? ["dm", "--user", "U1", "--text", "hi"] : ["canvas", "--id", "F1", "--markdown-file", "md"];
			const method = row.sub === "post" ? "chat.postMessage" : row.sub === "dm" ? "conversations.open" : "canvases.edit";
			const r = await f.run(args, [{ method, error: row.error }]);
			assert.equal(r.code, row.code);
			assert.equal(r.stdout, row.code === 4 ? `error=${(row.error as SlackError).code}\n` : "");
			assert.equal(r.stderr, row.err);
			assert.ok(!r.stderr.includes(f.env.SLACK_USER_TOKEN));
		} finally { f.close(); }
	}
});

test("DM missing channel and over-limit text never post; permalink failure stays successful", async () => {
	const f = fixture();
	try {
		const absent = await f.run(["dm", "--user", "U1", "--text", "hi"], [{ method: "conversations.open" }]);
		assert.deepEqual({ code: absent.code, out: absent.stdout, err: absent.stderr }, { code: 4, out: "error=unexpected_response\n", err: "unexpected_response: conversations.open returned no channel.id\n" });
		const long = await f.run(["dm", "--user", "U1", "--text", "x".repeat(4001)], [{ method: "conversations.open", result: { channel: { id: "D1" } } }]);
		assert.equal(long.code, 4);
		assert.equal(long.stdout, "error=text_too_long\n");
		assert.equal(long.stderr, "text_too_long: text is 4001 UTF-16 code units, over the 4000 limit; use thread_body for announcements or slack_upload for documents.\n");
		const warning = await f.run(["post", "--channel", "C1", "--text", "hi"], [{ ...sent }, { method: "chat.getPermalink", error: new SlackError("transport", "synthetic-user") }]);
		assert.equal(warning.code, 0);
		assert.equal(warning.stdout, "ts=100.1\n");
		assert.equal(warning.stderr, "Could not fetch a permalink for this message: <redacted>\n");
	} finally { f.close(); }
});

test("missing credentials and unreadable .env stay pre-send failures", async () => {
	const f = fixture();
	try {
		delete f.env.SLACK_USER_TOKEN;
		const missing = await f.run(["post", "--channel", "C1", "--text", "hi"], []);
		assert.equal(missing.code, 3);
		assert.equal(missing.stdout, "");
		assert.match(missing.stderr, /^missing_token: No Slack user token:/);
		const dryMissing = await f.run([...post, "--dry-run"], []);
		assert.equal(dryMissing.code, 3); assert.equal(dryMissing.stdout, "");
		mkdirSync(join(f.cwd, ".env"));
		const runtime = await f.run(["post", "--channel", "C1", "--text", "hi"], []);
		assert.equal(runtime.code, 1);
		assert.equal(runtime.stdout, "");
		assert.match(runtime.stderr, /^slack failed: /);
		const dryRuntime = await f.run([...post, "--dry-run"], []);
		assert.equal(dryRuntime.code, 1); assert.equal(dryRuntime.stdout, "");
	} finally { f.close(); }
});

test("credentials follow command/env/worktree/primary/user precedence for user, default and bot", async (t) => {
	for (const identity of ["default", "user", "bot"]) {
		for (const winner of identity === "bot" ? ["env", "repo", "primary", "home"] : ["command", "env", "repo", "primary", "home"]) {
			const f = fixture(t);
			const primary = f.cwd;
			execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "--quiet", "--allow-empty", "-m", "fixture"], { cwd: primary });
			const worktree = join(primary, "linked");
			execFileSync("git", ["worktree", "add", "--quiet", "-b", "fixture", worktree], { cwd: primary });
			const cwd = join(worktree, "nested"); mkdirSync(cwd);
			const key = identity === "bot" ? "SLACK_BOT_TOKEN" : "SLACK_USER_TOKEN";
			delete f.env.SLACK_USER_TOKEN; delete f.env.SLACK_BOT_TOKEN;
			const order = ["command", "env", "repo", "primary", "home"];
			const rank = order.indexOf(winner);
			const tokens = Object.fromEntries(order.map((source) => [source, `synthetic-${identity}-${source}`]));
			const command = [process.execPath, "-e", `process.stdout.write(${JSON.stringify(tokens.command)})`];
			f.file("agent/settings.json", JSON.stringify({ quiver: { slack: { userTokenCommand: identity === "bot" ? [process.execPath, "-e", "process.exit(9)"] : rank === 0 ? command : undefined } } }));
			f.env[key] = rank <= 1 ? tokens.env : "";
			writeFileSync(join(worktree, ".env"), `${key}=${rank <= 2 ? tokens.repo : ""}\n`);
			writeFileSync(join(primary, ".env"), `${key}=${rank <= 3 ? tokens.primary : ""}\n`);
			const homeEnv = userConfigEnvPath(f.env)!; mkdirSync(join(homeEnv, ".."), { recursive: true }); writeFileSync(homeEnv, `${key}=${tokens.home}\n`);
			const r = await f.run([...post, ...(identity === "default" ? [] : ["--as", identity])], [{ ...sent }, { ...link }], { cwd });
			assert.equal(r.code, 0, r.stderr); assert.equal(r.stderr, "");
			assert.ok(r.calls.every((call) => call.token === tokens[winner]), `${identity}/${winner}`);
			const dry = await f.run([...post, ...(identity === "default" ? [] : ["--as", identity]), "--dry-run"], [], { cwd });
			assert.equal(dry.code, 0, dry.stderr); assert.equal(dry.stdout, "");
			for (const value of Object.values(tokens)) assert.ok(!(r.stdout + r.stderr).includes(value));
		}
	}
});

test("configured user command is sole-source, times out, and bot never invokes it", async (t) => {
	for (const mode of ["failure", "empty", "timeout"]) {
		const f = fixture(t);
		f.file(".env", "SLACK_USER_TOKEN=synthetic-repo-fallback\n");
		const code = mode === "failure" ? "process.exit(7)" : mode === "empty" ? "" : "setTimeout(() => {}, 10000)";
		f.file("agent/settings.json", JSON.stringify({ quiver: { slack: { userTokenCommand: [process.execPath, "-e", code], userTokenCommandTimeoutSeconds: mode === "timeout" ? 0.01 : 2 } } }));
		const r = await f.run(post, []);
		assert.equal(r.code, 3); assert.equal(r.stdout, ""); assert.match(r.stderr, mode === "empty" ? /missing_token/ : /credential_command_failed/);
		if (mode === "timeout") assert.match(r.stderr, /timed out after 10ms/);
		const dry = await f.run([...post, "--dry-run"], []);
		assert.equal(dry.code, 3); assert.equal(dry.stdout, "");
		const bot = await f.run([...post, "--as", "bot"], [{ ...sent }, { ...link }]);
		assert.equal(bot.code, 0); assert.equal(bot.calls[0].token, "synthetic-bot");
	}
});

test("repo settings and env overlay agent settings, enabled false still opts in", async (t) => {
	for (const overlay of [false, true]) {
		const f = fixture(t);
		f.file("agent/settings.json", JSON.stringify({ quiver: { slack: { enabled: false, userTokenEnv: "AGENT_TOKEN", uploadThresholdChars: 1 } } }));
		f.file(".pi/settings.json", JSON.stringify({ quiver: { slack: { enabled: false, userTokenEnv: "REPO_TOKEN", uploadThresholdChars: 20 } } }));
		f.env.AGENT_TOKEN = "synthetic-agent"; f.env.REPO_TOKEN = "synthetic-repo"; f.env.OVERLAY_TOKEN = "synthetic-overlay";
		if (overlay) { f.env.PI_QUIVER_SLACK_USER_TOKEN_ENV = "OVERLAY_TOKEN"; f.env.PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS = "30"; }
		const body = "a".repeat(overlay ? 25 : 15);
		const r = await f.run(["reply", "--channel", "C123456", "--thread-ts", "100.1", "--text", body], [{ ...sent }, { ...link }]);
		assert.equal(r.code, 0); assert.equal(r.calls[0].token, overlay ? "synthetic-overlay" : "synthetic-repo"); assert.equal(r.calls[0].params.text, body);
		const envOnly = await f.run([...post, "--token-from-env"], [{ ...sent }, { ...link }]);
		assert.equal(envOnly.code, 0); assert.equal(envOnly.calls[0].token, overlay ? "synthetic-overlay" : "synthetic-repo");
	}
});

test("oversize reply uploads unchanged body and prints thread ts, not intro ts", async (t) => {
	const f = fixture(t); f.env.PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS = "3";
	const uploads: { url: string; body: string }[] = [];
	const r = await f.run(["reply", "--channel", "C123456", "--thread-ts", "100.1", "--text", "long body"], [
		{ method: "chat.postMessage", result: { ts: "100.2" } },
		{ method: "files.getUploadURLExternal", result: { upload_url: "https://example.test/upload", file_id: "F123456" } },
		{ method: "files.completeUploadExternal", result: { files: [] } },
	], { uploadBytes: async (url, bytes) => { uploads.push({ url, body: new TextDecoder().decode(bytes) }); } });
	assert.equal(r.code, 0); assert.equal(r.stdout, "ts=100.1 detail_ts=100.2\n"); assert.equal(r.stderr, "");
	assert.deepEqual(uploads, [{ url: "https://example.test/upload", body: "long body" }]);
	assert.deepEqual(r.calls[0].params, { channel: "C123456", text: "Detail attached.", thread_ts: "100.1" });
	assert.equal(r.calls[2].params.thread_ts, "100.1"); assert.equal(r.calls[2].opts?.retry, false);
});

test("detail_failed preserves landed headline only, and reply failure keeps persisted-path stderr", async (t) => {
	for (const reply of [false, true]) {
		const f = fixture(t);
		if (reply) f.env.PI_QUIVER_SLACK_UPLOAD_THRESHOLD_CHARS = "1";
		const args = reply ? ["reply", "--channel", "C123456", "--thread-ts", "100.1", "--text", "body"] : [...post, "--detail", "body"];
		const script: ScriptEntry[] = reply ? [
			{ method: "chat.postMessage", result: { ts: "100.2" } }, { method: "files.getUploadURLExternal", error: new SlackError("transport", "upload failed") },
		] : [{ ...sent }, { ...link }, { method: "chat.postMessage", error: new SlackError("invalid_blocks", "bad blocks") }, { method: "chat.update" }];
		const r = await f.run(args, script);
		assert.equal(r.code, 4); assert.equal(r.stdout, reply ? "error=detail_failed\n" : "ts=100.1 error=detail_failed\n");
		assert.match(r.stderr, /detail_failed:/); assert.match(r.stderr, /saved to .*detail\.md/); assert.ok(!r.stderr.includes("Check the channel before retrying."));
	}
});


test("canvas JSON transport, ok:false errors and raw non-JSON mutation responses", async (t) => {
	const original = globalThis.fetch;
	try {
		for (const kind of ["canvas", "definitive", "non-json", "rate-limit"]) {
			const f = fixture(t); f.file("body", "# markdown\n");
			let requests = 0;
			globalThis.fetch = async (input, init) => {
				requests++;
				assert.match(String(input), kind === "canvas" ? /canvases.edit$/ : /chat.postMessage$/);
				assert.equal(new Headers(init?.headers).get("content-type"), "application/json");
				if (kind === "canvas") assert.deepEqual(JSON.parse(String(init?.body)), { canvas_id: "F123456", changes: [{ operation: "replace", document_content: { type: "markdown", markdown: "# markdown\n" } }] });
				if (kind === "rate-limit") return new Response("", { status: 429, headers: { "retry-after": "0" } });
				return kind === "non-json" ? new Response("not JSON") : Response.json(kind === "definitive" ? { ok: false, error: "channel_not_found" } : { ok: true });
			};
			const r = await f.run(kind === "canvas" ? ["canvas", "--id", "F123456", "--markdown-file", "body"] : post, [], { apiCall: makeApiCall() });
			assert.equal(requests, kind === "rate-limit" ? 2 : 1); assert.equal(r.code, kind === "canvas" ? 0 : kind === "definitive" || kind === "rate-limit" ? 4 : 5);
			assert.equal(r.stdout, kind === "canvas" ? "canvas=F123456\n" : kind === "definitive" ? "error=channel_not_found\n" : kind === "rate-limit" ? "error=rate_limited\n" : "");
			if (kind === "definitive") {
				assert.equal(r.stderr, "channel_not_found; check the channel ID and that the token's user is a member of it\n");
				assert.doesNotMatch(r.stderr, /slack_cache_refresh|codemode|tools\./);
			}
			if (kind === "non-json") assert.match(r.stderr, /Check the channel before retrying\.\n$/);
		}
	} finally { globalThis.fetch = original; }
});

test("exit codes distinguish missing acknowledgements, explicit rejections and dropped bodies", async (t) => {
	const f = fixture(t);
	const target = ["--channel", "C1", "--ts", "1"];
	for (const [command, flags, response, code, stdout] of [
		["delete", target, Response.json({}), 5, ""],
		["pin", target, Response.json({}), 5, ""],
		["update", [...target, "--text", "edit"], Response.json({ ts: "1" }), 5, ""],
		["update", [...target, "--text", "edit"], Response.json({ ok: false, error: "edit_window_closed" }), 4, "error=edit_window_closed\n"],
		["pin", target, new Response(null, { status: 503 }), 4, "error=http_503\n"],
		["delete", target, undefined, 5, ""],
		["thread", [...target, "--raw"], undefined, 4, "error=transport\n"],
		["search", ["--query", "test"], undefined, 4, "error=transport\n"],
		["download", ["--file", "F1"], undefined, 4, "error=transport\n"],
		["cache-refresh", [], undefined, 4, "error=transport\n"],
	] as const) {
		const fetch = t.mock.method(globalThis, "fetch", async () => response ?? new Response(new ReadableStream({
			pull() { throw new Error("connection lost after headers"); },
		})));
		const r = await f.run([command, ...flags], [], { apiCall: cli.cliApiCall(command) });
		fetch.mock.restore();
		assert.equal(r.code, code, `${command}: ${r.stderr}`);
		assert.equal(r.stdout, stdout);
	}
});

test("exit codes preserve acknowledged mutations when a permalink lookup fails", async (t) => {
	const f = fixture(t);
	for (const [command, kind, permalink] of [
		["update", "transport failure", undefined],
		["pin", "transport failure", undefined],
		["update", "missing URL", { ok: true }],
		["pin", "missing URL", { ok: true }],
		["pin", "empty URL", { ok: true, permalink: "" }],
	] as const) {
		const row = `${command}: ${kind}`;
		const mutation = command === "update" ? "chat.update" : "pins.add";
		const fetch = t.mock.method(globalThis, "fetch", async (input: string) => {
			if (input.endsWith(`/${mutation}`)) return Response.json({ ok: true, ts: "1" });
			if (permalink === undefined) throw new Error(f.env.SLACK_USER_TOKEN);
			return Response.json(permalink);
		});
		const r = await f.run([command, "--channel", "C1", "--ts", "1", ...(command === "update" ? ["--text", "x"] : [])], [], { apiCall: cli.cliApiCall(command) });
		fetch.mock.restore();
		assert.deepEqual(fetch.mock.calls.map(({ arguments: [input] }) => new URL(String(input)).pathname), [`/api/${mutation}`, `/api/${link.method}`], row);
		assert.equal(r.code, 0, row);
		assert.equal(r.stdout, "ts=1\n", row);
		assert.match(r.stderr, /^Could not fetch a permalink for this message: [^\n]+\n$/, row);
		if (permalink === undefined) assert.match(r.stderr, /<redacted>/, row);
	}
});

test("settings lint warnings remain nonfatal and are buffered for token redaction", async (t) => {
	const f = fixture(t);
	const token = f.env.SLACK_USER_TOKEN!;
	f.file("agent/settings.json", JSON.stringify({ fastMode: false, quiver: { slack: { [token]: true } } }));
	const r = await f.run(post, [{ ...sent }, { ...link }]);
	assert.equal(r.code, 0); assert.match(r.stderr, /<redacted>/); assert.match(r.stderr, /unknown/i); assert.match(r.stderr, /"fastMode" at top level - move under "quiver"/);
});

test("all result fields pass through literal token redaction", async (t) => {
	const f = fixture(t);
	f.env.SLACK_USER_TOKEN = "synthetic\nsecret";
	const r = await f.run(post, [
		{ method: "chat.postMessage", result: { ts: "synthetic\nsecret" } },
		{ method: "chat.getPermalink", result: { permalink: "https://example.test/synthetic\nsecret" } },
	]);
	assert.equal(r.code, 0);
	assert.equal(r.stdout, "ts=<redacted> permalink=https://example.test/<redacted>\n");
	assert.equal(r.stderr, "");
});

for (const sub of ["post", "dm", "reply"]) test(`bot ${sub} sends full text through the hard limit and rejects above it`, async (t) => {
	const f = fixture(t);
	const target = sub === "dm" ? ["--user", "U1"] : ["--channel", "C1", ...(sub === "reply" ? ["--thread-ts", "99.1"] : [])];
	for (const text of ["x".repeat(4001), "\n" + "x".repeat(39999), "\uD83D\uDE00".repeat(20000) + "x"]) {
		const args = [sub, ...target, "--text", text, "--as", "bot"];
		const oversized = text.length > 40000;
		const dry = await f.run([...args, "--dry-run"], []);
		assert.equal(dry.code, oversized ? 2 : 0, dry.stderr);
		const script: ScriptEntry[] = sub === "dm" ? [{ method: "conversations.open", result: { channel: { id: "D1" } } }] : [];
		if (!oversized) script.push({ ...sent }, { ...link });
		const live = await f.run(args, script, { uploadBytes: async () => { assert.fail("bot text must not upload"); } });
		assert.equal(live.code, oversized ? 4 : 0, live.stderr);
		if (oversized) {
			assert.equal(live.stdout, "error=text_too_long\n");
			assert.match(live.stderr, /40000 limit/);
			assert.match(dry.stderr, /40000 limit/);
		} else {
			assert.equal(live.calls.find((c) => c.method === "chat.postMessage")?.params.text, text);
			assert.equal(live.calls[0].token, "synthetic-bot");
		}
	}
});
