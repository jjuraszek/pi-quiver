import { test } from "node:test";
import * as naming from "../extensions/session-name.ts";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
import {
	coerce,
	toTabLabel,
	stripSkillBodies,
	buildConversationText,
	isGhosttyActive,
	parseGeneratedName,
	applyDenyList,
	shouldRevisit,
	countRoundTrips,
	buildNamingPrompt,
	parseRevisitReply,
	installSessionName,
	KEEP,
	withAuthBaseUrl,
} from "../extensions/session-name.ts";

test("stripSkillBodies: collapses skill body to [skill: name], preserves trailing args", () => {
	const body = "x".repeat(16_000);
	const text = `<skill name="brainstorming" foo="bar">${body}</skill> refine ticket ABC-123`;
	const out = stripSkillBodies(text);
	assert.equal(out, "[skill: brainstorming] refine ticket ABC-123");
	assert.ok(!out.includes("xxxx"), "skill body must be gone");
});

test("stripSkillBodies: handles multiple skill blocks", () => {
	const text = `<skill name="a">aaa</skill> mid <skill name="b">bbb</skill> end`;
	assert.equal(stripSkillBodies(text), "[skill: a] mid [skill: b] end");
});

test("stripSkillBodies: text without skill tags is untouched", () => {
	assert.equal(stripSkillBodies("plain user text"), "plain user text");
});

test("buildConversationText: initial naming uses the opening context", () => {
	const entries = [
		{ type: "message", message: { role: "user", content: "opening task" } },
		{ type: "message", message: { role: "assistant", content: "later discovery" } },
	];
	const ctx = { sessionManager: { getEntries: () => entries } };
	assert.equal(buildConversationText(ctx as never, 18), "User: opening task");
});

test("buildConversationText: revisiting uses the most recent context", () => {
	const entries = [
		{ type: "message", message: { role: "user", content: "opening task" } },
		{ type: "message", message: { role: "assistant", content: "later discovery" } },
	];
	const ctx = { sessionManager: { getEntries: () => entries } };
	assert.equal(buildConversationText(ctx as never, 26, true), "Assistant: later discovery");
});

test("toTabLabel: caps to maxWords (default 4)", () => {
	assert.equal(toTabLabel("one two three four five six"), "one two three four");
	assert.equal(toTabLabel("alpha beta", 1), "alpha");
	assert.equal(toTabLabel("just three words here", 10), "just three words here");
});

test("toTabLabel: strips control chars and collapses whitespace", () => {
	assert.equal(toTabLabel("refine\tABC-123\n\nticket"), "refine ABC-123 ticket");
	assert.equal(toTabLabel("  padded   words  "), "padded words");
});

test("toTabLabel: a digits-only label becomes #<digits>, typed and prefixed IDs are untouched", () => {
	assert.equal(toTabLabel("1234"), "#1234");
	assert.equal(toTabLabel("PR 1234"), "PR 1234");
	assert.equal(toTabLabel("PR#123 for A-123"), "PR#123 for A-123");
	assert.equal(toTabLabel("#1234"), "#1234");
	assert.equal(toTabLabel("Refine ABC-123"), "Refine ABC-123");
});

test("coerce: boolean shorthand enables/disables everything", () => {
	for (const value of [true, false]) {
		assert.deepEqual(coerce(value), { enabled: value, ghosttyTab: value, herdrTab: value, rexTab: value });
	}
});

test("coerce: object branch reads herdrTab independently of ghosttyTab", () => {
	assert.deepEqual(coerce({ ghosttyTab: false, herdrTab: true }), { ghosttyTab: false, herdrTab: true });
	assert.deepEqual(coerce({ ghosttyTab: true, herdrTab: false }), { ghosttyTab: true, herdrTab: false });
});

test("coerce: rules/deny accept string arrays, trimmed and de-blanked", () => {
	assert.deepEqual(coerce({ deny: ["acme corp", "  spaced  ", ""] }), {
		deny: ["acme corp", "spaced"],
	});
	assert.deepEqual(coerce({ rules: ["Lead with the ticket id"] }), {
		rules: ["Lead with the ticket id"],
	});
});

test("coerce: rules/deny reject non-string members wholesale", () => {
	assert.deepEqual(coerce({ deny: ["ok", 42] }), {});
	assert.deepEqual(coerce({ rules: "not an array" }), {});
});

test("coerce: revisit knobs accept non-negative integers only", () => {
	assert.deepEqual(coerce({ revisitFirstTurn: 10, revisitEveryTurns: 100 }), {
		revisitFirstTurn: 10,
		revisitEveryTurns: 100,
	});
	assert.deepEqual(coerce({ revisitFirstTurn: 0 }), { revisitFirstTurn: 0 });
	assert.deepEqual(coerce({ revisitFirstTurn: -1, revisitEveryTurns: 1.5 }), {});
	assert.deepEqual(coerce({ revisitEveryTurns: "100" }), {});
});

test("applyDenyList: no patterns is a passthrough", () => {
	assert.equal(applyDenyList("Fix AcmeCorp login bug", []), "Fix AcmeCorp login bug");
});

test("applyDenyList: one phrase catches spaced, jammed, and cased spellings", () => {
	const deny = ["acme corp"];
	assert.equal(applyDenyList("Fix AcmeCorp login bug", deny), "Fix login bug");
	assert.equal(applyDenyList("Fix Acme Corp login bug", deny), "Fix login bug");
	assert.equal(applyDenyList("Fix ACME  CORP login bug", deny), "Fix login bug");
});

test("applyDenyList: respects word boundaries", () => {
	assert.equal(applyDenyList("Fix acmecorporate parser", ["acme corp"]), "Fix acmecorporate parser");
	assert.equal(applyDenyList("Fix supracme corp parser", ["acme corp"]), "Fix supracme corp parser");
});

test("applyDenyList: tidies the seam left behind", () => {
	assert.equal(applyDenyList("Acme Corp - login bug", ["acme corp"]), "login bug");
	assert.equal(applyDenyList("Fix - Acme Corp - login", ["acme corp"]), "Fix - login");
	assert.equal(applyDenyList("login bug (Acme Corp)", ["acme corp"]), "login bug");
});

test("applyDenyList: regex metacharacters are literal, not patterns", () => {
	assert.equal(applyDenyList("Fix a.b.c parser", ["a.b.c"]), "Fix parser");
	assert.equal(applyDenyList("Fix axbxc parser", ["a.b.c"]), "Fix axbxc parser");
	assert.equal(applyDenyList("Fix parser", ["(unclosed"]), "Fix parser");
});

test("applyDenyList: uses a safe fallback when stripping would empty it", () => {
	assert.equal(applyDenyList("Acme Corp", ["acme corp"]), "Session");
	assert.equal(applyDenyList("  Acme Corp  ", ["acme corp"]), "Session");
});

test("applyDenyList: Unicode letters get real word boundaries", () => {
	assert.equal(applyDenyList("Fix café parser", ["café"]), "Fix parser");
	assert.equal(applyDenyList("Fix cafés parser", ["café"]), "Fix cafés parser");
});

test("applyDenyList: applies every phrase", () => {
	assert.equal(applyDenyList("Fix Acme Foo login", ["acme", "foo"]), "Fix login");
});

test("shouldRevisit: fires when the first turn, then each multiple, is crossed", () => {
	const cfg = { revisitFirstTurn: 10, revisitEveryTurns: 100 };
	assert.deepEqual(
		[1, 9, 10, 11, 99, 100, 101, 200, 300].map((n) => shouldRevisit(n - 1, n, cfg)),
		[false, false, true, false, false, true, false, true, true],
	);
});

test("shouldRevisit: a multi-turn run that jumps past a cadence point still fires", () => {
	const cfg = { revisitFirstTurn: 10, revisitEveryTurns: 100 };
	assert.equal(shouldRevisit(3, 37, cfg), true, "crossed firstTurn=10 inside one run");
	assert.equal(shouldRevisit(37, 143, cfg), true, "crossed every=100 inside one run");
	assert.equal(shouldRevisit(11, 99, cfg), false, "no point inside (11, 99]");
	assert.equal(shouldRevisit(100, 199, cfg), false, "no point inside (100, 199]");
	assert.equal(shouldRevisit(99, 300, cfg), true, "multiple points collapse to one fire");
});

test("shouldRevisit: either knob at 0 disables only its own trigger", () => {
	assert.equal(shouldRevisit(9, 10, { revisitFirstTurn: 0, revisitEveryTurns: 100 }), false);
	assert.equal(shouldRevisit(99, 100, { revisitFirstTurn: 0, revisitEveryTurns: 100 }), true);
	assert.equal(shouldRevisit(9, 10, { revisitFirstTurn: 10, revisitEveryTurns: 0 }), true);
	assert.equal(shouldRevisit(99, 100, { revisitFirstTurn: 10, revisitEveryTurns: 0 }), false);
});

