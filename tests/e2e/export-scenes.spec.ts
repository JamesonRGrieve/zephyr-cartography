// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Scene export for an asset pack: each map intent listed in `EXPORT_SCENES`
 * (a JSON list of `{ key, intent }`, the intent a preset's name or a path to
 * an intent file) is composed in the real asset pack's art on a scene its
 * size, and each of its levels exported into `EXPORT_SCENES_OUT`:
 *   - `<key>.<n>.png`: the level drawn unlit (its lights switched off, full
 *     daylight, no grid), at one image px per scene px or less, so that a
 *     VTT lights it from the exported lights;
 *   - `<key>.<n>.base.png`: the same picture with no stamps and no drop
 *     shadows, for a VTT that draws the stamps itself as live objects;
 *   - `<key>.<n>.uvtt.json`: the level as Universal VTT (`exportUvtt`), its
 *     image left empty for the pack's own build to embed;
 *   - `<key>.scene.json`: the composed scene's document, and
 *     `<key>.problems.json`: what the composer reported.
 * An export, never a check: without the two variables there is nothing to do.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { z } from 'zod';
import { parseMapIntent } from '../../src/compose/intent';
import { sceneIdOf } from '../../src/compose/links';
import { MAP_PRESETS, type MapPreset, PRESET_INTENTS } from '../../src/compose/presets';
import { standardGrid } from '../../src/compose/scale-standard';
import { ART_SQUARE, squarePx } from '../../src/geometry/units';
import { expect, freshScene, moduleActive, type SceneSize, test } from './lib/foundry';
import { joinPngs } from './lib/png-join';

const ASSETS = 'zephyr-cartography-assets';
/** The suite's own pack of test stamps, which no exported scene may use. */
const FIXTURE_PACK = 'zc-e2e-pack';
const PAINTED = `${ASSETS}:painted`;
const LIST = process.env['EXPORT_SCENES'];
const OUT = process.env['EXPORT_SCENES_OUT'];

/** Px per grid square the scenes are composed at. */
const GRID = 100;

/** The longest side an exported image may have by default, in px; a larger scene is drawn smaller. */
const DEFAULT_MAX_SIDE = 4096;

/** The longest side for this run: `EXPORT_MAX_SIDE` raises it for a large outdoor map (a 180-square field at 50 px). */
const MAX_SIDE = z.coerce.number().int().positive().default(DEFAULT_MAX_SIDE).parse(process.env['EXPORT_MAX_SIDE']);

/**
 * The largest viewport one picture is taken at, in px: software GL draws nothing past its largest texture, so a larger
 * export is taken as tiles of at most this size, panned across the scene, and joined.
 */
const MAX_TILE_SIDE = 4096;

/**
 * How long one scene's export may take, in ms: a tower's five levels, drawn in software GL on the build runner, ran past
 * ten minutes, and past thirty with the runner loaded (2026-11-04, about seven minutes a level); `EXPORT_TIMEOUT_MIN`
 * gives such a run longer.
 */
/**
 * Which of a scene's levels this run draws, by index (`EXPORT_LEVELS=0,1`; unset: all). A scene of several levels takes
 * about six minutes a level on the build runner, so one past the runner's fifteen-minute job cap is drawn over several
 * runs, each writing its own levels' pictures and the scene's JSON (2026-11-21, the Split Antler's three storeys).
 */
const ONLY_LEVELS =
    process.env['EXPORT_LEVELS'] === undefined
        ? null
        : new Set(z.array(z.coerce.number().int().nonnegative()).parse(process.env['EXPORT_LEVELS'].split(',').filter((part) => part.trim() !== '')));

const EXPORT_TIMEOUT_MS = z.coerce.number().positive().default(30).parse(process.env['EXPORT_TIMEOUT_MIN']) * 60_000;

/** How long a composed map's images may take to load, in ms. */
const IMAGES_LOAD_MS = 120_000;

