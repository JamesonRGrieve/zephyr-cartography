// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Rough-hewn passages and chambers: tunnels bored or dug through rock, never
 * ruled. Each passage is a line with a width that swells and pinches, each
 * chamber an irregular blob; their edges wander by noise at two scales (the
 * passage's bulges, the rock's jag). Their union is rasterised on a fine
 * grid, its outline traced by marching squares and simplified, and each
 * outline becomes a walled room in the rock's floor: an outer outline the
 * cut itself, an inner one rock left standing where passages loop round it,
 * walled as a pillar and, like the rock round the cut, unfloored. Passages
 * running past the map's edge open off it.
 * Seeded and pure.
 */
import { outlineRoomSpec, type Rect, type RoomBuild } from '../generate/floor-plan';
import type { Random } from '../generate/random';
import type { SceneSpecInput } from '../generate/spec';
import { distanceToPolyline, pointInPolygon } from '../geometry/hit';
import { keyhole } from '../geometry/keyhole';
import { type Point, roundCorners, simplify } from '../geometry/spline';
import { polygonArea } from '../geometry/trace';
import { traceShapes } from '../geometry/trace-shape';
import type { RoomDoor } from '../tools/room';
import type { HewnIntent } from './intent';
import { noiseField, type NoiseField } from './noise';
import type { ComposeProblem } from './problems';

type FeatureInput = SceneSpecInput['features'][number];

/** Mask cells per grid square: fine enough that a single-file passage keeps its jag. */
const CELLS_PER_SQUARE = 4;

/** Squares the mask reaches past the map, so a passage running off the edge is traced open, its end walled out of sight. */
const EDGE_MARGIN = 2;

/** The wander of a hewn edge: a passage's swell and pinch over a few squares, and the rock's jag within a square. */
const SWELL = { scale: 3.5, share: 0.55 } as const;
const JAG = { scale: 0.8, squares: 0.45 } as const;

/** Squares an outline may stray from the traced edge when simplified: rough, but not a wall per mask cell. */
const OUTLINE_TOLERANCE = 0.18;

/** Loops enclosing less than this many square squares are specks of noise, not a pillar or a cut. */
const MIN_AREA = 0.75;

/** A keyhole's bridge, the way through the cut's floor to a pillar it holds: an opening, neither wall nor door. */
const BRIDGE: RoomDoor = { segment: 0, type: 'opening', state: 'open', sound: null, animation: null };

/**
 * A floor patch's outline: points round it, and how far its edge wanders in and out, as a share of its radius. Each
 * point is drawn in by PATCH_STEP squares until it lies on the floor as drawn (the rooms' traced outlines, which stand a
 * little inside the cut) with its feather's width of it every way round, each on its own, so a patch laid against a wall
 * is cut by it, never dropped whole for its one short side (2026-12-05: a flood laid against a stope's walls drew nothing).
 * Where keeping the whole feather clear costs too much of the patch (PATCH_KEEPS), a narrower one of FEATHER_SHARES is
 * kept: narrowed at once to its tightest point, one side near a wall gave a patch a hard edge all round (four caves,
 * 2026-12-24). Its feather never passes the floor its outline really has round it, in every direction (render goal63:
 * patches near a chamber's ragged wall glowed over the dark rock beyond it; 2026-12-06: a feather checked only along each
 * point's own ray bled past an oblique wall between two points).
 */
const PATCH_POINTS = 14;
const PATCH_WANDER = 0.3;
const PATCH_STEP = 0.1;
/** The feather a patch with none given is drawn with, in squares (the scene spec's default, under a square). */
const PATCH_FEATHER = 0.75;
/**
 * A patch cut down to less than this share of its radius all round (its area under this share squared of its disc)
 * is too small to read: left out, and reported, as nothing the map asks for is dropped silently.
 */
