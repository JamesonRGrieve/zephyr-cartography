// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A stamp's place in the scene's physics, in Foundry: a burning piece's
 * hazard region scrolling its warning over a token coming in, a low wall's
 * cover walls (blocking nothing, flagged with the cover they give), an armed
 * trap's hidden tile over a region that stops the token that sets it off,
 * pauses the game and whispers the GMs a card, sprung by its variant; and a hinged variant (a ramp lowered from its hinge) keeping its
 * hinge where it stands as the variants switch.
 */
import { expect, test } from './lib/foundry';

test('a burning stamp warns in a hazard region, a low wall gives flagged cover, and an armed trap stops the token, pauses the game and cards the GM until sprung', async ({
    world,
}) => {
    const placed = await world.evaluate(async () => {
        const controller = game.modules?.get('zephyr-cartography').api.controller();
        await controller?.placeStamp({ stamp: 'zc-e2e-pack:fire-pit', x: 300, y: 300 });
        await controller?.placeStamp({ stamp: 'zc-e2e-pack:low-wall', x: 700, y: 300 });
        const plate = await controller?.placeStamp({ stamp: 'zc-e2e-pack:pressure-plate', x: 300, y: 700 });
        const scene = canvas?.scene;
        return {
            plate: plate ?? '',
            regions: (scene?.regions.contents ?? []).map((r) => ({ name: r.name, behaviors: r.behaviors.contents.map((b) => b.toObject()) })),
            cover: (scene?.walls.contents ?? []).flatMap((w) => {
                const flags: Record<string, unknown> = w.flags;
                const own = flags['zephyr-cartography'];
                const cover = typeof own === 'object' && own !== null && 'cover' in own ? own.cover : undefined;
                return cover === undefined ? [] : [{ cover, move: w.move, sight: w.sight }];
            }),
            hidden: (scene?.tiles.contents ?? []).filter((t) => t.hidden).map((t) => t.texture.src),
            sounds: (scene?.sounds.contents ?? []).map((s) => ({ path: s.path, radius: s.radius })),
        };
    });
    // The fire pit declares no sound of its own: the pack's ambience gives every `bonfire` its crackle, its 5 squares 25
    // distance units on the fixture's 5-unit grid.
    expect(placed.sounds).toEqual([{ path: expect.stringContaining('sounds/silence.wav'), radius: 25 }]);
    const byName = Object.fromEntries(placed.regions.map((r) => [r.name, r]));
    expect(byName['Fire Pit hazard']).toMatchObject({ behaviors: [{ type: 'displayScrollingText', system: { text: 'Fire!', events: ['tokenAnimateIn'] } }] });
    // The first time it is set off: the token stopped, the game paused, a card to the GMs (operator 2026-12-21).
    expect(byName['Pressure Plate trap']).toMatchObject({
        behaviors: [{ type: 'zephyr-cartography.trapAlert', system: { trap: 'Pressure Plate', once: true } }],
    });
    // Four walls round the low wall, restricting nothing (CONST.EDGE_SENSE_TYPES.NONE, no movement), each saying its cover.
    expect(placed.cover).toEqual(Array.from({ length: 4 }, () => ({ cover: 0.5, move: 0, sight: 0 })));
    expect(placed.hidden).toEqual([expect.stringContaining('crate.svg')]);

    // A token walking across the plate, bound well past it: it stops there, the game pauses, the GMs get the card,
    // whispered, and the trap is spent. Its centre, which Foundry follows, runs through the plate's middle (y 700).
    await world.evaluate(async () => {
        game.togglePause?.(false, { broadcast: true });
        const [token] = (await canvas?.scene?.createEmbeddedDocuments('Token', [{ name: 'Walker', x: 100, y: 650 }])) ?? [];
        await token?.update({ x: 1100, y: 650 });
    });
    const card = async (): Promise<{ text: string; whispered: boolean } | null> =>
        world.evaluate(() => {
            const message = game.messages?.contents.find((m) => m.content.includes('Pressure Plate'));
            return message ? { text: message.content, whispered: message.whisper.length > 0 } : null;
        });
    await expect.poll(card).toEqual({ text: expect.stringContaining('Walker'), whispered: true });
    const after = await world.evaluate(() => ({
        paused: game.paused,
        stopped: canvas?.scene?.tokens.contents.find((t) => t.name === 'Walker')?.movement.state,
        shortOfItsEnd: (canvas?.scene?.tokens.contents.find((t) => t.name === 'Walker')?.x ?? Infinity) < 500,
        spent: canvas?.scene?.regions.contents.find((r) => r.name === 'Pressure Plate trap')?.behaviors.contents[0]?.disabled,
    }));
    expect(after).toEqual({ paused: true, stopped: 'stopped', shortOfItsEnd: true, spent: true });
    await world.screenshot({ path: 'test-results/trap-stops-and-pauses.png' });
    await world.evaluate(() => {
        game.togglePause?.(false, { broadcast: true });
    });

    const sprung = await world.evaluate(async (plate) => {
        await game.modules?.get('zephyr-cartography').api.controller()?.setStampVariant(plate, 1);
        const scene = canvas?.scene;
        return { regions: (scene?.regions.contents ?? []).map((r) => r.name), hidden: (scene?.tiles.contents ?? []).filter((t) => t.hidden).length };
    }, placed.plate);
    expect(sprung.regions).not.toContain('Pressure Plate trap');
    expect(sprung.hidden).toBe(0);
});

