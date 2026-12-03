import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { TObject } from "@sinclair/typebox";
import slackExtension from "../extensions/slack.ts";
import { SLACK_COMMANDS } from "../bin/pi-quiver.ts";

const target = { as: "--as", channel: "--channel" };
const message = { ...target, ts: "--ts" };
const post = { ...target, text: "--text", blocks: "--blocks-file", unfurl_links: "--no-unfurl", unfurl_media: "--no-unfurl" };
const tools: Record<string, Record<string, Record<string, string>>> = {
	slack_post: {
		post: { ...post, thread_ts: "Use reply for a thread.", thread_body: "--detail" },
		reply: { ...post, blocks: "Reply accepts text only.", thread_ts: "--thread-ts", thread_body: "--text" },
		dm: { ...post, channel: "--user", thread_ts: "DM sends a top-level message.", thread_body: "DM takes a single body." },
	},
	slack_update: { update: { ...message, text: "--text", blocks: "--blocks-file" } },
	slack_delete: { delete: message },
	slack_pin: { pin: message },
	slack_upload: { upload: { ...target, path: "--path", title: "--title", filename: "--filename", thread_ts: "--thread-ts", initial_comment: "--initial-comment" } },
	slack_thread: { thread: { channel: "--channel", ts: "--ts", permalink: "--permalink", cursor: "--cursor", raw: "--raw" } },
	slack_download: { download: { file: "--file", dir: "--dir" } },
	slack_search: { search: { query: "--query", count: "--count", page: "--page" } },
	slack_cache_refresh: { "cache-refresh": {} },
};
const cliOnlyCommands: Record<string, string> = { canvas: "Only the CLI replaces a canvas." };
const common = { "--dry-run": "Validate without calling Slack.", "--token-from-env": "Use only a process-env credential." };
const bodyFile = { ...common, "--text-file": "Read message text from a file." };
const cliFlags: Record<string, Record<string, string>> = {
	post: { ...common, "--detail-file": "Read announcement detail from a file." },
	reply: bodyFile, dm: bodyFile, update: bodyFile,
	canvas: { ...common, "--id": "Select the canvas.", "--markdown-file": "Read its replacement document.", "--as": "Select the editing identity." },
	delete: common, pin: common, upload: common, thread: common, download: common, search: common, "cache-refresh": common,
};

test("registered Slack parameters, CLI flags and documented counterparts agree", async (t) => {
	const agentDir = mkdtempSync(join(tmpdir(), "slack-parity-"));
	const settings = { PI_CODING_AGENT_DIR: agentDir, PI_QUIVER_SLACK_ENABLED: "true" };
	for (const [key, value] of Object.entries(settings)) {
		const previous = process.env[key];
		process.env[key] = value;
		t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
	}
	t.after(() => rmSync(agentDir, { recursive: true, force: true }));
	const defs: ToolDefinition[] = [];
	let start!: (event: unknown, ctx: { cwd: string }) => Promise<void>;
	slackExtension({
		on: (name: string, handler: typeof start) => { if (name === "session_start") start = handler; },
		registerTool: (def: ToolDefinition) => defs.push(def),
	} as unknown as ExtensionAPI);
	await start({}, { cwd: process.cwd() });
	assert.deepEqual(defs.map(d => d.name).sort(), Object.keys(tools).sort());
	const mappedFlags = new Map<string, Set<string>>();
	const docs = readFileSync(new URL("../doc/slack.md", import.meta.url), "utf8");
	const table = docs.split(/^### Parity with the pi tools$/m)[1]?.split(/^##+ /m)[0] ?? "";
	const rows = table.split("\n").filter(line => line.startsWith("| ")).map(line => line.split("|").map(cell => cell.trim()));
	for (const def of defs) {
		assert.ok(Object.keys(tools[def.name]).length > 0, `${def.name} has no mapped CLI command`);
		for (const [command, parameters] of Object.entries(tools[def.name])) {
			assert.deepEqual(Object.keys(parameters).sort(), Object.keys((def.parameters as TObject).properties).sort(), def.name);
			assert.ok(rows.some(([, tool, commands]) => tool === `\`${def.name}\`` && commands.split(", ").includes(`\`${command}\``)), `${def.name} documents ${command}`);
			const flags = mappedFlags.get(command) ?? new Set<string>();
			for (const value of Object.values(parameters)) {
				assert.ok(value.trim());
				if (value.startsWith("--")) flags.add(value);
			}
			mappedFlags.set(command, flags);
		}
	}
	for (const [cmd, reason] of Object.entries(cliOnlyCommands)) {
		assert.ok(reason && !mappedFlags.has(cmd));
		assert.ok(rows.some(([, tool, command]) => tool === "None" && command === `\`${cmd}\``), `document CLI-only ${cmd}`);
	}
	const commands = Object.keys(SLACK_COMMANDS).sort();
	assert.deepEqual([...mappedFlags.keys(), ...Object.keys(cliOnlyCommands)].sort(), commands);
	assert.deepEqual(Object.keys(cliFlags).sort(), commands);
	for (const [cmd, allowed] of Object.entries(SLACK_COMMANDS)) {
		assert.ok(Object.values(cliFlags[cmd]).every(reason => reason.trim()));
		assert.deepEqual(new Set([...(mappedFlags.get(cmd) ?? []), ...Object.keys(cliFlags[cmd])]), new Set(allowed), cmd);
	}
});
