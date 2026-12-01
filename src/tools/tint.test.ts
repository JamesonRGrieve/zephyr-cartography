// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { type PlacedTint, type TileTint, tileTint, tintKey, tintPixels } from './tint';

const crystal: PlacedTint = {
    mask: 'modules/pack/crystal.mask.png',
    palette: ['#4aa8ff', '#9b5cf0', '#3fcf7f', '#ffb340'],
    variance: { hue: 12, saturation: 0.15, lightness: 0.1 },
};

const still = { hue: 0, saturation: 0, lightness: 0 };

/** One RGBA pixel. */
function px(r: number, g: number, b: number, a = 255): Uint8ClampedArray {
    return new Uint8ClampedArray([r, g, b, a]);
}

const WHITE_MASK = px(255, 255, 255);
const BLACK_MASK = px(0, 0, 0);

describe('tileTint', () => {
    it('is nothing for a stamp whose variant has no tint', () => {
        expect(tileTint(undefined, 'f1', null)).toBeNull();
    });

    it('picks a palette colour and a jitter within the variance, the same for one piece every time', () => {
        const once = tileTint(crystal, 'feature-a', null);
        expect(tileTint(crystal, 'feature-a', null)).toEqual(once);
        expect(crystal.palette).toContain(once?.colour);
        expect(once?.mask).toBe(crystal.mask);
        expect(Math.abs(once?.hue ?? Infinity)).toBeLessThanOrEqual(12);
        expect(Math.abs(once?.saturation ?? Infinity)).toBeLessThanOrEqual(0.15);
        expect(Math.abs(once?.lightness ?? Infinity)).toBeLessThanOrEqual(0.1);
    });

    it('gives a crowd of pieces more than one colour', () => {
        const colours = new Set(Array.from({ length: 40 }, (_, i) => tileTint(crystal, `piece-${String(i)}`, null)?.colour));
        expect(colours.size).toBeGreaterThan(2);
    });

    it('takes the GM’s own colour over the palette, and keeps the art’s own with an empty palette', () => {
        expect(tileTint(crystal, 'feature-a', '#123456')?.colour).toBe('#123456');
        expect(tileTint({ ...crystal, palette: [] }, 'feature-a', null)?.colour).toBeNull();
    });
});

describe('tintPixels', () => {
    const blue: TileTint = { mask: 'm', colour: '#0000ff', ...still };

    it('colourises a grey pixel under a white mask, keeping its lightness and its alpha', () => {
        const image = px(128, 128, 128, 200);
        tintPixels(image, WHITE_MASK, blue);
        expect(image[2]).toBeGreaterThan(image[0] ?? 0);
        expect(image[0]).toBe(image[1]);
        // Lightness kept: (max + min) / 2 of the pixel stays where it was.
        expect(Math.round(((image[2] ?? 0) + (image[0] ?? 0)) / 2)).toBeCloseTo(128, -1);
        expect(image[3]).toBe(200);
    });

    it('leaves a pixel under a black mask as it was, and tints halfway under mid grey', () => {
        const kept = px(200, 50, 50);
        tintPixels(kept, BLACK_MASK, blue);
        expect([...kept]).toEqual([200, 50, 50, 255]);
        const half = px(200, 50, 50);
        const full = px(200, 50, 50);
        tintPixels(half, px(128, 128, 128), blue);
        tintPixels(full, WHITE_MASK, blue);
        expect(half[2]).toBeGreaterThan(50);
        expect(half[2]).toBeLessThan(full[2] ?? 0);
    });

    it('turns the art’s own hue when it has no colour, so a grey pixel stays grey', () => {
        const red = px(200, 40, 40);
        tintPixels(red, WHITE_MASK, { mask: 'm', colour: null, hue: 120, saturation: 0, lightness: 0 });
        expect(red[1]).toBeGreaterThan(red[0] ?? 0);
        const grey = px(90, 90, 90);
        tintPixels(grey, WHITE_MASK, { mask: 'm', colour: null, hue: 120, saturation: 0, lightness: 0 });
        expect([...grey]).toEqual([90, 90, 90, 255]);
    });

    it('lightens and desaturates within the jitter, clamped to the colour range', () => {
        const pixel = px(40, 80, 200);
        tintPixels(pixel, WHITE_MASK, { mask: 'm', colour: null, hue: 0, saturation: -2, lightness: 2 });
        expect([...pixel]).toEqual([255, 255, 255, 255]);
    });

    it('colourises a hue of every sector, a light and a dark pixel alike', () => {
        for (const colour of ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff']) {
            const light = px(220, 220, 220);
            const dark = px(30, 30, 30);
            tintPixels(light, WHITE_MASK, { mask: 'm', colour, ...still });
            tintPixels(dark, WHITE_MASK, { mask: 'm', colour, ...still });
            expect(Math.max(light[0] ?? 0, light[1] ?? 0, light[2] ?? 0)).toBeGreaterThan(Math.min(light[0] ?? 0, light[1] ?? 0, light[2] ?? 0));
            expect(Math.max(dark[0] ?? 0, dark[1] ?? 0, dark[2] ?? 0)).toBeLessThan(80);
        }
    });

    it('keeps a light pixel light as it takes a colour', () => {
        const pink = px(250, 200, 200);
        tintPixels(pink, WHITE_MASK, blue);
        expect(pink[2]).toBeGreaterThan(pink[0] ?? 0);
        expect(Math.min(pink[0] ?? 0, pink[1] ?? 0, pink[2] ?? 0)).toBeGreaterThan(150);
    });

    it('tints only as many pixels as both images hold', () => {
        const image = new Uint8ClampedArray([128, 128, 128, 255, 128, 128, 128, 255]);
        tintPixels(image, WHITE_MASK, blue);
        expect([...image.slice(4)]).toEqual([128, 128, 128, 255]);
    });

    it('takes a colour that is no hex colour as none', () => {
        const grey = px(90, 90, 90);
        tintPixels(grey, WHITE_MASK, { mask: 'm', colour: 'blue', ...still });
        expect([...grey]).toEqual([90, 90, 90, 255]);
    });
});

describe('tintKey', () => {
    it('names each look apart: its image, mask, colour and jitter', () => {
        const tint: TileTint = { mask: 'm', colour: '#0000ff', hue: 3, saturation: 0.1, lightness: -0.05 };
        expect(tintKey('a.webp', tint)).toBe(tintKey('a.webp', { ...tint }));
        expect(tintKey('a.webp', tint)).not.toBe(tintKey('b.webp', tint));
        expect(tintKey('a.webp', tint)).not.toBe(tintKey('a.webp', { ...tint, colour: null }));
        expect(tintKey('a.webp', tint)).not.toBe(tintKey('a.webp', { ...tint, hue: 4 }));
    });
});
