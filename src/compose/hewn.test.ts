// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { seededRandom } from '../generate/random';
import { pointInPolygon } from '../geometry/hit';
import { hewnFeatures, joinNetworks, openIntoBuildings } from './hewn';
import type { HewnIntent } from './intent';
import type { ComposeProblem } from './problems';

const MAP = { width: 30, height: 20 };

const network = (over: Partial<HewnIntent>): HewnIntent => ({
    storey: 0,
    floor: 'floor.rubble',
    wall: 'wall.rock',
    roughness: 0.4,
    ruled: false,
    passages: [],
    chambers: [],
    patches: [],
    ...over,
});

/** The rooms of hewn features, their outlines as flat coordinate lists. */
function rooms(features: ReturnType<typeof hewnFeatures>): { floor: string; outline: number[] }[] {
    return features.flatMap((f) => (f.type === 'room' ? [{ floor: String(f.floor), outline: f.points.flatMap((p) => [p.x, p.y]) }] : []));
}

/**
 * Every patch outline point and side middle whose feather, `blend` squares every way round it, reaches past its
 * network's walls (the cut rooms' outlines, a little inside them for the trace's rounding): empty when none bleeds.
 */
function featheredOnFloor(features: ReturnType<typeof hewnFeatures>): { x: number; y: number }[] {
    const outlines = rooms(features).map((r) => r.outline);
    const inside = (x: number, y: number): boolean => outlines.some((o) => pointInPolygon({ x, y }, o));
    return features.flatMap((f) => {
        if (f.type !== 'region') {
            return [];
        }
        const reach = (f.blend ?? 0.75) * 0.8;
        const edge = f.points.flatMap((p, i) => {
            const q = f.points[(i + 1) % f.points.length] ?? p;
            return [p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }];
        });
        return edge.filter((p) =>
            Array.from({ length: 16 }, (_, i) => (i / 16) * 2 * Math.PI).some((t) => !inside(p.x + Math.cos(t) * reach, p.y + Math.sin(t) * reach)),
        );
    });
}

