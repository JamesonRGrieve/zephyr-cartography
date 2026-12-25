// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import type { Rect } from '../generate/floor-plan';
import { seededRandom } from '../generate/random';
import { type BuildingIntent, parseMapIntent } from './intent';
import { type BuildingLayout, layOutBuilding, sharedWall } from './layout';

/** A building intent with its defaults filled, as the composer receives it. */
function building(given: object): BuildingIntent {
    const parsed = parseMapIntent({ schemaVersion: 1, buildings: [given] });
    const b = parsed.ok ? parsed.intent.buildings[0] : undefined;
    if (!b) {
        throw new Error(`fixture: ${JSON.stringify(parsed)}`);
    }
    return b;
}

const TAVERN = building({
    width: 18,
    height: 12,
    entrance: 'south',
    rooms: [
        { key: 'common', purpose: 'common-room', size: 4, entrance: true, opensTo: ['bar', 'stair'] },
        { key: 'bar', purpose: 'bar', size: 1.5, opensTo: ['kitchen'] },
        { key: 'kitchen', purpose: 'kitchen', size: 1.5, opensTo: ['store'] },
        { key: 'store', purpose: 'storage', size: 1 },
        { key: 'stair', purpose: 'hall', size: 0.8 },
    ],
});

const FOOTPRINT: Rect = { x: 2, y: 3, w: 18, h: 12 };

function layOut(b: BuildingIntent, footprint: Rect, seed: number): BuildingLayout {
    const layout = layOutBuilding(b, footprint, seededRandom(seed));
    if (!layout) {
        throw new Error('no layout');
    }
    return layout;
}

/** The rooms reached from `start` through the layout's doors. */
function reached(layout: BuildingLayout, start: string): Set<string> {
    const seen = new Set([start]);
    let grew = true;
    while (grew) {
        grew = false;
        for (const door of layout.doors) {
            const ends = [door.room, door.to];
            if (door.to !== null && ends.some((e) => e !== null && seen.has(e)) && !ends.every((e) => e !== null && seen.has(e))) {
                seen.add(door.room);
                seen.add(door.to);
                grew = true;
            }
        }
    }
    return seen;
}