test("shouldRevisit: never fires at or below zero round trips, nor going backwards", () => {
	const cfg = { revisitFirstTurn: 10, revisitEveryTurns: 100 };
	assert.equal(shouldRevisit(-1, 0, cfg), false);
	assert.equal(shouldRevisit(-6, -5, cfg), false);
	assert.equal(shouldRevisit(100, 100, cfg), false);
	assert.equal(shouldRevisit(200, 100, cfg), false);
});

test("countRoundTrips: counts assistant messages only", () => {
	const entries = [
		{ type: "message", message: { role: "user" } },
		{ type: "message", message: { role: "assistant" } },
		{ type: "message", message: { role: "toolResult" } },
		{ type: "message", message: { role: "assistant" } },
		{ type: "summary", message: { role: "assistant" } },
	];
	const ctx = { sessionManager: { getEntries: () => entries } };
	assert.equal(countRoundTrips(ctx as never), 2);
});

test("countRoundTrips: empty transcript is zero", () => {
	const ctx = { sessionManager: { getEntries: () => [] } };
	assert.equal(countRoundTrips(ctx as never), 0);
});

test("buildNamingPrompt: user rules land after the built-ins so they win", () => {
	const prompt = buildNamingPrompt("User: hi", { rules: ["Never lead with a verb"] });
	const builtIn = prompt.indexOf("- Lead with an action verb");
	const custom = prompt.indexOf("- Never lead with a verb");
	assert.ok(builtIn > -1 && custom > builtIn, "custom rule must follow the built-in it overrides");
});

test("buildNamingPrompt: typed-ID rule follows the preserve-IDs rule and precedes user rules", () => {
	const prompt = buildNamingPrompt("User: hi", { rules: ["Never lead with a verb"] });
	const preserve = prompt.indexOf("- Preserve ticket/issue IDs");
	const typed = prompt.indexOf("- If the whole TAB would be just an ID, say what it is: PR 1234, issue 123, ticket ABC-123. Include the PR's referenced ticket in SESSION and TAB: PR#123 for A-123. Never reply with digits only.");
	const custom = prompt.indexOf("- Never lead with a verb");
	assert.ok(preserve > -1 && typed > preserve && custom > typed, "order: preserve-IDs, typed-ID, user rule");
});

test("buildNamingPrompt: no current name means no KEEP option offered", () => {
	const prompt = buildNamingPrompt("User: hi");
	assert.ok(!prompt.includes("KEEP"));
	assert.ok(prompt.includes("<conversation>\nUser: hi\n</conversation>"));
});

test("buildNamingPrompt: a current name turns it into a revisit", () => {
	const prompt = buildNamingPrompt("User: hi", { currentName: "Refine ABC-123" });
	assert.ok(prompt.includes("This session is already named: Refine ABC-123"));
	assert.ok(prompt.includes("KEEP"));
});

test("parseRevisitReply: KEEP verdict, tolerant of casing and punctuation", () => {
	assert.equal(parseRevisitReply("KEEP"), KEEP);
	assert.equal(parseRevisitReply("  keep  "), KEEP);
	assert.equal(parseRevisitReply("*KEEP*"), KEEP);
});

test("parseRevisitReply: KEEP on one line does not swallow a proposed name", () => {
	assert.deepEqual(
		parseRevisitReply("I considered KEEP.\nSESSION: Rename stale session\nTAB: Rename Session"),
		{ sessionName: "Rename stale session", tabLabel: "Rename Session" },
	);
});

test("parseRevisitReply: a real name still parses", () => {
	assert.deepEqual(parseRevisitReply("SESSION: Add fetch retry\nTAB: Fetch Retry"), {
		sessionName: "Add fetch retry",
		tabLabel: "Fetch Retry",
	});
});

test("parseRevisitReply: unparseable reply is undefined, not a rename", () => {
	assert.equal(parseRevisitReply("I am not sure what to do here"), undefined);
});

test("parseRevisitReply: a name merely mentioning keep is not a KEEP verdict", () => {
	assert.deepEqual(parseRevisitReply("SESSION: Keep alive probe fix\nTAB: Keepalive"), {
		sessionName: "Keep alive probe fix",
		tabLabel: "Keepalive",
	});
});

type Hook = (event: any, ctx: any) => Promise<void>;

function extensionHarness(
	generated: Array<typeof KEEP | { sessionName: string; tabLabel: string }>,
	settingsOverride?: Record<string, unknown>,
	controlledGenerate?: Parameters<typeof installSessionName>[1],
) {
	const cwd = mkdtempSync(join(tmpdir(), "session-name-test-"));
	mkdirSync(join(cwd, ".pi"));
	writeFileSync(
		join(cwd, ".pi", "settings.json"),
		JSON.stringify({
			quiver: {
				sessionAutoName: {
					enabled: true,
					ghosttyTab: false,
					rexTab: false,
					rules: ["Lead with the ticket id"],
					deny: ["grid strong"],
					revisitFirstTurn: 10,
					revisitEveryTurns: 100,
					...settingsOverride,
				},
			},
		}),
	);
	const hooks = new Map<string, Hook>();
	const commands = new Map<string, (args: string, ctx: unknown) => unknown>();
	const entries: any[] = [];
	const notifications: string[] = [];
	const titles: string[] = [];
	let name: string | undefined;
	const pi: any = {
		on: (event: string, hook: Hook) => hooks.set(event, hook),
		registerCommand: (cmdName: string, spec: { handler: (args: string, ctx: unknown) => unknown }) => {
			commands.set(cmdName, spec.handler);
		},
		setSessionName: (next: string) => { name = next; },
		getSessionName: () => name,
		appendEntry: (customType: string, data: unknown) => {
			entries.push({ type: "custom", customType, data });
		},
	};
	const ctx: any = {
		cwd,
		hasUI: true,
		mode: "tui",
		ui: {
			notify: (message: string) => notifications.push(message),
			setTitle: (title: string) => titles.push(title),
		},
		sessionManager: { getEntries: () => entries },
	};
	const generate = async () => generated.shift();
	const installed = installSessionName(pi, controlledGenerate ?? generate);
	// agent_settled fires the revisit detached so it never holds anything up;
	// tests drive the hook then await settlement explicitly.
	const runAgentSettled = async (currentInstalled = installed) => {
		await hooks.get("agent_settled")!({}, ctx);
		await currentInstalled.revisitSettled();
	};
	return {
		installed,
		ctx,
		entries,
		hooks,
		commands,
		notifications,
		titles,
		runAgentSettled,
		getName: () => name,
		setExternalName: (next: string | undefined) => { name = next; },
		destroy: () => rmSync(cwd, { recursive: true, force: true }),
	};
}

// Scriptable Herdr fake: holds one tab table, answers tab.get/list/rename
// with the real nested envelope, and records every rename.
function fakeHerdr(
	tabs: Array<{ tab_id: string; workspace_id: string; label: string; number: number }>,
	opts: { delayMs?: number; beforeReply?: (method: string) => Promise<void> } = {},
) {
	const dir = mkdtempSync(join(tmpdir(), "session-name-herdr-"));
	const clientPath = process.platform === "win32"
		? `pi-quiver-sn-herdr-${process.pid}-${Math.random().toString(36).slice(2)}`
		: join(dir, "herdr.sock");
	const listenPath = process.platform === "win32" ? `\\\\.\\pipe\\${clientPath}` : clientPath;
	const renames: Array<{ tab_id: string; label: string }> = [];
	// Every incoming method, in arrival order, so overlap/serialization tests
	// can assert on the exact read/write sequence rather than just outcomes.
	const requests: string[] = [];
	let failReads = false;
	const server = net.createServer((conn) => {
		let buf = "";
		conn.on("data", (chunk) => {
			buf += chunk.toString("utf8");
			let nl: number;
			while ((nl = buf.indexOf("\n")) !== -1) {
				const msg = JSON.parse(buf.slice(0, nl));
				buf = buf.slice(nl + 1);
				requests.push(msg.method);
				const reply = (body: Record<string, unknown>) => conn.write(`${JSON.stringify({ id: msg.id, ...body })}\n`);
				const respond = async () => {
					if (msg.method !== "tab.rename") await opts.beforeReply?.(msg.method);
					if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
					const found = tabs.find((t) => t.tab_id === msg.params?.tab_id);
					if (failReads && msg.method !== "tab.rename") {
						reply({ error: { code: "unavailable", message: "scripted failure" } });
					} else if (msg.method === "tab.get") {
						found ? reply({ result: { type: "tab_info", tab: found } }) : reply({ error: { code: "not_found", message: "no tab" } });
					} else if (msg.method === "tab.list") {
						reply({ result: { type: "tab_list", tabs } });
					} else if (msg.method === "tab.rename") {
						if (!found) { reply({ error: { code: "not_found", message: "no tab" } }); return; }
						found.label = String(msg.params.label);
						renames.push({ tab_id: found.tab_id, label: found.label });
						await opts.beforeReply?.(msg.method);
						reply({ result: { type: "tab_info", tab: found } });
					}
				};
				respond();
			}
		});
	});
	const listening = new Promise<void>((resolve) => server.listen(listenPath, resolve));
	return {
		clientPath, listening, tabs, renames, requests,
		setFailReads: (v: boolean) => { failReads = v; },
		close: async () => { await new Promise((resolve) => server.close(resolve)); rmSync(dir, { recursive: true, force: true }); },
	};
}