const PATCH_LEAST = 0.4;
/** The narrowest feather a patch is drawn with, in squares: the floor every outline point keeps past it. */
const PATCH_LEAST_FEATHER = 0.1;
/** Shares of a patch's feather tried in turn, widest first; after them the least feather alone. */
const FEATHER_SHARES = [1, 0.75, 0.5, 0.25] as const;
/** The least share of the area a patch has at its least feather that a wider one must leave it. */
const PATCH_KEEPS = 0.7;
/** Directions round an outline point probed for the wall nearest it. */
const CLEARANCE_RAYS = 16;
/** Squares between the rings probed out from an outline point for the wall nearest it. */
const CLEARANCE_STEP = 0.05;

/** Times a traced outline's corners are cut: the marching squares' steps and the jag's teeth round into a worn curve. */
const ROUNDING = 2;

/** Squares a rounded outline may stray when its near-straight runs are thinned back to a few points. */
const ROUNDED_TOLERANCE = 0.03;

/** A traced loop rounded into a smooth, still ragged, curve: rock worn and hewn, not stepped. */
function smoothed(loop: readonly Point[]): Point[] {
    // Closed again on its first point to be thinned, then opened.
    const round = roundCorners(loop, ROUNDING);
    return simplify([...round, ...round.slice(0, 1)], ROUNDED_TOLERANCE).slice(0, -1);
}

/** A noise value in [0, 1) as a deviation in about [-1, 1]. */
const centred = (field: NoiseField, p: Point): number => Math.max(-1, Math.min(1, (field(p.x, p.y) - 0.5) * 3));

/** The greater of the two axis distances from `p` to the nearest point of segment `a`-`b`: a square-ended reach. */
function squareDistanceToSegment(p: Point, a: Point, b: Point): number {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared));
    return Math.max(Math.abs(p.x - (a.x + t * dx)), Math.abs(p.y - (a.y + t * dy)));
}

/** Each item with the one after it, in order: a line's segments. */
function pairs<T>(list: readonly T[]): [T, T][] {
    const out: [T, T][] = [];
    let previous: T | undefined;
    for (const item of list) {
        if (previous !== undefined) {
            out.push([previous, item]);
        }
        previous = item;
    }
    return out;
}

/** Each item of a closed loop with the one before it and the one after it. */
function aroundLoop<T>(loop: readonly T[]): [T, T, T][] {
    return pairs(pairs([...loop.slice(-1), ...loop, ...loop.slice(0, 1)])).map(([[before, item], [, after]]) => [before, item, after]);
}

/** How far out from `p`, up to `most` squares, the floor reaches every way: the last ring of probes all on it. */
function clearance(p: Point, most: number, onFloor: (q: Point) => boolean): number {
    for (let r = CLEARANCE_STEP; r <= most; r += CLEARANCE_STEP) {
        for (let i = 0; i < CLEARANCE_RAYS; i++) {
            const turn = (i / CLEARANCE_RAYS) * 2 * Math.PI;
            if (!onFloor({ x: p.x + Math.cos(turn) * r, y: p.y + Math.sin(turn) * r })) {
                return r - CLEARANCE_STEP;
            }
        }
    }
    return most;
}

/** Whether rock at `p` is cut away by a ruled `network`: square-ended passages and rectangular chambers, no wander. */
function cutRuled(network: HewnIntent, p: Point): boolean {
    return (
        network.passages.some(({ points, width }) => pairs(points).some(([a, b]) => squareDistanceToSegment(p, a, b) < width / 2)) ||
        network.chambers.some(({ centre, width, height }) => Math.abs(p.x - centre.x) < width / 2 && Math.abs(p.y - centre.y) < height / 2)
    );
}

/** Below this many squares a traced step along x or y counts as none: the edge runs straight. */
const STRAIGHT = 1e-6;

/**
 * A ruled loop traced by marching squares, its corners squared: each diagonal step the trace cuts across a corner is
 * replaced by the corner itself, the one of its two candidates on whose side the trace was wrong (floor left out at an
 * outer corner, rock taken in at an inner one), then points along a straight run dropped. `inside` is whether the loop
 * encloses the cut (an outline) or rock (a pillar).
 */
