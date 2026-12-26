// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { type CatalogStamp, loadPacks } from '../stamps/catalog';
import type { StampRole } from '../stamps/schema';
import { namedArt } from './named';
import { drawnAs, givesLight, groundFree, partsOf, roleIndex, type RoleIndex, soundFirst, strewable, withoutFactions } from './roles';

function stamps(defs: readonly object[], referenceGridSize = 100): readonly CatalogStamp[] {
    const packs = loadPacks([{ moduleId: 'pack', manifest: { schemaVersion: 1, id: 'pack', name: 'Pack', referenceGridSize, stamps: defs } }]);
    return packs.stamps;
}

const stampDef = (id: string, over: object): object => ({
    id,
    name: id,
    category: 'Furniture',
    scale: 'interior',
    perspective: 'top-down',
    variants: [{ state: 'intact', image: `stamps/${id}.png`, width: 200, height: 100 }],
    ...over,
});

describe('a stamp drawn side-on by default', () => {
    it('is drawn in its first whole picture seen from above, never a wrecked one first', () => {
        const index = roleIndex(
            stamps([
                stampDef('cache', {
                    role: 'storage',
                    perspective: 'front',
                    variants: [
                        { state: 'crates side-on', image: 'stamps/a.png', width: 100, height: 100 },
                        { state: 'cratered burnt cache', image: 'stamps/b.png', width: 100, height: 100, perspective: 'top-down' },
                        { state: 'sealed ammo crates', image: 'stamps/c.png', width: 100, height: 100, perspective: 'top-down' },
                    ],
                }),
            ]),
            [],
        );
        expect(index.get('storage')?.[0]?.variant).toBe(2);
    });

    it('stays in its whole default picture where its only pictures seen from above are wrecked', () => {
        const index = roleIndex(
            stamps([
                stampDef('cache', {
                    role: 'storage',
                    perspective: 'front',
                    variants: [
                        { state: 'opened cache shells', image: 'stamps/a.png', width: 100, height: 100 },
                        { state: 'cratered burnt cache', image: 'stamps/b.png', width: 100, height: 100, perspective: 'top-down' },
                    ],
                }),
            ]),
            [],
        );
        expect(index.get('storage')?.[0]?.variant).toBeUndefined();
    });

    it('takes a wrecked picture seen from above where its default is itself wrecked, side-on', () => {
        const index = roleIndex(
            stamps([
                stampDef('cache', {
                    role: 'storage',
                    perspective: 'front',
                    variants: [
                        { state: 'burnt wrecked crates', image: 'stamps/a.png', width: 100, height: 100 },
                        { state: 'cratered burnt cache', image: 'stamps/b.png', width: 100, height: 100, perspective: 'top-down' },
                    ],
                }),
            ]),
            [],
        );
        expect(index.get('storage')?.[0]?.variant).toBe(1);
    });
});

describe('a flawed picture (40k b50, 2026-12-13: a lettered Floor Cracks take strewn as grime)', () => {
    const crack = (variants: readonly object[], defaultVariant = 0): object =>
        stampDef('cracks', { role: 'decal', tags: ['floor', 'cracks'], perspective: 'orthographic', defaultVariant, variants });

    it('is never chosen by role: a stamp whose every picture is flawed leaves the role lists', () => {
        const index = roleIndex(
            stamps([
                crack([
                    { state: 'spreading web fine, lettering', flaw: 'lettering', image: 'stamps/a.png', width: 100, height: 100 },
                    { state: 'single long fine, lettering', flaw: 'lettering', image: 'stamps/b.png', width: 100, height: 100 },
                ]),
            ]),
            [],
        );
        expect(index.get('decal') ?? []).toEqual([]);
    });

    it('gives way to the stamp’s first sound picture where it is the default', () => {
        const index = roleIndex(
            stamps([
                crack([
                    { state: 'spreading web fine, lettering', flaw: 'lettering', image: 'stamps/a.png', width: 100, height: 100 },
                    { state: 'branching crack', image: 'stamps/b.png', width: 100, height: 100 },
                ]),
            ]),
            [],
        );
        expect(index.get('decal')?.map((s) => [s.key, s.variant])).toEqual([['pack:cracks', 1]]);
    });

    it('leaves a sound default as it is, whatever flawed takes the stamp also keeps', () => {
        const index = roleIndex(
            stamps([
                crack([
                    { state: 'branching crack', image: 'stamps/a.png', width: 100, height: 100 },
                    { state: 'branching crack, side view', flaw: 'side view', image: 'stamps/b.png', width: 100, height: 100 },
                ]),
            ]),
            [],
        );
        expect(index.get('decal')?.map((s) => [s.key, s.variant])).toEqual([['pack:cracks', undefined]]);
    });
});

describe('partsOf and withoutFactions', () => {
    // A map naming the orcish faction, so its art is in the index to be kept apart.
    const index = roleIndex(stamps([stampDef('crate', { role: 'storage', tags: ['crate', 'setting-grimdark-orcish'] })]), ['setting-grimdark-orcish']);

    it('finds no parts for a role the index holds no art of', () => {
        expect(partsOf(index, 'altar')).toEqual([]);
    });

    it('leaves the index as it is when no faction is kept apart, and drops a named faction’s art', () => {
        expect(index.get('storage')?.map((s) => s.key)).toEqual(['pack:crate']);
        expect(withoutFactions(index, [])).toBe(index);
        expect(withoutFactions(index, ['setting-grimdark-orcish']).get('storage')).toEqual([]);
    });
});

