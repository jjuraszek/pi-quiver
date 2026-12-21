import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { deflateSync } from "node:zlib";
import { coerce, swordLines } from "../extensions/sword-header.ts";
import swordHeader from "../extensions/sword-header.ts";
import {
	detectImageMimeType,
	hasInlineImageSequence,
	loadHeaderAscii,
	loadHeaderImage,
	resolveHeaderAssetPath,
} from "../lib/header-image.ts";
import {
	getCapabilities,
	resetCapabilitiesCache,
	setCapabilities,
	visibleWidth,
} from "@earendil-works/pi-tui";

function makePng(width: number, height: number): Buffer {
	const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
	const crcTable = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		crcTable[n] = c >>> 0;
	}
	const crc32 = (buf: Buffer): number => {
		let c = 0xffffffff;
		for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
		return (c ^ 0xffffffff) >>> 0;
	};
	const chunk = (type: string, data: Buffer): Buffer => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length, 0);
		const typeBuf = Buffer.from(type, "ascii");
		const crcBuf = Buffer.alloc(4);
		crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
		return Buffer.concat([len, typeBuf, data, crcBuf]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // RGBA
	const raw = Buffer.alloc((width * 4 + 1) * height);
	const idat = deflateSync(raw);
	return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

function makeGif(width: number, height: number): Buffer {
	const buf = Buffer.alloc(13);
	buf.write("GIF89a", 0, "ascii");
	buf.writeUInt16LE(width, 6);
	buf.writeUInt16LE(height, 8);
	return buf;
}

function withTempSession(
	settings: Record<string, unknown>,
	fn: (dirs: { agentDir: string; projectDir: string }) => Promise<void> | void,
): Promise<void> {
	const agentDir = mkdtempSync(join(tmpdir(), "sword-agent-"));
	const projectDir = mkdtempSync(join(tmpdir(), "sword-project-"));
	const previous = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = agentDir;
	mkdirSync(join(projectDir, ".pi"), { recursive: true });
	writeFileSync(join(projectDir, ".pi", "settings.json"), JSON.stringify(settings));
	return Promise.resolve(fn({ agentDir, projectDir })).finally(() => {
		resetCapabilitiesCache();
		if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = previous;
		rmSync(agentDir, { recursive: true, force: true });
		rmSync(projectDir, { recursive: true, force: true });
	});
}

function registerExtension() {
	const hooks = new Map<string, (event: any, ctx: any) => any>();
	const commands = new Map<string, { description: string; handler: (args: any, ctx: any) => any }>();
	const pi: any = {
		on: (event: string, h: any) => hooks.set(event, h),
		registerCommand: (name: string, cmd: any) => commands.set(name, cmd),
	};
	swordHeader(pi);
	return { hooks, commands };
}

test("coerce: boolean shorthand toggles enabled", () => {
	assert.deepEqual(coerce(true), { enabled: true });
	assert.deepEqual(coerce(false), { enabled: false });
});

test("coerce: object form carries enabled, image, ascii, and cell bounds", () => {
	assert.deepEqual(coerce({ enabled: true }), { enabled: true });
	assert.deepEqual(coerce({ enabled: false }), { enabled: false });
	assert.deepEqual(
		coerce({
			enabled: true,
			image: " .pi/logo.png ",
			ascii: " .pi/logo.txt ",
			maxWidthCells: 24,
			maxHeightCells: 12,
		}),
		{
			enabled: true,
			image: ".pi/logo.png",
			ascii: ".pi/logo.txt",
			maxWidthCells: 24,
			maxHeightCells: 12,
		},
	);
});

test("coerce: ignores invalid field types, empty strings, non-positive sizes, and unknown keys", () => {
	assert.deepEqual(
		coerce({
			enabled: "yes",
			image: "   ",
			ascii: 123,
			maxWidthCells: 0,
			maxHeightCells: -4,
			other: 1,
		}),
		{},
	);
	assert.deepEqual(coerce({ maxWidthCells: 12.5, maxHeightCells: Number.NaN }), {});
});

test("coerce: invalid / absent inputs return undefined", () => {
	assert.equal(coerce(undefined), undefined);
	assert.equal(coerce(null), undefined);
	assert.equal(coerce("true"), undefined);
	assert.equal(coerce(42), undefined);
});

test("resolveHeaderAssetPath: expands ~/, preserves absolute, resolves relative against cwd", () => {
	assert.equal(resolveHeaderAssetPath("~/logos/a.png", "/repo", "/home/u"), join("/home/u", "logos/a.png"));
	assert.equal(resolveHeaderAssetPath("/abs/a.png", "/repo", "/home/u"), "/abs/a.png");
	assert.equal(resolveHeaderAssetPath(".pi/a.png", "/repo", "/home/u"), join("/repo", ".pi/a.png"));
});

test("detectImageMimeType: identifies PNG, JPEG, GIF, WebP and rejects unknown bytes", () => {
	assert.equal(detectImageMimeType(makePng(4, 4)), "image/png");
	assert.equal(detectImageMimeType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
	assert.equal(detectImageMimeType(makeGif(4, 4)), "image/gif");
	assert.equal(detectImageMimeType(Buffer.from("RIFF\x00\x00\x00\x00WEBP", "latin1")), "image/webp");
	assert.equal(detectImageMimeType(Buffer.from("not an image")), null);
});

test("loadHeaderImage and loadHeaderAscii: reject missing, directory, empty, binary/corrupt files", () => {
	const dir = mkdtempSync(join(tmpdir(), "header-asset-"));
	try {
		const missing = loadHeaderImage("nope.png", dir);
		assert.equal(missing.ok, false);
		assert.match(missing.error, /ENOENT/);

		const isDir = loadHeaderImage(".", dir);
		assert.equal(isDir.ok, false);
		assert.match(isDir.error, /regular file/);

		const emptyPath = join(dir, "empty.png");
		writeFileSync(emptyPath, "");
		const empty = loadHeaderImage(emptyPath, dir);
		assert.equal(empty.ok, false);
		assert.match(empty.error, /empty/);

		const bogusPath = join(dir, "bogus.png");
		writeFileSync(bogusPath, "plain text");
		const bogus = loadHeaderImage(bogusPath, dir);
		assert.equal(bogus.ok, false);
		assert.match(bogus.error, /unsupported image format/);

		const truncPngPath = join(dir, "trunc.png");
		writeFileSync(truncPngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
		const truncPng = loadHeaderImage(truncPngPath, dir);
		assert.equal(truncPng.ok, false);
		assert.match(truncPng.error, /dimensions/);

		const validPngPath = join(dir, "ok.png");
		writeFileSync(validPngPath, makePng(32, 16));
		const okImg = loadHeaderImage("ok.png", dir);
		assert.equal(okImg.ok, true);
		assert.equal(okImg.image.mimeType, "image/png");
		assert.deepEqual(okImg.image.dimensions, { widthPx: 32, heightPx: 16 });

		const binAscii = loadHeaderAscii("ok.png", dir);
		assert.equal(binAscii.ok, false);
		assert.match(binAscii.error, /binary/);

		const blankAsciiPath = join(dir, "blank.txt");
		writeFileSync(blankAsciiPath, "   \n\n");
		const blankAscii = loadHeaderAscii(blankAsciiPath, dir);
		assert.equal(blankAscii.ok, false);
		assert.match(blankAscii.error, /empty/);

		const plainAsciiPath = join(dir, "art.txt");
		writeFileSync(plainAsciiPath, " /\\ \r\n/__\\\r\n");
		const plainAscii = loadHeaderAscii(plainAsciiPath, dir);
		assert.equal(plainAscii.ok, true);
		assert.deepEqual(plainAscii.ascii.lines, [" /\\ ", "/__\\"]);
		assert.equal(plainAscii.ascii.hasAnsi, false);

		const ansiAsciiPath = join(dir, "color.txt");
		writeFileSync(ansiAsciiPath, "\x1b[33m▀▄\x1b[0m\n");
		const ansiAscii = loadHeaderAscii(ansiAsciiPath, dir);
		assert.equal(ansiAscii.ok, true);
		assert.equal(ansiAscii.ascii.hasAnsi, true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("swordLines: stable shape, only accent/text tokens", () => {
	const lines = swordLines();
	assert.equal(lines.length, 10);
	for (const segs of lines) {
		assert.ok(segs.length >= 1);
		for (const [tok, text] of segs) {
			assert.ok(tok === "accent" || tok === "text", `unexpected token ${tok}`);
			assert.equal(typeof text, "string");
		}
	}
});

test("swordLines: blade rows carry a steel (text) segment", () => {
	const bladeRows = swordLines().filter((segs) => segs.some(([tok]) => tok === "text"));
	assert.equal(bladeRows.length, 3);
});

test("session_start: malformed swordHeader settings warn via notify", async () => {
	await withTempSession({ swordHeader: "bogus" }, async ({ projectDir }) => {
		const { hooks } = registerExtension();
		const notifications: Array<[string, string | undefined]> = [];
		const ctx: any = {
			mode: "tui",
			cwd: projectDir,
			ui: { setHeader: () => {}, notify: (m: string, t?: string) => notifications.push([m, t]) },
		};
		await hooks.get("session_start")!({}, ctx);
		const hit = notifications.find(([m]) => m.includes('"swordHeader"'));
		assert.ok(hit, "malformed swordHeader warns");
		assert.equal(hit![1], "warning");
	});
});

test("session_start: disabled or non-TUI performs no image I/O and installs no header", async () => {
	await withTempSession(
		{ quiver: { swordHeader: { enabled: false, image: "missing.png", ascii: "missing.txt" } } },
		async ({ projectDir }) => {
			const { hooks } = registerExtension();
			let setCalls = 0;
			const notifications: Array<[string, string | undefined]> = [];
			const ctx: any = {
				mode: "tui",
				cwd: projectDir,
				ui: {
					setHeader: () => {
						setCalls++;
					},
					notify: (m: string, t?: string) => notifications.push([m, t]),
				},
			};
			await hooks.get("session_start")!({}, ctx);
			assert.equal(setCalls, 0);
			assert.deepEqual(notifications, []);
		},
	);

	await withTempSession(
		{ quiver: { swordHeader: { enabled: true, image: "missing.png" } } },
		async ({ projectDir }) => {
			const { hooks } = registerExtension();
			let setCalls = 0;
			const notifications: Array<[string, string | undefined]> = [];
			const ctx: any = {
				mode: "print",
				cwd: projectDir,
				ui: {
					setHeader: () => {
						setCalls++;
					},
					notify: (m: string, t?: string) => notifications.push([m, t]),
				},
			};
			await hooks.get("session_start")!({}, ctx);
			assert.equal(setCalls, 0);
			assert.deepEqual(notifications, []);
		},
	);
});

test("session_start: enabled header clips every rendered line to width", async () => {
	await withTempSession({ quiver: { swordHeader: true } }, async ({ projectDir }) => {
		const { hooks } = registerExtension();
		let factory: any;
		const ctx: any = {
			mode: "tui",
			cwd: projectDir,
			ui: { setHeader: (f: any) => (factory = f), notify: () => {} },
		};
		await hooks.get("session_start")!({}, ctx);
		assert.ok(factory, "header factory installed");
		const wrap = (text: string) => `\u001b[31m${text}\u001b[39m`;
		const theme: any = { fg: (_color: string, text: string) => wrap(text) };
		const component = factory({}, theme);
		for (const width of [77, 30, 1]) {
			for (const line of component.render(width)) {
				assert.ok(visibleWidth(line) <= width, `visibleWidth ${visibleWidth(line)} > ${width}`);
			}
		}
		const expected = swordLines().map((segs) => segs.map(([, text]) => wrap(text)).join(""));
		assert.deepEqual(component.render(120), expected);
	});
});

test("session_start: custom PNG renders inline on Kitty/iTerm2 and falls back to custom ASCII without image protocol", async () => {
	await withTempSession(
		{
			quiver: {
				swordHeader: {
					enabled: true,
					image: ".pi/logo.png",
					ascii: ".pi/logo.txt",
					maxWidthCells: 20,
					maxHeightCells: 8,
				},
			},
		},
		async ({ projectDir }) => {
			writeFileSync(join(projectDir, ".pi", "logo.png"), makePng(128, 128));
			writeFileSync(join(projectDir, ".pi", "logo.txt"), "STRONG\nARM\n");

			const { hooks, commands } = registerExtension();
			let factory: any;
			const notifications: Array<[string, string | undefined]> = [];
			const ctx: any = {
				mode: "tui",
				cwd: projectDir,
				ui: {
					setHeader: (f: any) => (factory = f),
					notify: (m: string, t?: string) => notifications.push([m, t]),
				},
			};
			await hooks.get("session_start")!({}, ctx);
			assert.deepEqual(notifications, [], "no lint or load warnings");
			assert.ok(factory, "header factory installed");

			const accent = (text: string) => `\u001b[33m${text}\u001b[39m`;
			const theme: any = { fg: (color: string, text: string) => (color === "accent" ? accent(text) : text) };
			const component = factory({}, theme);

			// Kitty protocol: emits real inline image sequence bounded to maxHeightCells
			setCapabilities({ images: "kitty", trueColor: true, hyperlinks: true });
			const kittyLines = component.render(80);
			assert.ok(kittyLines.some(hasInlineImageSequence), "renders inline Kitty image");
			assert.ok(kittyLines.length <= 8, `height ${kittyLines.length} bounded by maxHeightCells=8`);
			for (const line of kittyLines) {
				assert.ok(visibleWidth(line) <= 80);
			}

			// iTerm2 protocol: emits inline iTerm2 image sequence
			component.invalidate();
			setCapabilities({ images: "iterm2", trueColor: true, hyperlinks: true });
			const itermLines = component.render(80);
			assert.ok(itermLines.some(hasInlineImageSequence), "renders inline iTerm2 image");
			assert.ok(itermLines.length <= 8);

			// No image protocol: falls back to caller-supplied ASCII art, theme-colored and width-clipped
			setCapabilities({ images: null, trueColor: true, hyperlinks: false });
			assert.deepEqual(component.render(80), [accent("STRONG"), accent("ARM")]);
			for (const line of component.render(3)) {
				assert.ok(visibleWidth(line) <= 3);
			}

			// /builtin-header restores Pi's built-in header
			await commands.get("builtin-header")!.handler("", ctx);
			assert.equal(factory, undefined);
		},
	);
});

test("session_start: non-PNG on Kitty without transcoder falls back to custom ASCII, and image-only falls back to greatsword", async () => {
	await withTempSession(
		{ quiver: { swordHeader: { enabled: true, image: ".pi/anim.gif", ascii: ".pi/anim.txt" } } },
		async ({ projectDir }) => {
			writeFileSync(join(projectDir, ".pi", "anim.gif"), makeGif(64, 64));
			writeFileSync(join(projectDir, ".pi", "anim.txt"), "\u001b[32mCUSTOM-ANSI\u001b[0m\n");

			const { hooks } = registerExtension();
			let factory: any;
			const ctx: any = {
				mode: "tui",
				cwd: projectDir,
				ui: { setHeader: (f: any) => (factory = f), notify: () => {} },
			};
			await hooks.get("session_start")!({}, ctx);
			const theme: any = { fg: (_color: string, text: string) => text };
			const component = factory({}, theme);

			setCapabilities({ images: "kitty", trueColor: true, hyperlinks: true });
			assert.deepEqual(component.render(80), ["\u001b[32mCUSTOM-ANSI\u001b[0m"]);
		},
	);

	await withTempSession(
		{ quiver: { swordHeader: { enabled: true, image: ".pi/logo.png" } } },
		async ({ projectDir }) => {
			writeFileSync(join(projectDir, ".pi", "logo.png"), makePng(64, 64));

			const { hooks } = registerExtension();
			let factory: any;
			const ctx: any = {
				mode: "tui",
				cwd: projectDir,
				ui: { setHeader: (f: any) => (factory = f), notify: () => {} },
			};
			await hooks.get("session_start")!({}, ctx);
			const theme: any = { fg: (_color: string, text: string) => text };
			const component = factory({}, theme);

			setCapabilities({ images: null, trueColor: true, hyperlinks: false });
			const expected = swordLines().map((segs) => segs.map(([, text]) => text).join(""));
			assert.deepEqual(component.render(120), expected);
			assert.equal(getCapabilities().images, null);
		},
	);
});

test("session_start: missing or corrupt image warns and falls back to custom ASCII or built-in greatsword", async () => {
	await withTempSession(
		{ quiver: { swordHeader: { enabled: true, image: ".pi/missing.png", ascii: ".pi/fallback.txt" } } },
		async ({ projectDir }) => {
			writeFileSync(join(projectDir, ".pi", "fallback.txt"), "FALLBACK\n");
			const { hooks } = registerExtension();
			let factory: any;
			const notifications: Array<[string, string | undefined]> = [];
			const ctx: any = {
				mode: "tui",
				cwd: projectDir,
				ui: {
					setHeader: (f: any) => (factory = f),
					notify: (m: string, t?: string) => notifications.push([m, t]),
				},
			};
			await hooks.get("session_start")!({}, ctx);
			assert.ok(notifications.some(([m, t]) => m.includes("swordHeader.image") && t === "warning"));
			const theme: any = { fg: (_color: string, text: string) => text };
			assert.deepEqual(factory({}, theme).render(80), ["FALLBACK"]);
		},
	);

	await withTempSession(
		{ quiver: { swordHeader: { enabled: true, image: ".pi/corrupt.png" } } },
		async ({ projectDir }) => {
			writeFileSync(join(projectDir, ".pi", "corrupt.png"), "not-a-png");
			const { hooks } = registerExtension();
			let factory: any;
			const notifications: Array<[string, string | undefined]> = [];
			const ctx: any = {
				mode: "tui",
				cwd: projectDir,
				ui: {
					setHeader: (f: any) => (factory = f),
					notify: (m: string, t?: string) => notifications.push([m, t]),
				},
			};
			await hooks.get("session_start")!({}, ctx);
			assert.ok(notifications.some(([m, t]) => m.includes("swordHeader.image") && t === "warning"));
			const theme: any = { fg: (_color: string, text: string) => text };
			const expected = swordLines().map((segs) => segs.map(([, text]) => text).join(""));
			assert.deepEqual(factory({}, theme).render(120), expected);
		},
	);
});

test("session_start: standalone ascii art without image works, and invalid ascii warns and falls back to greatsword", async () => {
	await withTempSession(
		{ quiver: { swordHeader: { enabled: true, ascii: ".pi/banner.txt" } } },
		async ({ projectDir }) => {
			writeFileSync(join(projectDir, ".pi", "banner.txt"), "HELLO\nWORLD\n");
			const { hooks } = registerExtension();
			let factory: any;
			const notifications: Array<[string, string | undefined]> = [];
			const ctx: any = {
				mode: "tui",
				cwd: projectDir,
				ui: {
					setHeader: (f: any) => (factory = f),
					notify: (m: string, t?: string) => notifications.push([m, t]),
				},
			};
			await hooks.get("session_start")!({}, ctx);
			assert.deepEqual(notifications, []);
			setCapabilities({ images: "kitty", trueColor: true, hyperlinks: true });
			const theme: any = { fg: (_color: string, text: string) => text };
			assert.deepEqual(factory({}, theme).render(80), ["HELLO", "WORLD"]);
		},
	);

	await withTempSession(
		{ quiver: { swordHeader: { enabled: true, ascii: ".pi/missing.txt" } } },
		async ({ projectDir }) => {
			const { hooks } = registerExtension();
			let factory: any;
			const notifications: Array<[string, string | undefined]> = [];
			const ctx: any = {
				mode: "tui",
				cwd: projectDir,
				ui: {
					setHeader: (f: any) => (factory = f),
					notify: (m: string, t?: string) => notifications.push([m, t]),
				},
			};
			await hooks.get("session_start")!({}, ctx);
			assert.ok(notifications.some(([m, t]) => m.includes("swordHeader.ascii") && t === "warning"));
			const theme: any = { fg: (_color: string, text: string) => text };
			const expected = swordLines().map((segs) => segs.map(([, text]) => text).join(""));
			assert.deepEqual(factory({}, theme).render(120), expected);
		},
	);
});
