import { test } from "node:test";
import assert from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WORKER = fileURLToPath(new URL("../lib/unpdf-worker.ts", import.meta.url));
const PDF = fileURLToPath(new URL("../test/fixtures/sample.pdf", import.meta.url));
const MULTIPAGE_PDF = fileURLToPath(new URL("../test/fixtures/multipage.pdf", import.meta.url));
const STALL_PAGE_HOOK = fileURLToPath(new URL("fixtures/stall-page-hook.mjs", import.meta.url));

function run(mode: string, opts: object) {
	const r = spawnSync(process.execPath, [WORKER, mode], { input: JSON.stringify(opts), encoding: "utf8" });
	return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr };
}

test("unpdf-worker info: pageCount and metadata", () => {
	const r = run("info", { path: PDF });
	assert.strictEqual(r.code, 0, r.err);
	assert.ok(r.out.pageCount >= 1);
	assert.deepStrictEqual(r.out.toc, []);
	assert.strictEqual(typeof r.out.metadata, "object");
});

test("unpdf-worker pdf-text: selected page with canonical separator and no-images note", () => {
	const r = run("pdf-text", { path: PDF, pages: [1] });
	assert.strictEqual(r.code, 0, r.err);
	assert.ok(r.out.markdown.includes("--- end of page.page_number=1 ---"));
	assert.deepStrictEqual(r.out.pages, [1]);
	assert.deepStrictEqual(r.out.notes, ["No images: unpdf backend"]);
	assert.deepStrictEqual(r.out.failedPages, []);
});

const exeSuffix = process.platform === "win32" ? ".exe" : "";
function findExecutable(name: string, extraDirs: string[] = []): string | undefined {
	const dirs = [...(process.env.PATH ?? "").split(delimiter), ...extraDirs];
	const file = dirs.map(dir => join(dir, name + exeSuffix)).find(path => statSync(path, { throwIfNoEntry: false })?.isFile());
	return file && realpathSync(file);
}

const bolt = findExecutable("pi-bolt", [join(homedir(), ".local", "bin")]);
const bunHosts = [
	{ name: "pi-bin", exe: bolt && join(dirname(bolt), "pi-bin" + exeSuffix) },
	{ name: "bun", exe: findExecutable("bun") },
];

function runHost(exe: string, program: string, brokenNode: boolean) {
	const root = mkdtempSync(join(tmpdir(), "quiver-host-"));
	try {
		if (brokenNode) writeFileSync(join(root, "node" + exeSuffix), "#!/bin/sh\nexit 42\n", { mode: 0o755 });
		const script = join(root, "probe.mjs");
		writeFileSync(script, `delete process.env.BUN_BE_BUN;\n${program}`);
		const r = spawnSync(exe, [script], {
			cwd: root, encoding: "utf8", timeout: 30_000,
			env: { HOME: root, USERPROFILE: root, XDG_CACHE_HOME: root, LOCALAPPDATA: root, PATH: brokenNode ? root : "", BUN_BE_BUN: "1" },
		});
		assert.strictEqual(r.status, 0, String(r.error ?? r.stderr));
		return JSON.parse(r.stdout);
	} finally { rmSync(root, { recursive: true, force: true }); }
}

const pdfSetup = `
	import assert from "node:assert/strict";
	import { readFileSync, writeFileSync } from "node:fs";
	import { convertDocument, inspectDocument, resolveOptions } from ${JSON.stringify(new URL("../lib/doc-to-md-core.ts", import.meta.url).href)};
	// Create the project preload after host startup so only workers that inherit cwd see it.
	writeFileSync("bunfig.toml", 'preload = ["./preload.js"]');
	writeFileSync("preload.js", 'console.log("project preload")');
	const path = ${JSON.stringify(MULTIPAGE_PDF)};
	const { details } = await convertDocument(resolveOptions({ path, outputDir: "bundle", primaryTimeoutMs: 5000 }, {}, {}));
	const { details: info } = await inspectDocument(resolveOptions({ path, info: true, fallbackTimeoutMs: 5000 }, {}, {}));
	assert.equal(process.env.BUN_BE_BUN, undefined);
	const pdf = { tier: details.tier, markdown: readFileSync(details.file, "utf8"), info };
`;
const pdfProbe = `${pdfSetup}console.log(JSON.stringify(pdf));`;

for (const { name, exe } of bunHosts) {
	for (const brokenNode of [false, true]) {
		test(`${name}: PDF bundle and info with ${brokenNode ? "broken node" : "empty PATH"}`, (t) => {
			if (!exe) return t.skip(`${name} not installed`);
			const { tier, markdown, info } = runHost(exe, pdfProbe, brokenNode);
			assert.strictEqual(tier, "unpdf");
			assert.match(markdown, /PAGE-1/);
			assert.match(markdown, /--- end of page.page_number=6 ---/);
			assert.strictEqual(info.backend, "none");
			assert.strictEqual(info.pageCount, 6);
			assert.deepStrictEqual(info.metadata, { title: "Multipage Fixture", author: "pi-quiver tests" });
		});
	}
}