describe('roleIndex for a chart', () => {
    it('offers a regional map its regional art as named fittings, and none of a battlemap’s', () => {
        const pack = stamps([
            stampDef('forest-block', { scale: 'regional', tags: ['forest', 'block'] }),
            stampDef('oak', { scale: 'exterior', tags: ['tree', 'oak'] }),
            stampDef('world', { scale: 'system', tags: ['planet', 'disc'] }),
        ]);
        const regional = roleIndex(pack, [], 'regional');
        expect([...regional.keys()]).toEqual(['fitting']);
        expect((regional.get('fitting') ?? []).map((s) => s.key)).toEqual(['pack:forest-block']);
        expect((roleIndex(pack, [], 'system').get('fitting') ?? []).map((s) => s.key)).toEqual(['pack:world']);
        // A battlemap still takes the tree and no chart's art.
        const battlemap = roleIndex(pack, []);
        expect((battlemap.get('tree') ?? []).map((s) => s.key)).toEqual(['pack:oak']);
        expect([...battlemap.values()].flat().some((s) => s.key !== 'pack:oak')).toBe(false);
    });
});

describe('ground painted round art', () => {
    it('is left out where the pack has a redraw without it: a variant gives way to its `, no ground` twin', () => {
        const variants = [{ state: 'stone cottage' }, { state: 'thatched' }, { state: 'stone cottage, no ground' }];
        expect(groundFree(variants, 0)).toBe(2);
        expect(groundFree(variants, 1)).toBe(1);
        expect(groundFree(variants, 2)).toBe(2);
        expect(groundFree(variants, 9)).toBe(9);
    });

    it('draws a stamp placed by its role in its default variant’s ground-free redraw', () => {
        const pack = stamps([
            stampDef('cottage', {
                scale: 'city',
                tags: ['cottage'],
                variants: [
                    { state: 'stone cottage', image: 'stamps/c.png', width: 200, height: 200 },
                    { state: 'stone cottage, no ground', image: 'stamps/c-ng.png', width: 200, height: 200 },
                ],
            }),
        ]);
        const art = roleIndex(pack, [], 'city').get('fitting')?.[0];
        expect(art && drawnAs(art)).toEqual({ stamp: 'pack:cottage', variant: 1 });
    });
});

describe('roleIndex run parts', () => {
    const variant = (id: string, width: number, height: number): object => ({ variants: [{ state: 'bare', image: `stamps/${id}.png`, width, height }] });

    it('never offers an end, corner or gate piece alone, and stands a section of its kind between two of its ends', () => {
        const index = roleIndex(
            stamps([
                stampDef('oak-section', { tags: ['oak', 'table', 'section'], ...variant('oak-section', 200, 100) }),
                stampDef('oak-end', { tags: ['oak', 'table', 'end'], ...variant('oak-end', 100, 125) }),
                stampDef('pine-table', { tags: ['pine', 'table'], ...variant('pine-table', 200, 100) }),
                stampDef('brass-segment', { tags: ['brass', 'counter', 'counter-segment'], ...variant('brass-segment', 100, 50) }),
                stampDef('brass-end', { tags: ['brass', 'counter', 'counter-end'], ...variant('brass-end', 100, 100) }),
                stampDef('brass-corner', { tags: ['brass', 'counter', 'counter-corner'], ...variant('brass-corner', 100, 100) }),
                stampDef('brass-gate', { tags: ['brass', 'counter', 'gate', 'counter-gate'], ...variant('brass-gate', 100, 60) }),
            ]),
            [],
        );
        const tables = index.get('table') ?? [];
        expect(tables.map((t) => t.key)).toEqual(['pack:oak-section', 'pack:pine-table']);
        // The oak section, 2 × 1, between its ends fitted to its depth (1.25 × 1 drawn 0.8 wide): one table 3.6 long.
        const oak = tables[0];
        expect(oak?.width).toBeCloseTo(3.6);
        expect(oak?.run).toMatchObject({ count: 1, module: { key: 'pack:oak-section' }, cap: { key: 'pack:oak-end', height: 1 } });
        expect(oak?.run?.cap?.width).toBeCloseTo(0.8);
        // A table of another kind has no end of its own: it stands as drawn.
        expect(tables[1]?.run).toBeUndefined();
        // The counter's gate is a piece of the counter, never a door; it, the corner and the end stand only in a run.
        expect(index.get('counter')?.map((c) => c.key)).toEqual(['pack:brass-segment']);
        expect(index.get('counter')?.[0]?.run?.cap?.key).toBe('pack:brass-end');
        // Its end, corner and gate ride on it, for a named piece asking for them.
        expect(partsOf(index, 'counter').map((p) => p.key)).toEqual(['pack:brass-end', 'pack:brass-corner', 'pack:brass-gate']);
        const legEnd = namedArt({ name: 'counter leg end', role: 'counter', tags: ['brass', 'counter-end'], width: 1, height: 1 }, index);
        expect(legEnd?.key).toBe('pack:brass-end');
        expect(partsOf(index, 'table')).toEqual([]);
        expect(index.get('door')).toBeUndefined();
    });
});

describe('roleIndex door art', () => {
    it('knows which variant shows each state of a door: the first of each, for hanging it shut or open', () => {
        const index = roleIndex(
            stamps([
                stampDef('oak-door', {
                    role: 'door',
                    door: { type: 'door' },
                    variants: [
                        { state: 'shut', image: 'stamps/shut.png', width: 100, height: 20, doorState: 'closed' },
                        { state: 'ajar', image: 'stamps/ajar.png', width: 100, height: 20, doorState: 'open' },
                        { state: 'barred', image: 'stamps/barred.png', width: 100, height: 20, doorState: 'closed' },
                        { state: 'plain', image: 'stamps/plain.png', width: 100, height: 20 },
                    ],
                }),
            ]),
            [],
        );
        expect(index.get('door')?.[0]?.doorStates).toEqual({ closed: 0, open: 1 });
        // Every variant's state, by variant, for a named piece asking for one; a variant naming none reads as nothing.
        expect(index.get('door')?.[0]?.states).toEqual(['shut', 'ajar', 'barred', 'plain']);
    });
});

