// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { pointInPolygon } from './hit';
import { keyhole, unkeyhole } from './keyhole';

/** A square from (x, y), `size` across, clockwise as seen (screen coordinates), or the other way. */
const square = (x: number, y: number, size: number, clockwise: boolean): { x: number; y: number }[] => {
    const corners = [
        { x, y },
        { x: x + size, y },
        { x: x + size, y: y + size },
        { x, y: y + size },
    ];
    return clockwise ? corners : corners.reverse();
};

const flat = (points: readonly { x: number; y: number }[]): number[] => points.flatMap((p) => [p.x, p.y]);

describe('keyhole', () => {
    it('cuts a hole out of an outline as one polygon, bridged from the outline’s nearest point, so a fill leaves it empty', () => {
        const { points, bridges } = keyhole(square(0, 0, 10, true), [square(4, 4, 2, false)]);
        // The outline's four corners, the hole's four and its first again, and the way back.
        expect(points).toHaveLength(10);
        expect(pointInPolygon({ x: 5, y: 5 }, flat(points))).toBe(false);
        expect(pointInPolygon({ x: 1, y: 1 }, flat(points))).toBe(true);
        expect(pointInPolygon({ x: 8, y: 8 }, flat(points))).toBe(true);
        // The bridge there and back is two edges over the same two points: no boundary at all.
        expect(bridges).toHaveLength(2);
        const [a, b] = bridges.map((i) => [points[i], points[(i + 1) % points.length]]);
        expect(a).toEqual(b ? [...b].reverse() : undefined);
    });

    it('never bridges across another hole, so the polygon never crosses itself', () => {
        // The first hole's nearest outline point is the corner (0, 0), and that bridge runs straight through the second
        // hole on the diagonal (render tomb1130z: the fill then drew floor over the rock with a diagonal edge).
        const holes = [square(9, 9, 2, false), square(4, 4, 2, false)];
        const { points, bridges } = keyhole(square(0, 0, 20, true), holes);
        const edges = points.map((p, i) => [p, points[(i + 1) % points.length]] as const);
        const on = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }): boolean => {
            const cross = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
            const inside = Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
            return cross === 0 && inside && !(r.x === p.x && r.y === p.y) && !(r.x === q.x && r.y === q.y);
        };
        // No corner lies inside any bridge: the bridges cross no hole.
        const throughCorners = bridges.filter((i) => {
            const [p, q] = edges[i] ?? [];
            return p !== undefined && q !== undefined && points.some((r) => on(p, q, r));
        });
        expect(bridges).toHaveLength(4);
        expect(throughCorners).toEqual([]);
        expect(pointInPolygon({ x: 5.5, y: 4.5 }, flat(points))).toBe(false);
        expect(pointInPolygon({ x: 10.5, y: 9.5 }, flat(points))).toBe(false);
        expect(pointInPolygon({ x: 15, y: 3 }, flat(points))).toBe(true);
    });

    it('splits a keyhole back into its outline and holes, for a fill to cut the holes as holes', () => {
        const outline = square(0, 0, 20, true);
        const holes = [square(9, 9, 2, false), square(4, 4, 2, false), square(14, 3, 3, false)];
        const { points } = keyhole(outline, holes);
        const split = unkeyhole(flat(points));
        expect(split.outline).toHaveLength(8);
        expect(split.holes).toHaveLength(3);
        const area = (ring: number[]): number => {
            let a = 0;
            for (let i = 0; i < ring.length; i += 2) {
                const j = (i + 2) % ring.length;
                a += (ring[i] ?? 0) * (ring[j + 1] ?? 0) - (ring[j] ?? 0) * (ring[i + 1] ?? 0);
            }
            return Math.abs(a / 2);
        };
        expect(area(split.outline)).toBe(400);
        expect(split.holes.map(area).sort((a, b) => a - b)).toEqual([4, 4, 9]);
    });

    it('leaves a polygon with no bridges whole', () => {
        const ring = flat(square(0, 0, 10, true));
        expect(unkeyhole(ring)).toEqual({ outline: ring, holes: [] });
    });

    it('leaves an outline with no holes as it is', () => {
        expect(keyhole(square(0, 0, 10, true), [])).toEqual({ points: square(0, 0, 10, true), bridges: [] });
    });
});