const parityProbe = `${pdfSetup}
	import { readdirSync } from "node:fs";
	import { join } from "node:path";
	import { htmlToMarkdown } from ${JSON.stringify(new URL("../lib/fetch-core.ts", import.meta.url).href)};
	const page = ${JSON.stringify(fileURLToPath(new URL("fixtures/html/page.html", import.meta.url)))};
	const fetched = htmlToMarkdown(readFileSync(page, "utf8"), "https://example.org/page.html");
	assert.match(fetched, /^# Garden notes/);
	const { details: local } = await convertDocument(resolveOptions({ path: page, outputDir: "html" }, {}, {}));
	assert.equal(local.engine, "turndown");
	assert.equal(pdf.tier, "unpdf");
	assert.equal(pdf.info.backend, "none");
	const images = readdirSync(local.imagesDir).sort().map(name => [name, readFileSync(join(local.imagesDir, name), "base64")]);
	assert.equal(images.length, 2);
	console.log(JSON.stringify({ fetched, local: readFileSync(local.file, "utf8"), images, pdf }));
`;

for (const { name, exe } of bunHosts) {
	test(`${name}: fetch, local HTML and PDF text and info match Node with empty PATH`, (t) => {
		if (!exe) return t.skip(`${name} not installed`);
		assert.deepStrictEqual(runHost(exe, parityProbe, false), runHost(process.execPath, parityProbe, false));
	});
}

for (const [name, exe] of [["pi", findExecutable("pi")], ["pi-bolt", bolt]]) {
	test(`${name}: RPC startup registers fetch and doc_to_md without loader errors`, (t) => {
		if (!exe) return t.skip(`${name} not installed`);
		const root = mkdtempSync(join(tmpdir(), "quiver-rpc-"));
		try {
			const probe = join(root, "probe.mjs");
			writeFileSync(probe, `
				import assert from "node:assert/strict";
				export default function (pi) {
					pi.on("session_start", (_event, ctx) => {
						const names = pi.getAllTools().map(tool => tool.name);
						for (const name of ["fetch", "doc_to_md"]) assert.ok(names.includes(name), name);
						console.log("quiver tools registered");
						ctx.shutdown();
					});
				}
			`);
			const r = spawnSync(exe, ["--mode", "rpc", "--no-session", "--no-extensions",
				"-e", "./extensions/fetch.ts", "-e", "./extensions/doc_to_md.ts", "-e", probe], {
				encoding: "utf8", timeout: 30_000, cwd: fileURLToPath(new URL("../", import.meta.url)),
				env: { PATH: process.env.PATH, HOME: root, USERPROFILE: root, PI_OFFLINE: "1", PI_CODING_AGENT_DIR: join(root, "agent") },
			});
			const output = r.stderr + r.stdout;
			assert.strictEqual(r.status, 0, String(r.error ?? output));
			assert.doesNotMatch(output, /Failed to load extension|extension_error/i);
			assert.match(output, /quiver tools registered/);
		} finally { rmSync(root, { recursive: true, force: true }); }
	});
}

const limitsProbe = `
	import assert from "node:assert/strict";
	import { existsSync } from "node:fs";
	import { convertDocument, inspectDocument, resolveOptions, runTierReal } from ${JSON.stringify(new URL("../lib/doc-to-md-core.ts", import.meta.url).href)};
	// Windows uses taskkill to stop the process tree.
	process.env.PATH = ${JSON.stringify(process.platform === "win32" ? join(process.env.SystemRoot!, "System32") : "")};
	const worker = ${JSON.stringify(fileURLToPath(new URL("fixtures/fake-tier.mjs", import.meta.url)))};
	const path = ${JSON.stringify(MULTIPAGE_PDF)};
	for (const [mode, run, timeout] of [["pdf-text", convertDocument, 500], ["info", inspectDocument, 750]]) {
		const opts = resolveOptions({ path, info: mode === "info", primaryTimeoutMs: 500, fallbackTimeoutMs: 750 }, {}, {});
		const ready = mode + "-abort-ready";
		const stall = (actual, options, bundle, signal, ms, backend) => {
			assert.equal(actual, mode);
			assert.equal(backend.kind, "none");
			const script = { sleepMs: 15000, stageFiles: signal ? [{ dir: "root", name: ready }] : [] };
			return runTierReal(mode, { ...options, root: process.cwd(), script }, bundle, signal, ms, backend, worker);
		};
		await assert.rejects(run(opts, undefined, { runTier: stall }), new RegExp("timeout after " + timeout + "ms"));
		const controller = new AbortController();
		const poll = setInterval(() => { if (existsSync(ready)) controller.abort(); }, 10);
		try {
			const start = Date.now();
			await assert.rejects(run({ ...opts, primaryTimeoutMs: 10000, fallbackTimeoutMs: 10000 }, controller.signal, { runTier: stall }), /aborted/);
			assert.ok(controller.signal.aborted && Date.now() - start < 5000);
		} finally { clearInterval(poll); }
		await assert.rejects(run({ ...opts, primaryTimeoutMs: 5000, fallbackTimeoutMs: 5000, maxOutputBytes: 1 }), /output exceeded maxOutputBytes/);
	}
	console.log(JSON.stringify("ok"));
`;