// Activates isGhosttyActive() (TTY + a Ghostty env marker) and captures
// process.stdout.write calls so OSC tab-title writes are observable without
// leaking escape sequences into the test runner's own output.
function withGhosttyEnv() {
	const saved = {
		TERM_PROGRAM: process.env.TERM_PROGRAM,
		TERM: process.env.TERM,
		GHOSTTY_RESOURCES_DIR: process.env.GHOSTTY_RESOURCES_DIR,
		GHOSTTY_BIN_DIR: process.env.GHOSTTY_BIN_DIR,
	};
	const savedTTY = process.stdout.isTTY;
	const savedWrite = process.stdout.write;
	const writes: string[] = [];
	process.env.TERM_PROGRAM = "ghostty";
	process.stdout.isTTY = true;
	(process.stdout as unknown as { write: (chunk: unknown) => boolean }).write = (chunk: unknown) => {
		writes.push(String(chunk));
		return true;
	};
	return {
		writes,
		restore: () => {
			for (const [k, v] of Object.entries(saved)) {
				if (v === undefined) delete process.env[k as keyof typeof saved];
				else process.env[k as keyof typeof saved] = v;
			}
			process.stdout.isTTY = savedTTY;
			process.stdout.write = savedWrite;
		},
	};
}

function withRexEnv() {
	const saved = { TERM_PROGRAM: process.env.TERM_PROGRAM, REX_BLOCK: process.env.REX_BLOCK };
	const savedTTY = process.stdout.isTTY;
	process.env.TERM_PROGRAM = "rex";
	delete process.env.REX_BLOCK;
	process.stdout.isTTY = true;
	return () => {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		process.stdout.isTTY = savedTTY;
	};
}

// Points the process at the fake Herdr pane; returns a restore function.
function withHerdrEnv(clientPath: string, tabId: string) {
	const saved = {
		HERDR_ENV: process.env.HERDR_ENV,
		HERDR_TAB_ID: process.env.HERDR_TAB_ID,
		HERDR_SOCKET_PATH: process.env.HERDR_SOCKET_PATH,
	};
	const savedTTY = process.stdout.isTTY;
	process.env.HERDR_ENV = "1";
	process.env.HERDR_TAB_ID = tabId;
	process.env.HERDR_SOCKET_PATH = clientPath;
	process.stdout.isTTY = true;
	return () => {
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[k as keyof typeof saved];
			else process.env[k as keyof typeof saved] = v;
		}
		process.stdout.isTTY = savedTTY;
	};
}

function addRoundTrips(entries: any[], count: number): void {
	const current = entries.filter((entry) => entry.type === "message" && entry.message.role === "assistant").length;
	for (let n = current; n < count; n++) {
		entries.push({ type: "message", message: { role: "assistant", content: `turn ${n + 1}` } });
	}
}

test("isRexActive: either Rex marker requires a TTY", () => {
	for (const env of [{ TERM_PROGRAM: "rex" }, { REX_BLOCK: "block:1" }]) {
		assert.equal(naming.isRexActive(env, true), true);
		assert.equal(naming.isRexActive(env, false), false);
	}
	for (const env of [{}, { TERM_PROGRAM: "iTerm.app" }, { REX_BLOCK: "" }]) {
		assert.equal(naming.isRexActive(env, true), false);
	}
});

test("Rex sync: auto-name, turn, revisit and manual rename write only short labels", async () => {
	const h = extensionHarness([
		{ sessionName: "Investigate login failures", tabLabel: "GridStrong Login" },
		{ sessionName: "Review pull request 42", tabLabel: "42" },
	], { rexTab: true, herdrTab: false });
	const restore = withRexEnv();
	try {
		await h.hooks.get("session_start")!({}, h.ctx);
		await h.hooks.get("agent_end")!({}, h.ctx);
		await h.installed.initialSettled();
		assert.deepEqual(h.titles, ["Login"]);
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(h.titles, ["Login", "Login"]);
		addRoundTrips(h.entries, 10);
		await h.runAgentSettled();
		assert.deepEqual(h.titles, ["Login", "Login", "#42"]);

		delete process.env.TERM_PROGRAM;
		process.env.REX_BLOCK = "block:1";
		await h.commands.get("session-name")!("Review GridStrong login retry logic again", h.ctx);
		assert.deepEqual(h.titles, ["Login", "Login", "#42", "Review login retry logic"]);
	} finally {
		restore();
		h.destroy();
	}
});

for (const scenario of ["manual only", "off", "rpc", "print", "no UI", "no setter", "no TTY", "other terminal", "blank"]) {
	test(`Rex sync: ${scenario}`, async (t) => {
		const timers = t.mock.method(globalThis, "setTimeout");
		const h = extensionHarness([], { enabled: scenario !== "manual only", rexTab: scenario !== "off", herdrTab: false });
		const restore = withRexEnv();
		try {
			if (scenario === "rpc" || scenario === "print") h.ctx.mode = scenario;
			if (scenario === "no UI") h.ctx.hasUI = false;
			if (scenario === "no setter") delete h.ctx.ui.setTitle;
			if (scenario === "no TTY") process.stdout.isTTY = false;
			if (scenario === "other terminal") {
				process.env.TERM_PROGRAM = "iTerm.app";
				process.env.REX_BLOCK = "";
			}
			await h.hooks.get("session_start")!({}, h.ctx);
			await h.hooks.get("turn_start")!({}, h.ctx);
			assert.deepEqual(h.titles, []);
			await h.commands.get("session-name")!(scenario === "blank" ? "   " : "42", h.ctx);
			if (scenario === "blank") {
				h.setExternalName("   ");
				await h.hooks.get("turn_start")!({}, h.ctx);
			}
			await h.hooks.get("session_start")!({}, h.ctx);
			assert.equal(timers.mock.callCount(), 0);
			assert.deepEqual(h.titles, scenario === "manual only" ? ["#42"] : []);
		} finally {
			restore();
			h.destroy();
		}
	});
}

for (const rexTab of [true, false]) {
	test(`Rex sync: turn_start filters external renames only for Rex with rexTab=${rexTab}`, async () => {
		const fake = fakeHerdr([{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 }]);
		await fake.listening;
		const h = extensionHarness([], { rexTab, ghosttyTab: true, herdrTab: true, deny: ["Acme"] });
		const restoreHerdr = withHerdrEnv(fake.clientPath, "w1:t1");
		const restoreRex = withRexEnv();
		process.env.REX_BLOCK = "block:1";
		try {
			await h.hooks.get("session_start")!({}, h.ctx);
			h.setExternalName("Acme 42");
			for (let turn = 0; turn < 2; turn++) {
				const ghostty = withGhosttyEnv();
				let sync;
				try {
					sync = h.hooks.get("turn_start")!({}, h.ctx);
				} finally {
					ghostty.restore();
				}
				await sync;
				assert.deepEqual(ghostty.writes, ["\u001b]2;Acme 42\u0007"]);
			}
			assert.deepEqual(fake.renames, [{ tab_id: "w1:t1", label: "Acme 42" }]);
			assert.deepEqual(h.titles, rexTab ? ["#42", "#42"] : []);
		} finally {
			restoreRex();
			restoreHerdr();
			h.destroy();
			await fake.close();
		}
	});
}

test("Rex resume: deferred title wins after Pi writes, and the next turn recovers from a late write", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const h = extensionHarness([], { rexTab: true, herdrTab: false });
	const restore = withRexEnv();
	try {
		h.setExternalName("GridStrong 42");
		const startup = Proxy.revocable(h.ctx, {});
		await h.hooks.get("session_start")!({}, startup.proxy);
		startup.revoke();
		assert.deepEqual(h.titles, ["#42"]);
		await h.hooks.get("session_info_changed")!({}, h.ctx); // delayed echo of our write
		h.ctx.ui.setTitle("Pi title");
		t.mock.timers.tick(1);
		assert.deepEqual(h.titles, ["#42", "Pi title", "#42"]);

		await h.hooks.get("session_start")!({}, h.ctx);
		t.mock.timers.tick(1); // another startup handler yielded before Pi wrote
		h.ctx.ui.setTitle("Late Pi title");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(h.titles.slice(3), ["#42", "#42", "Late Pi title", "#42"]);
	} finally {
		restore();
		h.destroy();
	}
});

