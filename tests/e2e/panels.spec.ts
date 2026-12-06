// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Every panel as a GM meets it: opened the way a GM opens it (a tool, a click
 * on the canvas, a scene-control button, a Tile HUD button), in Foundry's own
 * theme, then checked for what makes it usable and kept as a screenshot, so a
 * layout that breaks in Foundry (not only in Storybook's stand-in) fails here.
 */
import type { Page } from '@playwright/test';
import { expect, test } from './lib/foundry';
import { activate, clickScene, drawShape, holdView, MODULE_ID, SQUARE, useTool } from './lib/pointer';
import { panelProblems, panelSelector } from './lib/ux';

/** Inside the test room, clear of its walls. */
const IN_ROOM = { x: 450, y: 450 } as const;

/** Empty canvas, away from the test room. */
const OPEN_GROUND = { x: 1200, y: 900 } as const;

/** A variant thumbnail's side on screen, at any zoom (the stylesheet's `--zc-variant-size`). */
const THUMBNAIL_PX = 88;

/**
 * Clear Foundry's notifications, which float over the top of the screen (a
 * headless browser's "no hardware acceleration" warning among them), so a
 * screenshot shows the panel and not the test machine.
 */
async function clearNotifications(page: Page): Promise<void> {
    await page.evaluate(() => {
        ui.notifications?.clear();
    });
    await expect(page.locator('#notifications .notification')).toHaveCount(0);
}

/** Check panel `panel` is usable, then that it looks as it did when last reviewed. */
async function expectUsable(page: Page, panel: string): Promise<void> {
    const shown = page.locator(panelSelector(panel));
    await expect(shown).toBeVisible();
    await clearNotifications(page);
    await expect.poll(async () => panelProblems(page, panel)).toEqual([]);
    await expect(shown).toHaveScreenshot(`${panel}-panel.png`);
}

async function drawRoom(page: Page): Promise<void> {
    await useTool(page, 'room');
    await holdView(page);
    await drawShape(page, SQUARE);
}

/** Click a module button in the module's own scene-control group (levels, generator). */
async function pressControlButton(page: Page, tool: string): Promise<void> {
    await activate(page, MODULE_ID, 'road');
    await page.click(`button[data-tool="${tool}"]`);
}

test('the paint panel is usable, as its tool opens it', async ({ world }) => {
    await useTool(world, 'paint', { panel: true });
    await expectUsable(world, 'paint');
});

test('the road and river panel is usable, as the river tool opens it', async ({ world }) => {
    await useTool(world, 'river', { panel: true });
    await expectUsable(world, 'paths');
});

test('the map pin panel is usable, as placing a pin opens it', async ({ world }) => {
    await useTool(world, 'pin', { panel: true });
    await holdView(world);
    await clickScene(world, OPEN_GROUND);
    await expectUsable(world, 'pin');
});

test('the map label panel is usable, as placing a label opens it', async ({ world }) => {
    await useTool(world, 'label', { panel: true });
    await holdView(world);
    await clickScene(world, OPEN_GROUND);
    await expectUsable(world, 'label');
});

test('the zone panel is usable, as placing a zone opens it', async ({ world }) => {
    // Eight reshapes, each re-rendering the panel: on a loaded runner (2026-12-04, load ~37) it ran past two minutes.
    test.slow();
    await useTool(world, 'zone', { panel: true });
    await holdView(world);
    await clickScene(world, OPEN_GROUND);
    await expectUsable(world, 'zone');
    // Each of Foundry's shapes in turn, the zone reshaped to it keeping about the same reach.
    const shape = world.locator('#zc-zone-shape');
    for (const kind of ['ellipse', 'ring', 'cone', 'line', 'rectangle', 'cells', 'emanation', 'circle']) {
        // eslint-disable-next-line no-await-in-loop -- sequential: each reshape re-renders the panel the next one reads
        await shape.selectOption(kind);
        // eslint-disable-next-line no-await-in-loop -- see above
        await expect(world.locator('#zc-zone-shape')).toHaveValue(kind);
    }
});

test('the area effects panel is usable, as clicking a room with the effects tool opens it', async ({ world }) => {
    await drawRoom(world);
    await useTool(world, 'effects');
    await clickScene(world, IN_ROOM);
    await expectUsable(world, 'effects');
});

test('the materials panel is usable, as clicking a room with the materials tool opens it', async ({ world }) => {
    await drawRoom(world);
    await useTool(world, 'materials');
    await clickScene(world, IN_ROOM);
    await expectUsable(world, 'materials');
});

test('the door panel is usable, as clicking a door with the door tool opens it', async ({ world }) => {
    await drawRoom(world);
    await useTool(world, 'door');
    // The first click makes the wall a door; the second opens the door's panel.
    await clickScene(world, { x: 450, y: 300 });
    await expect.poll(async () => world.evaluate(() => (canvas?.scene?.walls.contents ?? []).filter((wall) => wall.door === 1).length)).toBe(1);
    await clickScene(world, { x: 450, y: 300 });
    await expectUsable(world, 'door');
});

test('the levels panel is usable with several levels, as its scene-control button opens it', async ({ world }) => {
    await world.evaluate(async () => {
        const controller = game.modules?.get('zephyr-cartography').api.controller();
        await controller?.addLevel('above', 'Ground');
        await controller?.addLevel('above', 'Upper');
        await controller?.addLevel('below', 'Cellar');
    });
    await pressControlButton(world, 'levels');
    await expectUsable(world, 'levels');
    // Its look section opened, as a GM opens it to set a level's tints.
    await world
        .locator(`${panelSelector('levels')} summary`)
        .first()
        .click();
    await expect.poll(async () => panelProblems(world, 'levels')).toEqual([]);
    await clearNotifications(world);
    await expect(world.locator(panelSelector('levels'))).toHaveScreenshot('levels-panel-look-open.png');
});

test('the generator panel is usable, as its scene-control button opens it', async ({ world }) => {
    await pressControlButton(world, 'generator');
    await expectUsable(world, 'generator');
});

test('the stamp browser is usable, as the stamp tool opens it', async ({ world }) => {
    await useTool(world, 'stamp');
    await expectUsable(world, 'stamp-browser');
});

test('the interior panel is usable, as an enterable stamp’s Tile HUD button opens it', async ({ world }) => {
    await world.evaluate(async () => {
        await game.modules?.get('zephyr-cartography').api.controller()?.placeStamp({ stamp: 'zc-e2e-pack:residence', x: 600, y: 600 });
    });
    await activate(world, 'tiles', 'select');
    // Foundry's own Tile HUD on the stamp's tile, as a right-click on it opens it.
    await world.evaluate(async () => {
        const tile = canvas?.tiles?.placeables[0];
        const hud = canvas?.hud?.tile;
        if (tile && hud) {
            // From a closed HUD and nothing controlled, as flows.spec does: Foundry's own HUD code threw "reading 'style'"
            // binding over a HUD an earlier spec in the same world had left bound.
            canvas.tiles.releaseAll();
            await hud.close();
            tile.control();
            // Settled before binding, as the stale-feature test below is: a position refresh still pending on the
            // freshly placed tile threw the same "reading 'style'" in Foundry's setPosition (gate on 3176d98).
            await new Promise<void>((resolve) => {
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        resolve();
                    });
                });
            });
            await hud.bind(tile);
        }
    });
    await world.getByRole('button', { name: 'Interior' }).click();
    await expectUsable(world, 'submap');
});

