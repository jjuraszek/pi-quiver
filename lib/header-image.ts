import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { getImageDimensions } from "@earendil-works/pi-tui";

export const DEFAULT_MAX_HEIGHT_CELLS = 10;
export const MAX_HEADER_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_HEADER_ASCII_BYTES = 256 * 1024;

export type SupportedImageMimeType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export type LoadedHeaderImage = {
	path: string;
	filename: string;
	mimeType: SupportedImageMimeType;
	base64: string;
	dimensions: { widthPx: number; heightPx: number };
};

export type LoadHeaderImageResult =
	| { ok: true; image: LoadedHeaderImage }
	| { ok: false; path: string; error: string };

export type LoadedHeaderAscii = {
	path: string;
	lines: string[];
	hasAnsi: boolean;
};

export type LoadHeaderAsciiResult =
	| { ok: true; ascii: LoadedHeaderAscii }
	| { ok: false; path: string; error: string };

export function hasInlineImageSequence(line: string): boolean {
	return line.includes("\x1b_G") || line.includes("\x1b]1337;File=");
}

export function resolveHeaderAssetPath(rawPath: string, cwd: string, homeDir = homedir()): string {
	const trimmed = rawPath.trim();
	const expanded =
		trimmed === "~"
			? homeDir
			: trimmed.startsWith("~/") || trimmed.startsWith("~\\")
				? join(homeDir, trimmed.slice(2))
				: trimmed;
	return isAbsolute(expanded) ? expanded : resolve(cwd, expanded);
}

export function detectImageMimeType(bytes: Uint8Array): SupportedImageMimeType | null {
	if (
		bytes.length >= 8 &&
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47 &&
		bytes[4] === 0x0d &&
		bytes[5] === 0x0a &&
		bytes[6] === 0x1a &&
		bytes[7] === 0x0a
	) {
		return "image/png";
	}
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		return "image/jpeg";
	}
	if (
		bytes.length >= 6 &&
		bytes[0] === 0x47 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x38 &&
		(bytes[4] === 0x37 || bytes[4] === 0x39) &&
		bytes[5] === 0x61
	) {
		return "image/gif";
	}
	if (
		bytes.length >= 12 &&
		bytes[0] === 0x52 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	) {
		return "image/webp";
	}
	return null;
}

function readBoundedFile(
	resolvedPath: string,
	maxBytes: number,
	sizeLabel: string,
): { ok: true; bytes: Buffer } | { ok: false; error: string } {
	let stats;
	try {
		stats = statSync(resolvedPath);
	} catch (err) {
		const code = (err as NodeJS.ErrnoException)?.code;
		return { ok: false, error: code ? `could not read file (${code})` : "could not read file" };
	}
	if (!stats.isFile()) {
		return { ok: false, error: "path is not a regular file" };
	}
	if (stats.size === 0) {
		return { ok: false, error: "file is empty" };
	}
	if (stats.size > maxBytes) {
		return { ok: false, error: `file exceeds ${sizeLabel} limit` };
	}
	try {
		return { ok: true, bytes: readFileSync(resolvedPath) };
	} catch (err) {
		const code = (err as NodeJS.ErrnoException)?.code;
		return { ok: false, error: code ? `could not read file (${code})` : "could not read file" };
	}
}

export function loadHeaderImage(rawPath: string, cwd: string, homeDir = homedir()): LoadHeaderImageResult {
	const resolvedPath = resolveHeaderAssetPath(rawPath, cwd, homeDir);
	const read = readBoundedFile(resolvedPath, MAX_HEADER_IMAGE_BYTES, `${MAX_HEADER_IMAGE_BYTES / (1024 * 1024)} MiB`);
	if (!read.ok) {
		return { ok: false, path: resolvedPath, error: read.error };
	}

	const mimeType = detectImageMimeType(read.bytes);
	if (!mimeType) {
		return {
			ok: false,
			path: resolvedPath,
			error: "unsupported image format (expected PNG, JPEG, GIF, or WebP)",
		};
	}

	const base64 = read.bytes.toString("base64");
	const dimensions = getImageDimensions(base64, mimeType);
	if (!dimensions || dimensions.widthPx <= 0 || dimensions.heightPx <= 0) {
		return { ok: false, path: resolvedPath, error: "invalid or corrupt image dimensions" };
	}

	return {
		ok: true,
		image: {
			path: resolvedPath,
			filename: basename(resolvedPath),
			mimeType,
			base64,
			dimensions,
		},
	};
}

export function loadHeaderAscii(rawPath: string, cwd: string, homeDir = homedir()): LoadHeaderAsciiResult {
	const resolvedPath = resolveHeaderAssetPath(rawPath, cwd, homeDir);
	const read = readBoundedFile(resolvedPath, MAX_HEADER_ASCII_BYTES, `${MAX_HEADER_ASCII_BYTES / 1024} KiB`);
	if (!read.ok) {
		return { ok: false, path: resolvedPath, error: read.error };
	}
	if (read.bytes.includes(0)) {
		return { ok: false, path: resolvedPath, error: "file appears to be binary" };
	}

	const text = read.bytes.toString("utf8").replace(/\r\n/g, "\n").replace(/\n$/, "");
	const lines = text.split("\n");
	if (lines.every((line) => line.trim().length === 0)) {
		return { ok: false, path: resolvedPath, error: "file is empty" };
	}

	return {
		ok: true,
		ascii: {
			path: resolvedPath,
			lines,
			hasAnsi: /\x1b\[[0-9;]*m/.test(text),
		},
	};
}