for (const event of ["manual", "rename", "clear", "turn_start", "session_start", "session_shutdown"]) {
	test(`Rex resume: ${event} cancels the unreferenced startup timer`, async (t) => {
		const timers = t.mock.method(globalThis, "setTimeout");
		const clears = t.mock.method(globalThis, "clearTimeout");
		const h = extensionHarness([], { rexTab: true, herdrTab: false });
		const restore = withRexEnv();
		try {
			h.setExternalName("Earlier session");
			await h.hooks.get("session_start")!({}, h.ctx);
			assert.equal(timers.mock.callCount(), 1);
			const timer = timers.mock.calls[0];
			assert.equal(timer.arguments[1], 0);
			assert.equal(timer.result?.hasRef(), false);
			if (event === "manual") {
				await h.commands.get("session-name")!("New name", h.ctx);
			} else if (event === "rename" || event === "clear") {
				h.setExternalName(event === "clear" ? undefined : "New name");
				await h.hooks.get("session_info_changed")!({}, h.ctx);
			} else {
				if (event === "session_start") h.setExternalName(undefined);
				await h.hooks.get(event)!({}, h.ctx);
			}
			assert.ok(clears.mock.calls.some(call => call.arguments[0] === timer.result));
			assert.equal(timers.mock.callCount(), 1);
		} finally {
			restore();
			h.destroy();
		}
	});
}

for (const change of ["shutdown", "rename", "rename after scheduling"]) {
	test(`Rex resume: ${change} invalidates the reflected name`, async (t) => {
		t.mock.timers.enable({ apis: ["setTimeout"] });
		const timers = t.mock.method(globalThis, "setTimeout");
		const h = extensionHarness([], { rexTab: true, herdrTab: false });
		const restore = withRexEnv();
		try {
			h.setExternalName("Earlier session");
			const starting = h.hooks.get("session_start")!({}, h.ctx);
			if (change === "rename after scheduling") await starting;
			if (change === "shutdown") await h.hooks.get("session_shutdown")!({}, h.ctx);
			else h.setExternalName("Later session");
			await starting;
			assert.equal(timers.mock.callCount(), change === "rename after scheduling" ? 1 : 0);
			t.mock.timers.tick(1);
			assert.deepEqual(h.titles, ["Earlier session"]);
		} finally {
			restore();
			h.destroy();
		}
	});
}

test("installed extension: auto names revisit silently and retain provenance across resume", async () => {
	const h = extensionHarness([
		{ sessionName: "GridStrong setup", tabLabel: "GridStrong" },
		{ sessionName: "E-42 naming rules", tabLabel: "E-42 names" },
		{ sessionName: "E-42 mature context", tabLabel: "E-42 context" },
	]);
	try {
		await h.hooks.get("session_start")!({}, h.ctx);
		await h.hooks.get("agent_end")!({}, h.ctx);
		await h.installed.initialSettled();
		assert.equal(h.getName(), "setup", "deny list cleans the initial auto name");

		addRoundTrips(h.entries, 10);
		await h.runAgentSettled();
		assert.equal(h.getName(), "E-42 naming rules");

		// A new extension instance models process/session resume. Persisted
		// provenance keeps this machine-authored, so round trip 100 may replace it.
		const resumed = installSessionName(
			{
				on: (event: string, hook: Hook) => h.hooks.set(event, hook),
				registerCommand: () => {},
				setSessionName: (next: string) => h.setExternalName(next),
				getSessionName: h.getName,
				appendEntry: (customType: string, data: unknown) => {
					h.entries.push({ type: "custom", customType, data });
				},
			} as never,
			async () => ({ sessionName: "E-42 mature context", tabLabel: "E-42 context" }),
		);
		await h.hooks.get("session_start")!({}, h.ctx);
		addRoundTrips(h.entries, 100);
		await h.runAgentSettled(resumed);
		assert.equal(h.getName(), "E-42 mature context");
	} finally {
		h.destroy();
	}
});

test("installed extension: agent_settled returns before the revisit LLM call resolves", async () => {
	const h = extensionHarness([]);
	try {
		await h.hooks.get("session_start")!({}, h.ctx);
		h.setExternalName("E-42 naming rules");
		addRoundTrips(h.entries, 10);
		// The empty harness queue makes generate resolve undefined, but the
		// property under test is the handler itself: it must complete without
		// waiting on the generate promise, so a slow provider call never holds
		// up whatever the host does after the agent settles.
		const settled = h.hooks.get("agent_settled")!({}, h.ctx);
		assert.equal(settled, undefined, "handler is synchronous; revisit runs detached");
	} finally {
		h.destroy();
	}
});

for (const enabled of [true, false]) {
	test(`Rex sync: built-in /name with enabled=${enabled}`, async () => {
		const h = extensionHarness([], { enabled, rexTab: true, ghosttyTab: true, herdrTab: false });
		const ghostty = withGhosttyEnv();
		const restore = withRexEnv();
		process.env.GHOSTTY_BIN_DIR = "/ghostty";
		try {
			h.setExternalName("Review login retry logic again");
			await h.hooks.get("session_info_changed")!({}, h.ctx);
			assert.deepEqual(h.titles, enabled ? ["Review login retry logic"] : []);
			assert.equal(ghostty.writes.length, 0);
			await h.hooks.get("turn_start")!({}, h.ctx);
			assert.equal(ghostty.writes.length, enabled ? 1 : 0);
			h.setExternalName("GridStrong 42");
			await h.hooks.get("session_info_changed")!({}, h.ctx);
			assert.equal(h.getName(), enabled ? "42" : "GridStrong 42");
			assert.deepEqual(h.titles, enabled ? ["Review login retry logic", "Review login retry logic", "#42"] : []);
		} finally {
			restore();
			ghostty.restore();
			h.destroy();
		}
	});
}

test("installed extension: external human names are cleaned but only get stale suggestions", async () => {
	const h = extensionHarness([{ sessionName: "E-42 mature context", tabLabel: "E-42 context" }]);
	try {
		h.setExternalName("Human GridStrong Work");
		await h.hooks.get("session_info_changed")!({}, h.ctx);
		assert.equal(h.getName(), "Human Work");

		addRoundTrips(h.entries, 10);
		await h.runAgentSettled();
		assert.equal(h.getName(), "Human Work", "human wording is never overwritten");
		assert.deepEqual(h.notifications, [
			"Session name looks stale. Suggested: E-42 mature context - /session-name to apply",
		]);
	} finally {
		h.destroy();
	}
});

test("installed extension: malformed sessionAutoName settings warn via notify", async () => {
	const h = extensionHarness([]);
	const warnings: Array<[string, string | undefined]> = [];
	h.ctx.ui = { notify: (m: string, t?: string) => warnings.push([m, t]) };
	writeFileSync(join(h.ctx.cwd, ".pi", "settings.json"), JSON.stringify({ sessionAutoName: 42 }));
	try {
		await h.hooks.get("session_start")!({}, h.ctx);
		const hit = warnings.find(([m]) => m.includes('"sessionAutoName"'));
		assert.ok(hit, "malformed sessionAutoName warns");
		assert.equal(hit![1], "warning");
	} finally {
		h.destroy();
	}
});

test("coerce: partial object only carries the keys present", () => {
	assert.deepEqual(coerce({ enabled: true }), { enabled: true });
	assert.deepEqual(coerce({ ghosttyTab: false }), { ghosttyTab: false });
	assert.deepEqual(coerce({ enabled: true, ghosttyTab: false }), { enabled: true, ghosttyTab: false });
});

test("coerce: ignores non-boolean fields and unknown keys", () => {
	assert.deepEqual(coerce({ enabled: "yes", ghosttyTab: 1, other: true }), {});
});

test("coerce: invalid / absent inputs return undefined", () => {
	assert.equal(coerce(undefined), undefined);
	assert.equal(coerce("true"), undefined);
	assert.equal(coerce(42), undefined);
	assert.equal(coerce(null), undefined);
});

test("isGhosttyActive: false when not a TTY regardless of env", () => {
	assert.equal(isGhosttyActive({ TERM_PROGRAM: "ghostty" }, false), false);
});

test("isGhosttyActive: env matrix (TTY on)", () => {
	assert.equal(isGhosttyActive({ TERM_PROGRAM: "ghostty" }, true), true);
	assert.equal(isGhosttyActive({ TERM: "xterm-ghostty" }, true), true);
	assert.equal(isGhosttyActive({ GHOSTTY_RESOURCES_DIR: "/x" }, true), true);
	assert.equal(isGhosttyActive({ GHOSTTY_BIN_DIR: "/x" }, true), true);
	assert.equal(isGhosttyActive({ TERM_PROGRAM: "iTerm.app", TERM: "xterm-256color" }, true), false);
	assert.equal(isGhosttyActive({}, true), false);
});

test("parseGeneratedName: two-line reply → session name + tab label", () => {
	const got = parseGeneratedName("SESSION: Refine Linear Ticket ABC-123\nTAB: Refine ABC-123");
	assert.deepEqual(got, { sessionName: "Refine Linear Ticket ABC-123", tabLabel: "Refine ABC-123" });
});

test("parseGeneratedName: tolerant of casing, quotes, and surrounding prose", () => {
	const raw = `Here is your answer:\nsession: "Add fetch retry logic"\ntab: 'Fetch Retry'\nThanks!`;
	assert.deepEqual(parseGeneratedName(raw), { sessionName: "Add fetch retry logic", tabLabel: "Fetch Retry" });
});

test("parseGeneratedName: missing TAB line derives label from session name (capped)", () => {
	const got = parseGeneratedName("SESSION: Fix the broken config resolution heuristic now");
	assert.equal(got?.sessionName, "Fix the broken config resolution heuristic now");
	assert.equal(got?.tabLabel, "Fix the broken config"); // 4-word cap
});

