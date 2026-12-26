// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { parseSceneSpec, type SceneSpec } from '../generate/spec';
import { realizeSpec } from './realize';
import { makeHarness } from './test-fakes';

const GRID = 100;

function spec(raw: object): SceneSpec {
    const parsed = parseSceneSpec({ schemaVersion: 1, ...raw });
    if (!parsed.ok) {
        throw new Error(JSON.stringify(parsed.issues));
    }
    return parsed.spec;
}

const guard = { type: 'token', x: 2.5, y: 3.5, actor: 'Compendium.world.npcs.Actor.guard01', name: 'Gate guard', disposition: 'hostile' };

describe('pre-placed tokens', () => {
    it('build from a spec as Tokens of their actors, centred where the spec puts them', async () => {
        const { c, d } = makeHarness();
        const report = await realizeSpec(c, spec({ features: [guard, { type: 'token', x: 0.5, y: 0.5, actor: 'Actor.innkeep', hidden: true, size: 2 }] }), {
            origin: { x: 0, y: 0 },
            gridSize: GRID,
        });
        expect(report.problems).toEqual([]);
        expect(d.tokens.flat()).toEqual([
            { x: 250, y: 350, elevation: 0, level: null, actor: guard.actor, name: 'Gate guard', hidden: false, disposition: 'hostile', size: null },
            { x: 50, y: 50, elevation: 0, level: null, actor: 'Actor.innkeep', name: null, hidden: true, disposition: null, size: 2 },
        ]);
        const [first] = report.features;
        expect(c.getFeature(first ?? '')?.docs.tokens).toEqual(['T0']);
        expect(c.featureForToken('T0')).toBe(first);
        expect(c.featureForToken('nope')).toBeNull();
    });

    it('report each one whose actor is not in the world, keeping its feature to place on a later build', async () => {
        const { c, d } = makeHarness();
        d.missingActors = ['Actor.innkeep'];
        const report = await realizeSpec(c, spec({ features: [guard, { ...guard, x: 4.5 }, { type: 'token', x: 0.5, y: 0.5, actor: 'Actor.innkeep' }] }), {
            origin: { x: 0, y: 0 },
            gridSize: GRID,
        });
        expect(report.problems).toEqual([{ index: 2, problem: 'token', actor: 'Actor.innkeep' }]);
        expect(report.features).toHaveLength(3);
        // Asked once, the controller's list is cleared: a later build reports only its own.
        expect(c.takeUnplacedTokens()).toEqual([]);
        d.missingActors = [];
        const again = await realizeSpec(c, spec({ features: [guard] }), { origin: { x: 0, y: 0 }, gridSize: GRID });
        expect(again.problems).toEqual([]);
    });

    it('are erased with their Token, and undo brings both back', async () => {
        const { c, d } = makeHarness();
        const { features } = await realizeSpec(c, spec({ features: [guard] }), { origin: { x: 0, y: 0 }, gridSize: GRID });
        const id = features[0] ?? '';
        await c.remove(id);
        expect(d.deletedIds()).toEqual(['T0']);
        await c.undo();
        expect(c.getFeature(id)?.docs.tokens).toEqual(['T1']);
    });

    describe('placeholders', () => {
        const enginseer = { type: 'token', x: 2.5, y: 3.5, name: 'Enginseer', description: 'A nervous enginseer', disposition: 'neutral' };
        const build = async (): Promise<ReturnType<typeof makeHarness> & { id: string }> => {
            const harness = makeHarness();
            const { features } = await realizeSpec(harness.c, spec({ features: [enginseer] }), { origin: { x: 0, y: 0 }, gridSize: GRID });
            return { ...harness, id: features[0] ?? '' };
        };

        it('build hidden, with no actor, unless the spec shows them', async () => {
            const { d } = await build();
            expect(d.tokens.flat()).toEqual([
                { x: 250, y: 350, elevation: 0, level: null, actor: null, name: 'Enginseer', hidden: true, disposition: 'neutral', size: null },
            ]);
            const shown = makeHarness();
            await realizeSpec(shown.c, spec({ features: [{ ...enginseer, hidden: false }] }), { origin: { x: 0, y: 0 }, gridSize: GRID });
            expect(shown.d.tokens.flat()[0]).toMatchObject({ hidden: false });
        });

        it('filled, their Token is replaced by the actor’s where it stands; undo and redo replace it too', async () => {
            const { c, d, id } = await build();
            await c.followToken('T0', { x: 400, y: 450 }, 0, null, true);
            expect(await c.setTokenActor(id, 'Actor.vell')).toBe(true);
            expect(d.deletedIds()).toEqual(['T0']);
            expect(d.tokens.flat().at(-1)).toMatchObject({ x: 400, y: 450, actor: 'Actor.vell', name: null, hidden: true, disposition: 'neutral' });
            expect(c.getFeature(id)?.docs.tokens).toEqual(['T1']);
            await c.undo();
            expect(c.tokenSettings(id)).toMatchObject({ actor: null, name: 'Enginseer' });
            expect(d.tokens.flat().at(-1)).toMatchObject({ actor: null, name: 'Enginseer' });
            await c.redo();
            expect(d.tokens.flat().at(-1)).toMatchObject({ actor: 'Actor.vell' });
            expect(c.getFeature(id)?.docs.tokens).toHaveLength(1);
        });

        it('are turned back into who was meant, and refuse a change that is none', async () => {
            const { c, id } = await build();
            expect(await c.setTokenActor(id, null)).toBe(false);
            await c.setTokenActor(id, 'Actor.vell');
            expect(await c.setTokenActor(id, 'Actor.vell')).toBe(false);
            expect(await c.describeToken(id, 'Magos', 'A magos')).toBe(false);
            expect(await c.setTokenActor(id, null)).toBe(true);
            expect(c.tokenSettings(id)).toMatchObject({ actor: null, name: 'Enginseer', intent: { description: 'A nervous enginseer' } });
            expect(await c.setTokenActor('nope', 'Actor.vell')).toBe(false);
            expect(c.tokenSettings('nope')).toBeNull();
        });

        it('placed by hand start undescribed and hidden, and take a name their Token shows', async () => {
            const { c, d } = makeHarness();
            const id = await c.placeToken({ x: 100, y: 100 });
            expect(d.tokens.flat()[0]).toMatchObject({ actor: null, name: null, hidden: true });
            expect(await c.describeToken(id, 'Guard', 'A gate guard')).toBe(true);
            expect(c.tokenSettings(id)).toMatchObject({ name: 'Guard', intent: { name: 'Guard', description: 'A gate guard' } });
            expect(d.tokens.flat().at(-1)).toMatchObject({ name: 'Guard' });
            expect(await c.describeToken('nope', null, '')).toBe(false);
        });
    });

    it('follow play onto their feature without rewriting the Token, and a re-sync updates it in place', async () => {
        const { c, d } = makeHarness();
        await c.addLevel('above', 'Ground');
        const { features } = await realizeSpec(c, spec({ features: [guard] }), { origin: { x: 0, y: 0 }, gridSize: GRID });
        const id = features[0] ?? '';
        const writes = d.writes.length;
        expect(await c.followToken('T0', { x: 400, y: 450 }, 3, null, true)).toBe(true);
        expect(c.getFeature(id)).toMatchObject({ points: [{ x: 400, y: 450 }], lift: 3, hidden: true });
        expect(d.writes.length).toBe(writes);
        // Already so, or no feature's Token.
        expect(await c.followToken('T0', { x: 400, y: 450 }, 3, null, true)).toBe(false);
        expect(await c.followToken('nope', { x: 0, y: 0 }, 0, null, false)).toBe(false);
        // Taken to another level: its lift is above that level's floor.
        expect(await c.followToken('T0', { x: 400, y: 450 }, 3, 'lv1', true)).toBe(true);
        expect(c.getFeature(id)).toMatchObject({ level: 'lv1', lift: 3 });
        // A level edit re-syncs it: the same Token, moved in place, never deleted and made again.
        await c.addLevel('above', 'Upstairs');
        expect(d.deletedIds()).not.toContain('T0');
        expect(d.tokenUpdates.flat().at(-1)).toMatchObject({ id: 'T0', doc: { x: 400, y: 450, elevation: 3, level: 'lv1', hidden: true } });
    });
});
