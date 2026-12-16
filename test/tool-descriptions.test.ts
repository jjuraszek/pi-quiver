import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { renderToolSample } from "@earendil-works/pi-codemode/declarations";
import type { TObject } from "@sinclair/typebox";
import docToMdExtension from "../extensions/doc_to_md.ts";
import fetchExtension from "../extensions/fetch.ts";
import slackExtension from "../extensions/slack.ts";

// The host's catalog builder is internal, so resolve it beside its public SDK entry point.
const codemodeTool = await import(new URL(
	"./extensions/codemode/tool.js", import.meta.resolve("@earendil-works/pi-coding-agent"),
).href);
const { getCodemodeCallableTools, toCodemodeDeclaration } = codemodeTool;

// Pi 1.9 replaced createCodemodeDescription with createCodemodeSection; in 1.9, mode "only" inlines
// active direct tools unconditionally, so mark catalog tools as "codemode" to apply the token budget.
function renderCatalog(
	catalogTools: ToolDefinition[],
	guidelines: Map<string, string[]>,
	inlineBudget: number,
): string {
	if (typeof codemodeTool.createCodemodeDescription === "function") {
		return codemodeTool.createCodemodeDescription(catalogTools, { guidelines, inlineBudget });
	}
	const active = new Set(catalogTools.map((tool) => tool.name));
	const budgeted = catalogTools.map((tool) => ({
		...tool,
		exposure: "codemode" as const,
		promptGuidelines: guidelines.get(tool.name),
	}));
	// Pi 1.10 added pending namespaces before the active tool names.
	if (codemodeTool.createCodemodeSection.length >= 5) {
		return codemodeTool.createCodemodeSection(budgeted, [], active, "on", inlineBudget) ?? "";
	}
	return codemodeTool.createCodemodeSection(budgeted, active, "on", inlineBudget) ?? "";
}

// Post-diet measurements plus ~10% headroom; growth past these ceilings fails.
const CEILINGS = { doc_to_md: 8200, slack_post: 5550, slack_update: 4100 };
const DEFAULT_CEILING = 2500;

const expectedNames = [
	"doc_to_md", "fetch", "slack_search", "slack_thread", "slack_post", "slack_update",
	"slack_delete", "slack_pin", "slack_upload", "slack_download", "slack_cache_refresh",
];