function squared(loop: readonly Point[], isCut: (p: Point) => boolean, inside: boolean): Point[] {
    const flat = loop.flatMap((p) => [p.x, p.y]);
    const corners = pairs([...loop, ...loop.slice(0, 1)]).flatMap(([p, q]): Point[] => {
        if (Math.abs(q.x - p.x) < STRAIGHT || Math.abs(q.y - p.y) < STRAIGHT) {
            return [p];
        }
        const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        const wrong = (c: Point): boolean => {
            const probe = { x: (c.x + mid.x) / 2, y: (c.y + mid.y) / 2 };
            return isCut(probe) !== (pointInPolygon(probe, flat) === inside);
        };
        const first = { x: p.x, y: q.y };
        return [p, wrong(first) ? first : { x: q.x, y: p.y }];
    });
    return aroundLoop(corners).flatMap(([before, p, after]): Point[] => {
        const alongX = Math.abs(before.y - p.y) < STRAIGHT && Math.abs(after.y - p.y) < STRAIGHT;
        const alongY = Math.abs(before.x - p.x) < STRAIGHT && Math.abs(after.x - p.x) < STRAIGHT;
        return alongX || alongY ? [] : [p];
    });
}

/** Whether rock at `p` (squares) is cut away by `network`. */
function cut(network: HewnIntent, p: Point, swell: NoiseField, jag: NoiseField): boolean {
    if (network.ruled) {
        return cutRuled(network, p);
    }
    const r = network.roughness;
    const bulge = centred(swell, p) * SWELL.share * r;
    const edge = centred(jag, p) * JAG.squares * r;
    const inPassage = network.passages.some(({ points, width }) => distanceToPolyline(p, points) < (width / 2) * (1 + bulge) + edge);
    return (
        inPassage ||
        network.chambers.some(({ centre, width, height }) => {
            const across = Math.hypot((p.x - centre.x) / (width / 2), (p.y - centre.y) / (height / 2));
            return across < 1 + bulge * 0.6 + edge / (Math.min(width, height) / 2);
        })
    );
}

/**
 * The walled rooms `network` cuts through a map `size` squares across: the
 * passages' and chambers' outlines floored in its floor, the rock left
 * standing inside them walled round and left unfloored, like the rock round
 * the cut.
 */