test('a trigger is a line with no tile: a token crossing it stops there, the game pauses, and the card keeps what to read aloud apart', async ({ world }) => {
    const laid = await world.evaluate(async () => {
        game.togglePause?.(false, { broadcast: true });
        await game.modules?.get('zephyr-cartography').api.buildSpec({
            schemaVersion: 1,
            units: 'grid',
            features: [
                {
                    type: 'zone',
                    x: 6,
                    y: 4,
                    shape: { kind: 'line', length: 6, width: 0.2 },
                    rotation: 90,
                    name: 'Trigger: The Arrival',
                    effects: [{ kind: 'trigger', name: 'The Arrival', readAloud: 'Something skitters.', happens: 'Two guards come.' }],
                },
            ],
        });
        const scene = canvas?.scene;
        const size = scene?.grid.size ?? 0;
        const [token] = (await scene?.createEmbeddedDocuments('Token', [{ name: 'Walker', x: 3 * size, y: 6 * size }])) ?? [];
        await token?.update({ x: 10 * size, y: 6 * size });
        return { tiles: scene?.tiles.size, line: 6 * size, size, shapes: scene?.regions.contents.map((r) => r.shapes.map((s) => s.type)) };
    });
    expect(laid).toMatchObject({ tiles: 0, shapes: [['line']] });
    const card = async (): Promise<{ title: string | undefined; aloud: string | undefined; text: string; whispered: boolean } | null> =>
        world.evaluate(() => {
            const message = game.messages?.contents.find((m) => m.content.includes('The Arrival'));
            const html = new DOMParser().parseFromString(message?.content ?? '', 'text/html');
            return message
                ? {
                      title: html.querySelector('h3')?.textContent,
                      aloud: html.querySelector('blockquote')?.textContent,
                      text: html.body.textContent,
                      whispered: message.whisper.length > 0,
                  }
                : null;
        });
    await expect.poll(card).toEqual({
        title: 'Trigger: The Arrival',
        aloud: 'Something skitters.',
        text: expect.stringContaining('What happensTwo guards come.'),
        whispered: true,
    });
    const after = await world.evaluate(() => {
        const token = canvas?.scene?.tokens.contents.find((t) => t.name === 'Walker');
        return {
            paused: game.paused,
            state: token?.movement.state,
            centre: (token?.x ?? 0) + ((token?.width ?? 0) * (canvas?.scene?.grid.size ?? 0)) / 2,
            spent: canvas?.scene?.regions.contents[0]?.behaviors.contents[0]?.disabled,
        };
    });
    expect(after).toMatchObject({ paused: true, state: 'stopped', spent: true });
    expect(Math.abs(after.centre - laid.line)).toBeLessThan(laid.size / 2);
    await world.screenshot({ path: 'test-results/trigger-line-stops-and-pauses.png' });
    await world.evaluate(() => {
        game.togglePause?.(false, { broadcast: true });
    });
});

test('a ramp lowered from its hinge stands out from it, and raised again stands on it', async ({ world }) => {
    const centres = await world.evaluate(async () => {
        const controller = game.modules?.get('zephyr-cartography').api.controller();
        // The lowered ramp's hinge, its image's bottom edge, on the point; a v14 tile's (x, y) is its centre here.
        const ramp = (await controller?.placeStamp({ stamp: 'zc-e2e-pack:ramp', x: 500, y: 500, variant: 1 })) ?? '';
        const tile = (): { x: number; y: number; height: number } => {
            const t = canvas?.scene?.tiles.contents[0];
            return { x: t?.x ?? NaN, y: t?.y ?? NaN, height: t?.height ?? NaN };
        };
        const lowered = tile();
        await controller?.setStampVariant(ramp, 0);
        const raised = tile();
        await controller?.setStampVariant(ramp, 1);
        return { lowered, raised, again: tile() };
    });
    expect(centres.lowered.x).toBeCloseTo(500);
    expect(centres.lowered.y).toBeCloseTo(500 - centres.lowered.height / 2);
    // Raised, the plate is centred on the hinge line; lowered again, the ramp lies out from it as before.
    expect(centres.raised).toMatchObject({ x: expect.closeTo(500), y: expect.closeTo(500) });
    expect(centres.again.y).toBeCloseTo(centres.lowered.y);
});