/** The scenes to export: a key each, and its intent (a preset's name, or a path to an intent file). */
const listSchema = z.array(z.object({ key: z.string().regex(/^[a-z0-9-]+$/u), intent: z.string().min(1) }));

const listed = LIST === undefined ? [] : listSchema.parse(JSON.parse(readFileSync(LIST, 'utf8')));

const isPreset = (value: string): value is MapPreset => MAP_PRESETS.some((preset) => preset === value);

/** Wait until every visible tile and terrain image of the viewed level is drawn. */
async function drawn(page: Page): Promise<void> {
    // A level's redraw loads its textures too, so it gets the images' budget: on a busy runner it outlasts the default.
    await expect.poll(async () => page.evaluate(() => canvas?.ready === true), { timeout: IMAGES_LOAD_MS }).toBe(true);
    await expect
        .poll(
            async () =>
                page.evaluate(
                    () =>
                        (canvas?.tiles?.placeables ?? []).filter((t) => t.visible).every((t) => t.mesh?.texture?.valid === true) &&
                        game.modules?.get('zephyr-cartography').api.terrainImagesLoading() === 0,
                ),
            { timeout: IMAGES_LOAD_MS },
        )
        .toBe(true);
}

/** The tiles a picture `image` px is taken in: equal tiles of at most MAX_TILE_SIDE, their top-left corners in image px. */
export function tilesFor(image: { readonly width: number; readonly height: number }): {
    readonly tile: { readonly width: number; readonly height: number };
    readonly origins: readonly { readonly x: number; readonly y: number }[];
} {
    const across = Math.ceil(image.width / MAX_TILE_SIDE);
    const down = Math.ceil(image.height / MAX_TILE_SIDE);
    const tile = { width: Math.ceil(image.width / across), height: Math.ceil(image.height / down) };
    const origins = Array.from({ length: across * down }, (_, i) => ({ x: (i % across) * tile.width, y: Math.floor(i / across) * tile.height }));
    return { tile, origins };
}

/** The tiles' pictures joined into one PNG `image` px, in Node (a 2D canvas of a 9000 px map crashed the browser). */
function joined(shots: readonly Buffer[], grid: ReturnType<typeof tilesFor>, image: { readonly width: number; readonly height: number }): Buffer {
    return joinPngs(
        shots.map((picture, i) => ({ picture, ...(grid.origins[i] ?? { x: 0, y: 0 }) })),
        image.width,
        image.height,
    );
}

// The world fixture's set-up counts against the test's timeout too: reloading Foundry with the full packs ran past the
// default two minutes on a loaded runner before a single scene was composed.
test.describe.configure({ timeout: EXPORT_TIMEOUT_MS });

test.beforeEach(async ({ world }) => {
    test.skip(!(await moduleActive(world, ASSETS)), `${ASSETS} is not installed among the test modules`);
});