export function hewnFeatures(
    network: HewnIntent,
    size: { readonly width: number; readonly height: number },
    random: Random,
    level: { level?: string },
    report: (problem: ComposeProblem) => void = () => undefined,
): FeatureInput[] {
    const swell = noiseField(random, SWELL.scale);
    const jag = noiseField(random, JAG.scale);
    const box = { x: -EDGE_MARGIN, y: -EDGE_MARGIN, w: size.width + 2 * EDGE_MARGIN, h: size.height + 2 * EDGE_MARGIN };
    const build: RoomBuild = { floor: network.floor, wall: network.wall, wallKind: 'solid', ceiling: true };
    const shapes = traceShapes((p) => cut(network, p, swell, jag), box, { cellsPerSquare: CELLS_PER_SQUARE, tolerance: OUTLINE_TOLERANCE, minArea: MIN_AREA });
    // Rock left standing inside the cut is keyholed out of its floor: unfloored like the rock round it, walled round,
    // the bridges out to it openings, no wall at all.
    // Each room's outline as drawn, so a patch keeps to the walls the map shows, not the finer cut traced into them.
    const drawn: number[][] = [];
    const rooms = shapes.map(({ outline, holes }): FeatureInput => {
        // A ruled cut keeps its traced corners square; a hewn one is worn round.
        const ruledCut = (p: Point): boolean => cutRuled(network, p);
        const { points, bridges } = network.ruled
            ? keyhole(
                  squared(outline, ruledCut, true),
                  holes.map((hole) => squared(hole, ruledCut, false)),
              )
            : keyhole(smoothed(outline), holes.map(smoothed));
        drawn.push(points.flatMap((p) => [p.x, p.y]));
        return {
            ...outlineRoomSpec(
                points,
                build,
                bridges.map((segment) => ({ ...BRIDGE, segment })),
            ),
            ...level,
        };
    });
    if (network.patches.length === 0) {
        return rooms;
    }
    // Its floor's patches after the rooms, so they lie over the cut floor; their noise drawn only where there are any,
    // so a network without them keeps the random stream every map composed before them had.
    const wander = noiseField(random, 1);
    const onFloor = (p: Point): boolean => drawn.some((outline) => pointInPolygon(p, outline));
    const patches = network.patches.flatMap((patch): FeatureInput[] => {
        const { centre, texture } = patch;
        // One laid by its size is that rectangle exactly, a chamber floored edge to edge: no wander, no drawing in.
        if ('size' in patch) {
            const [dx, dy] = [patch.size.width / 2, patch.size.height / 2];
            const corners = [
                { x: centre.x - dx, y: centre.y - dy },
                { x: centre.x + dx, y: centre.y - dy },
                { x: centre.x + dx, y: centre.y + dy },
                { x: centre.x - dx, y: centre.y + dy },
            ];
            return [{ type: 'region', biome: 'rock', texture, points: corners, sharp: true, ...level }];
        }
        const { radius, blend } = patch;
        const feather = blend ?? PATCH_FEATHER;
        // Its outline with `clear` squares of floor every way round each point, and round each side's middle too.
        const outlineClear = (clear: number): Point[] => {
            const along = (i: number, r: number): Point => {
                const turn = (i / PATCH_POINTS) * 2 * Math.PI;
                return { x: centre.x + Math.cos(turn) * r, y: centre.y + Math.sin(turn) * r };
            };
            const fits = (p: Point): boolean => onFloor(p) && clearance(p, clear, onFloor) >= clear;
            const reaches = Array.from({ length: PATCH_POINTS }, (_, i) => {
                let reach = radius * (1 + centred(wander, along(i, 2)) * PATCH_WANDER);
                while (reach > 0 && !fits(along(i, reach))) {
                    reach -= PATCH_STEP;
                }
                return Math.max(0, reach);
            });
            const at = (i: number): Point => along(i, reaches[i] ?? 0);
            // A corner of rock between two points: both draw in until it is as far off as they are.
            for (let i = 0; i < PATCH_POINTS; i++) {
                const next = (i + 1) % PATCH_POINTS;
                const middle = (): Point => ({ x: (at(i).x + at(next).x) / 2, y: (at(i).y + at(next).y) / 2 });
                while (Math.max(reaches[i] ?? 0, reaches[next] ?? 0) > 0 && !fits(middle())) {
                    reaches[i] = Math.max(0, (reaches[i] ?? 0) - PATCH_STEP);
                    reaches[next] = Math.max(0, (reaches[next] ?? 0) - PATCH_STEP);
                }
            }
            return reaches.map((_, i) => at(i));
        };
        const least = outlineClear(PATCH_LEAST_FEATHER);
        const kept = PATCH_KEEPS * polygonArea(least);
        const points =
            FEATHER_SHARES.map((share) => share * feather)
                .filter((clear) => clear > PATCH_LEAST_FEATHER)
                .map(outlineClear)
                .find((outline) => polygonArea(outline) >= kept) ?? least;
        if (polygonArea(points) < Math.PI * (radius * PATCH_LEAST) ** 2) {
            report({ kind: 'no-room', piece: `${texture} patch at ${centre.x}, ${centre.y}`, wantedIn: network.name ?? `storey ${network.storey}` });
            return [];
        }
        // The floor round its edge: from each outline point and each side's middle, how far out every way stays on the floor.
        const edge = pairs([...points, ...points.slice(0, 1)]).flatMap(([p, q]) => [p, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }]);
        const room = Math.min(feather, ...edge.map((p) => clearance(p, feather, onFloor)));
        const narrowed = room < feather ? Math.max(PATCH_LEAST_FEATHER, room) : blend;
        return [
            {
                type: 'region',
                biome: 'rock',
                texture,
                points,
                ...(narrowed === undefined ? {} : { blend: narrowed }),
                ...level,
            },
        ];
    });
    return [...rooms, ...patches];
}

/** Squares a wall must lie inside another network's floor to open: clear of where two cuts' walls merely meet. */
const JOIN_CLEARANCE = 0.1;
/** Squares between the probes along a wall that find where it enters and leaves another network's floor. */
const JOIN_STEP = 0.05;

