// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A tile destroyed while its texture loads leaves no picture behind (2026-12-13: Foundry 14.368's `Tile#_draw` adds
 * its mesh after the await without asking whether the tile was destroyed, so a level viewed mid-load left a manor's
 * trees, well and door leaf at its cellar's corner). The module's tile class takes such a mesh away again, and only
 * one the destroyed tile made. Where the new canvas's live tile of the same id drew first, the two share its mesh by
 * name: it stays, showing the live tile's picture, never the stale draw's.
 */
import { expect, test } from './lib/foundry';

/** What is left of a tile drawn and destroyed while its texture loaded. */
type Left = {
    readonly midLoad: boolean;
    readonly orphans: number;
    readonly listed: boolean;
    readonly liveMeshKept: boolean | null;
    readonly livePictureKept: boolean | null;
    /** Where the live tile's mesh stands at the end, to say why it was not kept: null with no live tile. */
    readonly liveMeshState: { readonly destroyed: boolean; readonly listed: boolean; readonly owner: string; readonly ownedByLive: boolean } | null;
};

/** How long the held texture's response waits, in ms: long enough that the tile is destroyed while its draw waits on it. */
const HELD_MS = 1500;

test('a tile destroyed mid-draw leaves no mesh on the canvas, and never takes a live tile’s', async ({ world }) => {
    // Every texture this test's stale tiles draw is held back, so each draw is still waiting on it when its tile is
    // destroyed; the live tile's own texture is not.
    await world.route('**/stamps/door-closed.svg?orphan=*', async (route) => {
        await new Promise<void>((resolve) => {
            setTimeout(resolve, HELD_MS);
        });
        await route.continue();
    });
    const drawAndDestroy = async (withLive: boolean, nonce: string): Promise<Left> =>
        world.evaluate(
            async ({ live: makeLive, src }) => {
                const scene = canvas?.scene;
                const primary = canvas?.primary;
                if (!scene || !primary) {
                    throw new Error('no canvas');
                }
                const id = foundry.utils.randomID();
                const doc = new CONFIG.Tile.documentClass({ _id: id, texture: { src }, x: 400, y: 400, width: 100, height: 100 }, { parent: scene });
                const tile = new CONFIG.Tile.objectClass(doc);
                // The primary group lists a tile's mesh under its object id (`Tile.<id>`), never the bare id.
                const key = tile.objectId;
                const drawing = tile.draw();
                await new Promise<void>((resolve) => {
                    setTimeout(resolve, 200);
                });
                // Still waiting on its texture (no mesh yet): the race Foundry loses.
                const midLoad = tile.mesh === null;
                tile.destroy();
                // As on a redrawn canvas: the scene's live tile of that id draws while the stale draw still waits.
                const created = makeLive
                    ? await scene.createEmbeddedDocuments(
                          'Tile',
                          [{ _id: id, texture: { src: 'modules/zc-e2e-pack/stamps/door-closed.svg' }, x: 200, y: 200, width: 100, height: 100 }],
                          { keepId: true },
                      )
                    : [];
                const live = created[0]?.object ?? null;
                if (live) {
                    await live.draw();
                }
                const liveMesh = live?.mesh ?? null;
                const livePicture = live?.texture ?? null;
                await drawing;
                const orphans = primary.children.filter((child) => Reflect.get(child, 'object') === tile && !child.destroyed).length;
                const listed = primary.tiles.get(key)?.object === tile;
                const kept = liveMesh === null ? null : !liveMesh.destroyed && primary.tiles.get(key) === liveMesh;
                const listedOwner = primary.tiles.get(key)?.object;
                const owner = listedOwner === undefined ? 'none' : listedOwner === live ? 'live' : listedOwner === tile ? 'stale' : 'other';
                const liveMeshState =
                    liveMesh === null
                        ? null
                        : { destroyed: liveMesh.destroyed, listed: primary.tiles.get(key) === liveMesh, owner, ownedByLive: live?.mesh === liveMesh };
                return {
                    midLoad,
                    orphans,
                    listed,
                    liveMeshKept: kept,
                    livePictureKept: liveMesh === null ? null : liveMesh.texture === livePicture,
                    liveMeshState,
                };
            },
            { live: withLive, src: `modules/zc-e2e-pack/stamps/door-closed.svg?orphan=${nonce}` },
        );

    expect(await drawAndDestroy(false, 'own'), 'a tile alone').toEqual({
        midLoad: true,
        orphans: 0,
        listed: false,
        liveMeshKept: null,
        livePictureKept: null,
        liveMeshState: null,
    });
    expect(await drawAndDestroy(true, 'shared'), 'a tile whose live namesake drew first').toEqual({
        midLoad: true,
        orphans: 0,
        listed: false,
        liveMeshKept: true,
        livePictureKept: true,
        liveMeshState: { destroyed: false, listed: true, owner: 'live', ownedByLive: true },
    });
});