describe('roleIndex variants', () => {
    it('draws a piece in a variant seen from above, so it turns, where its default one is drawn side-on', () => {
        const index = roleIndex(
            stamps([
                stampDef('shelf-module', {
                    role: 'shelf',
                    perspective: 'orthographic',
                    variants: [
                        { state: 'front', image: 'stamps/front.png', width: 100, height: 68, perspective: 'front' },
                        { state: 'plan', image: 'stamps/plan.png', width: 100, height: 68 },
                    ],
                }),
                stampDef('iso-shelf', { role: 'shelf', perspective: 'isometric' }),
            ]),
            [],
        );
        const shelves = new Map((index.get('shelf') ?? []).map((s) => [s.key, s]));
        // The plan variant, turnable, drawn as such.
        expect(shelves.get('pack:shelf-module')).toMatchObject({ variant: 1, upright: false });
        // One with no view from above keeps its own default, standing as drawn.
        expect(shelves.get('pack:iso-shelf')?.variant).toBeUndefined();
    });

    it('composes chart-scale art as plan symbols whatever its perspective label (2026-11-24: town houses relabelled side-on)', () => {
        const house = (id: string, perspective: string): object =>
            stampDef(id, {
                role: 'fitting',
                tags: ['house'],
                scale: 'city',
                perspective,
                variants: [{ state: 'plain', image: `stamps/${id}.png`, width: 200, height: 160 }],
            });
        const index = roleIndex(stamps([house('plan-lot', 'orthographic'), house('painted-house', 'isometric'), house('square-front', 'front')]), [], 'city');
        // Every house stays a town's choice: none is dropped for a plan-view lot beside it, and each turns as before.
        const houses = (index.get('fitting') ?? []).map((s): [string, boolean] => [s.key, s.upright]);
        expect(houses.sort((a, b) => a[0].localeCompare(b[0]))).toEqual([
            ['pack:painted-house', false],
            ['pack:plan-lot', false],
            ['pack:square-front', false],
        ]);
    });

    it("knows each variant's sharpness from its resolution, in pixels; 0 where the pack does not say", () => {
        const index = roleIndex(
            stamps([
                stampDef('locker', {
                    role: 'storage',
                    variants: [
                        { state: 'intact', image: 'stamps/a.png', width: 200, height: 100, resolution: '128' },
                        { state: 'intact', image: 'stamps/b.png', width: 200, height: 100, resolution: '2K' },
                        { state: 'intact', image: 'stamps/c.png', width: 200, height: 100 },
                    ],
                }),
            ]),
            [],
        );
        expect(index.get('storage')?.[0]?.sharpness).toEqual([128, 2048, 0]);
    });

    it("knows each variant's size in squares as its drawn one is turned, and none for a picture drawn another way", () => {
        const index = roleIndex(
            stamps([
                stampDef('cabinet', {
                    role: 'storage',
                    perspective: 'orthographic',
                    placement: { back: 'left' },
                    variants: [
                        { state: 'shut', image: 'stamps/a.png', width: 200, height: 100 },
                        { state: 'open', image: 'stamps/b.png', width: 300, height: 100 },
                        { state: 'open', image: 'stamps/c.png', width: 300, height: 100, perspective: 'front' },
                    ],
                }),
            ]),
            [],
        );
        // Its back on the image's left: lengths run along the image's height.
        expect(index.get('storage')?.[0]?.sizes).toEqual([{ width: 1, height: 2 }, { width: 1, height: 3 }, null]);
    });

    it('names a placed piece by its key and the variant it is drawn in, where that is not its default', () => {
        const index = roleIndex(
            stamps([
                stampDef('shelf-module', {
                    role: 'shelf',
                    perspective: 'orthographic',
                    variants: [
                        { state: 'front', image: 'stamps/front.png', width: 100, height: 68, perspective: 'front' },
                        { state: 'plan', image: 'stamps/plan.png', width: 100, height: 68 },
                    ],
                }),
                stampDef('plain-shelf', { role: 'shelf' }),
            ]),
            [],
        );
        const [planned, plain] = index.get('shelf') ?? [];
        expect(planned && drawnAs(planned)).toEqual({ stamp: 'pack:shelf-module', variant: 1 });
        expect(plain && drawnAs(plain)).toEqual({ stamp: 'pack:plain-shelf' });
    });
});

describe('soundFirst', () => {
    it('keeps wrecked art out of a lived-in place while any sound art is loaded, and takes it only where it is all there is', () => {
        const index = roleIndex(
            stamps([
                stampDef('ruined-well', { role: 'well', scale: 'exterior', tags: ['ruined', 'well'] }),
                stampDef('stone-well', { role: 'well', scale: 'exterior', tags: ['stone', 'well'] }),
            ]),
            [],
        );
        const wells = index.get('well') ?? [];
        expect(soundFirst(wells).map((s) => s.key)).toEqual(['pack:stone-well']);
        const ruins = wells.filter((s) => s.tags.includes('ruined'));
        expect(soundFirst(ruins)).toBe(ruins);
    });
});