test("parseGeneratedName: tab label is capped to 4 words", () => {
	const got = parseGeneratedName("SESSION: Anything\nTAB: one two three four five");
	assert.equal(got?.tabLabel, "one two three four");
});

test("parseGeneratedName: digits-only TAB line is prefixed with #", () => {
	const got = parseGeneratedName("SESSION: Review pull request 1234\nTAB: 1234");
	assert.equal(got?.tabLabel, "#1234");
});

test("parseGeneratedName: digits-only session name with no TAB line yields #<digits>", () => {
	assert.equal(parseGeneratedName("SESSION: 1234")?.tabLabel, "#1234");
});

test("parseGeneratedName: no SESSION line → undefined", () => {
	assert.equal(parseGeneratedName("TAB: only a tab"), undefined);
	assert.equal(parseGeneratedName("no markers at all"), undefined);
});

// Copilot business/enterprise tokens pin requests to a credential-specific
// endpoint (auth.baseUrl); ignoring it yields 421 Misdirected Request.
test("withAuthBaseUrl: overrides model.baseUrl when auth carries one", () => {
	const model = { id: "kimi-k3", baseUrl: "https://api.individual.githubcopilot.com" };
	const got = withAuthBaseUrl(model, { baseUrl: "https://api.business.githubcopilot.com" });
	assert.equal(got.baseUrl, "https://api.business.githubcopilot.com");
	assert.equal(got.id, "kimi-k3");
	assert.notEqual(got, model); // copy, never mutate the registry's model
	assert.equal(model.baseUrl, "https://api.individual.githubcopilot.com");
});

test("withAuthBaseUrl: returns model unchanged when auth has no baseUrl", () => {
	const model = { id: "kimi-k3", baseUrl: "https://api.individual.githubcopilot.com" };
	assert.equal(withAuthBaseUrl(model, {}), model);
	assert.equal(withAuthBaseUrl(model, { baseUrl: undefined }), model);
});

test("herdr sync: claims and renames on position-default label", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "E-42 naming rules" });
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: backs off on non-default first read", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "gs", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 0);
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: claims a numeric label that does not match the tab's position (reorder before first name)", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t4", workspace_id: "w1", label: "4", number: 4 }, // moved to slot 1, label stayed "4"
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t4");
	const h = extensionHarness([]);
	try {
		h.setExternalName("Verify E-3108 Leg 2");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.deepEqual(fake.renames, [{ tab_id: "w1:t4", label: "Verify E-3108 Leg 2" }]);
		assert.deepEqual(fake.requests, ["tab.get", "tab.rename"], "claim reads only its own tab");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: claims an armed numeric label at a different position and keeps the marker", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t7", workspace_id: "w1", label: "* 7", number: 7 },
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t7");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t7", label: "* E-42 naming rules" });
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: re-claims when the label reverts to a bare number after our claim", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		own.label = "4"; // renumbered by hand or by an ntfy stale-read race
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "E-42 naming rules" }, "numeric label is re-claimed");

		// lastWritten was updated: a same-name turn is a no-op, a new name writes bare.
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 2);
		h.setExternalName("E-42 mature context");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "E-42 mature context" });
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: a backed-off tab is claimed once it shows a bare number again", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		own.label = "Deploy";
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1, "human label backs off");
		assert.equal(own.label, "Deploy");

		own.label = "5";
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "E-42 naming rules" }, "numeric again: claimed");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: backs off on mid-session external rename", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1, "claim rename happened");

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		own.label = "mine now";
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1, "no new rename after human intervened");

		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1, "a non-numeric foreign label is never overwritten");
		assert.equal(own.label, "mine now");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: steady-state no-op when the curated label is unchanged", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);

		await h.hooks.get("turn_start")!({}, h.ctx);
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1, "unchanged name never re-writes");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: stays claimed on a failed read, resumes writing once reads recover", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);

		fake.setFailReads(true);
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1, "failed read neither renames nor backs off");

		fake.setFailReads(false);
		h.setExternalName("E-42 mature context");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 2, "claim survived the transient failure");
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "E-42 mature context" });
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: restores the recomputed position label on shutdown", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);

		// Change our tab's position after claiming (w1:t1 drops out, so w1:t2
		// is now position 1) so the restore write can only match if it
		// recomputes the position at shutdown time rather than replaying the
		// claim-time label "2".
		fake.tabs.splice(fake.tabs.findIndex((t) => t.tab_id === "w1:t1"), 1);

		await h.hooks.get("session_shutdown")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "1" }, "restore uses the recomputed position, not the claim-time position");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: does not restore when the live label differs from ours", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		own.label = "mine now";
		await h.hooks.get("session_shutdown")!({}, h.ctx);
		assert.equal(own.label, "mine now", "human label wins, no restore write");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: /new in one install restores, resets the claim, and re-claims on the next auto-name", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([{ sessionName: "Second task here", tabLabel: "Second task" }]);
	try {
		h.setExternalName("First task");
		await h.hooks.get("session_start")!({}, h.ctx);
		await h.hooks.get("session_shutdown")!({}, h.ctx); // /new tears the session down

		// reorder: label stays "2", position is now 1
		fake.tabs.unshift(fake.tabs.splice(1, 1)[0]!);
		h.setExternalName(undefined); // pi presents an unnamed successor session
		await h.hooks.get("session_start")!({}, h.ctx);
		await h.hooks.get("agent_end")!({}, h.ctx);
		await h.installed.initialSettled();

		assert.deepEqual(fake.renames.map((r) => r.label), ["First task", "2", "Second task"]);
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: resume in one install claims a numeric label at a different position", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t3", workspace_id: "w1", label: "3", number: 3 },
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t3");
	const h = extensionHarness([]);
	try {
		h.setExternalName("First task");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);
		const own = fake.tabs.find((t) => t.tab_id === "w1:t3")!;
		own.label = "Deploy";
		await h.hooks.get("turn_start")!({}, h.ctx); // backed off
		await h.hooks.get("session_shutdown")!({}, h.ctx); // human label: no restore
		assert.equal(own.label, "Deploy");

		own.label = "3"; // the human handed the tab back
		h.setExternalName("Resumed task");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t3", label: "Resumed task" }, "session_start reset the claim; numeric label claimed");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: shutdown enqueued behind a delayed first claim still restores the position", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t4", workspace_id: "w1", label: "4", number: 4 },
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
	], { delayMs: 5 });
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t4");
	const h = extensionHarness([]);
	try {
		h.setExternalName("First task");
		const claim = h.hooks.get("turn_start")!({}, h.ctx); // tab.get in flight
		const shutdown = h.hooks.get("session_shutdown")!({}, h.ctx); // queued behind it
		await Promise.all([claim, shutdown]);
		assert.deepEqual(fake.renames.map((r) => r.label), ["First task", "1"], "restore reads the claim when it runs, not when it was enqueued");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: a successor never inherits the predecessor's claim on a non-numeric label", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([{ sessionName: "Second task here", tabLabel: "Second task" }]);
	try {
		h.setExternalName("First task");
		await h.hooks.get("session_start")!({}, h.ctx);

		fake.setFailReads(true);
		await h.hooks.get("session_shutdown")!({}, h.ctx);
		fake.setFailReads(false);

		h.setExternalName(undefined);
		await h.hooks.get("session_start")!({}, h.ctx);
		await h.hooks.get("agent_end")!({}, h.ctx);
		await h.installed.initialSettled();

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		assert.equal(own.label, "First task");
		assert.equal(fake.renames.some((r) => r.label === "Second task"), false);
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: armed prefix on a claimed tab is not a human rename and is preserved", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("Old");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "Old" });

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		own.label = "* Old"; // herdr-ntfy-notify arms the tab
		h.setExternalName("New");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "* New" }, "rename keeps the armed marker");
		// lastWritten === "New" is not observable directly; the following rename succeeding proves it.

		h.setExternalName("Newer");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "* Newer" }, "claim survived the armed rename");

		own.label = "Newer"; // disarm
		h.setExternalName("Bare");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "Bare" }, "disarm keeps the claim; write is bare");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: arm flip without a name change never writes", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("Old");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		own.label = "* Old";
		await h.hooks.get("turn_start")!({}, h.ctx);
		own.label = "Old";
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1, "no tab.rename: the marker is ntfy-notify's state to toggle");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: armed foreign label and doubled prefix both back off", async () => {
	for (const foreign of ["* Foo", "* * Old"]) {
		const fake = fakeHerdr([
			{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
			{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
		]);
		await fake.listening;
		const restore = withHerdrEnv(fake.clientPath, "w1:t2");
		const h = extensionHarness([]);
		try {
			h.setExternalName("Old");
			await h.hooks.get("session_start")!({}, h.ctx);
			assert.equal(fake.renames.length, 1);

			const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
			own.label = foreign;
			h.setExternalName("New");
			await h.hooks.get("turn_start")!({}, h.ctx);
			await h.hooks.get("turn_start")!({}, h.ctx);
			assert.equal(fake.renames.length, 1, `${JSON.stringify(foreign)} is foreign: no write`);
			assert.equal(own.label, foreign);
		} finally {
			restore();
			h.destroy();
			await fake.close();
		}
	}
});

