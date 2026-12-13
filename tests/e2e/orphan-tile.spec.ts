// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A tile destroyed while its texture loads leaves no picture behind (2026-12-13: Foundry 14.368's `Tile#_draw` adds
 * its mesh after the await without asking whether the tile was destroyed, so a level viewed mid-load left a manor's
 * trees, well and door leaf at its cellar's corner). The module's tile class takes such a mesh away again, and only
 * one the destroyed tile made: a live tile of the same id, sharing its mesh by name, keeps its own.
 */
import { expect, test } from './lib/foundry';

/** What is left of a tile drawn and destroyed while its texture loaded. */
type Left = { readonly midLoad: boolean; readonly orphans: number; readonly listed: boolean; readonly liveMeshKept: boolean | null };

/** How long the held texture's response waits, in ms: long enough that the tile is destroyed while its draw waits on it. */
const HELD_MS = 1500;

test('a tile destroyed mid-draw leaves no mesh on the canvas, and never takes a live tile’s', async ({ world }) => {
    // Every texture this test draws is held back, so each draw is still waiting on it when its tile is destroyed.
    await world.route('**/stamps/door-closed.svg?orphan=*', async (route) => {
        await new Promise<void>((resolve) => {
            setTimeout(resolve, HELD_MS);
        });
        await route.continue();
    });
    const drawAndDestroy = async (shareLiveId: boolean, nonce: string): Promise<Left> =>
        world.evaluate(
            async ({ share, src }) => {
                const scene = canvas?.scene;
                const primary = canvas?.primary;
                if (!scene || !primary) {
                    throw new Error('no canvas');
                }
                const created = share
                    ? await scene.createEmbeddedDocuments('Tile', [
                          { texture: { src: 'modules/zc-e2e-pack/stamps/door-closed.svg' }, x: 200, y: 200, width: 100, height: 100 },
                      ])
                    : [];
                const live = created[0];
                if (live?.object) {
                    await live.object.draw();
                }
                const liveMesh = live?.object?.mesh ?? null;
                const doc = new CONFIG.Tile.documentClass(
                    { _id: live?.id ?? foundry.utils.randomID(), texture: { src }, x: 400, y: 400, width: 100, height: 100 },
                    { parent: scene },
                );
                const tile = new CONFIG.Tile.objectClass(doc);
                const drawing = tile.draw();
                await new Promise<void>((resolve) => {
                    setTimeout(resolve, 200);
                });
                // Still waiting on its texture (no mesh yet): the race Foundry loses.
                const midLoad = tile.mesh === null;
                tile.destroy();
                await drawing;
                const orphans = primary.children.filter((child) => Reflect.get(child, 'object') === tile && !child.destroyed).length;
                const listed = primary.tiles.get(tile.objectId)?.object === tile;
                return {
                    midLoad,
                    orphans,
                    listed,
                    liveMeshKept: liveMesh === null ? null : !liveMesh.destroyed && primary.tiles.get(tile.objectId) === liveMesh,
                };
            },
            { share: shareLiveId, src: `modules/zc-e2e-pack/stamps/door-closed.svg?orphan=${nonce}` },
        );

    expect(await drawAndDestroy(false, 'own'), 'a tile of its own id').toEqual({ midLoad: true, orphans: 0, listed: false, liveMeshKept: null });
    expect(await drawAndDestroy(true, 'shared'), 'a tile sharing a live tile’s id').toEqual({ midLoad: true, orphans: 0, listed: false, liveMeshKept: true });
});