describe('layOutBuilding', () => {
    it('fills the footprint with its rooms, wall to wall, none overlapping', () => {
        for (const seed of [1, 2, 3, 4, 5]) {
            const { rooms } = layOut(TAVERN, FOOTPRINT, seed);
            expect(rooms.map((r) => r.key).sort()).toEqual(['bar', 'common', 'kitchen', 'stair', 'store']);
            expect(rooms.reduce((sum, r) => sum + r.rect.w * r.rect.h, 0)).toBe(FOOTPRINT.w * FOOTPRINT.h);
            for (const { rect } of rooms) {
                expect(rect.x).toBeGreaterThanOrEqual(FOOTPRINT.x);
                expect(rect.y).toBeGreaterThanOrEqual(FOOTPRINT.y);
                expect(rect.x + rect.w).toBeLessThanOrEqual(FOOTPRINT.x + FOOTPRINT.w);
                expect(rect.y + rect.h).toBeLessThanOrEqual(FOOTPRINT.y + FOOTPRINT.h);
                expect(Math.min(rect.w, rect.h)).toBeGreaterThanOrEqual(2);
            }
        }
    });

    it('sizes rooms by what the intent asks: the common room largest, the stair smallest', () => {
        const { rooms } = layOut(TAVERN, FOOTPRINT, 1);
        const area = (key: string): number => {
            const rect = rooms.find((r) => r.key === key)?.rect;
            return rect ? rect.w * rect.h : 0;
        };
        expect(Math.max(...rooms.map((r) => area(r.key)))).toBe(area('common'));
        expect(area('common')).toBeGreaterThan(area('bar') * 2);
    });

    it('puts rooms that open onto each other side by side, with a door in their shared wall', () => {
        for (const seed of [1, 2, 3]) {
            const layout = layOut(TAVERN, FOOTPRINT, seed);
            expect(layout.unmet).toEqual([]);
            for (const [a, b] of [
                ['common', 'bar'],
                ['bar', 'kitchen'],
                ['kitchen', 'store'],
                ['common', 'stair'],
            ] as const) {
                const door = layout.doors.find((d) => (d.room === a && d.to === b) || (d.room === b && d.to === a));
                const from = layout.rooms.find((r) => r.key === door?.room)?.rect;
                const to = layout.rooms.find((r) => r.key === door?.to)?.rect;
                const wall = from && to ? sharedWall(from, to) : null;
                expect(wall?.side).toBe(door?.slot.side);
                // The door square lies within the shared wall.
                expect(door?.slot.at).toBeGreaterThanOrEqual(wall?.from ?? Infinity);
                expect((door?.slot.at ?? Infinity) + 1).toBeLessThanOrEqual(wall?.to ?? -Infinity);
            }
        }
    });

    it('opens the front door in the entrance room’s outer wall, on the side the building faces', () => {
        const layout = layOut(TAVERN, FOOTPRINT, 2);
        const front = layout.doors.filter((d) => d.to === null);
        expect(front).toHaveLength(1);
        expect(front[0]?.room).toBe('common');
        expect(front[0]?.slot.side).toBe('bottom');
        const common = layout.rooms.find((r) => r.key === 'common')?.rect;
        expect((common?.y ?? 0) + (common?.h ?? 0)).toBe(FOOTPRINT.y + FOOTPRINT.h);
    });

    it('reaches every room from the entrance, adding doors where the asked-for ones leave a room cut off', () => {
        // A store no one asked to open onto still gets a door.
        const layout = layOut(TAVERN, FOOTPRINT, 3);
        expect(reached(layout, 'common').size).toBe(5);
        // Five rooms in a strip cannot all adjoin the first: those it cannot reach are reported, and still joined up.
        const strip = building({
            width: 15,
            height: 3,
            rooms: [
                { key: 'a', purpose: 'hall', opensTo: ['b', 'c', 'd', 'e'] },
                { key: 'b', purpose: 'cell' },
                { key: 'c', purpose: 'cell' },
                { key: 'd', purpose: 'cell' },
                { key: 'e', purpose: 'cell' },
            ],
        });
        const narrow = layOut(strip, { x: 0, y: 0, w: 15, h: 3 }, 1);
        expect(narrow.unmet.length).toBeGreaterThan(0);
        expect(reached(narrow, 'a').size).toBe(5);
    });

    it('is the same for the same seed', () => {
        expect(layOut(TAVERN, FOOTPRINT, 7)).toEqual(layOut(TAVERN, FOOTPRINT, 7));
    });

    it('has no layout when the rooms cannot fit the footprint, and spends no tries finding that out', () => {
        const crowded = building({ width: 3, height: 3, rooms: [0, 1, 2, 3].map((i) => ({ key: `r${i}`, purpose: 'cell' })) });
        const random = seededRandom(1);
        let draws = 0;
        const counted = (): number => {
            draws += 1;
            return random();
        };
        expect(layOutBuilding(crowded, { x: 0, y: 0, w: 3, h: 3 }, counted)).toBeNull();
        // Four rooms of at least 2 by 2 need 16 squares of the 9: refused before any layout is drawn.
        expect(draws).toBe(0);
    });

    it('takes the first room as the entrance when none is marked, and faces another way when the asked-for side is inside', () => {
        const pair = building({
            width: 6,
            height: 4,
            entrance: 'north',
            rooms: [
                { key: 'hall', purpose: 'hall' },
                { key: 'cell', purpose: 'cell' },
            ],
        });
        const layout = layOut(pair, { x: 0, y: 0, w: 6, h: 4 }, 1);
        const front = layout.doors.find((d) => d.to === null);
        expect(front?.room).toBe('hall');
    });
});

describe('sharedWall', () => {
    const a: Rect = { x: 0, y: 0, w: 4, h: 4 };
    it('finds the wall two rooms share, on each side, and none where they only meet at a corner or not at all', () => {
        expect(sharedWall(a, { x: 4, y: 2, w: 3, h: 5 })).toEqual({ side: 'right', from: 2, to: 4 });
        expect(sharedWall(a, { x: -3, y: 1, w: 3, h: 2 })).toEqual({ side: 'left', from: 1, to: 3 });
        expect(sharedWall(a, { x: 1, y: 4, w: 5, h: 2 })).toEqual({ side: 'bottom', from: 1, to: 4 });
        expect(sharedWall(a, { x: 0, y: -2, w: 4, h: 2 })).toEqual({ side: 'top', from: 0, to: 4 });
        expect(sharedWall(a, { x: 4, y: 4, w: 2, h: 2 })).toBeNull();
        expect(sharedWall(a, { x: 6, y: 0, w: 2, h: 2 })).toBeNull();
    });
});