test('a tile whose feature flag names a feature the scene no longer holds still shows its stamp’s variants', async ({ world }) => {
    // A scene imported into another world keeps its tiles' flags while its features take new ids (Kingsbarrow,
    // 2026-12-04: no live crystal showed its variant bar). The HUD finds the feature from the controller's records instead.
    await world.evaluate(async () => {
        await game.modules?.get('zephyr-cartography').api.controller()?.placeStamp({ stamp: 'zc-e2e-pack:lamp', x: 600, y: 600 });
    });
    // Set on the client's copy alone: written through the database, the module's own sync redrew the tile while the HUD
    // was binding, and Foundry's HUD positioned an element not yet drawn ("reading 'style'").
    await world.evaluate(() => {
        const tile = canvas?.scene?.tiles.contents[0];
        tile?.updateSource({ flags: { 'zephyr-cartography': { featureId: 'staleFeature0000' } } });
    });
    await activate(world, 'tiles', 'select');
    await world.evaluate(async () => {
        const tile = canvas?.tiles?.placeables[0];
        const hud = canvas?.hud?.tile;
        if (tile && hud) {
            // Settled before binding: a HUD's first render takes its tile before its element exists, and a position refresh
            // still pending on the tile (its drawing, its control) then threw "reading 'style'" in Foundry's setPosition.
            tile.control();
            await new Promise<void>((resolve) => {
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        resolve();
                    });
                });
            });
            await hud.bind(tile);
        }
    });
    await expect(world.getByRole('button', { name: 'Variant: lit' })).toBeVisible();
});

test('a stamp’s variants are picked from a grid of thumbnails beside the Tile HUD, large enough to tell apart', async ({ world }) => {
    await world.evaluate(async () => {
        await game.modules?.get('zephyr-cartography').api.controller()?.placeStamp({ stamp: 'zc-e2e-pack:lamp', x: 600, y: 600 });
    });
    await activate(world, 'tiles', 'select');
    await world.evaluate(async () => {
        const tile = canvas?.tiles?.placeables[0];
        const hud = canvas?.hud?.tile;
        if (tile && hud) {
            tile.control();
            await hud.bind(tile);
        }
    });
    const lit = world.getByRole('button', { name: 'Variant: lit' });
    const unlit = world.getByRole('button', { name: 'Variant: unlit' });
    await expect(lit).toBeVisible();
    const [a, b, column] = await Promise.all([lit.boundingBox(), unlit.boundingBox(), world.locator('#tile-hud .col.right').boundingBox()]);
    // Side by side in one row, not stacked down the column; each far larger than a HUD icon.
    expect(a?.y).toBe(b?.y);
    expect((b?.x ?? 0) - (a?.x ?? 0)).toBeGreaterThan(0);
    expect(a?.width).toBeCloseTo(THUMBNAIL_PX, 0);
    // Beside the right column, as Foundry's palettes stand.
    expect(a?.x ?? 0).toBeGreaterThanOrEqual((column?.x ?? 0) + (column?.width ?? 0));
    // The same size on screen at another zoom, though Foundry scales the HUD with the canvas.
    await world.evaluate(async () => {
        await canvas?.animatePan({ scale: 1.5, duration: 0 });
    });
    await expect.poll(async () => Math.round((await lit.boundingBox())?.width ?? 0)).toBe(THUMBNAIL_PX);
    // Picking one switches the stamp to it.
    // Its new image redraws the tile, which closes Foundry's HUD; the picker opens it again, the new variant marked.
    await unlit.click();
    await expect(world.getByRole('button', { name: 'Variant: unlit' })).toHaveAttribute('aria-pressed', 'true');
});