test("herdr sync: claims a tab armed before the first rename and keeps the marker", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
		{ tab_id: "w1:t3", workspace_id: "w1", label: "* 3", number: 3 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t3");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t3", label: "* E-42 naming rules" });

		h.setExternalName("E-42 mature context");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t3", label: "* E-42 mature context" }, "claimed, still armed");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: a sink name that itself starts with * is owned and not armed", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("* urgent fix");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "* urgent fix" });

		h.setExternalName("New");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "New" }, "own prefix is not the armed marker: bare write");

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		h.setExternalName("* urgent fix");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(own.label, "* urgent fix");
		own.label = "* * urgent fix"; // ntfy-notify arms the prefixed name
		h.setExternalName("New");
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "* New" }, "doubled prefix on our own name is armed");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: restore keeps the armed marker on the position label", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 1);

		const own = fake.tabs.find((t) => t.tab_id === "w1:t2")!;
		own.label = "* E-42 naming rules"; // armed after the claim
		await h.hooks.get("session_shutdown")!({}, h.ctx);
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "* 2" }, "restore never disarms");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: overlapping syncs serialize (no interleaved read/write)", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	], { delayMs: 5 });
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.deepEqual(fake.requests, ["tab.get", "tab.rename"], "claim: read-then-write");

		// Two turn_start calls fired back-to-back, deliberately not awaited
		// between them, each changing the name so both must write. If the
		// herdrChain serialization were missing, the two reads could race ahead
		// of the writes (tab.get, tab.get, tab.rename, tab.rename).
		h.setExternalName("First sync");
		const p1 = h.hooks.get("turn_start")!({}, h.ctx);
		h.setExternalName("Second sync");
		const p2 = h.hooks.get("turn_start")!({}, h.ctx);
		await Promise.all([p1, p2]);

		assert.deepEqual(
			fake.requests.slice(2),
			["tab.get", "tab.rename", "tab.get", "tab.rename"],
			"each sync's read completes before the next sync's read begins",
		);
		assert.deepEqual(fake.renames.slice(1), [
			{ tab_id: "w1:t2", label: "First sync" },
			{ tab_id: "w1:t2", label: "Second sync" },
		]);
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: non-TUI mode never syncs", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	h.ctx.mode = "print";
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		await h.hooks.get("turn_start")!({}, h.ctx);
		await h.hooks.get("session_shutdown")!({}, h.ctx);
		assert.equal(fake.renames.length, 0);
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: sinks are independent (ghosttyTab off, herdrTab on and off)", async () => {
	const fakeOn = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fakeOn.listening;
	let restore = withHerdrEnv(fakeOn.clientPath, "w1:t2");
	let h = extensionHarness([], { ghosttyTab: false, herdrTab: true });
	try {
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fakeOn.renames.length, 1, "herdrTab true still syncs with ghosttyTab off");
	} finally {
		restore();
		h.destroy();
		await fakeOn.close();
	}

	const fakeOff = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fakeOff.listening;
	restore = withHerdrEnv(fakeOff.clientPath, "w1:t2");
	let ghostty: ReturnType<typeof withGhosttyEnv> | undefined;
	try {
		ghostty = withGhosttyEnv();
		h = extensionHarness([], { ghosttyTab: true, herdrTab: false });
		h.setExternalName("E-42 naming rules");
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(ghostty.writes.length, 1, "ghosttyTab true still drives exactly one Ghostty OSC write");
		assert.match(ghostty.writes[0], /\u001b\]2;.*\u0007/, "observed write is an OSC 2 tab-title escape");
		assert.equal(fakeOff.renames.length, 0, "herdrTab false drove zero Herdr renames");

		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fakeOff.renames.length, 0, "herdrTab false never syncs");
		assert.equal(ghostty.writes.length, 2, "turn_start re-asserts the Ghostty title unconditionally");
	} finally {
		restore();
		ghostty?.restore();
		h.destroy();
		await fakeOff.close();
	}
});

for (const rexTab of [true, false]) {
	test(`Rex sync: rexTab=${rexTab} leaves Ghostty and Herdr writes intact`, async () => {
		const fake = fakeHerdr([{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 }]);
		await fake.listening;
		const h = extensionHarness([], { rexTab, ghosttyTab: true, herdrTab: true });
		const restoreHerdr = withHerdrEnv(fake.clientPath, "w1:t1");
		const restoreRex = withRexEnv();
		try {
			const ghostty = withGhosttyEnv();
			process.env.REX_BLOCK = "block:1";
			let rename;
			try {
				rename = h.commands.get("session-name")!("42", h.ctx);
			} finally {
				ghostty.restore();
			}
			await rename;
			assert.deepEqual(h.titles, rexTab ? ["#42"] : []);
			assert.deepEqual(ghostty.writes, ["\u001b]2;#42\u0007"]);
			assert.equal(fake.renames.length, 1);
		} finally {
			restoreRex();
			restoreHerdr();
			h.destroy();
			await fake.close();
		}
	});
}