describe('hewn passages', () => {
    it('traces a passage as one walled room in the rock, its floor where the passage runs and nothing past its ragged edge', () => {
        const [cut, ...more] = rooms(
            hewnFeatures(
                network({
                    passages: [
                        {
                            points: [
                                { x: 5, y: 10 },
                                { x: 25, y: 10 },
                            ],
                            width: 2,
                        },
                    ],
                }),
                MAP,
                seededRandom(3),
                {},
            ),
        );
        expect(more).toEqual([]);
        expect(cut?.floor).toBe('floor.rubble');
        const outline = cut?.outline ?? [];
        expect(pointInPolygon({ x: 15, y: 10 }, outline)).toBe(true);
        expect(pointInPolygon({ x: 15, y: 14 }, outline)).toBe(false);
        // Ragged, never ruled: many more corners than a box.
        expect(outline.length / 2).toBeGreaterThan(12);
    });

    it('leaves the rock inside a loop of passages standing, walled round and unfloored like the rock round the cut', () => {
        const loop = [
            { x: 5, y: 5 },
            { x: 25, y: 5 },
            { x: 25, y: 15 },
            { x: 5, y: 15 },
            { x: 5, y: 5 },
        ];
        const features = hewnFeatures(network({ roughness: 0.2, passages: [{ points: loop, width: 2 }] }), MAP, seededRandom(5), {});
        const found = rooms(features);
        // One room, its floor the loop of passage alone: the pillar is cut out of it.
        expect(found.map((r) => r.floor)).toEqual(['floor.rubble']);
        const outline = found[0]?.outline ?? [];
        expect(pointInPolygon({ x: 15, y: 10 }, outline)).toBe(false);
        expect(pointInPolygon({ x: 15, y: 5 }, outline)).toBe(true);
        // Its two bridge edges out to the pillar are openings, no wall; the pillar's own edges are walled.
        const [room] = features.filter((f) => f.type === 'room');
        expect(room?.type === 'room' && room.doors?.map((d) => d.type)).toEqual(['opening', 'opening']);
    });

    it('runs a passage past the map edge open off it, and cuts a chamber roughly its size', () => {
        const edge = rooms(
            hewnFeatures(
                network({
                    passages: [
                        {
                            points: [
                                { x: -3, y: 10 },
                                { x: 10, y: 10 },
                            ],
                            width: 2,
                        },
                    ],
                }),
                MAP,
                seededRandom(7),
                {},
            ),
        );
        const outline = edge[0]?.outline ?? [];
        // Open at the edge: the cut reaches past the map, its wall out of sight.
        expect(Math.min(...outline.filter((_, i) => i % 2 === 0))).toBeLessThan(0);
        const chamber = rooms(hewnFeatures(network({ chambers: [{ centre: { x: 15, y: 10 }, width: 8, height: 6 }] }), MAP, seededRandom(9), {}));
        const cx = chamber[0]?.outline.filter((_, i) => i % 2 === 0) ?? [];
        expect(Math.max(...cx) - Math.min(...cx)).toBeGreaterThan(6);
        expect(Math.max(...cx) - Math.min(...cx)).toBeLessThan(11);
    });

    it('lays its rooms on the level given, and nothing for a network with no passages or chambers', () => {
        const [first] = hewnFeatures(network({ chambers: [{ centre: { x: 15, y: 10 }, width: 6, height: 6 }] }), MAP, seededRandom(1), { level: 'cellar-1' });
        expect(first).toMatchObject({ type: 'room', level: 'cellar-1', wall: 'wall.rock' });
        expect(hewnFeatures(network({}), MAP, seededRandom(1), {})).toEqual([]);
    });

    it('lays its floor patches over its rooms, soft and ragged round their centres, and draws nothing for them when it has none', () => {
        const chambers = [{ centre: { x: 15, y: 10 }, width: 8, height: 6 }];
        const patch = { centre: { x: 15, y: 10 }, radius: 2, texture: 'floor.mud', blend: 1.5 };
        const features = hewnFeatures(network({ chambers, patches: [patch] }), MAP, seededRandom(4), { level: 'cellar-1' });
        const last = features.at(-1);
        expect(features.findIndex((f) => f.type === 'region')).toBeGreaterThan(features.findIndex((f) => f.type === 'room'));
        expect(last).toMatchObject({ type: 'region', biome: 'rock', texture: 'floor.mud', level: 'cellar-1' });
        // Its feather is the one asked for, or narrowed to the floor round its edge.
        const feather = last?.type === 'region' ? last.blend ?? 0 : 0;
        expect(feather).toBeGreaterThan(0);
        expect(feather).toBeLessThanOrEqual(1.5);
        expect(featheredOnFloor(features)).toEqual([]);
        const reaches = last?.type === 'region' ? last.points.map((p) => Math.hypot(p.x - 15, p.y - 10)) : [];
        // Drawn in where its feather would reach the wall, each point on its own.
        expect(Math.min(...reaches)).toBeGreaterThan(0);
        expect(Math.max(...reaches)).toBeLessThanOrEqual(2 * 1.3 + 1e-9);
        expect(new Set(reaches.map((r) => r.toFixed(3))).size).toBeGreaterThan(1);
        // A patch reaching past the chamber's wall is drawn in to the floor, feather and all; one with no floor is dropped.
        const edge = { centre: { x: 17, y: 10 }, radius: 2, texture: 'floor.gravel', blend: 1 };
        const off = { centre: { x: 2, y: 2 }, radius: 1.5, texture: 'floor.mud' };
        const drawnIn = hewnFeatures(network({ chambers, patches: [edge, off] }), MAP, seededRandom(4), {}).filter((f) => f.type === 'region');
        expect(drawnIn).toHaveLength(1);
        expect(featheredOnFloor(hewnFeatures(network({ chambers, patches: [edge] }), MAP, seededRandom(4), {}))).toEqual([]);
        // A patch laid against the wall is cut by it, never dropped whole for its one short side; one with no floor
        // under it is left out and reported, as nothing asked for is dropped silently.
        const against = { centre: { x: 18.3, y: 10 }, radius: 2, texture: 'floor.water', blend: 1 };
        const reported: ComposeProblem[] = [];
        const cutByWall = hewnFeatures(network({ chambers, patches: [against, off] }), MAP, seededRandom(4), {}, (problem) => {
            reported.push(problem);
        }).filter((f) => f.type === 'region');
        expect(cutByWall).toHaveLength(1);
        const xs = cutByWall[0]?.type === 'region' ? cutByWall[0].points.map((p) => p.x) : [];
        expect(Math.min(...xs)).toBeLessThan(18.3 - 2 * 0.5);
        expect(reported).toEqual([{ kind: 'no-room', piece: 'floor.mud patch at 2, 2', wantedIn: 'storey 0' }]);
        // A network without patches draws exactly what it drew before patches existed.
        const plain = hewnFeatures(network({ chambers }), MAP, seededRandom(4), {});
        expect(plain.every((f) => f.type === 'room')).toBe(true);
    });

    it('lays a patch given a size as that exact rectangle, never out into the gallery leaving its chamber', () => {
        const over = {
            ruled: true,
            chambers: [{ centre: { x: 10, y: 10 }, width: 8, height: 6 }],
            passages: [
                {
                    points: [
                        { x: 14, y: 10 },
                        { x: 24, y: 10 },
                    ],
                    width: 2,
                },
            ],
        };
        const soft = { centre: { x: 10, y: 10 }, radius: 2, texture: 'floor.mud' };
        const floor = { centre: { x: 10, y: 10 }, size: { width: 8, height: 6 }, texture: 'floor.gravel' };
        const regions = (patches: HewnIntent['patches']) =>
            hewnFeatures(network({ ...over, patches }), MAP, seededRandom(4), { level: 'cellar-1' }).filter((f) => f.type === 'region');
        const [laid, after] = regions([floor, soft]);
        expect(laid).toEqual({
            type: 'region',
            biome: 'rock',
            texture: 'floor.gravel',
            points: [
                { x: 6, y: 7 },
                { x: 14, y: 7 },
                { x: 14, y: 13 },
                { x: 6, y: 13 },
            ],
            sharp: true,
            level: 'cellar-1',
        });
        // A ragged patch in the same network draws as it does alone.
        expect(after).toEqual(regions([soft])[0]);
    });

    it('keeps a patch’s feather where one side of it nears a wall, drawing in that side alone', () => {
        const chambers = [{ centre: { x: 15, y: 10 }, width: 16, height: 14 }];
        // Its east side comes within its feather of the wall; the rest lies on open floor.
        const near = { centre: { x: 19.2, y: 10 }, radius: 2.5, texture: 'floor.mud', blend: 1 };
        const features = hewnFeatures(network({ chambers, patches: [near] }), MAP, seededRandom(4), {});
        const patch = features.find((f) => f.type === 'region');
        expect(patch?.type === 'region' ? patch.blend : undefined).toBeGreaterThanOrEqual(0.7);
        expect(featheredOnFloor(features)).toEqual([]);
        const xs = patch?.type === 'region' ? patch.points.map((p) => p.x) : [];
        expect(19.2 - Math.min(...xs)).toBeGreaterThan(Math.max(...xs) - 19.2);
    });

    it('narrows a patch’s feather to the floor round its edge, so it never bleeds past an oblique wall between two points', () => {
        // A passage slanting across the map, a flood wider than it laid down its middle: its feather must stop at both walls.
        const passages = [
            {
                points: [
                    { x: 4, y: 4 },
                    { x: 24, y: 16 },
                ],
                width: 3,
            },
        ];
        const flood = { centre: { x: 14, y: 10 }, radius: 2.5, texture: 'floor.water', blend: 1.5 };
        const features = hewnFeatures(network({ passages, patches: [flood] }), MAP, seededRandom(9), {});
        const patch = features.find((f) => f.type === 'region');
        expect(patch?.type === 'region' ? patch.blend : undefined).toBeLessThan(1.5);
        expect(featheredOnFloor(features)).toEqual([]);
    });

    it('cuts a ruled passage square: an L of corridor traced with every edge on the grid’s axes and its corners square', () => {
        const [cut, ...more] = rooms(
            hewnFeatures(
                network({
                    ruled: true,
                    roughness: 1,
                    passages: [
                        {
                            points: [
                                { x: 5, y: 5 },
                                { x: 20, y: 5 },
                                { x: 20, y: 15 },
                            ],
                            width: 2,
                        },
                    ],
                }),
                MAP,
                seededRandom(3),
                {},
            ),
        );
        expect(more).toEqual([]);
        const xs = cut?.outline.filter((_, i) => i % 2 === 0) ?? [];
        const ys = cut?.outline.filter((_, i) => i % 2 === 1) ?? [];
        const n = xs.length;
        // Every edge runs straight along x or y, never a diagonal worn across a corner.
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            expect(Math.min(Math.abs((xs[i] ?? 0) - (xs[j] ?? 0)), Math.abs((ys[i] ?? 0) - (ys[j] ?? 0)))).toBeLessThan(0.01);
        }
        // Its ends square: the cut reaches a square past each end of its line, no further.
        expect(Math.min(...xs)).toBeCloseTo(4, 0);
        expect(Math.max(...ys)).toBeCloseTo(16, 0);
    });

    it('cuts a ruled chamber as a rectangle of its width and height', () => {
        const [cut] = rooms(hewnFeatures(network({ ruled: true, chambers: [{ centre: { x: 15, y: 10 }, width: 8, height: 4 }] }), MAP, seededRandom(4), {}));
        const xs = cut?.outline.filter((_, i) => i % 2 === 0) ?? [];
        const ys = cut?.outline.filter((_, i) => i % 2 === 1) ?? [];
        expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map((v) => Math.round(v * 2) / 2)).toEqual([11, 19, 8, 12]);
        expect(xs.length).toBe(4);
    });

    it('leaves a ruled loop’s rock standing as a square pillar, and reads a repeated point as no segment', () => {
        const loop = [
            { x: 5, y: 5 },
            { x: 5, y: 5 },
            { x: 20, y: 5 },
            { x: 20, y: 15 },
            { x: 5, y: 15 },
            { x: 5, y: 5 },
        ];
        const [cut] = rooms(hewnFeatures(network({ ruled: true, passages: [{ points: loop, width: 2 }] }), MAP, seededRandom(6), {}));
        const xs = cut?.outline.filter((_, i) => i % 2 === 0) ?? [];
        const ys = cut?.outline.filter((_, i) => i % 2 === 1) ?? [];
        // Out to a square past the loop's line, and round the pillar a square inside it.
        expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map((v) => Math.round(v))).toEqual([4, 21, 4, 16]);
        expect(pointInPolygon({ x: 12, y: 10 }, cut?.outline ?? [])).toBe(false);
        expect(pointInPolygon({ x: 12, y: 5 }, cut?.outline ?? [])).toBe(true);
    });
});