describe('roleIndex factions', () => {
    it('keeps a faction’s own art to maps that name the faction, whatever broader setting it also carries', () => {
        const pack = stamps([
            stampDef('human-bed', { role: 'bed', tags: ['setting-grimdark-human'] }),
            stampDef('orcish-bunk', { role: 'bed', tags: ['setting-grimdark-orcish'] }),
        ]);
        const keys = (settings: readonly string[]): string[] => (roleIndex(pack, settings).get('bed') ?? []).map((s) => s.key);
        expect(keys(['setting-grimdark-human'])).toEqual(['pack:human-bed']);
        expect(keys(['setting-grimdark-human', 'setting-grimdark-orcish'])).toEqual(['pack:human-bed', 'pack:orcish-bunk']);
    });

    it('keeps each demon power’s art to maps that name that power, though it also carries the chaotic setting', () => {
        const pack = stamps([
            stampDef('cult-altar', { role: 'altar', tags: ['setting-grimdark-chaotic'] }),
            stampDef('violent-altar', { role: 'altar', tags: ['setting-grimdark-chaotic', 'setting-demon-violent'] }),
        ]);
        const keys = (settings: readonly string[]): string[] => (roleIndex(pack, settings).get('altar') ?? []).map((s) => s.key);
        expect(keys(['setting-grimdark-chaotic'])).toEqual(['pack:cult-altar']);
        expect(keys(['setting-grimdark-chaotic', 'setting-demon-violent'])).toEqual(['pack:cult-altar', 'pack:violent-altar']);
    });
});

describe('doors and end pieces drawn more than one way', () => {
    const picture = (state: string, over: object = {}): object => ({ state, image: `stamps/${state}.png`, width: 100, height: 20, ...over });

    it('shows a door’s state from above before a side view listed first, and the side view where no other shows it', () => {
        const airlock = stampDef('airlock', {
            role: 'door',
            perspective: 'orthographic',
            door: { type: 'door' },
            defaultVariant: 2,
            variants: [
                picture('shut-side', { doorState: 'closed', perspective: 'front' }),
                picture('open-side', { doorState: 'open', perspective: 'front' }),
                picture('shut', { doorState: 'closed' }),
            ],
        });
        expect(roleIndex(stamps([airlock]), []).get('door')?.[0]?.doorStates).toEqual({ closed: 2, open: 1 });
    });

    it('caps a section seen from above with an end seen from above, never one drawn side-on', () => {
        const shelf = (id: string, tags: readonly string[], perspective: string): object => stampDef(id, { role: 'shelf', tags, perspective });
        const section = shelf('section', ['bar', 'shelf', 'segment'], 'orthographic');
        const side = shelf('side-end', ['bar', 'shelf', 'end'], 'front');
        const capOf = (defs: readonly object[]): string | undefined => {
            const art = roleIndex(stamps(defs), [])
                .get('shelf')
                ?.find((s) => s.key === 'pack:section');
            return art?.run?.cap?.key;
        };
        expect(capOf([section, side])).toBeUndefined();
        expect(capOf([section, side, shelf('plan-end', ['bar', 'shelf', 'end'], 'orthographic')])).toBe('pack:plan-end');
    });
});

describe('side-on art beside art seen from above', () => {
    const lamp = (id: string, perspective: string, over: object = {}): object => stampDef(id, { role: 'light', tags: ['lamp', id], perspective, ...over });
    const keysOf = (index: RoleIndex, role: StampRole): string[] => (index.get(role) ?? []).map((s) => s.key);

    it('is kept for a piece a map names and never strewn, where its role has any art seen from above', () => {
        const index = roleIndex(stamps([lamp('floor-lamp', 'orthographic'), lamp('lantern', 'front')]), []);
        expect(keysOf(index, 'light')).toEqual(['pack:floor-lamp', 'pack:lantern']);
        expect(keysOf(strewable(index), 'light')).toEqual(['pack:floor-lamp']);
        expect(namedArt({ name: 'lantern', role: 'light', tags: ['lantern'], width: 2, height: 1 }, index)?.key).toBe('pack:lantern');
    });

    it('draws a piece named in a state from above before side-on art of the same tags, but never as a wreck', () => {
        const crate = (id: string, perspective: string, state: string): object =>
            stampDef(id, {
                role: 'storage',
                tags: ['crate'],
                perspective,
                variants: ['shut', state].map((said, i) => ({ state: said, image: `stamps/${id}${i}.png`, width: 100, height: 100 })),
            });
        const drawn = (planState: string, asked: string): string | undefined =>
            namedArt(
                { name: 'crate', role: 'storage', tags: ['crate'], state: asked, width: 1, height: 1 },
                roleIndex(stamps([crate('plan', 'orthographic', planState), crate('side', 'isometric', 'open')]), []),
            )?.key;
        expect(drawn('open, bundles', 'open')).toBe('pack:plan');
        expect(drawn('burnt, open', 'open')).toBe('pack:side');
        expect(drawn('sealed', 'open')).toBe('pack:side');
    });

    it('never strews a burning barrel among stores, and still draws it for a piece named', () => {
        const barrel = (id: string, tags: readonly string[]): object => stampDef(id, { role: 'storage', tags, perspective: 'orthographic' });
        const index = roleIndex(stamps([barrel('fire', ['burn', 'barrel']), barrel('ale', ['ale', 'barrel'])]), []);
        expect(keysOf(strewable(index), 'storage')).toEqual(['pack:ale']);
        expect(namedArt({ name: 'burn barrel', role: 'storage', tags: ['burn'], width: 1, height: 1 }, index)?.key).toBe('pack:fire');
    });

    it('keeps a town’s house in the front view asked by its state, though another is drawn from above', () => {
        const house = (id: string, perspective: string, state: string): object =>
            stampDef(id, {
                role: 'fitting',
                scale: 'city',
                tags: ['house'],
                perspective,
                variants: [{ state, image: `stamps/${id}.png`, width: 100, height: 100 }],
            });
        const index = roleIndex(stamps([house('roof', 'orthographic', 'gable end, shingles'), house('front', 'front', 'gable end')]), [], 'city');
        expect(namedArt({ name: 'house', role: 'fitting', tags: ['house'], state: 'gable end', width: 1, height: 1 }, index)?.key).toBe('pack:front');
    });

    it('never strews art with no whole picture where its role has any, and still draws it for a piece named', () => {
        const cache = stampDef('cache', {
            role: 'storage',
            tags: ['cache'],
            perspective: 'orthographic',
            variants: [{ state: 'cratered burnt cache', image: 'stamps/cache.png', width: 100, height: 100 }],
        });
        const both = roleIndex(stamps([cache, stampDef('crate', { role: 'storage', tags: ['crate'], perspective: 'orthographic' })]), []);
        expect(keysOf(strewable(both), 'storage')).toEqual(['pack:crate']);
        expect(namedArt({ name: 'blown cache', role: 'storage', tags: ['cache'], width: 1, height: 1 }, both)?.key).toBe('pack:cache');
        expect(keysOf(strewable(roleIndex(stamps([cache]), [])), 'storage')).toEqual(['pack:cache']);
    });

    it('is strewn where it is all its role has', () => {
        const index = roleIndex(stamps([lamp('lantern', 'front')]), []);
        expect(keysOf(strewable(index), 'light')).toEqual(['pack:lantern']);
    });

    it('leaves a room’s matched furniture drawn one way, named or not', () => {
        const pack = stamps([
            stampDef('plan-desk', { role: 'desk', perspective: 'orthographic' }),
            stampDef('side-desk', { role: 'desk', perspective: 'front' }),
        ]);
        expect(keysOf(roleIndex(pack, []), 'desk')).toEqual(['pack:plan-desk']);
    });
});

