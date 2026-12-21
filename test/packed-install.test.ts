import { test } from "node:test";
import assert from "node:assert";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { SLACK_COMMANDS } from "../bin/pi-quiver.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// The one test shape that catches ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING:
// pack the tarball (triggers prepack/esbuild), install it, run the installed bin.
test("packed tarball installs and the bin runs", { timeout: 400_000 }, async () => {
	const workDir = mkdtempSync(join(tmpdir(), "quiver-pack-"));
	try {
		execFileSync("npm", ["pack", "--pack-destination", workDir], {
			cwd: ROOT, stdio: "pipe", shell: process.platform === "win32", timeout: 60_000,
		});
		const tarball = readdirSync(workDir).find((f) => f.endsWith(".tgz"))!;
		execFileSync("npm", ["install", "--no-save", join(workDir, tarball)], {
			cwd: workDir, stdio: "pipe", shell: process.platform === "win32", timeout: 60_000,
		});
		const bin = join(workDir, "node_modules", ".bin", process.platform === "win32" ? "pi-quiver.cmd" : "pi-quiver");
		const env: NodeJS.ProcessEnv = { ...process.env, HOME: join(workDir, "home"), USERPROFILE: join(workDir, "home"), PI_CODING_AGENT_DIR: join(workDir, "agent") };
		for (const key of Object.keys(env)) {
			if (key.startsWith("SLACK_") || key.startsWith("PI_QUIVER_SLACK_")) delete env[key];
		}
		const help = spawnSync(bin, ["slack", "--help"], {
			cwd: workDir, env, encoding: "utf8", shell: process.platform === "win32", timeout: 60_000,
		});
		assert.strictEqual(help.status, 0, String(help.error ?? help.stderr));
		assert.strictEqual(help.stderr, "");
		for (const [subcommand, flags] of Object.entries(SLACK_COMMANDS)) {
			const line = help.stdout.split("\n").find((line) => line.startsWith(`pi-quiver slack ${subcommand} `));
			assert.ok(line, `help lists ${subcommand}`);
			assert.deepStrictEqual(new Set(line.match(/--[a-z-]+/g)), new Set(flags), `${subcommand} help matches the parser`);
			if (flags.includes("--channel")) assert.ok(line.includes("--channel <id|#name|@name>"));
			if (flags.includes("--user")) assert.ok(line.includes("--user <id|@name>"));
		}
		const version = spawnSync(bin, ["--version"], {
			cwd: workDir, env, encoding: "utf8", shell: process.platform === "win32", timeout: 60_000,
		});
		assert.strictEqual(version.status, 0, String(version.error ?? version.stderr));
		assert.strictEqual(version.stderr, "");
		assert.strictEqual(version.stdout.trim(), JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version);
		const dryRun = spawnSync(bin, ["slack", "post", "--channel", "C123456", "--text", "probe", "--token-from-env", "--dry-run"], {
			cwd: workDir, env: { ...env, SLACK_USER_TOKEN: "xoxp-synthetic-packed-install" }, encoding: "utf8", shell: process.platform === "win32", timeout: 60_000,
		});
		assert.strictEqual(dryRun.status, 0, String(dryRun.error ?? dryRun.stderr));
		assert.strictEqual(dryRun.stdout, "");
		assert.strictEqual(dryRun.stderr, "");
		// usage error is exit 2 — proves the bin resolves, parses, and runs without type-stripping
		try {
			execFileSync(bin, ["fetch"], { stdio: "pipe", shell: process.platform === "win32", timeout: 60_000 });
			assert.fail("expected exit 2");
		} catch (err) {
			const e = err as { status?: number; stderr?: Buffer };
			assert.strictEqual(e.status, 2);
			assert.match(String(e.stderr), /Usage:/);
		}
		// doc-to-md from the installed tarball: scrubbed PATH + cache env -> unpdf worker tier, proving the bundled
		// CLI and the bundled dist/lib/unpdf-worker.js resolve end-to-end from the installed package.
		const fixture = join(ROOT, "test", "fixtures", "multipage.pdf");
		const outDir = join(workDir, "out");
		const scrub = { ...env, PATH: dirname(process.execPath), XDG_CACHE_HOME: join(workDir, "xdg"), LOCALAPPDATA: join(workDir, "lad") };
		const runPacked = async (...args: string[]) => (await promisify(execFile)(bin, args, {
			cwd: workDir, env: scrub, shell: process.platform === "win32", timeout: 60_000,
		})).stdout;
		const out = await runPacked("doc-to-md", "--pages", "1", "--output-dir", outDir, fixture);
		assert.match(out, /^Saved-To: .*multipage\.md$/m);
		assert.match(out, /Tier: unpdf/);
		assert.strictEqual(readFileSync(join(outDir, "multipage.md"), "utf8"), [
			"Degraded: unpdf text extraction - structure not preserved", "Notes: No images: unpdf backend", "",
			"Chapter 1 ", "This paragraph belongs to PAGE-1 and has non-trivial content about wiring.", "",
			"--- end of page.page_number=1 ---", "",
		].join("\n"));
		assert.ok(existsSync(join(workDir, "node_modules", "pi-quiver", "scripts", "docx_numbering.py")), "docx_numbering.py ships in the tarball");
		const h = JSON.parse(await runPacked("doc-to-md", "--json", "--pages", "1", "--output-dir", join(workDir, "out2"), fixture));
		assert.strictEqual(h.tier, "unpdf");
		assert.ok(h.savedTo.endsWith("multipage.md"));
		assert.deepStrictEqual(JSON.parse(await runPacked("doc-to-md", "--info", "--json", fixture)), {
			type: "pdf", backend: "none", pageCount: 6, metadata: { title: "Multipage Fixture", author: "pi-quiver tests" },
			toc: [], tocTotal: 0, sheets: null, sheetsTotal: 0,
		});

		const html = join(ROOT, "test", "fixtures", "html", "title-only.html");
		const markdown = "# Only a title\n\nBody without a heading.\n";
		const local = JSON.parse(await runPacked("doc-to-md", "--json", "--output-dir", outDir, html));
		assert.strictEqual(local.engine, "turndown");
		assert.strictEqual(readFileSync(local.savedTo, "utf8"), `Degraded: Turndown HTML conversion - definition lists and headerless tables not preserved\n\n${markdown}`);
		const server = createServer((_req, res) => {
			res.writeHead(200, { "content-type": "text/html" });
			res.end(readFileSync(html));
		});
		server.listen(0, "127.0.0.1");
		try {
			await once(server, "listening");
			const { port } = server.address() as AddressInfo;
			const fetched = await runPacked("fetch", `http://127.0.0.1:${port}/`);
			assert.strictEqual(fetched.slice(fetched.indexOf("\n\n") + 2), markdown);
		} finally { server.close(); }
		if (spawnSync("uv", ["--version"], { stdio: "ignore" }).status === 0) {
			const md = String(execFileSync(bin, ["doc-to-md", "--output-dir", join(workDir, "out3"), join(ROOT, "test", "fixtures", "numbered.docx")], { stdio: "pipe", shell: process.platform === "win32", timeout: 300_000 }));
			assert.match(md, /Engine: mammoth/);
			assert.ok(readFileSync(join(workDir, "out3", "numbered.md"), "utf8").includes("3.2.1 Trip settings"));
		}
		// bundle purity: the CLI bundle must not pull the pi runtime or typebox
		const bundle = readFileSync(join(workDir, "node_modules", "pi-quiver", "dist", "bin", "pi-quiver.js"), "utf8");
		assert.ok(!bundle.includes("@earendil-works") && !bundle.includes("@sinclair/typebox"));
	} finally {
		rmSync(workDir, { recursive: true, force: true });
	}
});