describe('a corridor', () => {
    it('lays a hall opening onto many rooms as a corridor down the long axis, every room beside it and sized for what it holds', () => {
        const rooms = Array.from({ length: 8 }, (_, i) => ({ key: `room-${i + 1}`, purpose: 'bedroom' }));
        const floor = building({
            width: 14,
            height: 11,
            rooms: [{ key: 'corridor', purpose: 'hall', size: 1.8, entrance: true, opensTo: rooms.map((r) => r.key) }, ...rooms],
        });
        const footprint = { x: 0, y: 0, w: 14, h: 11 };
        const layout = layOutBuilding(floor, footprint, seededRandom(1));
        expect(layout?.unmet).toEqual([]);
        const corridor = layout?.rooms.find((r) => r.key === 'corridor')?.rect;
        // Two squares wide, the footprint's whole length.
        expect(corridor).toMatchObject({ x: 0, w: 14, h: 2 });
        for (const room of layout?.rooms.filter((r) => r.key !== 'corridor') ?? []) {
            // A guest room, not a hall: a bed's room and a little more.
            expect(room.rect.w * room.rect.h).toBeLessThanOrEqual(20);
            expect(corridor && sharedWall(room.rect, corridor)).not.toBeNull();
        }
        // Rooms of one size share their side's length evenly: fourteen squares among four are 4, 3, 4 and 3, never 4, 4, 4 and 2.
        const widths = (layout?.rooms.filter((r) => r.key !== 'corridor') ?? []).map((r) => r.rect.w);
        expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    });

    it('runs the corridor down a footprint taller than wide, too', () => {
        const rooms = Array.from({ length: 6 }, (_, i) => ({ key: `cell-${i + 1}`, purpose: 'cell' }));
        const block = building({
            width: 10,
            height: 14,
            rooms: [{ key: 'corridor', purpose: 'hall', size: 1.5, entrance: true, opensTo: rooms.map((r) => r.key) }, ...rooms],
        });
        const layout = layOutBuilding(block, { x: 0, y: 0, w: 10, h: 14 }, seededRandom(2));
        expect(layout?.unmet).toEqual([]);
        expect(layout?.rooms.find((r) => r.key === 'corridor')?.rect).toMatchObject({ y: 0, w: 2, h: 14 });
    });
});