describe('givesLight', () => {
    const fire = { dim: 6, bright: 2 };
    const lit = (variants: readonly object[], over: object = {}): boolean[] => {
        const index = roleIndex(stamps([stampDef('fire', { role: 'hearth', perspective: 'orthographic', variants, ...over })]), []);
        const art = index.get('hearth')?.[0];
        return art === undefined ? [] : [givesLight(art), ...variants.map((_, i) => givesLight(art, i))];
    };
    const picture = (state: string, over: object = {}): object => ({ state, image: `stamps/${state}.png`, width: 100, height: 50, ...over });

    it('is by the picture drawn: a swept hearth is dark, embers glow by a light of their own', () => {
        expect(lit([picture('lit'), picture('swept', { light: null }), picture('embers', { light: { dim: 4, bright: 1 } })], { light: fire })).toEqual([
            true,
            true,
            false,
            true,
        ]);
        expect(lit([picture('swept', { light: null }), picture('lit')], { light: fire })).toEqual([false, false, true]);
    });

    it('is never so for a hearth its pack gives no light, nor for a piece of another role', () => {
        expect(lit([picture('lit')])).toEqual([false, false]);
        const chest = roleIndex(stamps([stampDef('chest', { role: 'chest', light: fire })]), []).get('chest')?.[0];
        expect(chest && givesLight(chest)).toBe(false);
    });
});

describe('roleIndex fittings', () => {
    it('keeps every fitting’s art, drawn from above or side-on, since each is one thing a map names', () => {
        const pack = stamps([
            stampDef('hatch', { tags: ['hatch'], perspective: 'orthographic' }),
            stampDef('pict-recorder', { tags: ['pict', 'recorder'], perspective: 'front' }),
        ]);
        expect((roleIndex(pack, []).get('fitting') ?? []).map((s) => s.key)).toEqual(['pack:hatch', 'pack:pict-recorder']);
    });
});