for (const { key, intent: source } of listed) {
    test(`export scene: ${key}`, async ({ world }) => {
        test.skip(OUT === undefined, 'EXPORT_SCENES_OUT names no directory to write to');
        // Each level is redrawn and drawn again unlit: a scene of several levels takes minutes.
        test.setTimeout(EXPORT_TIMEOUT_MS);
        // Only the real pack's art: the suite's own fixture pack (test stamps) is switched off for the export.
        await world.evaluate(async (id) => {
            const current = game.settings?.get('core', 'moduleConfiguration') ?? {};
            await game.settings?.set('core', 'moduleConfiguration', { ...current, [id]: false });
        }, FIXTURE_PACK);
        await world.reload();
        await world.waitForFunction(() => game.ready === true, undefined, { timeout: IMAGES_LOAD_MS });
        const out = OUT ?? '';
        const raw = isPreset(source) ? PRESET_INTENTS[source] : z.json().parse(JSON.parse(readFileSync(source, 'utf8')));
        const parsed = parseMapIntent(raw);
        if (!parsed.ok) {
            throw new Error(`${key}: ${JSON.stringify(parsed.issues)}`);
        }
        // Gridded at its kind's universal standard (operator 2026-12-01: a battlemap 1 m a square, its 5 ft art downscaled to
        // fit), laid out in the art's own squares (GRID px each, whatever the grid).
        const sceneGrid = standardGrid(parsed.intent.scale, GRID);
        const square = parsed.intent.scale === 'battlemap' ? squarePx(sceneGrid.size, sceneGrid, ART_SQUARE) : sceneGrid.size;
        const size: SceneSize = {
            width: Math.round(parsed.intent.width * square),
            height: Math.round(parsed.intent.height * square),
            gridSize: sceneGrid.size,
            distance: sceneGrid.distance,
            units: sceneGrid.units,
        };
        // A map with ways to others is made under its key's scene id, so the other maps' ways reach it when imported.
        await freshScene(world, key, size, parsed.intent.key === undefined ? null : sceneIdOf(parsed.intent.key));
        await world.evaluate(async (set) => {
            await game.settings?.set('zephyr-cartography', 'textureSet', set);
        }, PAINTED);
        const problems = await world.evaluate(async (given) => {
            const composed = await game.modules?.get('zephyr-cartography').api.compose(given);
            if (!composed) {
                return ['no module API'];
            }
            return composed.ok ? [...composed.report.problems, ...composed.problems].map((p) => JSON.stringify(p)) : composed.issues.map((i) => i.message);
        }, raw);
        const fixtureTiles = await world.evaluate(
            (id) => (canvas?.scene?.tiles.contents ?? []).filter((tile) => (tile.texture.src ?? '').includes(id)).length,
            FIXTURE_PACK,
        );
        expect(fixtureTiles, 'tiles drawn from the suite’s fixture pack').toBe(0);
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, `${key}.problems.json`), `${JSON.stringify(problems, null, 2)}\n`);
        // The scene as composed, before anything is changed to draw it: its grid, darkness and lights as they are.
        // Self-contained: the features its file holds go back into its flag, as scenes were saved before files, and the
        // marker naming a file in this test world goes; a world importing it reads them there and moves them into a
        // file of its own.
        const sceneData = await world.evaluate(async () => {
            const scene = canvas?.scene;
            if (!scene) {
                return null;
            }
            const data = scene.toObject();
            const marker = scene.getFlag('zephyr-cartography', 'featuresFile');
            if (marker) {
                const text = await (await fetch(`${marker.path}?rev=${String(marker.rev)}`, { cache: 'no-store' })).text();
                foundry.utils.setProperty(data, 'flags.zephyr-cartography.features', JSON.parse(text));
                foundry.utils.deleteProperty(data, 'flags.zephyr-cartography.featuresFile');
            }
            return data;
        });

        // Full daylight and no grid while drawing: the exported lights light it in the VTT. A roofed room keeps the day out
        // with a darkness region, so those are switched off for the picture too (and back on after), and the token layer
        // (Item Piles' container tokens, their names and heights) is hidden: the picture is the map's art alone.
        const darkening = await world.evaluate(async () => {
            const scene = canvas?.scene;
            await scene?.update({ grid: { alpha: 0 }, environment: { darknessLevel: 0, globalLight: { enabled: true } } });
            const found = (scene?.regions.contents ?? []).flatMap((region) => {
                const ids = region.behaviors.contents.filter((b) => b.type === 'adjustDarknessLevel' && !b.disabled).map((b) => b.id);
                return ids.length === 0 ? [] : [{ region, ids }];
            });
            await Promise.all(
                found.map(async ({ region, ids }) =>
                    region.updateEmbeddedDocuments(
                        'RegionBehavior',
                        ids.map((_id) => ({ _id, disabled: true })),
                    ),
                ),
            );
            return found.map(({ region, ids }) => ({ region: region.id, ids }));
        });
        const scale = Math.min(1, MAX_SIDE / Math.max(size.width, size.height));
        const image = { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
        const grid = tilesFor(image);
        await world.setViewportSize({ width: grid.tile.width, height: grid.tile.height });
        await world.addStyleTag({ content: 'body > :not(#board) { visibility: hidden !important; }' });
        // The composed level's tiles all drawn before another level is viewed: viewing one mid-load tears down tiles whose
        // textures are still on their way (2026-12-13, Foundry's draw race; see the module's orphan-tile-mesh).
        await drawn(world);
        const levels = await world.evaluate(() => (canvas?.scene?.levels.contents ?? []).map((l) => ({ id: l.id, name: l.name })));
        await levels.reduce(async (previous, level, n) => {
            await previous;
            if (ONLY_LEVELS !== null && !ONLY_LEVELS.has(n)) {
                return;
            }
            await world.evaluate(async (id) => {
                await canvas?.scene?.view({ level: id });
            }, level.id);
            await drawn(world);
            // Lights off for the picture, then on again for the export, which reads them.
            const lights = await world.evaluate(async () => {
                const scene = canvas?.scene;
                const shining = (scene?.lights.contents ?? []).filter((l) => !l.hidden).map((l) => l.id);
                await scene?.updateEmbeddedDocuments(
                    'AmbientLight',
                    shining.map((_id) => ({ _id, hidden: true })),
                );
                return shining;
            });
            // Each tile's picture, panned so the tile's middle is in the middle of the view; `stampFree`, with every stamp
            // and its drop shadow hidden, leaving the painted map, its floors and wall bands (operator 2026-12-03: a VTT
            // draws the stamps as live objects over this base, so game state can change them).
            const pictures = async (stampFree: boolean): Promise<Buffer[]> =>
                grid.origins.reduce(async (before, at) => {
                    const taken = await before;
                    await world.evaluate(
                        async ({ x, y, zoom }) => {
                            await canvas?.animatePan({ x, y, scale: zoom, duration: 0 });
                        },
                        {
                            x: (at.x + grid.tile.width / 2) / scale,
                            y: (at.y + grid.tile.height / 2) / scale,
                            zoom: scale,
                        },
                    );
                    await drawn(world);
                    // Viewing a level redraws the canvas, the token layer with it: hidden again for each picture, and the door
                    // controls with it (Foundry's door icon, drawn over every door's art; the GM's, not the map's).
                    await world.evaluate(async (hideStamps) => {
                        // The fixture's pointer rests over the board, and an overhead tile under it (a tree's crown) fades
                        // as if hovered: the picture is the map, never one GM's hover (2026-12-10: a great tree drawn at a
                        // quarter alpha in the Elderwood render). Switching hover-fade off clears its state (14.368,
                        // PrimaryOccludableObjectMixin#hoverFade); the next frame draws the tile whole.
                        for (const tile of canvas?.tiles?.placeables ?? []) {
                            if (tile.mesh) {
                                tile.mesh.hoverFade = false;
                            }
                        }
                        await new Promise<void>((resolve) => {
                            requestAnimationFrame(() => {
                                requestAnimationFrame(() => {
                                    resolve();
                                });
                            });
                        });
                        if (hideStamps) {
                            for (const tile of canvas?.tiles?.placeables ?? []) {
                                tile.visible = false;
                                if (tile.mesh) {
                                    tile.mesh.visible = false;
                                }
                            }
                            for (const child of canvas?.primary?.children ?? []) {
                                if (child.name === 'zephyr-cartography-shadows') {
                                    child.visible = false;
                                }
                            }
                        }
                        if (canvas?.tokens) {
                            canvas.tokens.visible = false;
                        }
                        if (canvas?.controls?.doors) {
                            canvas.controls.doors.visible = false;
                        }
                        // A hidden Drawing (a GM-only label) is the GM's note, never the map's: the GM sees it, players and the
                        // picture do not (2026-11-21: a hidden street label baked into the Thornwick Arms render).
                        // Notes too: a readable pin's text is read on hover in play, never part of the map's picture
                        // (2026-11-21: the Millhaven circle room's note baked into its render).
                        if (canvas?.notes) {
                            canvas.notes.visible = false;
                        }
                        for (const drawing of canvas?.drawings?.placeables ?? []) {
                            if (drawing.document.hidden) {
                                drawing.visible = false;
                            }
                        }
                    }, stampFree);
                    // A tile's mesh with no live tile of the viewed level behind it is a stray from a draw the canvas
                    // tore down (2026-12-13: Foundry's race, a manor's trees and well at its cellar's corner): never the
                    // map's. Hidden, and counted, so a stray the module's own fix misses still shows in the log.
                    const strays = await world.evaluate(() => {
                        const live = new Set<unknown>((canvas?.tiles?.placeables ?? []).map((t) => t.mesh));
                        const found = (canvas?.primary?.children ?? []).filter((child) => {
                            return Reflect.get(child, 'object') instanceof foundry.canvas.placeables.Tile && !live.has(child) && child.visible;
                        });
                        for (const child of found) {
                            child.visible = false;
                        }
                        return found.length;
                    });
                    if (strays > 0) {
                        console.warn(`[export] ${key} level ${String(n)}: hid ${String(strays)} stray tile meshes`);
                    }
                    return [...taken, await world.locator('#board').screenshot()];
                }, Promise.resolve<Buffer[]>([]));
            const shots = await pictures(false);
            writeFileSync(join(out, `${key}.${n}.png`), grid.origins.length === 1 && shots[0] ? shots[0] : joined(shots, grid, image));
            const bases = await pictures(true);
            writeFileSync(join(out, `${key}.${n}.base.png`), grid.origins.length === 1 && bases[0] ? bases[0] : joined(bases, grid, image));
            const uvtt = await world.evaluate(
                async ({ shining, imageGridSize }) => {
                    await canvas?.scene?.updateEmbeddedDocuments(
                        'AmbientLight',
                        shining.map((_id) => ({ _id, hidden: false })),
                    );
                    return game.modules?.get('zephyr-cartography').api.exportUvtt({ image: '', imageGridSize });
                },
                { shining: lights, imageGridSize: sceneGrid.size * scale },
            );
            expect(uvtt).not.toBeNull();
            writeFileSync(join(out, `${key}.${n}.uvtt.json`), `${JSON.stringify({ level: level.name, ...uvtt })}\n`);
        }, Promise.resolve());
        await world.evaluate(async (found) => {
            const regions = canvas?.scene?.regions.contents ?? [];
            await Promise.all(
                regions.flatMap((region) => {
                    const ids = found.find((f) => f.region === region.id)?.ids ?? [];
                    return ids.length === 0
                        ? []
                        : [
                              region.updateEmbeddedDocuments(
                                  'RegionBehavior',
                                  ids.map((_id) => ({ _id, disabled: false })),
                              ),
                          ];
                }),
            );
        }, darkening);
        writeFileSync(join(out, `${key}.scene.json`), `${JSON.stringify({ grid: sceneGrid.size, scale, levels, scene: sceneData })}\n`);
        // A tile exported at no size draws nothing, and the picture shows bare ground where it stands: the Voss Valley
        // chart (40k b31, 2026-12-13), exported by an engine from before chart art took its own map's square, had all
        // 83 of its towns, woods and peaks at 0×0 and judged clean. Written first, so the scene can still be read. A scene
        // read as nothing would pass it unseen, so that fails too; a map with no stamps at all may still export.
        expect(sceneData, `${key}: no scene was read to export`).not.toBeNull();
        const unsized = (sceneData?.tiles ?? []).filter((t) => !(t.width > 0 && t.height > 0)).map((t) => t.texture.src ?? t._id);
        expect(unsized, `${key}: tiles exported at 0×0 draw nothing`).toEqual([]);
    });
}