describe('doors as the design places them', () => {
    const at = { x: 0, y: 0 };
    const pinned = (rooms: object[], more: object = {}): BuildingIntent => building({ at, width: 20, height: 10, entrance: 'south', rooms, ...more });

    it('opens a wide archway across the wall two rooms share, a pier left at each end; a narrow one wall to wall', () => {
        const layout = layOut(
            pinned([
                { key: 'nave', purpose: 'chapel', rect: { x: 0, y: 0, w: 20, h: 6 }, entrance: true },
                { key: 'narthex', purpose: 'hall', rect: { x: 0, y: 6, w: 17, h: 4 }, archTo: ['nave'] },
                { key: 'closet', purpose: 'storage', rect: { x: 17, y: 6, w: 3, h: 3 }, archTo: ['narthex'] },
            ]),
            { x: 0, y: 0, w: 20, h: 10 },
            1,
        );
        const arch = layout.doors.find((d) => d.room === 'narthex' && d.to === 'nave');
        expect(arch?.slot).toMatchObject({ side: 'top', at: 1, width: 15, open: true });
        // The closet's wall with the narthex is three squares, too narrow to keep piers: open end to end.
        expect(layout.doors.find((d) => d.room === 'closet')?.slot).toMatchObject({ at: 6, width: 3, open: true });
    });

    it('opens an unmarked front door into the room that reaches the side the building faces, not the first listed', () => {
        // A vehicle: its cab listed first at the front, its troop bay behind reaching the rear, facing south.
        const vehicle = pinned([
            { key: 'cab', purpose: 'command', rect: { x: 0, y: 0, w: 20, h: 3 }, opensTo: ['bay'] },
            { key: 'bay', purpose: 'barracks', rect: { x: 0, y: 3, w: 20, h: 7 } },
        ]);
        const front = layOut(vehicle, { x: 0, y: 0, w: 20, h: 10 }, 1).doors.find((d) => d.to === null);
        expect(front).toMatchObject({ room: 'bay', slot: { side: 'bottom' } });
        // A room marked the entrance keeps it, wherever it lies.
        const marked = pinned([
            { key: 'cab', purpose: 'command', rect: { x: 0, y: 0, w: 20, h: 3 }, opensTo: ['bay'], entrance: true },
            { key: 'bay', purpose: 'barracks', rect: { x: 0, y: 3, w: 20, h: 7 } },
        ]);
        expect(layOut(marked, { x: 0, y: 0, w: 20, h: 10 }, 1).doors.find((d) => d.to === null)?.room).toBe('cab');
    });

    it('opens only an archway as wide as asked, centred where asked, the rest of the wall left standing', () => {
        const narthex = (more: object): BuildingLayout =>
            layOut(
                pinned([
                    { key: 'nave', purpose: 'chapel', rect: { x: 0, y: 0, w: 20, h: 6 }, entrance: true },
                    { key: 'narthex', purpose: 'hall', rect: { x: 0, y: 6, w: 17, h: 4 }, archTo: ['nave'], ...more },
                ]),
                { x: 0, y: 0, w: 20, h: 10 },
                1,
            );
        const archOf = (layout: BuildingLayout): object | undefined => layout.doors.find((d) => d.room === 'narthex' && d.to === 'nave')?.slot;
        // Four squares in the middle of the seventeen they share.
        expect(archOf(narthex({ archWidth: 4 }))).toMatchObject({ at: 7, width: 4, open: true, arch: true });
        // Centred at two thirds of the way along: in line with an aisle off the wall's middle.
        expect(archOf(narthex({ archWidth: 4, archAt: 2 / 3 }))).toMatchObject({ at: 9, width: 4 });
        // Never through the pier at an end, however near it is asked for.
        expect(archOf(narthex({ archWidth: 4, archAt: 1 }))).toMatchObject({ at: 12, width: 4 });
        // Asked wider than the wall between its piers: the whole wall but its piers.
        expect(archOf(narthex({ archWidth: 40 }))).toMatchObject({ at: 1, width: 15 });
    });

    it('opens no door or archway into a cut corner, whichever of the two rooms is cut, and none where the cuts leave no wall', () => {
        const between = (sanctuary: object, sacristy: object, seed: number): object | undefined =>
            layOut(
                pinned([
                    { key: 'sanctuary', purpose: 'chapel', rect: { x: 0, y: 0, w: 12, h: 10 }, entrance: true, ...sanctuary },
                    { key: 'sacristy', purpose: 'storage', rect: { x: 12, y: 0, w: 8, h: 10 }, ...sacristy },
                ]),
                { x: 0, y: 0, w: 20, h: 10 },
                seed,
            ).doors.find((d) => d.to !== null)?.slot;
        const atOf = (slot: object | undefined): number => (slot !== undefined && 'at' in slot && typeof slot.at === 'number' ? slot.at : NaN);
        const cut = { chamfer: 3, chamferAt: ['top-left', 'top-right'] };
        for (let seed = 1; seed <= 24; seed++) {
            // The sanctuary's top right corner is cut three squares down the wall they share.
            expect(atOf(between(cut, { opensTo: ['sanctuary'] }, seed))).toBeGreaterThanOrEqual(3);
            // The sacristy cut instead, at the same end of that wall.
            expect(atOf(between({}, { opensTo: ['sanctuary'], ...cut }, seed))).toBeGreaterThanOrEqual(3);
            // Cut at the wall's far end.
            expect(atOf(between({ chamfer: 3, chamferAt: ['bottom-right'] }, { opensTo: ['sanctuary'] }, seed))).toBeLessThanOrEqual(6);
        }
        // Asked for within the cut, it stands at the nearest clear square; asked for clear of it, where asked.
        expect(between(cut, { opensTo: ['sanctuary'], doorAt: 0 }, 1)).toMatchObject({ at: 3 });
        expect(between(cut, { opensTo: ['sanctuary'], doorAt: 0.5 }, 1)).toMatchObject({ at: 5 });
        // An archway opens what is clear, but its piers.
        expect(between(cut, { archTo: ['sanctuary'] }, 1)).toMatchObject({ at: 4, width: 5, arch: true });
        const none = layOut(
            pinned([
                { key: 'sanctuary', purpose: 'chapel', rect: { x: 0, y: 0, w: 12, h: 10 }, entrance: true, chamfer: 5 },
                { key: 'sacristy', purpose: 'storage', rect: { x: 12, y: 0, w: 8, h: 10 }, opensTo: ['sanctuary'] },
            ]),
            { x: 0, y: 0, w: 20, h: 10 },
            1,
        );
        expect(none.unmet).toEqual([['sacristy', 'sanctuary']]);
    });

    it('puts a room’s doors where along the wall it asks, alike in a row of cells', () => {
        const cells = [0, 5, 10, 15].map((x, i) => ({ key: `cell-${i}`, purpose: 'bedroom', rect: { x, y: 0, w: 5, h: 6 }, opensTo: ['hall'], doorAt: 0.25 }));
        const layout = layOut(
            pinned([...cells, { key: 'hall', purpose: 'hall', rect: { x: 0, y: 6, w: 20, h: 4 }, entrance: true }]),
            { x: 0, y: 0, w: 20, h: 10 },
            7,
        );
        // A quarter along each five-square wall: one square in.
        expect(layout.doors.filter((d) => d.to === 'hall').map((d) => d.slot.at)).toEqual([1, 6, 11, 16]);
    });

    it('stands the front door where, as wide and as open as asked; other doorways out as wide, open, and on a named room’s own wall', () => {
        const b = pinned(
            [
                { key: 'hall', purpose: 'hall', rect: { x: 0, y: 0, w: 20, h: 6 }, entrance: true },
                { key: 'annex', purpose: 'storage', rect: { x: 0, y: 6, w: 8, h: 4 } },
            ],
            { frontDoorAt: 3, frontDoorWidth: 2, frontDoorOpen: true, openings: [{ side: 'south', at: 12, width: 3, open: true, room: 'hall' }] },
        );
        const layout = layOut(b, { x: 0, y: 0, w: 20, h: 10 }, 3);
        // The hall does not reach the footprint's south edge; its own wall there still takes the opening.
        const outs = layout.doors.filter((d) => d.to === null).map((d) => ({ room: d.room, ...d.slot }));
        expect(outs).toContainEqual({ room: 'hall', side: 'bottom', at: 12, width: 3, open: true });
        expect(layout.doors.find((d) => d.to === null)?.slot).toMatchObject({ width: 2, open: true });
    });

    it('gives a building no front door where it has none, only the openings asked', () => {
        const b = pinned([{ key: 'hall', purpose: 'hall', rect: { x: 0, y: 0, w: 20, h: 10 }, entrance: true }], {
            frontDoor: false,
            openings: [{ side: 'north', at: 3 }],
        });
        const outs = layOut(b, { x: 0, y: 0, w: 20, h: 10 }, 3).doors.filter((d) => d.to === null);
        expect(outs.map((d) => d.slot)).toEqual([{ side: 'top', at: 3 }]);
    });

    it('leaves a gap where a way out has no door at all: a street running on, a collapsed frontage', () => {
        const b = pinned([{ key: 'street', purpose: 'hall', rect: { x: 0, y: 0, w: 20, h: 6 }, entrance: true }], {
            height: 6,
            entrance: 'west',
            frontDoorAt: 1,
            frontDoorWidth: 4,
            frontDoorGap: true,
            openings: [
                { side: 'north', at: 5, width: 3, gap: true },
                { side: 'north', at: 12, width: 1 },
            ],
        });
        const layout = layOut(b, { x: 0, y: 0, w: 20, h: 6 }, 3);
        const outs = layout.doors.filter((d) => d.to === null).map((d) => d.slot);
        expect(outs).toEqual([
            { side: 'left', at: 1, width: 4, open: true, arch: true },
            { side: 'top', at: 5, width: 3, open: true, arch: true },
            { side: 'top', at: 12 },
        ]);
    });
});