describe('roleIndex purposes', () => {
    it('keeps a piece to the rooms its tags name or imply: a cooking pot to a kitchen, a reliquary to a shrine or chapel, a chamber pot to a bedroom', () => {
        const index = roleIndex(
            stamps([
                stampDef('pot', { role: 'clutter', tags: ['cooking', 'pot'] }),
                stampDef('chamber-pot', { role: 'clutter', tags: ['chamber', 'pot'] }),
                stampDef('relic', { role: 'clutter', tags: ['reliquary'] }),
                stampDef('bunk', { role: 'bed', tags: ['cell'] }),
                stampDef('satchel', { role: 'clutter', tags: ['adventuring'] }),
                stampDef('fish-rack', { role: 'clutter', tags: ['fish', 'drying', 'rack'] }),
                stampDef('baker', { role: 'clutter', tags: ['baker', 'table'] }),
                stampDef('drafting', { role: 'clutter', tags: ['drafting', 'table'] }),
                stampDef('brazier', { role: 'clutter', tags: ['burning', 'brazier'] }),
                stampDef('firewood', { role: 'clutter', tags: ['firewood', 'pile'] }),
                stampDef('potions', { role: 'clutter', tags: ['potion', 'bottles'] }),
                stampDef('specimens', { role: 'clutter', tags: ['specimen', 'jar'] }),
                stampDef('perfume', { role: 'clutter', tags: ['perfume', 'bottles'] }),
                stampDef('cloth', { role: 'clutter', tags: ['cloth', 'bolt', 'table'] }),
                stampDef('weaponsmith', { role: 'clutter', tags: ['weaponsmith', 'counter'] }),
            ]),
            [],
        );
        const purposes = new Map((index.get('clutter') ?? []).map((s) => [s.key, s.purposes]));
        expect(purposes.get('pack:pot')).toEqual(['kitchen']);
        expect(purposes.get('pack:relic')).toEqual(['shrine', 'chapel']);
        expect(purposes.get('pack:chamber-pot')).toEqual(['bedroom']);
        expect(purposes.get('pack:satchel')).toEqual(['bedroom', 'barracks']);
        // Fish hung to dry is a kitchen's, never a wizard's laboratory shelf.
        expect(purposes.get('pack:fish-rack')).toEqual(['kitchen']);
        // Never a guest's writing table: a baker's is a kitchen's, a drafting table an office's or a workshop's.
        expect(purposes.get('pack:baker')).toEqual(['kitchen']);
        expect(purposes.get('pack:drafting')).toEqual(['office', 'workshop']);
        // An open brazier never lights a bedroom.
        expect(purposes.get('pack:brazier')).not.toContain('bedroom');
        expect(purposes.get('pack:firewood')).not.toContain('bedroom');
        // A trade's wares keep to its rooms: never a taproom's tables.
        expect(purposes.get('pack:potions')).not.toContain('bar');
        expect(purposes.get('pack:specimens')).toEqual(['office', 'workshop', 'medicae']);
        expect(purposes.get('pack:perfume')).toEqual(['bedroom']);
        expect(purposes.get('pack:cloth')).toEqual(['storage', 'workshop']);
        expect(purposes.get('pack:weaponsmith')).toEqual(['workshop', 'armoury']);
        expect(index.get('bed')?.[0]?.purposes).toEqual(['cell']);
    });

    it("keeps a map table to a war room and a throne to a commander's room or a chapel, never a taproom's or a lobby's", () => {
        const index = roleIndex(
            stamps([stampDef('war', { role: 'table', tags: ['map', 'table'] }), stampDef('throne', { role: 'seat', tags: ['throne', 'chair'] })]),
            [],
        );
        expect(index.get('table')?.[0]?.purposes).toEqual(['command']);
        expect(index.get('seat')?.[0]?.purposes).toEqual(expect.arrayContaining(['command', 'chapel']));
        expect(index.get('seat')?.[0]?.purposes).toHaveLength(2);
    });

    it('keeps a machinist’s bench, a reagent test kit and a presiding chair to their own rooms', () => {
        const index = roleIndex(
            stamps([
                stampDef('vise', { role: 'workbench', tags: ['steel', 'workbench'] }),
                stampDef('kit', { role: 'clutter', tags: ['reagent', 'test', 'kit'] }),
                stampDef('presiding', { role: 'seat', tags: ['presiding', 'chair'] }),
            ]),
            [],
        );
        expect(index.get('workbench')?.[0]?.purposes).toEqual(expect.arrayContaining(['workshop', 'factory']));
        expect(index.get('workbench')?.[0]?.purposes).not.toContain('kitchen');
        expect(index.get('clutter')?.[0]?.purposes).toEqual(expect.arrayContaining(['medicae', 'interrogation']));
        expect(index.get('seat')?.[0]?.purposes).toEqual(expect.arrayContaining(['command', 'chapel']));
    });

    it('keeps a hip flask, an ashtray and liquor off a classroom’s desks', () => {
        const index = roleIndex(
            stamps([
                stampDef('flask', { role: 'tabletop', tags: ['hip', 'flask'] }),
                stampDef('ashtray', { role: 'tabletop', tags: ['ashtray'] }),
                stampDef('liquor', { role: 'tabletop', tags: ['liquor', 'bottle'] }),
            ]),
            [],
        );
        for (const piece of index.get('tabletop') ?? []) {
            expect(piece.purposes).toEqual(expect.arrayContaining(['bar', 'mess']));
            expect(piece.purposes).not.toContain('office');
        }
        expect(index.get('tabletop')).toHaveLength(3);
    });

    it('keeps evidence, contraband, munitions, augmetics and troop seats out of a family’s rooms', () => {
        const index = roleIndex(
            stamps([
                stampDef('evidence', { role: 'storage', tags: ['stasis', 'evidence', 'locker'] }),
                stampDef('smuggled', { role: 'storage', tags: ['smuggler', 'cache'] }),
                stampDef('augmetic', { role: 'shelf', tags: ['augmetic', 'parts', 'shelf'] }),
                stampDef('bionic', { role: 'shelf', tags: ['bionic', 'parts', 'shelf'] }),
                stampDef('troop', { role: 'bench', tags: ['troop', 'seat', 'bench'] }),
                stampDef('effluent', { role: 'decal', tags: ['effluent', 'stain'] }),
                stampDef('coolant', { role: 'decal', tags: ['coolant', 'stain'] }),
                stampDef('salvage', { role: 'clutter', tags: ['salvage', 'bin'] }),
                stampDef('ammo', { role: 'storage', tags: ['ammo', 'crate'] }),
            ]),
            [],
        );
        for (const role of ['storage', 'shelf', 'bench', 'decal', 'clutter'] as const) {
            for (const stamp of index.get(role) ?? []) {
                expect(stamp.purposes.length).toBeGreaterThan(0);
                expect(stamp.purposes).not.toContain('bedroom');
                expect(stamp.purposes).not.toContain('kitchen');
                expect(stamp.purposes).not.toContain('hall');
            }
        }
    });

    it('lets stained-glass light fall only in a chapel or a shrine', () => {
        const index = roleIndex(stamps([stampDef('light', { role: 'decal', tags: ['coloured', 'light', 'smear'] })]), []);
        expect(index.get('decal')?.[0]?.purposes).toEqual(['shrine', 'chapel']);
    });

    it('never strews a blast’s scorch as dirt, and still draws one a map names', () => {
        const index = roleIndex(
            stamps([stampDef('blast', { role: 'decal', tags: ['blast', 'scorch'] }), stampDef('dust', { role: 'decal', tags: ['dust'] })]),
            [],
        );
        expect(
            strewable(index)
                .get('decal')
                ?.map((s) => s.key),
        ).toEqual(['pack:dust']);
        expect(namedArt({ name: 'crater', role: 'decal', tags: ['blast', 'scorch'], width: 2, height: 1 }, index)?.key).toBe('pack:blast');
    });

    it('keeps a laundry bin where people sleep or in a store, never out in a mess or a hall', () => {
        const index = roleIndex(stamps([stampDef('laundry', { role: 'clutter', tags: ['laundry', 'bin'] })]), []);
        expect(index.get('clutter')?.[0]?.purposes).toEqual(expect.arrayContaining(['bedroom', 'storage']));
        expect(index.get('clutter')?.[0]?.purposes).not.toContain('mess');
        expect(index.get('clutter')?.[0]?.purposes).not.toContain('hall');
    });

    it('keeps a war room’s holotable to a command deck, never a bunk room’s little table', () => {
        const index = roleIndex(
            stamps([
                stampDef('holo', { role: 'table', tags: ['war', 'room', 'holographic', 'table'] }),
                stampDef('hololith', { role: 'table', tags: ['hololith', 'table'] }),
            ]),
            [],
        );
        expect(index.get('table')?.map((s) => s.purposes)).toEqual([['command'], ['command']]);
    });
});