test("herdr sync: empty name never writes", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([]);
	try {
		await h.hooks.get("turn_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 0);
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

test("herdr sync: manual /session-name works with enabled:false (herdrTab-only gating)", async () => {
	const fake = fakeHerdr([
		{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 },
		{ tab_id: "w1:t2", workspace_id: "w1", label: "2", number: 2 },
	]);
	await fake.listening;
	const restore = withHerdrEnv(fake.clientPath, "w1:t2");
	const h = extensionHarness([], { enabled: false, herdrTab: true });
	try {
		// session_start no-ops when disabled, so nothing is claimed yet.
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(fake.renames.length, 0, "disabled: no auto sync on session_start");

		await h.commands.get("session-name")!("E-42 naming rules", h.ctx);
		assert.equal(h.getName(), "E-42 naming rules");
		assert.deepEqual(fake.renames.at(-1), { tab_id: "w1:t2", label: "E-42 naming rules" }, "manual rename claims the tab despite enabled:false");
	} finally {
		restore();
		h.destroy();
		await fake.close();
	}
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
	return { promise, resolve, reject };
}

test("generateName: cancellation gates every asynchronous preparation stage and late output", async () => {
	assert.equal(typeof naming.generateName, "function");
	for (const stage of ["before", "auth", "loader", "response"]) {
		const controller = new AbortController();
		const auth = deferred<any>();
		const loader = deferred<any>();
		const response = deferred<any>();
		let loads = 0, calls = 0;
		const ctx: any = {
			model: { baseUrl: "catalog" },
			sessionManager: { getEntries: () => [{ type: "message", message: { role: "user", content: "opening task" } }] },
			modelRegistry: { getApiKeyAndHeaders: () => auth.promise },
		};
		const complete = async (model: any, context: any, options: any) => {
			calls++;
			assert.equal(model.baseUrl, "account");
			assert.equal(options.signal, controller.signal);
			assert.equal(options.apiKey, undefined);
			assert.deepEqual(options.headers, { test: "header" });
			assert.deepEqual(options.env, { TEST: "env" });
			assert.equal(options.reasoningEffort, "low");
			assert.match(context.messages[0].content[0].text, /User: opening task/);
			return response.promise;
		};
		if (stage === "before") controller.abort();
		const result = naming.generateName(ctx, {}, controller.signal, () => { loads++; return loader.promise; });
		if (stage === "auth") controller.abort();
		auth.resolve({ ok: true, baseUrl: "account", headers: { test: "header" }, env: { TEST: "env" } });
		await Promise.resolve(); await Promise.resolve();
		if (stage === "loader") controller.abort();
		loader.resolve(complete);
		await Promise.resolve(); await Promise.resolve();
		if (stage === "response") controller.abort();
		response.resolve({ content: [{ type: "text", text: "SESSION: Late name\nTAB: Late" }] });
		assert.equal(await result, undefined);
		assert.equal(loads, stage === "before" || stage === "auth" ? 0 : 1);
		assert.equal(calls, stage === "response" ? 1 : 0);
	}
});

test("initial naming: third round and fallback return synchronously and remain one-shot", async () => {
	const pending = deferred<any>();
	let calls = 0;
	const h = extensionHarness([], {}, async () => { calls++; return pending.promise; });
	try {
		await h.hooks.get("session_start")!({}, h.ctx);
		h.hooks.get("agent_start")!({}, h.ctx);
		for (let round = 1; round <= 4; round++) {
			assert.equal(h.hooks.get("turn_end")!({ toolResults: [{}, {}], stopReason: "error" }, h.ctx), undefined);
			assert.equal(calls, round < 3 ? 0 : 1);
			if (round === 3) {
				const nextRoundStarted = h.hooks.get("turn_start")!({}, h.ctx).then(() => true);
				assert.equal(await Promise.race([
					nextRoundStarted,
					new Promise<boolean>((resolve) => setImmediate(() => resolve(false))),
				]), true, "fourth-round turn_start settles while initial generation is unresolved");
				assert.equal(h.getName(), undefined);
				assert.equal(calls, 1);
			}
		}
		assert.equal(h.hooks.get("agent_end")!({}, h.ctx), undefined);
		pending.resolve({ sessionName: "GridStrong task", tabLabel: "Task" });
		await h.installed.initialSettled();
		assert.equal(h.getName(), "task");
		assert.equal(calls, 1);
	} finally {
		pending.resolve(undefined);
		await h.installed.initialSettled();
		h.destroy();
	}
});

for (const late of ["fulfillment", "rejection"]) {
test(`initial naming: deadline abandons ignored cancellation and consumes late ${late}`, async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
	let handle: ReturnType<typeof setTimeout> | undefined;
	const cleared: unknown[] = [];
	globalThis.setTimeout = ((...args: Parameters<typeof originalSet>) => { handle = originalSet(...args); return handle; }) as any;
	globalThis.clearTimeout = ((timer: any) => { cleared.push(timer); originalClear(timer); }) as any;
	const pending = deferred<any>();
	let signal: AbortSignal | undefined, calls = 0;
	const h = extensionHarness([], {}, async (_ctx, _opts, s) => { signal = s; calls++; return pending.promise; });
	try {
		assert.equal(h.hooks.get("agent_end")!({}, h.ctx), undefined);
		t.mock.timers.tick(29999);
		assert.equal(signal?.aborted, false);
		t.mock.timers.tick(1);
		assert.equal(signal?.aborted, true);
		assert.deepEqual(cleared, [handle], "expiry clears the deadline while generation is still pending");
		await h.installed.initialSettled();
		h.hooks.get("agent_end")!({}, h.ctx);
		if (late === "rejection") pending.reject(new Error("late provider failure"));
		else pending.resolve({ sessionName: "Late task", tabLabel: "Late" });
		await Promise.resolve(); await Promise.resolve();
		assert.equal(calls, 1);
		assert.equal(h.getName(), undefined);
		assert.deepEqual(h.notifications, []);
	} finally { h.destroy(); globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear; t.mock.timers.reset(); }
});

}

for (const invalidate of ["shutdown", "replacement", "manual", "external", "external-then-clear"]) {
	test(`initial naming: ${invalidate} invalidates old work without joining it`, async () => {
		const pending = deferred<any>();
		let signal: AbortSignal | undefined;
		const h = extensionHarness([], {}, async (_ctx, _opts, s) => { signal = s; return pending.promise; });
		try {
			await h.hooks.get("session_start")!({}, h.ctx);
			assert.equal(h.hooks.get("agent_end")!({}, h.ctx), undefined);
			if (invalidate === "shutdown") {
				await h.hooks.get("session_shutdown")!({}, h.ctx);
				await h.hooks.get("session_shutdown")!({}, h.ctx);
			} else if (invalidate === "replacement") {
				await h.hooks.get("session_start")!({}, h.ctx);
			} else if (invalidate === "manual") {
				await h.commands.get("session-name")!("Human task", h.ctx);
			} else {
				h.setExternalName("Human task");
				await h.hooks.get("session_info_changed")!({}, h.ctx);
				if (invalidate === "external-then-clear") {
					h.setExternalName(undefined);
					await h.hooks.get("session_info_changed")!({}, h.ctx);
				}
			}
			assert.equal(signal?.aborted, true);
			await h.installed.initialSettled();
			let staleContextAccesses = 0;
			Object.defineProperty(h.ctx, "hasUI", { get: () => { staleContextAccesses++; throw new Error("stale context"); } });
			pending.resolve({ sessionName: "Old result", tabLabel: "Old" });
			await new Promise<void>((resolve) => setImmediate(resolve));
			assert.equal(staleContextAccesses, 0, "late fulfillment never reads the invalid context");
			if (invalidate === "manual" || invalidate === "external") {
				assert.equal(h.getName(), "Human task", "late generation preserves the human name");
				assert.deepEqual(
					h.entries.filter((entry) => entry.type === "custom" && entry.customType === "pi-quiver.session-name-author").at(-1)?.data,
					{ name: "Human task", author: "human" },
					"late generation preserves the latest stored human provenance",
				);
			} else if (invalidate === "external-then-clear") {
				assert.equal(h.getName(), undefined, "late generation cannot restore a cleared human name");
			} else {
				assert.notEqual(h.getName(), "Old result");
			}
		} finally { h.destroy(); }
	});
}

test("generateName: keeps sampling, auth and parser behavior without provider I/O", async () => {
	const entries = [
		{ type: "message", message: { role: "user", content: '<skill name="fix">' + "x".repeat(5000) + '</skill> opening task' } },
		{ type: "message", message: { role: "toolResult", content: "z".repeat(600) } },
	];
	const ctx: any = { model: { baseUrl: "catalog" }, sessionManager: { getEntries: () => entries }, modelRegistry: { getApiKeyAndHeaders: async () => ({ ok: true }) } };
	let raw = "SESSION: Fix opening task\nTAB: Fix task";
	const loader = async () => (async (_model: any, context: any) => {
		const prompt = context.messages[0].content[0].text;
		assert.match(prompt, /\[skill: fix\] opening task/);
		assert.ok(prompt.includes("Result: " + "z".repeat(400)));
		assert.ok(!prompt.includes("z".repeat(401)));
		return { content: [{ type: "text", text: raw }] };
	}) as any;
	assert.deepEqual(await naming.generateName(ctx, {}, undefined, loader), { sessionName: "Fix opening task", tabLabel: "Fix task" });
	raw = "invalid";
	assert.equal(await naming.generateName(ctx, {}, undefined, loader), undefined);
	raw = "KEEP";
	assert.equal(await naming.generateName(ctx, { currentName: "Fix task" }, undefined, loader), KEEP);
	ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: false });
	assert.equal(await naming.generateName(ctx, {}, undefined, () => { throw new Error("must not load"); }), undefined);
	ctx.modelRegistry.getApiKeyAndHeaders = async () => { throw new Error("auth failed"); };
	await assert.rejects(naming.generateName(ctx, {}, undefined, loader), /auth failed/);
	ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true });
	await assert.rejects(naming.generateName(ctx, {}, undefined, async () => { throw new Error("load failed"); }), /load failed/);
	await assert.rejects(naming.generateName(ctx, {}, undefined, async () => (async () => { throw new Error("provider failed"); }) as any), /provider failed/);
	ctx.model = undefined;
	assert.equal(await naming.generateName(ctx, {}, undefined, loader), undefined);
});

test("initial naming: expired real credentials never advance to completion", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const auth = deferred<any>();
	let loads = 0;
	const h = extensionHarness([], {}, (ctx, opts, signal) => naming.generateName(ctx, opts, signal, async () => { loads++; throw new Error("unexpected completion"); }));
	h.ctx.model = { baseUrl: "catalog" };
	h.ctx.modelRegistry = { getApiKeyAndHeaders: () => auth.promise };
	h.entries.push({ type: "message", message: { role: "user", content: "real preparation task" } });
	try {
		h.hooks.get("agent_end")!({}, h.ctx);
		t.mock.timers.tick(30000);
		await h.installed.initialSettled();
		auth.resolve({ ok: true });
		await Promise.resolve(); await Promise.resolve();
		assert.equal(loads, 0);
		assert.equal(h.getName(), undefined);
	} finally { h.destroy(); t.mock.timers.reset(); }
});

test("initial naming: disabled and named resumes never create deadlines; old history does not count", async (t) => {
	const timer = t.mock.method(globalThis, "setTimeout");
	for (const kind of ["disabled", "named", "unnamed"]) {
		let calls = 0;
		const h = extensionHarness([], { enabled: kind !== "disabled", herdrTab: false }, async () => { calls++; return undefined; });
		try {
			addRoundTrips(h.entries, 100);
			if (kind === "named") h.setExternalName("Resumed task");
			await h.hooks.get("session_start")!({}, h.ctx);
			h.hooks.get("agent_start")!({}, h.ctx);
			for (let n = 0; n < 2; n++) h.hooks.get("turn_end")!({ stopReason: "aborted" }, h.ctx);
			assert.equal(calls, 0);
			assert.equal(timer.mock.callCount(), 0);
			h.hooks.get("turn_end")!({}, h.ctx);
			await h.installed.initialSettled();
			assert.equal(calls, kind === "unnamed" ? 1 : 0);
		} finally { h.destroy(); }
	}
});