type RoomFeature = Extract<FeatureInput, { type: 'room' }>;

/**
 * Open the walls where one network's cut runs into another's on the same level (render 1130r29: the Kingsbarrow's
 * expansion dig, a rough passage of its own, ran into the site office and the tomb's breach landing, and each kept its
 * full wall, sealing the way down to the tomb). Every room's segments are split where they cross another network's
 * floor, and the stretches inside it become openings, so overlapping cuts read and walk as one.
 */
export function joinNetworks(networks: readonly (readonly FeatureInput[])[]): FeatureInput[] {
    const isRoom = (f: FeatureInput): f is RoomFeature => f.type === 'room';
    const floors = networks.map((features) =>
        features
            .filter(isRoom)
            .map((room) => ({ level: room.level, flat: room.points.flatMap((p) => [p.x, p.y]), ring: [...room.points, ...room.points.slice(0, 1)] })),
    );
    return networks.flatMap((features, n) =>
        features.map((feature) => {
            if (!isRoom(feature)) {
                return feature;
            }
            const others = floors.flatMap((list, m) => (m === n ? [] : list.filter((f) => f.level === feature.level)));
            return others.length === 0 ? feature : openInto(feature, others);
        }),
    );
}

/**
 * Open the walls of rooms cut on `level` where they run inside a building's footprint (operator 2026-11-30, the
 * Kingsbarrow: the caves' passage into the ossuary ran on through its doorway and walled a loop inside the room, which
 * the operator cut away by hand). The building stands on its own walls; the cut meets them and stops.
 */
export function openIntoBuildings(features: readonly FeatureInput[], footprints: readonly Rect[], level: string | undefined): FeatureInput[] {
    const others = footprints.map(({ x, y, w, h }) => {
        const ring = [
            { x, y },
            { x: x + w, y },
            { x: x + w, y: y + h },
            { x, y: y + h },
        ];
        return { flat: ring.flatMap((p) => [p.x, p.y]), ring: [...ring, { x, y }] };
    });
    if (others.length === 0) {
        return [...features];
    }
    return features.map((feature) => (feature.type === 'room' && feature.level === level ? openInto(feature, others) : feature));
}

function openInto(room: RoomFeature, others: readonly { readonly flat: readonly number[]; readonly ring: readonly Point[] }[]): RoomFeature {
    const inside = (p: Point): boolean => others.some((o) => pointInPolygon(p, o.flat) && distanceToPolyline(p, o.ring) > JOIN_CLEARANCE);
    const points: Point[] = [];
    const opens: boolean[] = [];
    const from: number[] = [];
    const count = room.points.length;
    let changed = false;
    for (let i = 0; i < count; i++) {
        const a = room.points[i];
        const b = room.points[(i + 1) % count];
        if (!a || !b) {
            continue;
        }
        const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / JOIN_STEP));
        const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        let state = inside(at(0.5 / steps));
        points.push(a);
        opens.push(state);
        from.push(i);
        for (let k = 1; k < steps; k++) {
            const next = inside(at((k + 0.5) / steps));
            if (next !== state) {
                const cutAt = at(k / steps);
                points.push({ x: Math.round(cutAt.x * 1000) / 1000, y: Math.round(cutAt.y * 1000) / 1000 });
                opens.push(next);
                from.push(i);
                state = next;
                changed = true;
            }
        }
        changed ||= state;
    }
    if (!changed) {
        return room;
    }
    // Doors already on a segment (the keyhole's bridges) carry to every piece it was split into.
    const kept = room.doors ?? [];
    const doors = [
        ...kept.flatMap((door) => from.flatMap((source, j) => (source === door.segment ? [{ ...door, segment: j }] : []))),
        ...opens.flatMap((isOpen, j) => (isOpen && !kept.some((d) => d.segment === from[j]) ? [{ ...BRIDGE, segment: j }] : [])),
    ];
    const remap = (segments: readonly number[] = []): number[] => segments.flatMap((s) => from.flatMap((source, j) => (source === s ? [j] : [])));
    return { ...room, points, doors, windows: remap(room.windows), daylight: remap(room.daylight) };
}