describe('roleIndex', () => {
    it('indexes stamps with a role by it, sized in grid squares, with how they stand', () => {
        const index = roleIndex(
            stamps([
                stampDef('counter', { role: 'counter', placement: { against: 'wall', clearance: 2 } }),
                stampDef('table', { role: 'table' }),
                stampDef('statue', {}),
            ]),
            [],
        );
        expect(index.get('counter')).toEqual([
            {
                key: 'pack:counter',
                role: 'counter',
                width: 2,
                height: 1,
                turn: 0,
                against: 'wall',
                clearance: 2,
                upright: false,
                habitats: [],
                climb: null,
                borrowed: false,
                purposes: [],
                tags: [],
            },
        ]);
        expect(index.get('table')).toEqual([
            {
                key: 'pack:table',
                role: 'table',
                width: 2,
                height: 1,
                turn: 0,
                against: 'free',
                clearance: 0,
                upright: false,
                habitats: [],
                climb: null,
                borrowed: false,
                purposes: [],
                tags: [],
            },
        ]);
        // Neither a role nor a tag that makes one: a fitting, drawn only where a map names it.
        expect(index.get('fitting')?.map((s) => s.key)).toEqual(['pack:statue']);
    });

    it('never turns isometric or front art, turns art seen from above, and uses only art seen from above wherever a role has any', () => {
        const drawn = roleIndex(
            stamps([
                stampDef('crates', { tags: ['crates'], perspective: 'isometric', placement: { back: 'left' } }),
                stampDef('desk', { tags: ['desk'], perspective: 'central', placement: { back: 'left' } }),
                stampDef('tower', { tags: ['silo'], perspective: 'central', scale: 'exterior' }),
                stampDef('plan-bed', { tags: ['bed'], perspective: 'orthographic' }),
                stampDef('centre-bed', { tags: ['bed'], perspective: 'central' }),
                stampDef('front-bed', { tags: ['bed'], perspective: 'isometric' }),
                stampDef('side-bed', { tags: ['bed'], perspective: 'front' }),
                stampDef('side-crates', { tags: ['crates'], perspective: 'front', placement: { back: 'left' } }),
            ]),
            [],
        );
        // Front art, a level elevation, stands as drawn like isometric art.
        expect(drawn.get('storage')).toContainEqual(expect.objectContaining({ key: 'pack:side-crates', upright: true, turn: 0 }));
        // Its back is its top, whatever the pack says, and it stands as drawn.
        expect(drawn.get('storage')).toContainEqual(expect.objectContaining({ key: 'pack:crates', upright: true, turn: 0, width: 2, height: 1 }));
        // Central art turns like a plan: its back is the pack's, turned to the top.
        expect(drawn.get('desk')).toEqual([expect.objectContaining({ key: 'pack:desk', upright: false, turn: 90, width: 1, height: 2 })]);
        // A structure stands upright whatever its art.
        expect(drawn.get('structure')).toEqual([expect.objectContaining({ upright: true })]);
        // Beds seen from above exist, so the front-on and side-on ones are left out.
        expect(drawn.get('bed')?.map((s) => s.key)).toEqual(['pack:plan-bed', 'pack:centre-bed']);
    });

    it('takes a role its pack does not name from its tags, standing as that role does', () => {
        const index = roleIndex(
            stamps([
                stampDef('console', { tags: ['terminal', 'console'] }),
                stampDef('lamp', { tags: ['desk', 'lamp'] }),
                stampDef('gun', { tags: ['sandbag', 'emplacement'], scale: 'exterior' }),
                stampDef('silo', { tags: ['ore', 'silo'], scale: 'exterior' }),
                // An indoor gantry is not a yard's structure.
                stampDef('gantry', { tags: ['crane', 'gantry'] }),
                // The pack's word beats its tags.
                stampDef('odd', { tags: ['console'], role: 'clutter' }),
            ]),
            [],
        );
        expect(index.get('console')).toEqual([expect.objectContaining({ key: 'pack:console', against: 'wall', clearance: 1 })]);
        expect(index.get('light')?.map((s) => s.key)).toEqual(['pack:lamp']);
        // A defence is drawn front up: its back is the image's bottom, turned half round to stand back up.
        expect(index.get('emplacement')).toEqual([expect.objectContaining({ key: 'pack:gun', turn: 180 })]);
        expect(index.get('structure')).toEqual([expect.objectContaining({ key: 'pack:silo', upright: true })]);
        // An indoor gantry is no yard's structure: never dressed as one, only a fitting a map may name.
        expect(index.get('structure')?.map((s) => s.key)).not.toContain('pack:gantry');
        expect(index.get('fitting')?.map((s) => s.key)).toContain('pack:gantry');
        expect(index.get('clutter')?.map((s) => s.key)).toEqual(['pack:odd']);
    });

    it('turns a stamp whose back is not the image’s top so it is, running its size along the back', () => {
        const index = roleIndex(
            stamps([
                stampDef('bed', { role: 'bed', placement: { against: 'wall', back: 'left' } }),
                stampDef('shelf', { role: 'shelf', placement: { against: 'wall', back: 'right' } }),
                stampDef('stove', { role: 'hearth', placement: { against: 'wall', back: 'bottom' } }),
            ]),
            [],
        );
        expect(index.get('bed')?.[0]).toMatchObject({ width: 1, height: 2, turn: 90 });
        expect(index.get('shelf')?.[0]).toMatchObject({ width: 1, height: 2, turn: 270 });
        expect(index.get('hearth')?.[0]).toMatchObject({ width: 2, height: 1, turn: 180 });
    });

    it('keeps only stamps carrying one of the intent’s settings when it names any, and measures by each pack’s own grid size', () => {
        const defs = [
            stampDef('gothic', { role: 'seat', tags: ['cathedral'] }),
            stampDef('stool', { role: 'seat', tags: ['generic'] }),
            stampDef('plain', { role: 'seat' }),
        ];
        const keys = (settings: readonly string[]): (string | undefined)[] | undefined =>
            roleIndex(stamps(defs), settings)
                .get('seat')
                ?.map((s) => s.key);
        expect(keys(['cathedral'])).toEqual(['pack:gothic']);
        expect(keys(['cathedral', 'generic'])).toEqual(['pack:gothic', 'pack:stool']);
        expect(keys([])).toHaveLength(3);
        expect(roleIndex(stamps(defs, 200), []).get('seat')?.[0]).toMatchObject({ width: 1, height: 0.5 });
    });

    it('borrows a way between levels from another setting only when the map’s settings have none, and keeps how each climbs', () => {
        const ladder = stampDef('ladder', { tags: ['ladder', 'setting-grimdark'], transition: { kind: 'ladder', direction: 'up' } });
        const doors = stampDef('storm-doors', {
            tags: ['storm', 'cellar', 'doors', 'setting-fantasy'],
            scale: 'exterior',
            transition: { kind: 'hatch', direction: 'down' },
        });
        const chair = stampDef('chair', { tags: ['chair', 'setting-grimdark'] });
        const fantasy = roleIndex(stamps([ladder, chair]), ['setting-fantasy']);
        expect(fantasy.get('stairs')?.map((s) => [s.key, s.borrowed, s.climb])).toEqual([['pack:ladder', true, { kind: 'ladder', direction: 'up' }]]);
        // Nor is a chair; but a bed is, when the settings have none, and only then.
        expect(fantasy.has('seat')).toBe(false);
        const cot = stampDef('cot', { tags: ['cot', 'setting-grimdark'] });
        const pallet = stampDef('pallet', { tags: ['bed', 'setting-fantasy'] });
        expect(
            roleIndex(stamps([cot]), ['setting-fantasy'])
                .get('bed')
                ?.map((s) => [s.key, s.borrowed]),
        ).toEqual([['pack:cot', true]]);
        expect(
            roleIndex(stamps([cot, pallet]), ['setting-fantasy'])
                .get('bed')
                ?.map((s) => [s.key, s.borrowed]),
        ).toEqual([['pack:pallet', false]]);
        // Storm doors drawn for outside are a way down whatever their scale; the setting's own come first, the borrowed after.
        const withDoors = roleIndex(stamps([ladder, doors]), ['setting-fantasy']);
        expect(withDoors.get('stairs')?.map((s) => [s.key, s.borrowed, s.climb?.direction])).toEqual([
            ['pack:storm-doors', false, 'down'],
            ['pack:ladder', true, 'up'],
        ]);
        // A hatch that joins no levels is not a way between them.
        expect(roleIndex(stamps([stampDef('hatch', { tags: ['hatch', 'trapdoor'] })]), []).has('stairs')).toBe(false);
    });

    it('keeps the ground a land stamp belongs on', () => {
        const index = roleIndex(stamps([stampDef('boulder', { role: 'rock', habitats: ['forest', 'rocky'] })]), []);
        expect(index.get('rock')?.[0]?.habitats).toEqual(['forest', 'rocky']);
    });

    it('skips a stamp whose default variant does not exist', () => {
        const [lamp] = stamps([stampDef('lamp', { role: 'light' })]);
        expect(lamp && roleIndex([{ ...lamp, defaultVariant: 3 }], []).get('light')).toBeUndefined();
    });
});
