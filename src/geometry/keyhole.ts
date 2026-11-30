// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Keyholes: an outline with holes as one simple polygon, each hole joined to
 * the outline by a bridge of two coincident edges, so a fill leaves the holes
 * empty (rock left standing in a cave, the island a moat runs round). Pure.
 */
import type { Point } from './spline';

/** Two points' key, the same whichever way a segment runs between them. */
const segmentKey = (a: Point, b: Point): string => [`${a.x},${a.y}`, `${b.x},${b.y}`].sort().join('|');

const same = (a: Point, b: Point): boolean => a.x === b.x && a.y === b.y;

/** Which side of the line through `p` and `q` the point `r` lies: 1, -1, or 0 on it. */
const side = (p: Point, q: Point, r: Point): number => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));

/** Whether `r` lies on the segment from `p` to `q`, strictly between its ends. */
function strictlyOn(p: Point, q: Point, r: Point): boolean {
    if (side(p, q, r) !== 0 || same(r, p) || same(r, q)) {
        return false;
    }
    return Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
}

/**
 * Whether the bridge from `a` to `b` cuts the edge from `c` to `d`: crossing it, or running
 * through one of its ends, or the edge running through one of the bridge's. Edges meeting the
 * bridge only at its own ends are no cut.
 */
function cuts(a: Point, b: Point, c: Point, d: Point): boolean {
    if (side(c, d, a) * side(c, d, b) < 0 && side(a, b, c) * side(a, b, d) < 0) {
        return true;
    }
    return strictlyOn(a, b, c) || strictlyOn(a, b, d) || strictlyOn(c, d, a) || strictlyOn(c, d, b);
}

/** A ring's edges, closing on its first point. */
const edgesOf = (ring: readonly Point[]): [Point, Point][] =>
    ring.flatMap((p, i): [Point, Point][] => {
        const q = ring[(i + 1) % ring.length];
        return q === undefined ? [] : [[p, q]];
    });

/**
 * The bridge from the polygon so far to `hole`: the shortest from one of its points to one of
 * the hole's that cuts no edge of the polygon, of the hole, or of a hole still to be joined.
 * The nearest pair alone can cut across another hole or a bend of the outline (render
 * tomb1130z, 2026-11-30: a bridge through the crypts' inner ring made the floor polygon cross
 * itself, and the fill drew floor over the ring's rock with a diagonal edge). Where every
 * bridge cuts something, the nearest pair, as before.
 */
function bridgeTo(points: readonly Point[], hole: readonly Point[], later: readonly (readonly Point[])[]): { i: number; j: number } {
    const pairs = points.flatMap((p, i) => hole.map((q, j) => ({ i, j, d: Math.hypot(p.x - q.x, p.y - q.y) })));
    pairs.sort((x, y) => x.d - y.d);
    const edges = [...edgesOf(points), ...edgesOf(hole), ...later.flatMap(edgesOf)];
    const clear = pairs.find(({ i, j }) => {
        const from = points[i];
        const to = hole[j];
        return from !== undefined && to !== undefined && !edges.some(([c, d]) => cuts(from, to, c, d));
    });
    return clear ?? pairs[0] ?? { i: 0, j: 0 };
}

/**
 * `outline` with each of `holes` cut out: from a point of the outline across to the hole by the
 * shortest bridge cutting nothing, round the hole, and back. Holes must wind the other way from
 * the outline. With the indices of the bridges' edges, which are no boundary at all.
 */
export function keyhole(outline: readonly Point[], holes: readonly (readonly Point[])[]): { points: Point[]; bridges: number[] } {
    let points = [...outline];
    const joins = new Set<string>();
    holes.forEach((hole, n) => {
        const { i, j } = bridgeTo(points, hole, holes.slice(n + 1));
        const from = points[i];
        const to = hole[j];
        if (from === undefined || to === undefined) {
            return;
        }
        const round = [...hole.slice(j), ...hole.slice(0, j), to];
        points = [...points.slice(0, i + 1), ...round, from, ...points.slice(i + 1)];
        joins.add(segmentKey(from, to));
    });
    const bridges = points.flatMap((p, i) => {
        const q = points[(i + 1) % points.length];
        return q !== undefined && joins.has(segmentKey(p, q)) ? [i] : [];
    });
    return { points, bridges };
}