describe('networks on one level', () => {
    // The Kingsbarrow's -4 (render 1130r29): a ruled office whose east wall a rough dig ran into, each walled whole.
    const office = network({ ruled: true, chambers: [{ centre: { x: 8, y: 10 }, width: 8, height: 8 }] });
    const dig = network({
        passages: [
            {
                points: [
                    { x: 11, y: 10 },
                    { x: 25, y: 10 },
                ],
                width: 4,
            },
        ],
    });
    const cut = (n: HewnIntent): ReturnType<typeof hewnFeatures> => hewnFeatures(n, MAP, seededRandom(5), { level: 'below' });

    /** Openings on a room's walls, each as its segment's midpoint. */
    const openings = (feature: ReturnType<typeof hewnFeatures>[number] | undefined): { x: number; y: number }[] => {
        if (feature?.type !== 'room') {
            return [];
        }
        return (feature.doors ?? []).flatMap((door) => {
            const a = feature.points[door.segment];
            const b = feature.points[(door.segment + 1) % feature.points.length];
            return a && b ? [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }] : [];
        });
    };

    it("opens each network's wall where it stands inside the other's floor, and nowhere else", () => {
        const [officeRoom, digRoom] = joinNetworks([cut(office), cut(dig)]);
        const officeOpen = openings(officeRoom);
        // The office's east wall opens across the dig's mouth, and only there.
        expect(officeOpen.length).toBeGreaterThan(0);
        for (const p of officeOpen) {
            expect(p.x).toBeCloseTo(12, 0);
            expect(Math.abs(p.y - 10)).toBeLessThan(2.5);
        }
        // The dig's end inside the office opens too; its walls out in the rock stay.
        const digOpen = openings(digRoom);
        expect(digOpen.length).toBeGreaterThan(0);
        expect(digOpen.every((p) => p.x < 12.2)).toBe(true);
    });

    it('leaves networks apart, or on other levels, as they were', () => {
        const apart = network({
            passages: [
                {
                    points: [
                        { x: 15, y: 10 },
                        { x: 25, y: 10 },
                    ],
                    width: 2,
                },
            ],
        });
        const [a, b] = [cut(office), cut(apart)];
        expect(joinNetworks([a, b])).toEqual([...a, ...b]);
        const elsewhere = hewnFeatures(dig, MAP, seededRandom(5), { level: 'other' });
        expect(joinNetworks([cut(office), elsewhere])).toEqual([...cut(office), ...elsewhere]);
    });

    it("stops a cut at a building's walls: nothing of it is walled inside the footprint", () => {
        // The Kingsbarrow's arrival passage (operator 2026-11-30) ran on through the ossuary's doorway and walled a loop
        // in the room. A building from x 18 stands across the dig's far end.
        const building = { x: 18, y: 5, w: 12, h: 10 };
        const before = cut(dig);
        const [room] = openIntoBuildings(before, [building], 'below');
        if (room?.type !== 'room') {
            throw new Error('no room');
        }
        const inside = (p: { x: number; y: number }): boolean =>
            p.x > building.x + 0.15 && p.x < building.x + building.w && p.y > building.y && p.y < building.y + building.h;
        const opened = new Set((room.doors ?? []).map((d) => d.segment));
        const walled = room.points.flatMap((a, i) => {
            const b = room.points[(i + 1) % room.points.length];
            return b && !opened.has(i) ? [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }] : [];
        });
        expect(walled.filter(inside)).toEqual([]);
        // Out in the rock the walls stay, and another level's cut is left as it was.
        expect(walled.some((p) => p.x < building.x - 1)).toBe(true);
        expect(openIntoBuildings(before, [building], 'other')).toEqual(before);
    });

    it('carries a cut room’s own doors, windows and daylight onto the pieces its walls are split into', () => {
        const building = { x: 18, y: 5, w: 12, h: 10 };
        const [first, ...rest] = cut(dig);
        if (first?.type !== 'room') {
            throw new Error('no room');
        }
        const secret = { segment: 0, type: 'secret' as const, state: 'closed' as const, sound: null, animation: null };
        const marked = { ...first, doors: [secret], windows: [0], daylight: [0] };
        const [room] = openIntoBuildings([marked, ...rest], [building], 'below');
        if (room?.type !== 'room') {
            throw new Error('no room');
        }
        const carried = (room.doors ?? []).filter((d) => d.type === 'secret');
        expect(carried.length).toBeGreaterThan(0);
        expect(room.windows).toEqual(carried.map((d) => d.segment));
        expect(room.daylight).toEqual(room.windows);
    });
});