for (const late of ["fulfillment", "rejection"]) {
	for (const cleanup of ["completion", "shutdown", "deadline"]) {
		test(`initial naming: old ${late} preserves pending successor and its ${cleanup} cleanup`, async (t) => {
			t.mock.timers.enable({ apis: ["setTimeout"] });
			const old = deferred<any>(), next = deferred<any>();
			const signals: AbortSignal[] = [];
			let calls = 0, staleContextAccesses = 0, oldContextValid = true;
			const h = extensionHarness([], { herdrTab: false }, async (_ctx, _opts, signal) => {
				signals.push(signal!);
				return ++calls === 1 ? old.promise : next.promise;
			});
			const oldCtx = new Proxy(h.ctx, {
				get(target, key, receiver) {
					if (!oldContextValid) staleContextAccesses++;
					return Reflect.get(target, key, receiver);
				},
			});
			try {
				await h.hooks.get("session_start")!({}, oldCtx);
				h.hooks.get("agent_end")!({}, oldCtx);
				await h.hooks.get("session_shutdown")!({}, oldCtx);
				await h.hooks.get("session_shutdown")!({}, oldCtx);
				assert.equal(signals[0].aborted, true);
				await h.installed.initialSettled();
				oldContextValid = false;
				await h.hooks.get("session_start")!({}, h.ctx);
				h.hooks.get("agent_end")!({}, h.ctx);
				let successorSettled = false;
				const observation = h.installed.initialSettled().then(() => { successorSettled = true; });
				if (late === "rejection") old.reject(new Error("old provider failure"));
				else old.resolve({ sessionName: "Old name", tabLabel: "Old" });
				await new Promise<void>((resolve) => setImmediate(resolve));
				assert.equal(staleContextAccesses, 0, "old continuation and cleanup never read the invalid context");
				assert.equal(successorSettled, false, "old cleanup leaves successor observation pending");
				assert.equal(signals[1].aborted, false, "old cleanup does not cancel successor");
				assert.equal(h.getName(), undefined);
				assert.equal(calls, 2);
				if (cleanup === "shutdown") {
					await h.hooks.get("session_shutdown")!({}, h.ctx);
					await h.hooks.get("session_shutdown")!({}, h.ctx);
				} else if (cleanup === "deadline") {
					t.mock.timers.tick(30000);
				} else {
					next.resolve({ sessionName: "Successor task", tabLabel: "Successor" });
				}
				await observation;
				assert.equal(successorSettled, true, "successor's own cleanup settles its observation");
				assert.equal(signals[1].aborted, cleanup !== "completion");
				next.resolve({ sessionName: "Successor task", tabLabel: "Successor" });
				await new Promise<void>((resolve) => setImmediate(resolve));
				assert.equal(h.getName(), cleanup === "completion" ? "Successor task" : undefined);
				assert.equal(staleContextAccesses, 0);
				assert.deepEqual(h.notifications, cleanup === "completion" ? ["Auto-named session: Successor task"] : []);
			} finally {
				await h.hooks.get("session_shutdown")!({}, h.ctx);
				old.resolve(undefined);
				next.resolve(undefined);
				await h.installed.initialSettled();
				h.destroy();
				t.mock.timers.reset();
			}
		});
	}
}

for (const rounds of [1, 2]) {
	test(`initial naming: ${rounds}-round fallback stays detached and preserves revisit eligibility`, async () => {
		const pending = deferred<any>();
		let calls = 0;
		const h = extensionHarness([], { herdrTab: false, revisitFirstTurn: 1 }, async () => ++calls === 1 ? pending.promise : KEEP);
		try {
			await h.hooks.get("session_start")!({}, h.ctx);
			h.hooks.get("agent_start")!({}, h.ctx);
			for (let n = 0; n < rounds; n++) h.hooks.get("turn_end")!({}, h.ctx);
			assert.equal(calls, 0);
			assert.equal(h.hooks.get("agent_end")!({}, h.ctx), undefined);
			addRoundTrips(h.entries, rounds);
			await h.runAgentSettled();
			assert.equal(calls, 1);
			h.hooks.get("agent_start")!({}, h.ctx);
			const nextRoundStarted = h.hooks.get("turn_start")!({}, h.ctx).then(() => true);
			assert.equal(await Promise.race([
				nextRoundStarted,
				new Promise<boolean>((resolve) => setImmediate(() => resolve(false))),
			]), true, "next-run turn_start settles while fallback generation is unresolved");
			assert.equal(h.getName(), undefined);
			assert.equal(calls, 1);
			pending.resolve({ sessionName: "Initial task", tabLabel: "Initial" });
			await h.installed.initialSettled();
			await h.runAgentSettled();
			assert.equal(calls, 2);
		} finally {
			pending.resolve(undefined);
			await h.installed.initialSettled();
			h.destroy();
		}
	});
}

test("initial naming: disabled replacement invalidates before its gate", async () => {
	const pending = deferred<any>();
	let signal: AbortSignal | undefined;
	const h = extensionHarness([], {}, async (_ctx, _opts, s) => { signal = s; return pending.promise; });
	try {
		h.hooks.get("agent_end")!({}, h.ctx);
		writeFileSync(join(h.ctx.cwd, ".pi", "settings.json"), JSON.stringify({ quiver: { sessionAutoName: false } }));
		await h.hooks.get("session_start")!({}, h.ctx);
		assert.equal(signal?.aborted, true);
		await h.installed.initialSettled();
		let staleContextAccesses = 0;
		Object.defineProperty(h.ctx, "mode", { get: () => { staleContextAccesses++; throw new Error("stale context"); } });
		pending.resolve({ sessionName: "Old task", tabLabel: "Old" });
		await new Promise<void>((resolve) => setImmediate(resolve));
		assert.equal(staleContextAccesses, 0, "disabled successor never exposes stale context to old fulfillment");
		assert.equal(h.getName(), undefined);
	} finally { h.destroy(); }
});

for (const change of ["replace", "rename"]) {
	test(`initial naming: ${change} during bounded sink suppresses notification without rollback`, async () => {
		const fake = fakeHerdr([{ tab_id: "w1:t1", workspace_id: "w1", label: "1", number: 1 }], { delayMs: 10 });
		await fake.listening;
		const restore = withHerdrEnv(fake.clientPath, "w1:t1");
		const h = extensionHarness([{ sessionName: "Accepted task", tabLabel: "Accepted" }]);
		try {
			h.hooks.get("agent_end")!({}, h.ctx);
			await Promise.resolve(); await Promise.resolve();
			assert.equal(h.getName(), "Accepted task");
			const completion = h.installed.initialSettled();
			if (change === "replace") await h.hooks.get("session_start")!({}, h.ctx);
			else {
				h.setExternalName("Human task");
				await h.hooks.get("session_info_changed")!({}, h.ctx);
			}
			await completion;
			await h.hooks.get("turn_start")!({}, h.ctx);
			assert.equal(h.getName(), change === "replace" ? "Accepted task" : "Human task");
			assert.deepEqual(h.notifications, []);
		} finally { restore(); h.destroy(); await fake.close(); }
	});
}

for (const outcome of ["success", "undefined", "keep", "failure", "shutdown"]) {
	test(`initial naming: ${outcome} clears an unreferenced deadline`, async () => {
		const originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
		let handle: ReturnType<typeof setTimeout> | undefined;
		let cleared = false;
		globalThis.setTimeout = ((...args: Parameters<typeof originalSet>) => { handle = originalSet(...args); return handle; }) as any;
		globalThis.clearTimeout = ((timer: any) => { if (timer === handle) cleared = true; originalClear(timer); }) as any;
		const pending = deferred<any>();
		const h = extensionHarness([], { herdrTab: false }, async () => pending.promise);
		try {
			h.hooks.get("agent_end")!({}, h.ctx);
			assert.equal(handle!.hasRef(), false);
			if (outcome === "shutdown") await h.hooks.get("session_shutdown")!({}, h.ctx);
			else if (outcome === "failure") pending.reject(new Error("failure"));
			else pending.resolve(outcome === "success" ? { sessionName: "Task name", tabLabel: "Task" } : outcome === "keep" ? KEEP : undefined);
			await h.installed.initialSettled();
			assert.equal(cleared, true);
			assert.equal(h.getName(), outcome === "success" ? "Task name" : undefined);
		} finally { globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear; h.destroy(); }
	});
}

for (const stage of ["tab.get", "tab.rename"]) {
	test(`initial naming: shutdown during ${stage} rejects planned writes but restores completed writes`, async () => {
		const reached = deferred<void>(), release = deferred<void>();
		let held = false;
		const fake = fakeHerdr([{ tab_id: "w1:t1", workspace_id: "w1", label: "* 1", number: 1 }], {
			beforeReply: async (method) => {
				if (method === stage && !held) {
					held = true;
					reached.resolve();
					await release.promise;
				}
			},
		});
		await fake.listening;
		const restore = withHerdrEnv(fake.clientPath, "w1:t1");
		const h = extensionHarness([{ sessionName: "Accepted task", tabLabel: "Accepted" }]);
		try {
			h.hooks.get("agent_end")!({}, h.ctx);
			await reached.promise;
			const shutdown = h.hooks.get("session_shutdown")!({}, h.ctx);
			release.resolve();
			await shutdown;
			assert.deepEqual(fake.renames.map((r) => r.label), stage === "tab.get" ? [] : ["* Accepted", "* 1"]);
			assert.equal(fake.tabs[0].label, "* 1");
			assert.deepEqual(h.notifications, []);
		} finally { release.resolve(); restore(); h.destroy(); await fake.close(); }
	});
}
