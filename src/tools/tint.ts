// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Stamp tints (operator 2026-12-01: "the crystals should be able to have
 * different colour crystals and a degree of randomized colour variance").
 * A placed stamp whose variant has a tint mask is recoloured through it: the
 * colour is the GM's own pick, else one drawn from the pack's palette, and a
 * jitter within the pack's variance. Both are seeded by the feature's id, so a
 * piece keeps its colour across reloads and clients. A palette colour
 * colourises (takes the colour's hue and saturation, keeps the art's own
 * lightness, so pale quartz and white ice take it too); with no colour, the
 * art's own hue is only turned by the jitter. Pure and unit-tested; the canvas
 * applies `tintPixels` to the tile's image (`foundry/tint-texture.ts`).
 */
import type { PlacedBehaviour } from '../stamps/schema';
import { parseCssHex } from './colour';

/** What a stamp's variant says of its tint, as its placed behaviour carries it. */
export type PlacedTint = NonNullable<PlacedBehaviour['tint']>;

/** How one placed piece is tinted: the mask, the colour (null: its own) and the jitter. */
export interface TileTint {
    /** Served URL of the greyscale mask: its luminance is how much each pixel takes the tint. */
    readonly mask: string;
    /** `#rrggbb` the masked part takes, or null to keep the art's own hue. */
    readonly colour: string | null;
    /** Degrees the hue turns. */
    readonly hue: number;
    /** Share added to the saturation (−1..1). */
    readonly saturation: number;
    /** Share added to the lightness (−1..1). */
    readonly lightness: number;
}

/** FNV-1a's 32-bit offset basis and prime. */
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const UINT32 = 0x1_0000_0000;

/** A number in [0, 1) from `seed`, the same every time. */
function unit(seed: string): number {
    let hash = FNV_OFFSET;
    for (let i = 0; i < seed.length; i++) {
        hash = Math.imul(hash ^ seed.charCodeAt(i), FNV_PRIME) >>> 0;
    }
    // One more round of mixing, so seeds differing in their last character still spread.
    hash = Math.imul(hash ^ (hash >>> 15), FNV_PRIME) >>> 0;
    return hash / UINT32;
}

/** A number in [−1, 1] from `seed`. */
function signed(seed: string): number {
    return unit(seed) * 2 - 1;
}

/**
 * How the piece `featureId` is tinted, or null when its variant has no tint.
 * `chosen` is the GM's own colour (the tile HUD), which wins over the palette.
 */
export function tileTint(tint: PlacedTint | undefined, featureId: string, chosen: string | null): TileTint | null {
    if (tint === undefined) {
        return null;
    }
    const { palette, variance } = tint;
    // An empty palette picks nothing: the art keeps its own colour.
    const picked = palette[Math.floor(unit(`${featureId}:colour`) * palette.length)] ?? null;
    return {
        mask: tint.mask,
        colour: chosen ?? picked,
        hue: variance.hue * signed(`${featureId}:hue`),
        saturation: variance.saturation * signed(`${featureId}:saturation`),
        lightness: variance.lightness * signed(`${featureId}:lightness`),
    };
}

const CHANNEL = 255;
const FULL_TURN = 360;
const HUE_SECTORS = 6;
const HALF = 0.5;
const ONE_THIRD = 1 / 3;
const TWO_THIRDS = 2 / 3;
const ONE_SIXTH = 1 / 6;

interface Hsl {
    readonly h: number;
    readonly s: number;
    readonly l: number;
}

/** RGB channels in 0..1 to hue (0..1), saturation and lightness. */
function toHsl(r: number, g: number, b: number): Hsl {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (d === 0) {
        return { h: 0, s: 0, l };
    }
    const s = l > HALF ? d / (2 - max - min) : d / (max + min);
    const sector = max === r ? (g - b) / d + (g < b ? HUE_SECTORS : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: sector / HUE_SECTORS, s, l };
}

function hueChannel(p: number, q: number, t: number): number {
    const at = t - Math.floor(t);
    if (at < ONE_SIXTH) {
        return p + (q - p) * HUE_SECTORS * at;
    }
    if (at < HALF) {
        return q;
    }
    if (at < TWO_THIRDS) {
        return p + (q - p) * (TWO_THIRDS - at) * HUE_SECTORS;
    }
    return p;
}

/** Hue, saturation and lightness back to RGB channels in 0..1. */
function fromHsl({ h, s, l }: Hsl): [number, number, number] {
    if (s === 0) {
        return [l, l, l];
    }
    const q = l < HALF ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hueChannel(p, q, h + ONE_THIRD), hueChannel(p, q, h), hueChannel(p, q, h - ONE_THIRD)];
}

function clamp01(v: number): number {
    return Math.min(1, Math.max(0, v));
}

/** The masked pixel's colour as tinted: colourised by the tint's colour, or its own hue turned. */
function tinted(own: Hsl, base: Hsl | null, tint: TileTint): Hsl {
    const turn = tint.hue / FULL_TURN;
    const from = base ?? own;
    // A colour lends its hue and saturation, the art keeps its own lightness (its shading).
    const s = base === null ? own.s : from.s;
    return { h: from.h + turn, s: clamp01(s + tint.saturation), l: clamp01(own.l + tint.lightness) };
}

/**
 * `image` (RGBA, 4 bytes a pixel) tinted through `mask` (RGBA of the same size,
 * its luminance the weight), in place. Alpha is left as it is, so the piece's
 * outline, walls and shadow never change.
 */
export function tintPixels(image: Uint8ClampedArray, mask: Uint8ClampedArray, tint: TileTint): void {
    const colour = tint.colour === null ? null : parseCssHex(tint.colour);
    const base = colour === null ? null : toHsl(((colour >> 16) & CHANNEL) / CHANNEL, ((colour >> 8) & CHANNEL) / CHANNEL, (colour & CHANNEL) / CHANNEL);
    // Read through views, whose bytes are always there: an index into the arrays may be past their end, to the types.
    const source = new DataView(image.buffer, image.byteOffset, image.byteLength);
    const weights = new DataView(mask.buffer, mask.byteOffset, mask.byteLength);
    const pixels = Math.min(image.length, mask.length);
    for (let i = 0; i + 3 < pixels; i += 4) {
        const weight = (weights.getUint8(i) + weights.getUint8(i + 1) + weights.getUint8(i + 2)) / (3 * CHANNEL);
        if (weight <= 0) {
            continue;
        }
        const r = source.getUint8(i) / CHANNEL;
        const g = source.getUint8(i + 1) / CHANNEL;
        const b = source.getUint8(i + 2) / CHANNEL;
        const [tr, tg, tb] = fromHsl(tinted(toHsl(r, g, b), base, tint));
        image[i] = Math.round((r + (tr - r) * weight) * CHANNEL);
        image[i + 1] = Math.round((g + (tg - g) * weight) * CHANNEL);
        image[i + 2] = Math.round((b + (tb - b) * weight) * CHANNEL);
    }
}

/** A key naming one tinted image, for caching what a client has already tinted. */
export function tintKey(src: string, tint: TileTint): string {
    return [src, tint.mask, tint.colour ?? '', tint.hue.toFixed(2), tint.saturation.toFixed(3), tint.lightness.toFixed(3)].join('|');
}
