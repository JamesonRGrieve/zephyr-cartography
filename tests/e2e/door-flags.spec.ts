// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A door stamp's door asked of it over its picture's, and other modules'
 * flags authored on a piece, in Foundry: the scene spec's `door` makes the
 * native door wall secret and locked, and its `flags` land on the wall and
 * the tile, where the game system reads a door's lock and the tests that open
 * it, beside the module's own flags, which they never replace.
 */
import { expect, test } from './lib/foundry';

test('a stamp’s door asked secret and locked, and the flags authored on it, land on its native wall and tile', async ({ world }) => {
    const docs = await world.evaluate(async () => {
        await game.modules?.get('zephyr-cartography').api.buildSpec({
            schemaVersion: 1,
            units: 'px',
            features: [
                {
                    type: 'stamp',
                    stamp: 'zc-e2e-pack:door',
                    x: 400,
                    y: 300,
                    door: { secret: true, state: 'locked' },
                    flags: { 'wh40k-rpg': { door: { condition: 'cracked', lock: 'sealed', methods: [{ skill: 'techUse', modifier: -20 }] } } },
                },
            ],
        });
        const wall = canvas?.scene?.walls.contents.find((w) => w.door !== CONST.WALL_DOOR_TYPES.NONE);
        const tile = canvas?.scene?.tiles.contents[0];
        return {
            door: wall?.door,
            ds: wall?.ds,
            wallFlags: wall?.toObject().flags ?? null,
            tileFlags: tile?.toObject().flags ?? null,
            tileHidden: tile?.hidden,
        };
    });
    const flags = { door: { condition: 'cracked', lock: 'sealed', methods: [{ skill: 'techUse', modifier: -20 }] } };
    expect(docs).toMatchObject({
        door: await world.evaluate(() => CONST.WALL_DOOR_TYPES.SECRET),
        ds: await world.evaluate(() => CONST.WALL_DOOR_STATES.LOCKED),
        wallFlags: { 'wh40k-rpg': flags },
        // A secret door's art is the GM's alone, or it would give the secret away.
        tileHidden: true,
        // Beside the module's own, which they never replace.
        tileFlags: { 'wh40k-rpg': flags, 'zephyr-cartography': expect.objectContaining({ featureId: expect.any(String) }) },
    });
});

test('a piece asked to be a trap is hidden from players over a region that pauses the game the first time a token steps on it', async ({ world }) => {
    const trap = await world.evaluate(async () => {
        await game.modules?.get('zephyr-cartography').api.buildSpec({
            schemaVersion: 1,
            units: 'px',
            features: [{ type: 'stamp', stamp: 'zc-e2e-pack:door', x: 400, y: 300, trap: true }],
        });
        const tile = canvas?.scene?.tiles.contents[0];
        const region = canvas?.scene?.regions.contents.find((r) => r.behaviors.contents.some((b) => b.type === 'zephyr-cartography.trapAlert'));
        return { hidden: tile?.hidden, armed: region !== undefined };
    });
    expect(trap).toEqual({ hidden: true, armed: true });
});

test('a piece asked hidden draws its tile hidden from players, whatever its pack says', async ({ world }) => {
    const tile = await world.evaluate(async () => {
        await game.modules?.get('zephyr-cartography').api.buildSpec({
            schemaVersion: 1,
            units: 'px',
            features: [{ type: 'stamp', stamp: 'zc-e2e-pack:door', x: 400, y: 300, hidden: true }],
        });
        return { hidden: canvas?.scene?.tiles.contents[0]?.hidden };
    });
    expect(tile).toEqual({ hidden: true });
});