for (const { name, exe } of [{ name: "node", exe: process.execPath }, ...bunHosts]) {
	test(`${name}: unpdf text and info enforce deadlines, mid-flight abort and output caps`, (t) => {
		if (!exe) return t.skip(`${name} not installed`);
		assert.strictEqual(runHost(exe, limitsProbe, false), "ok");
	});
}

function selectedPagePdf(): string {
	const content = "BT /F1 12 Tf 20 100 Td (PAGE-1) Tj ET";
	const objects = [
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R 99 0 R] /Count 2 >>",
		"<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /MediaBox [0 0 200 200] /Contents 4 0 R >>",
		`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
	];
	let pdf = "%PDF-1.4\n";
	const offsets = [0];
	for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
	const xref = Buffer.byteLength(pdf);
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	const dir = mkdtempSync(join(tmpdir(), "quiver-selected-page-pdf-"));
	const path = join(dir, "two-pages.pdf");
	writeFileSync(path, pdf);
	return path;
}

test("unpdf-worker pdf-text: pages [1] never requests toxic unselected page 2", () => {
	const path = selectedPagePdf();
	try {
		const selected = run("pdf-text", { path, pages: [1] });
		assert.strictEqual(selected.code, 0, selected.err);
		assert.deepStrictEqual(selected.out.pages, [1]);
		assert.deepStrictEqual(selected.out.failedPages, []);
		assert.strictEqual(selected.out.pageCount, 2);
		assert.match(selected.out.markdown, /PAGE-1/);

		const toxic = run("pdf-text", { path, pages: [2] });
		assert.strictEqual(toxic.code, 1, toxic.err);

		const info = run("info", { path });
		assert.strictEqual(info.code, 0, info.err);
		assert.strictEqual(info.out.pageCount, 2);
	} finally { rmSync(join(path, ".."), { recursive: true, force: true }); }
});

test("unpdf-worker pdf-text: pages [1] never requests a stalled page 2", () => {
	const dir = mkdtempSync(join(tmpdir(), "quiver-unpdf-stall-page-"));
	const pageLog = join(dir, "pages.log");
	writeFileSync(pageLog, "");
	const env = { ...process.env, STALL_PAGE: "2", PAGE_LOG: pageLog };
	try {
		const selected = spawnSync(process.execPath, ["--import", pathToFileURL(STALL_PAGE_HOOK).href, WORKER, "pdf-text"], {
			input: JSON.stringify({ path: MULTIPAGE_PDF, pages: [1] }), encoding: "utf8", env, timeout: 10_000,
		});
		assert.strictEqual(selected.status, 0, selected.stderr);
		const selectedOut = JSON.parse(selected.stdout);
		assert.deepStrictEqual(selectedOut.pages, [1]);
		assert.match(selectedOut.markdown, /PAGE-1/);
		assert.deepStrictEqual(selectedOut.failedPages, []);
		assert.strictEqual(readFileSync(pageLog, "utf8"), "1\n");

		const stalled = spawnSync(process.execPath, ["--import", pathToFileURL(STALL_PAGE_HOOK).href, WORKER, "pdf-text"], {
			input: JSON.stringify({ path: MULTIPAGE_PDF, pages: [1, 2] }), encoding: "utf8", env, timeout: 3_000, killSignal: "SIGKILL",
		});
		assert.strictEqual((stalled.error as NodeJS.ErrnoException | undefined)?.code, "ETIMEDOUT");
		assert.strictEqual(stalled.signal, "SIGKILL");
	} finally { rmSync(dir, { recursive: true, force: true }); }
});

test("unpdf-worker pdf-text: out of range -> exit 3 with pageCount", () => {
	const r = run("pdf-text", { path: PDF, pages: [999] });
	assert.strictEqual(r.code, 3);
	assert.match(r.out.error, /pages out of range: 999 \(document has \d+ pages\)/);
	assert.ok(r.out.pageCount >= 1);
});

test("unpdf-worker: bad mode -> exit 1; unreadable file -> exit 1", () => {
	const badMode = spawnSync(process.execPath, [WORKER, "nope"], { input: "{}", encoding: "utf8" });
	assert.strictEqual(badMode.status, 1);
	assert.match(badMode.stderr, /usage: unpdf-worker <info\|pdf-text>/);
	assert.strictEqual(run("info", { path: "/nope/x.pdf" }).code, 1);
});