test("production tool descriptions", async (t) => {
	const root = mkdtempSync(join(tmpdir(), "quiver-tool-descriptions-"));
	const savedEnv = { ...process.env };
	const tools: ToolDefinition[] = [];
	const handlers = new Map<string, (event: unknown, ctx: ExtensionContext) => unknown>();
	try {
		for (const key of Object.keys(process.env)) delete process.env[key];
		Object.assign(process.env, {
			PATH: savedEnv.PATH, HOME: root, XDG_CONFIG_HOME: root, APPDATA: root,
			PI_CODING_AGENT_DIR: root, PI_OFFLINE: "1",
		});
		writeFileSync(join(root, "settings.json"), JSON.stringify({ quiver: { slack: { enabled: true } } }));
		const api = {
			registerTool: (tool: ToolDefinition) => tools.push(tool),
			on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => handlers.set(event, handler),
		} as unknown as ExtensionAPI;
		docToMdExtension(api);
		fetchExtension(api);
		slackExtension(api);
		t.mock.method(globalThis, "fetch", () => { throw new Error("catalog verification must not use network"); });
		await handlers.get("session_start")!({}, { cwd: root, hasUI: false } as ExtensionContext);
	} finally {
		for (const key of Object.keys(process.env)) delete process.env[key];
		Object.assign(process.env, savedEnv);
		rmSync(root, { recursive: true, force: true });
	}
	assert.deepEqual(tools.map((tool) => tool.name).sort(), [...expectedNames].sort());
	const guidelines = new Map(tools.map((tool) => [tool.name, tool.promptGuidelines ?? []]));
	const byName = new Map(tools.map((tool) => [tool.name, tool]));

	await t.test("declaration renderer is an explicit development dependency", () => {
		const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
		assert.equal(pkg.devDependencies["@earendil-works/pi-codemode"], "^1.5.0");
	});

	await t.test("measures complete production declarations including guidelines and output schemas", (t) => {
		for (const tool of tools) {
			const declaration = toCodemodeDeclaration(tool, guidelines.get(tool.name));
			assert.equal(declaration.inputSchema, tool.parameters);
			assert.deepEqual(declaration.outputSchema, tool.outputSchema ?? { type: "string" });
			for (const guideline of guidelines.get(tool.name)!) assert.ok(declaration.description.includes(guideline));
			const sample = renderToolSample(declaration);
			assert.ok(sample.includes(`${tool.name}(args:`));
			t.diagnostic(`${tool.name}: production declaration ${sample.length} characters`);
			const ceiling = CEILINGS[tool.name as keyof typeof CEILINGS] ?? DEFAULT_CEILING;
			assert.ok(sample.length <= ceiling, `${tool.name}: ${sample.length} characters exceeds ceiling ${ceiling}`);
		}
	});

	await t.test("default-mode catalog lists every non-direct tool at inlineBudget 3000", () => {
		const nonDirect = tools.filter((tool) => tool.exposure !== undefined && tool.exposure !== "direct");
		assert.deepEqual(nonDirect.map((tool) => tool.name), ["slack_cache_refresh"]);
		const catalog = renderCatalog(nonDirect, guidelines, 3000);
		const listed = [...catalog.matchAll(/^### `([^`]+)`$/gm)].map((match) => match[1]);
		for (const tool of nonDirect) assert.ok(listed.includes(tool.name), `${tool.name} is not listed`);
	});

	await t.test("mode-only catalog stays within inlineBudget and omits only the sections that do not fit", (t) => {
		const catalog = renderCatalog(tools, guidelines, 3000);
		const listed = [...catalog.matchAll(/^### `([^`]+)`$/gm)].map((match) => match[1]);
		// The host charges each heading plus trimmed sample, not the preamble, trailing index, or separators.
		const cost = catalog.replace(/\nTools scripts can call:.*$/s, "")
			.split(/(?=^### `)/m)
			.filter((section) => section.startsWith("### `"))
			.reduce((total, section) => total + Math.ceil(section.trimEnd().length / 4), 0);
		assert.ok(cost <= 3000, `listed sections cost ${cost} tokens exceeds inlineBudget 3000`);
		for (const name of ["fetch", "slack_thread", "slack_search", "slack_cache_refresh"]) {
			assert.ok(listed.includes(name), `${name} is not listed`);
		}
		const missing = expectedNames.filter((name) => !listed.includes(name));
		const callable = getCodemodeCallableTools(tools).map((tool: ToolDefinition) => tool.name);
		for (const name of missing) {
			assert.ok(["doc_to_md", "slack_post", "slack_update"].includes(name), `unexpected omission: ${name}`);
			assert.ok(callable.includes(name), `${name} is not callable`);
		}
		t.diagnostic(`listed sections: ${cost} tokens; production catalog omitted: ${missing.join(", ")}`);
	});

	for (const { name, patterns } of [
		{ name: "doc_to_md", patterns: [
			/local file path.*fetch.*URLs/i, /never inlined/i, /read the Saved-To file.*offset\/limit/i,
			/info: true.*pick `pages`/i, /OCR is capped at quiver\.docToMd\.ocrMaxPages.*settings-only/i,
		] },
		{ name: "slack_thread", patterns: [
			/`messages`.*`file`/i, /`complete`/, /`next_cursor`/, /`message_count`/, /`caveat`/,
			/passing `next_cursor` as `cursor`/i, /files:.*slack_download/i,
		] },
		{ name: "slack_post", patterns: [/re-invoke with `thread_ts` set.*second headline is never sent/i] },
	]) {
		await t.test(`${name} keeps call-shaping description guidance`, () => {
			const description = byName.get(name)!.description;
			for (const pattern of patterns) assert.match(description, pattern);
			if (name === "doc_to_md") {
				const pagesHelp = (byName.get(name)!.parameters as TObject).properties.pages.description!;
				for (const pattern of [
					/Inclusive 1-based/, /"12-15"/, /"3,7,10-12"/, /"" means all pages/,
					/PDF\/DOCX\/DOC\/PPTX/, /DOCX.*explicit-page-break segments.*rejected when the file has none/,
				]) assert.match(pagesHelp, pattern);
			}
			if (name === "slack_thread") assert.doesNotMatch(description, /JSON\.parse/);
		});
	}

	for (const name of ["slack_post", "slack_update"]) {
		await t.test(`${name} prompt guidelines end with the native list example`, () => {
			const example = guidelines.get(name)!.at(-1)!;
			assert.match(example, /^Native list example: /);
			const payload = JSON.parse(example.slice("Native list example: ".length));
			assert.deepEqual(payload, {
				text: "- First\n- Second",
				blocks: [{ type: "rich_text", elements: [{
					type: "rich_text_list", style: "bullet", elements: ["First", "Second"].map((text) => ({
						type: "rich_text_section", elements: [{ type: "text", text }],
					})),
				}] }],
			});
		});
	}
});
