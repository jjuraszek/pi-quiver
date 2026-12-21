/**
 * Sword header: replaces the startup logo with a hero's greatsword
 * (Michael J. Penick longsword, asciiart.eu), colored by the active theme:
 * hilt/grip/pommel = accent (rust), blade = text (bright steel). Art is used
 * verbatim; only the coloring is ours, so it tracks whatever theme is active.
 *
 * Optionally accepts a custom local image (`image`, plus optional
 * `maxWidthCells` / `maxHeightCells`) and/or a custom ASCII/text art file
 * (`ascii`): renders the image inline via pi-tui's Image component on
 * Kitty/iTerm2 terminals, and falls back to `ascii` (when configured) or the
 * built-in greatsword when the terminal lacks inline graphics or the image
 * cannot be loaded.
 *
 * OFF BY DEFAULT. The header is only installed when explicitly enabled via
 * settings.json. The /builtin-header command always works to restore the
 * built-in pi header at runtime.
 *
 * Config (settings.json, project overrides global). Default shown:
 *   "quiver": { "swordHeader": false }
 * Object form also accepted:
 *   "quiver": {
 *     "swordHeader": {
 *       "enabled": true,
 *       "image": ".pi/header.png",
 *       "ascii": ".pi/header.txt"
 *     }
 *   }
 */

import type { ExtensionAPI, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { Image, getCapabilities, truncateToWidth } from "@earendil-works/pi-tui";
import { resolveConfig } from "../lib/extension-config.ts";
import {
	DEFAULT_MAX_HEIGHT_CELLS,
	hasInlineImageSequence,
	loadHeaderAscii,
	loadHeaderImage,
	type LoadedHeaderAscii,
	type LoadedHeaderImage,
} from "../lib/header-image.ts";

export type Config = {
	enabled: boolean;
	image?: string;
	ascii?: string;
	maxWidthCells?: number;
	maxHeightCells?: number;
};

export const DEFAULT_CONFIG: Config = {
	enabled: false,
	image: undefined,
	ascii: undefined,
	maxWidthCells: undefined,
	maxHeightCells: DEFAULT_MAX_HEIGHT_CELLS,
};

function nonEmptyString(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function positiveInt(value: unknown): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export function coerce(raw: unknown): Partial<Config> | undefined {
	if (raw === undefined) return undefined;
	if (typeof raw === "boolean") return { enabled: raw };
	if (raw && typeof raw === "object") {
		const o = raw as Record<string, unknown>;
		const out: Partial<Config> = {};
		if (typeof o.enabled === "boolean") out.enabled = o.enabled;
		const image = nonEmptyString(o.image);
		if (image !== undefined) out.image = image;
		const ascii = nonEmptyString(o.ascii);
		if (ascii !== undefined) out.ascii = ascii;
		const maxW = positiveInt(o.maxWidthCells);
		if (maxW !== undefined) out.maxWidthCells = maxW;
		const maxH = positiveInt(o.maxHeightCells);
		if (maxH !== undefined) out.maxHeightCells = maxH;
		return out;
	}
	return undefined;
}

type Seg = [token: ThemeColor, text: string];

// Each line is an array of colored segments. Blade rows split the rust hilt
// prefix from the steel blade at the guard.
export function swordLines(): Seg[][] {
	return [
		[["accent", "                           ___"]],
		[["accent", "                          ( (("]],
		[["accent", "                           ) ))"]],
		[["accent", "  .::.                    / /("]],
		[
			["accent", " 'M .-;-.-.-.-.-.-.-.-.-/| (("],
			["text", "::::::::::::::::::::::::::::::::::::::::::::::.._"],
		],
		[
			["accent", "(J ( ( ( ( ( ( ( ( ( ( ( |  ))"],
			["text", "   -====================================-      _.>"],
		],
		[
			["accent", " `P `-;-`-`-`-`-`-`-`-`-\\| (("],
			["text", "::::::::::::::::::::::::::::::::::::::::::::::''"],
		],
		[["accent", "  `::'                    \\ \\("]],
		[["accent", "                           ) ))"]],
		[["accent", "                          (_(("]],
	];
}

function renderSwordLines(theme: Theme, width: number): string[] {
	return swordLines()
		.map((segs) => segs.map(([tok, text]) => theme.fg(tok, text)).join(""))
		.map((line) => truncateToWidth(line, width, ""));
}

function renderAsciiLines(ascii: LoadedHeaderAscii, theme: Theme, width: number): string[] {
	return ascii.lines
		.map((line) => {
			if (!ascii.hasAnsi) return theme.fg("accent", line);
			return line.includes("\x1b[") && !line.endsWith("\x1b[0m") ? `${line}\x1b[0m` : line;
		})
		.map((line) => truncateToWidth(line, width, ""));
}

function createHeaderComponent(
	loadedImage: LoadedHeaderImage | undefined,
	loadedAscii: LoadedHeaderAscii | undefined,
	cfg: Config,
	theme: Theme,
) {
	const imageComponent = loadedImage
		? new Image(
				loadedImage.base64,
				loadedImage.mimeType,
				{ fallbackColor: (text: string) => theme.fg("dim", text) },
				{
					maxWidthCells: cfg.maxWidthCells,
					maxHeightCells: cfg.maxHeightCells ?? DEFAULT_MAX_HEIGHT_CELLS,
					filename: loadedImage.filename,
				},
				loadedImage.dimensions,
			)
		: undefined;

	return {
		render(width: number): string[] {
			if (imageComponent && getCapabilities().images) {
				const lines = imageComponent.render(width);
				if (lines.some(hasInlineImageSequence)) {
					return lines;
				}
			}
			if (loadedAscii) {
				return renderAsciiLines(loadedAscii, theme, width);
			}
			return renderSwordLines(theme, width);
		},
		invalidate() {
			imageComponent?.invalidate();
		},
	};
}

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		const cfg = resolveConfig(ctx.cwd, "swordHeader", DEFAULT_CONFIG, coerce, (m) => ctx.ui.notify(m, "warning"));
		if (!cfg.enabled) return;

		let loadedAscii: LoadedHeaderAscii | undefined;
		if (cfg.ascii) {
			const res = loadHeaderAscii(cfg.ascii, ctx.cwd);
			if (res.ok) {
				loadedAscii = res.ascii;
			} else {
				ctx.ui.notify(
					`pi-quiver: swordHeader.ascii (${res.path}): ${res.error}; falling back to built-in sword header.`,
					"warning",
				);
			}
		}

		let loadedImage: LoadedHeaderImage | undefined;
		if (cfg.image) {
			const res = loadHeaderImage(cfg.image, ctx.cwd);
			if (res.ok) {
				loadedImage = res.image;
			} else {
				const fallbackLabel = loadedAscii ? "configured ASCII header" : "built-in sword header";
				ctx.ui.notify(
					`pi-quiver: swordHeader.image (${res.path}): ${res.error}; falling back to ${fallbackLabel}.`,
					"warning",
				);
			}
		}

		ctx.ui.setHeader((_tui, theme) => createHeaderComponent(loadedImage, loadedAscii, cfg, theme));
	});

	pi.registerCommand("builtin-header", {
		description: "Restore the built-in pi header",
		handler: async (_args, ctx) => {
			ctx.ui.setHeader(undefined);
			ctx.ui.notify("Built-in header restored", "info");
		},
	});
}
