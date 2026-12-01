// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Stamp tints on the canvas (operator 2026-12-01: crystals of different
 * colours with some random variance). A tile the module placed whose
 * module flag carries a `tint` is drawn in its image recoloured through the
 * tint's mask (`tools/tint.ts` `tintPixels`): each client tints the image
 * once per look and keeps it, and the tile's mesh is drawn with it. Its
 * alpha is untouched, so its outline, walls and shadow stay. Art a browser
 * cannot decode (GPU-compressed) is drawn as it is. Per client: nothing is
 * written.
 */
import { MODULE_ID } from '../module-id';
import { isRecord } from '../tools/guards';
import { type TileTint, tintKey, tintPixels } from '../tools/tint';

/** Tinted images by `tintKey`, shared by every tile of one look. */
const tinted = new Map<string, Promise<PIXI.Texture | null>>();

// eslint-disable-next-line no-restricted-syntax -- boundary: a tile's flags are serialised JSON of any shape
function parseTint(v: unknown): TileTint | null {
    if (!isRecord(v) || typeof v['mask'] !== 'string') {
        return null;
    }
    const colour = typeof v['colour'] === 'string' ? v['colour'] : null;
    const number = (key: string): number => {
        const n = v[key];
        return typeof n === 'number' && Number.isFinite(n) ? n : 0;
    };
    return { mask: v['mask'], colour, hue: number('hue'), saturation: number('saturation'), lightness: number('lightness') };
}

/** The tile's tint, from its module flag; null for none. */
function tintOf(tile: foundry.canvas.placeables.Tile): TileTint | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: a tile's flags are serialised JSON of any shape
    const flag: unknown = tile.document.getFlag(MODULE_ID, 'tint');
    return parseTint(flag);
}

/** An image's pixels at `width` × `height`, or null when the browser cannot load or decode it. */
async function pixelsOf(src: string, width?: number, height?: number): Promise<ImageData | null> {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = src;
    try {
        await image.decode();
    } catch {
        return null;
    }
    const canvasEl = document.createElement('canvas');
    canvasEl.width = width ?? image.naturalWidth;
    canvasEl.height = height ?? image.naturalHeight;
    const context = canvasEl.getContext('2d', { willReadFrequently: true });
    if (!context || canvasEl.width === 0 || canvasEl.height === 0) {
        return null;
    }
    context.drawImage(image, 0, 0, canvasEl.width, canvasEl.height);
    return context.getImageData(0, 0, canvasEl.width, canvasEl.height);
}

/** `src` tinted by `tint` as a texture, or null where either image cannot be read. */
async function tintedTexture(src: string, tint: TileTint): Promise<PIXI.Texture | null> {
    const image = await pixelsOf(src);
    // The mask is read at the image's own size, whatever size it was cut at.
    const mask = image ? await pixelsOf(tint.mask, image.width, image.height) : null;
    if (!image || !mask) {
        return null;
    }
    tintPixels(image.data, mask.data, tint);
    const canvasEl = document.createElement('canvas');
    canvasEl.width = image.width;
    canvasEl.height = image.height;
    canvasEl.getContext('2d')?.putImageData(image, 0, 0);
    return PIXI.Texture.from(canvasEl);
}

/** Draw `tile` in its tinted image, once that is ready; a tile with no tint is left as Foundry drew it. */
async function follow(tile: foundry.canvas.placeables.Tile): Promise<void> {
    const src = tile.document.texture.src;
    const tint = tintOf(tile);
    if (src === null || !tint) {
        return;
    }
    const key = tintKey(src, tint);
    const pending = tinted.get(key) ?? tintedTexture(src, tint);
    tinted.set(key, pending);
    const texture = await pending;
    // The tile may have been redrawn, changed or deleted while its image was tinted.
    const mesh = tile.mesh;
    if (!texture || !mesh || mesh.destroyed || tile.document.texture.src !== src || tintKey(src, tintOf(tile) ?? tint) !== key) {
        return;
    }
    mesh.texture = texture;
}

/** Keep every tinted tile drawn in its tinted image: as it is drawn, and when its tint changes. */
export function followTints(): void {
    Hooks.on('drawTile', (tile) => {
        void follow(tile);
    });
    Hooks.on('updateTile', (tileDocument, changed) => {
        const tile = tileDocument.object;
        if (!tile || !foundry.utils.hasProperty(changed, `flags.${MODULE_ID}.tint`)) {
            return;
        }
        // Drawn again from its own image, then tinted anew (or left as it is, its tint gone).
        void tile.draw();
    });
}
