// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The outdoors of a map intent:
 * - the ground under everything, then each zone's own ground over it, its
 *   edge wandering by noise rather than drawn with a ruler;
 * - roads and rivers from anchor to anchor, meandering, a road reaching a
 *   building at its front door;
 * - what stands in each zone, scattered by Poisson disc so it is even but
 *   never gridded: clumped by noise, thinning towards the zone's edge, and
 *   kept off roads, water, buildings and clearings;
 * - rocks along riverbanks and worn earth in woods and meadows.
 * Pure and unit-tested; positions are in grid squares.
 */
import type { Rect, Side } from '../generate/floor-plan';
import { pick, seededRandom, shuffled, type Random } from '../generate/random';
import type { SceneSpecInput } from '../generate/spec';
import { boundsOf } from '../geometry/bounds';
import { distanceToPolyline, nearestOnPolyline, pointInPolygon } from '../geometry/hit';
import { catmullRom, type Point } from '../geometry/spline';
import type { StampHabitat, StampRole } from '../stamps/schema';
import type { BiomeKind } from '../tools/biome';
import { WALL_BAND_SQUARES } from '../tools/materials';
import { detour, grown } from './detour';
import type { Anchor, Density, Edge, MapIntent, PathIntent, PropIntent, ZoneIntent, ZoneKind } from './intent';
import type { PlacedDoor } from './layout';
import { FACING_TURN, standingAt } from './named';
import { noiseField, type NoiseField } from './noise';
import { isPlaceholder, missing } from './placeholders';
import { narrowed, type Preferences, zonePlace } from './preferences';
import type { ComposeProblem } from './problems';
import { drawnAs, type RoleIndex, type RoleStamp, soundFirst, withoutFactions } from './roles';
import { poissonDisc } from './scatter';
import type { Crown } from './wood-edges';

type FeatureInput = SceneSpecInput['features'][number];

/** A chart river's own random stream, how far its width wanders either way (a fraction of it), and over how many squares. */
const RIVER_WIDTH_STREAM = 7919;
const RIVER_WIDTH_WANDER = 0.35;
const RIVER_WIDTH_SCALE = 6;

/** A river's half-width at each of its `points`: `halfWidth`, broadened and narrowed smoothly along its run by `noise`. */
export function riverWidths(points: readonly Point[], halfWidth: number, noise: NoiseField): number[] {
    return points.map((p) => halfWidth * (1 + RIVER_WIDTH_WANDER * (2 * noise(p.x, p.y) - 1)));
}

/** A building as the outdoors sees it: where it stands, its front door, and what it has outside its walls (a storm door's areaway). */
export interface Site {
    readonly key: string | undefined;
    readonly footprint: Rect;
    readonly front: PlacedDoor | null;
    readonly annexes: readonly Rect[];
    /** Ground outside kept clear for it with no part of it there (a storm door's leaves and the step before them): nothing stands on it. */
    readonly clear: readonly Rect[];
    /** A working yard round it: stores against its walls, a cart standing by. */
    readonly yard: boolean;
}

/** How far the ground reaches past the map's edges, in squares, so no edge shows bare. */
const GROUND_MARGIN = 3;

/** Each zone's ground. */
const ZONE_GROUND: Readonly<Record<ZoneKind, BiomeKind>> = {
    woodland: 'forest',
    meadow: 'grassland',
    clearing: 'grassland',
    marsh: 'marsh',
    rocky: 'rock',
    rubble: 'dirt',
    industrial: 'rock',
    fortified: 'dirt',
    landing: 'rock',
    lake: 'water',
    paving: 'rock',
};

/**
 * What stands in each zone: a role; how far apart, as a multiple of the
 * pieces' own size at normal density (below 1, canopies overlap); and how
 * much noise clumps it (0: evenly).
 */
interface Dressing {
    readonly role: StampRole;
    readonly spread: number;
    readonly clumping: number;
    /** Stood in a line just inside the zone's edge, fronts facing out (a perimeter), rather than scattered through it. */
    readonly perimeter?: true;
    /**
     * Grown in patches: each spot `spread` apart is a patch of between these
     * many pieces close together, open ground between patches, as flowers and
     * ground cover grow, never dotted evenly over the grass.
     */
    readonly patch?: readonly [number, number];
    /**
     * A scar the ground can do without (a crater): where the map's settings draw none, the zone is dressed without it
     * and nothing is reported (2026-11-04: a feudal ruin or a frontier camp reported its missing shell craters).
     */
    readonly optional?: true;
    /**
     * Stood in groves with open glades between: where the clump noise is under `clumping` none stands at all, rather
     * than a few fewer. Thinning an even scatter leaves what stays evenly spaced (2026-11-10 render, grimdark forest: the
     * trees stood like an orchard; quadrat counts' variance over mean 0.24). Woodland takes it at 0.4, which keeps most
     * of a wood (at 0.5 the woods round a ruin went thin).
     */
    readonly groves?: true;
}

/** How far a patch's pieces lie from its middle, in the pieces' typical size. */
const PATCH_REACH = 1.1;

const ZONE_DRESSING: Readonly<Record<ZoneKind, readonly Dressing[]>> = {
    woodland: [
        { role: 'tree', spread: 0.75, clumping: 0.4, groves: true },
        { role: 'shrub', spread: 2, clumping: 0.3 },
        { role: 'log', spread: 4, clumping: 0 },
        { role: 'rock', spread: 6, clumping: 0 },
        { role: 'flora', spread: 6, clumping: 0.2, patch: [2, 4] },
    ],
    meadow: [
        // Wildflowers in drifts of six to twelve with open grass between (render goal51: patches of three to six every five
        // squares still dotted the whole meadow evenly; operator 2026-11-13: "More realistic distribution").
        { role: 'flora', spread: 8, clumping: 0.55, patch: [6, 12] },
        // Bushes in clumps of three to six with open grass between, as the reference maps draw them, never dotted one by
        // one over the meadow (operator 2026-11-13: "More realistic distribution"; encounter plains read as an even dotting,
        // and clumps of two to four eight squares apart still read as one in render goal49).
        { role: 'shrub', spread: 11, clumping: 0.6, patch: [3, 6] },
        { role: 'tree', spread: 3, clumping: 0.4 },
        { role: 'rock', spread: 8, clumping: 0 },
    ],
    clearing: [
        { role: 'flora', spread: 6, clumping: 0.3, patch: [3, 5] },
        { role: 'rock', spread: 8, clumping: 0 },
    ],
    // A bog in reed beds and thickets with open mire between, never one even dotting (2026-11-05 render, the marsh
    // encounter: two hundred tufts and seventy lone shrubs covered all but 2 of 70 three-square cells).
    marsh: [
        { role: 'flora', spread: 5.5, clumping: 0.6, patch: [3, 6] },
        { role: 'shrub', spread: 8, clumping: 0.55, patch: [2, 4] },
        { role: 'log', spread: 5, clumping: 0 },
    ],
    rocky: [
        // Stones gather in piles with open ground between, never strewn at even steps (2026-11-10 render, encounter
        // hills: small field stones dotted over the bare earth read as a lattice).
        { role: 'rock', spread: 12, clumping: 0.6, patch: [4, 8] },
        // Scrub in clumps too (render goal72, grimdark desert: thirty scrub balls dotted over the sand at even steps).
        { role: 'shrub', spread: 10, clumping: 0.75, patch: [4, 8] },
        { role: 'debris', spread: 5, clumping: 0.35 },
    ],
    rubble: [
        { role: 'debris', spread: 1.6, clumping: 0.4 },
        { role: 'crater', spread: 3, clumping: 0.2, optional: true },
        { role: 'rock', spread: 5, clumping: 0 },
    ],
    industrial: [
        { role: 'structure', spread: 1.4, clumping: 0.3 },
        { role: 'vehicle', spread: 4, clumping: 0 },
        { role: 'storage', spread: 3, clumping: 0.45 },
        { role: 'debris', spread: 4, clumping: 0.2 },
    ],
    // Guns at intervals round the perimeter, barricades closing the line between them, the camp inside.
    fortified: [
        { role: 'emplacement', spread: 5, clumping: 0, perimeter: true },
        { role: 'barricade', spread: 1.05, clumping: 0, perimeter: true },
        { role: 'structure', spread: 2, clumping: 0.2 },
        { role: 'storage', spread: 4, clumping: 0.6 },
        { role: 'crater', spread: 5, clumping: 0, optional: true },
        { role: 'debris', spread: 5, clumping: 0.2 },
    ],
    landing: [
        { role: 'vehicle', spread: 1.1, clumping: 0 },
        { role: 'storage', spread: 5, clumping: 0.7 },
        { role: 'structure', spread: 4, clumping: 0.2 },
    ],
    // Open water: nothing stands in it; its shore is dressed instead.
    lake: [],
    // Hard standing laid to its exact outline (a ramp, a plaza, an apron): kept open.
    paving: [],
};

/** Every role a zone of `kind` is dressed with. */
export const zoneRoles = (kind: ZoneKind): StampRole[] => ZONE_DRESSING[kind].map((d) => d.role);

/** Land roles: they dress only zones of their habitat. Anything else outdoors (works, cargo) stands on any ground. */
const LAND_ROLES: readonly StampRole[] = ['tree', 'shrub', 'rock', 'log', 'flora', 'debris'];

/**
 * Roles whose pieces must not stand on one another, or reach over a path or
 * a building. Land's canopies and litter may overlap, and a crater is a scar
 * in the ground: works stand at its lip, never in it, and a road can be shelled.
 */
const SOLID_ROLES: readonly StampRole[] = ['structure', 'vehicle', 'emplacement', 'barricade', 'storage', 'well'];

/** The ground each zone's pieces belong on: a wood takes forest rocks, never stalagmites. */
const ZONE_HABITATS: Readonly<Record<ZoneKind, readonly StampHabitat[]>> = {
    woodland: ['forest'],
    meadow: ['grassland'],
    clearing: ['forest', 'grassland'],
    marsh: ['marsh'],
    rocky: ['rocky'],
    // A ruin's rocks are any open ground's: boulders and broken stone as well as its own wreckage. Not the street's: a
    // drain grate, street clutter and street fixtures belong to a street (render goal72: a drain grate in a tundra's
    // wreckage); debris of no stated habitat is a ruin's as much as a street's, so it stays.
    rubble: ['ruin', 'rocky'],
    industrial: ['urban'],
    fortified: ['ruin', 'urban', 'rocky'],
    landing: ['urban'],
    lake: ['marsh'],
    paving: ['urban'],
};

/** Rocks along a riverbank: any that belong outdoors on open ground. */
const BANK_HABITATS: readonly StampHabitat[] = ['forest', 'grassland', 'marsh', 'rocky'];

/** The habitats a map's ground biome is, for what lines its water: a fen's ground is marsh, a moor's rock rocky. */
const GROUND_HABITATS: Readonly<Record<BiomeKind, readonly StampHabitat[]>> = {
    water: BANK_HABITATS,
    ocean: BANK_HABITATS,
    grassland: ['grassland'],
    forest: ['forest'],
    sand: ['desert'],
    rock: ['rocky'],
    snow: ['arctic'],
    ice: ['arctic'],
    tundra: ['arctic', 'rocky'],
    dirt: ['grassland', 'rocky'],
    lava: ['rocky'],
    marsh: ['marsh'],
    ash: ['ruin', 'rocky'],
};

/** The habitats of the ground at a point: the zone it lies in, else the map's own ground. */
type GroundAt = (p: Point) => readonly StampHabitat[];

/**
 * The rocks of `stamps` that belong on the ground at a point, by its habitats (2026-11-24: a fen's pools were ringed
 * with the pale grassland field stones, because the water's edge took any open ground's rocks).
 */
function rocksAt(stamps: RoleIndex, groundAt: GroundAt): (p: Point) => RoleStamp[] {
    const byHabitats = new Map<string, RoleStamp[]>();
    return (p) => {
        const habitats = groundAt(p);
        const key = habitats.join(',');
        const known = byHabitats.get(key);
        if (known !== undefined) {
            return known;
        }
        const rocks = inHabitat(stamps, 'rock', habitats);
        byHabitats.set(key, rocks);
        return rocks;
    };
}

/** The stamps of a role that belong on any of `habitats` (any stamp of a role that is not land). */
function inHabitat(stamps: RoleIndex, role: StampRole, habitats: readonly StampHabitat[]): RoleStamp[] {
    const all = stamps.get(role) ?? [];
    if (LAND_ROLES.includes(role)) {
        return all.filter((stamp) => stamp.habitats.some((h) => habitats.includes(h)));
    }
    // Storage that stands against a wall (a locker, a cabinet, a wardrobe) is never strewn over open ground, where there
    // is no wall (2026-11-04: medicae cabinets and evidence lockers out in a ruin's rubble); crates, barrels and sacks are.
    // Art of arctic ground alone (a Snowy twin) is already out of the index off cold ground (`composeMap`), and on it the
    // zones' own habitats never say arctic, so it is strewn as any other piece of its role is.
    return role === 'storage' ? all.filter((stamp) => stamp.against !== 'wall') : [...all];
}

/** The pieces' typical size: the mean of each one's longer side, in squares. */
const typicalSize = (stamps: readonly RoleStamp[]): number => stamps.reduce((sum, s) => sum + Math.max(s.width, s.height), 0) / stamps.length;

/** Roles that a clearing keeps out: it is a clearing because nothing tall grows there. */
const CLEARED: readonly StampRole[] = ['tree', 'shrub', 'log'];

/** Spacing multiplier per density. */
const DENSITY_SPACING: Readonly<Record<Density, number>> = { sparse: 1.6, normal: 1, dense: 0.7 };

/** Squares over which a zone thins out towards its edge. */
const EDGE_FADE = 2.5;

/** How much of its reach a canopy may spread over open water: a little overhang at the shore, not a lid on the lake. */
const WATER_OVERHANG = 0.5;

/** The ground under open water, showing through it as a riverbed does. */
const LAKE_BED: BiomeKind = 'dirt';

/** Squares of clear ground kept round buildings, and beside roads and rivers. */
const BUILDING_MARGIN = 1.5;
const PATH_MARGIN = 0.6;

/**
 * Squares of ground kept between a building's walls and a path passing it,
 * beyond the path's own edge: a road may run close by, but a river keeps
 * back, leaving the building its yard and its door dry.
 */
const SETBACK: Readonly<Record<PathIntent['kind'], number>> = { road: BUILDING_MARGIN, river: 3 };

/** Feature scale of the clumping noise and of a zone edge's wander, in squares. */
const CLUMP_SCALE = 6;
const EDGE_SCALE = 4;

/** How far a zone's edge wanders in or out, as a fraction of its size (circles) or in squares (edges). */
const EDGE_WANDER = { circle: 0.25, strip: 2 } as const;

/**
 * A lake's shore wanders a second, finer octave, sampled about its own centre, so every pool has a ragged shore of its
 * own (2026-11-04 render: a marsh's two pools drew as near-perfect discs). Its share of the radius, and its frequency
 * as a multiple of the edge's.
 */
const SHORE_WANDER = { share: 0.12, frequency: 2.5 } as const;
/**
 * A third, finest octave on a lake's shore, and the points its outline takes: drawn crisp, a pool of 28 points read as
 * a polygon, its sides straight (2026-11-10 render, encounter marshes and hills: octagonal ponds).
 */
const SHORE_FINE = { share: 0.05, frequency: 7 } as const;
const SHORE_POINTS = 72;

/** Points round a circular zone's edge, and the step along a strip's inner edge (squares). */
const CIRCLE_POINTS = 28;
const STRIP_STEP = 2;

/** Default path widths (squares across) and the length of each meander bend. */
const PATH_WIDTH: Readonly<Record<PathIntent['kind'], number>> = { road: 1.5, river: 2 };
const BEND_LENGTH = 5;

/** How far a bend swings sideways at full meander, as a fraction of its length. */
const BEND_SWING = 0.6;

/** Where along an edge (as a fraction) a path may cross it. */
const EDGE_SPAN = [0.2, 0.8] as const;

/** Rocks along a riverbank: every so many squares, this often, this far beyond the water. */
const BANK = { step: 3, chance: 0.5, offset: 0.6 } as const;

/**
 * Worn earth: bare patches in woods and meadows, this far apart, of these
 * radii (squares). Each is a short brush stroke wandering this many steps,
 * each step up to this many radii long, so no patch is a plain disc.
 */
const WORN = { spacing: 6, chance: 0.45, radius: [0.5, 1.1] as const, steps: 3, step: 0.9 } as const;

const QUARTER = 0.25;
const FULL_TURN = 360;
const QUARTER_TURN = 90;

type Size = Pick<MapIntent, 'width' | 'height'>;

/** A point `t` along a map edge and `d` in from it. */
const ALONG_EDGE: Readonly<Record<Edge, (size: Size, t: number, d: number) => Point>> = {
    north: (_, t, d) => ({ x: t, y: d }),
    south: ({ height }, t, d) => ({ x: t, y: height - d }),
    west: (_, t, d) => ({ x: d, y: t }),
    east: ({ width }, t, d) => ({ x: width - d, y: t }),
};

/** The zone's outline in squares. */
export function zoneOutline(zone: ZoneIntent, size: Size, noise: NoiseField): Point[] {
    const { area } = zone;
    const m = GROUND_MARGIN;
    if (area.shape === 'circle') {
        const lake = zone.kind === 'lake';
        const points = lake ? SHORE_POINTS : CIRCLE_POINTS;
        // An octave's wander either way, or (`outward`) only outward: the finest roughens the shore without narrowing the
        // pool, so a river out of it still starts deep enough inside.
        const octave = (a: number, { share, frequency }: { share: number; frequency: number }, outward = false): number => {
            const n = noise(area.centre.x + Math.cos(a) * EDGE_SCALE * frequency, area.centre.y + Math.sin(a) * EDGE_SCALE * frequency);
            return share * (outward ? n : n * 2 - 1);
        };
        return Array.from({ length: points }, (_, i) => {
            const a = (i / points) * 2 * Math.PI;
            const ragged = lake ? octave(a, SHORE_WANDER) + octave(a, SHORE_FINE, true) : 0;
            const r = area.radius * (1 + EDGE_WANDER.circle * (noise(Math.cos(a) * EDGE_SCALE, Math.sin(a) * EDGE_SCALE) * 2 - 1) + ragged);
            return { x: area.centre.x + Math.cos(a) * r, y: area.centre.y + Math.sin(a) * r };
        });
    }
    if (area.shape === 'polygon') {
        return area.points.map((p) => ({ x: p.x, y: p.y }));
    }
    if (area.shape === 'edge') {
        return stripOutline(area.side, area.depth, size, noise);
    }
    return [
        { x: -m, y: -m },
        { x: size.width + m, y: -m },
        { x: size.width + m, y: size.height + m },
        { x: -m, y: size.height + m },
    ];
}

/** A strip along one edge, its inner edge wandering. */
function stripOutline(side: Edge, depth: number, size: Size, noise: NoiseField): Point[] {
    const m = GROUND_MARGIN;
    const along = side === 'north' || side === 'south' ? size.width : size.height;
    const at = (t: number, d: number): Point => ALONG_EDGE[side](size, t, d);
    const inner: Point[] = [];
    for (let t = -m; t <= along + m; t += STRIP_STEP) {
        inner.push(at(t, depth + EDGE_WANDER.strip * (noise(t / EDGE_SCALE, depth) * 2 - 1)));
    }
    return [at(-m, -m), ...inner, at(along + m, -m)];
}

/** Where a path's end lies: just past a map edge, at a point, or before a building's front door; null for a zone or a path, which depend on the other end. */
function fixedPoint(anchor: Anchor, size: Size, sites: readonly Site[], random: Random): Point | null {
    if (typeof anchor === 'string') {
        const f = EDGE_SPAN[0] + random() * (EDGE_SPAN[1] - EDGE_SPAN[0]);
        const along = anchor === 'north' || anchor === 'south' ? size.width : size.height;
        // A square past the edge, so the path runs off the map.
        return ALONG_EDGE[anchor](size, f * along, -1);
    }
    if ('building' in anchor) {
        const site = sites.find((s) => s.key === anchor.building);
        return site ? frontStep(site) : { x: size.width / 2, y: size.height / 2 };
    }
    if ('zone' in anchor || 'path' in anchor) {
        return null;
    }
    return { x: anchor.x, y: anchor.y };
}

/**
 * Squares inside a zone's edge a path from it starts, past the reach of its
 * own bed: a river runs out of the lake, its square end and banks (about
 * twice its half width to each side) wholly under the water, never cut
 * across the shore.
 */
const ZONE_END_INSET = 1;
/** The step a zone end moves further in by, until clear of a ragged shore. */
const ZONE_END_STEP = 0.1;

/** A zone end: the point of its outline nearest `toward`, far enough inside it to hide a path `halfWidth` wide ending there. */
function zoneEnd(outline: readonly Point[], toward: Point, halfWidth: number): Point {
    const centre = centreOf(outline);
    const nearest = outline.reduce((best, p) => (Math.hypot(p.x - toward.x, p.y - toward.y) < Math.hypot(best.x - toward.x, best.y - toward.y) ? p : best));
    const span = Math.hypot(centre.x - nearest.x, centre.y - nearest.y) || 1;
    // Far enough in that the whole shore is that far off (a ragged shore bends in beside the nearest point), never past
    // the zone's middle, however wide the path.
    const wanted = ZONE_END_INSET + 2 * halfWidth;
    const ring = [...outline, ...outline.slice(0, 1)];
    const at = (depth: number): Point => ({ x: nearest.x + ((centre.x - nearest.x) / span) * depth, y: nearest.y + ((centre.y - nearest.y) / span) * depth });
    let inset = Math.min(wanted, span);
    while (inset < span && distanceToPolyline(at(inset), ring) < wanted) {
        inset = Math.min(span, inset + ZONE_END_STEP);
    }
    return at(inset);
}

/** The zones and the paths already laid that a path's ends may name, by key. */
interface EndPlaces {
    readonly zones: ReadonlyMap<string, readonly Point[]>;
    readonly paths: ReadonlyMap<string, readonly Point[]>;
}

/**
 * An end at a zone or a path, toward `toward`: inside the zone's edge nearest it, or on the path's laid centre line
 * nearest it (a tributary ends in the middle of its river, its square end and banks under the wider water; a lane on
 * the road it turns off); undefined for any other anchor.
 */
function placeEnd(anchor: Anchor, places: EndPlaces, toward: Point, halfWidth: number): Point | undefined {
    if (typeof anchor !== 'object' || !('zone' in anchor || 'path' in anchor)) {
        return undefined;
    }
    const outline = 'zone' in anchor ? places.zones.get(anchor.zone) : undefined;
    if (outline) {
        return zoneEnd(outline, toward, halfWidth);
    }
    const line = 'path' in anchor ? places.paths.get(anchor.path) : undefined;
    return line ? nearestOnPolyline(toward, line) ?? undefined : undefined;
}

/** Roughly where an end lies before the other end is known: a fixed point, a zone's or a path's middle, else the map's. */
function roughEnd(anchor: Anchor, fixed: Point | null, places: EndPlaces, middle: Point): Point {
    if (fixed) {
        return fixed;
    }
    const shape =
        typeof anchor === 'object' && 'zone' in anchor
            ? places.zones.get(anchor.zone)
            : typeof anchor === 'object' && 'path' in anchor
            ? places.paths.get(anchor.path)
            : undefined;
    return shape && shape.length > 0 ? centreOf(shape) : middle;
}

/** Both ends of `path`: its fixed ends first, then any at a zone or a path, nearest the other end. */
function pathEnds(path: PathIntent, size: Size, sites: readonly Site[], places: EndPlaces, random: Random): [Point, Point] {
    const middle = { x: size.width / 2, y: size.height / 2 };
    const fixedFrom = fixedPoint(path.from, size, sites, random);
    const fixedTo = fixedPoint(path.to, size, sites, random);
    const halfWidth = (path.width ?? PATH_WIDTH[path.kind]) / 2;
    const from = fixedFrom ?? placeEnd(path.from, places, roughEnd(path.to, fixedTo, places, middle), halfWidth) ?? middle;
    const to = fixedTo ?? placeEnd(path.to, places, from, halfWidth) ?? middle;
    return [from, to];
}

/** The ground `out` squares outside each side of a footprint, `at` along it. */
const OUTSIDE: Readonly<Record<Side, (f: Rect, at: number, out: number) => Point>> = {
    top: (f, at, out) => ({ x: at + 0.5, y: f.y - out }),
    bottom: (f, at, out) => ({ x: at + 0.5, y: f.y + f.h + out }),
    left: (f, at, out) => ({ x: f.x - out, y: at + 0.5 }),
    right: (f, at, out) => ({ x: f.x + f.w + out, y: at + 0.5 }),
};

/** The ground `out` squares outside a building's front door (or the middle of its front, without one). */
function beforeDoor(site: Site, out: number): Point {
    const { footprint: f, front } = site;
    // Before the middle of a door wider than a square (double doors).
    return front ? OUTSIDE[front.slot.side](f, front.slot.at + ((front.slot.width ?? 1) - 1) / 2, out) : OUTSIDE.bottom(f, f.x + f.w / 2 - 0.5, out);
}

/** The ground a step outside a building's front door, where a path to it arrives. */
const frontStep = (site: Site): Point => beforeDoor(site, BUILDING_MARGIN);

/**
 * A path's line, run on from the step before each building door it reaches
 * to the doorway itself, square to the wall, so no strip of ground is left
 * between the path and the door.
 */
function toDoors(line: readonly Point[], path: PathIntent, sites: readonly Site[]): Point[] {
    const doorway = (anchor: Anchor): Point[] => {
        const site = typeof anchor !== 'string' && 'building' in anchor ? sites.find((s) => s.key === anchor.building) : undefined;
        return site ? [beforeDoor(site, 0)] : [];
    };
    return [...doorway(path.from), ...line, ...doorway(path.to)];
}

/** Samples to each span of a path's curve through the points it is asked to pass. */
const VIA_SAMPLES = 6;

/** A meandering centerline from `a` to `b`: bends of about `BEND_LENGTH` squares, each swung aside by up to `meander`. */
function meanderLine(a: Point, b: Point, meander: number, random: Random): Point[] {
    const span = Math.hypot(b.x - a.x, b.y - a.y);
    const bends = Math.max(2, Math.round(span / BEND_LENGTH));
    const nx = -(b.y - a.y) / (span || 1);
    const ny = (b.x - a.x) / (span || 1);
    const points: Point[] = [a];
    for (let i = 1; i < bends; i++) {
        const t = i / bends;
        const swing = meander * (random() * 2 - 1) * (span / bends) * BEND_SWING;
        points.push({ x: a.x + (b.x - a.x) * t + nx * swing, y: a.y + (b.y - a.y) * t + ny * swing });
    }
    points.push(b);
    return points;
}

/** Whether `path` starts or ends at the front door of `site`. */
const reaches = (path: PathIntent, site: Site): boolean =>
    [path.from, path.to].some((anchor) => typeof anchor !== 'string' && 'building' in anchor && anchor.building === site.key);

/**
 * The ground a path of `halfWidth` keeps off round a building: clear of its
 * walls by the path's margin. A path to the building's own door keeps off
 * only half the building's margin, so the step before the door, where it
 * ends, stays outside.
 */
function aroundSite(site: Site, path: PathIntent, halfWidth: number, ends: readonly Point[]): Rect {
    const kept = grown(siteBounds(site), reaches(path, site) ? BUILDING_MARGIN / 2 : halfWidth + SETBACK[path.kind]);
    // A path that starts or ends within another building's setback (a barn's door three squares from the cottage) cannot
    // go round it at that distance, and a detour finding no way out let the road run straight through the cottage
    // (judge ROAD ON WALL, pumpkin farm, 2026-11-14): round such a building it keeps only its own width off the walls.
    const inside = (p: Point): boolean => p.x > kept.x && p.x < kept.x + kept.w && p.y > kept.y && p.y < kept.y + kept.h;
    return !reaches(path, site) && ends.some(inside) ? grown(siteBounds(site), halfWidth + PATH_CLEAR) : kept;
}

/** Squares a path keeps off a building's walls past its own half width where it cannot keep its setback. */
const PATH_CLEAR = 0.25;

/** What a building covers outside: its footprint and its annexes. */
const siteRects = (site: Site): readonly Rect[] => [site.footprint, ...site.annexes];

/** The box round everything a building covers. */
function siteBounds(site: Site): Rect {
    const rects = siteRects(site);
    const x = Math.min(...rects.map((r) => r.x));
    const y = Math.min(...rects.map((r) => r.y));
    return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export interface LaidPath {
    readonly kind: PathIntent['kind'];
    readonly points: readonly Point[];
    readonly halfWidth: number;
    /** A road's crossing: bridge art carrying these tags, or a ford; undefined, any road bridge. */
    readonly bridge?: readonly string[] | false;
    /** Whether its start and its end reach a building's door, by the step before it. */
    readonly doors?: readonly [boolean, boolean];
}

/** Everything that decides whether something may stand at a point. */
interface Keepout {
    readonly map: Rect;
    readonly sites: readonly Site[];
    readonly paths: readonly LaidPath[];
    readonly clearings: readonly (readonly number[])[];
    /**
     * Hard paving (a crop field's plot, a yard, a street): nothing scattered lies on it, rock and flora included
     * (2026-11-05 render: the windmill's meadow strewed weeds and stones across its wheat).
     */
    readonly hard: readonly (readonly number[])[];
    /** Open water (lakes): nothing stands in it, and a canopy reaches only a little over it. */
    readonly waters: readonly (readonly Point[])[];
    /** Pieces the intent stood outside (a well), kept clear by everything scattered after them. */
    readonly props: readonly Standing[];
    /**
     * Ground kept for a camp (a zone keyed `camp…`): no zone strews anything on it, rocks and debris included, while the
     * camp's own named pieces stand there (2026-11-13 render, sci-fi desert: the desert's boulders and scree lay among
     * the tents, a clearing keeping out only trees, bushes and logs).
     */
    readonly camps: readonly (readonly number[])[];
}

/** Whether nothing of `role` may stand at `p`; `reach` is how far (squares) what stands there spreads round it. */
/**
 * Whether nothing of `role` may stand at `p`. `reach` is how far (squares)
 * what stands there spreads round it, kept off buildings; `onPaths` is how
 * far of it must also stay off roads and water (a bunker may not stand on
 * one); a canopy leans only a little over either.
 */
function blocked(p: Point, role: StampRole, keepout: Keepout, reach = 0, onPaths = 0, overhang = WATER_OVERHANG): boolean {
    const { map } = keepout;
    if (p.x < map.x || p.y < map.y || p.x > map.x + map.w || p.y > map.y + map.h) {
        return true;
    }
    // A tree's canopy must not spread over a building, which the map shows open to the sky, however far off its trunk.
    const m = BUILDING_MARGIN + reach;
    const near = (f: Rect): boolean => p.x > f.x - m && p.x < f.x + f.w + m && p.y > f.y - m && p.y < f.y + f.h + m;
    if (keepout.sites.some((site) => [...siteRects(site), ...site.clear].some(near))) {
        return true;
    }
    // A canopy reaches over a road or a river only as far as over a lake: the way is seen running through, never roofed over.
    const off = (): number => Math.max(onPaths, reach * overhang);
    if (keepout.paths.some((path) => distanceToPolyline(p, path.points) < path.halfWidth + PATH_MARGIN + off())) {
        return true;
    }
    const wet = (outline: readonly Point[]): boolean =>
        pointInPolygon(p, flat(outline)) || distanceToPolyline(p, [...outline, ...outline.slice(0, 1)]) < reach * overhang;
    if (keepout.waters.some(wet) || keepout.props.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + reach)) {
        return true;
    }
    if (keepout.hard.some((outline) => pointInPolygon(p, outline))) {
        return true;
    }
    return CLEARED.includes(role) && keepout.clearings.some((outline) => pointInPolygon(p, outline));
}

/**
 * Squares out from its point a piece kept clear looks for a free spot, and the step between the rings it tries. Nine
 * since a bridge's ground is kept (2026-11-13: at six, knoll boulders by a warp hills' crossing found no room), fourteen
 * since its ways and clearances covered two thirds of that small map (a knoll scree found no room within nine). The
 * judge-map checker mirrors it.
 */
const CLEAR_SEARCH = 14;
const CLEAR_STEP = 0.5;

/**
 * The free spot nearest `at` for a piece of `reach` (half its longest side) and `role`: `at` itself where nothing blocks
 * it, else the first clear point on rings round it a step apart, out to CLEAR_SEARCH; null where none is.
 */
function clearSpot(at: Point, reach: number, role: StampRole, keepout: Keepout): Point | null {
    for (let r = 0; r <= CLEAR_SEARCH; r += CLEAR_STEP) {
        const steps = r === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * r) / CLEAR_STEP));
        for (let i = 0; i < steps; i++) {
            const turn = (2 * Math.PI * i) / steps;
            const p = { x: Math.round((at.x + r * Math.cos(turn)) * 100) / 100, y: Math.round((at.y + r * Math.sin(turn)) * 100) / 100 };
            // Only a tree's crown may reach over a river or a lake; anything else kept clear stands wholly off the water
            // (2026-11-10: encounter feature boulders stood a quarter in a river, bushes in a hill lake's edge).
            // Moved, a piece stays wholly on the map (2026-11-10: a scree fan moved off a road hung over the map's edge).
            const { map } = keepout;
            const onMap = p.x - reach >= map.x && p.y - reach >= map.y && p.x + reach <= map.x + map.w && p.y + reach <= map.y + map.h;
            if ((r === 0 || onMap) && !blocked(p, role, keepout, reach, 0, role === 'tree' ? WATER_OVERHANG : 1)) {
                return p;
            }
        }
    }
    return null;
}

/** How far `p` lies inside `outline` (0 at or outside its edge). */
function depthInside(p: Point, outline: readonly Point[]): number {
    return distanceToPolyline(p, [...outline, ...outline.slice(0, 1)]);
}

const flat = (points: readonly Point[]): number[] => points.flatMap((p) => [p.x, p.y]);

/** Stamps for one zone's dressing, scattered over its outline. */
/** A solid piece already standing: its centre and the radius of its footprint, in squares. */
interface Standing {
    readonly x: number;
    readonly y: number;
    readonly r: number;
    /** A tree's crown: other crowns may run into it (a wood is crowns touching), nothing else may lie on it. */
    readonly canopy?: true;
}

/**
 * Litter of the open ground: drawn over whatever is under it, so it never lies on a tree's crown or on other litter
 * (operator 2026-11-04 of an encounter map: "Rocks on top of trees ... Shit overlapping, what is this mess?"). Flora
 * keeps off crowns but grows in patches, so it does not hold its ground against more flora.
 */
const LITTER_ROLES: readonly StampRole[] = ['rock', 'log', 'shrub', 'debris', 'flora'];

/** How far a crown reaches for what lies near it, as a share of its footprint's radius: its leaves' edge, not its box's. */
const CROWN_REACH = 0.8;

/**
 * The weight of a tree turned in its colour (tagged `autumn`) against a green one's 1, when a wood picks its trees: a
 * touch of colour, never most of the wood (2026-11-05 judge census: 191 of the barrow road's 299 trees were red,
 * orange and yellow crowns, one stamp of each colour against two green; the town, built tree by tree, keeps them a
 * tenth after its north-west read as all red, 2026-11-03). At 0.15 the barrow road still drew 49 of 299 (preview
 * 2026-11-05): a coloured crown stands out over the green canopy, so each one shows; the reference maps' woods hold
 * the odd one, about one tree in twenty.
 */
const ACCENT_TREE_WEIGHT = 0.05;

/** The words that make a tree an accent of colour in a wood. */
const ACCENT_TREE_TAGS: readonly string[] = ['autumn'];

/**
 * The weight of bones among strewn debris (a beast's skull, bleached remains) against rubble's 1: an accent in a ruin,
 * never a third of its litter (2026-11-14 census of the megacity outpost preset: 32 Bone Cairns among 108 pieces of
 * rubble, once the bones' picture became generic again).
 */
const ACCENT_DEBRIS_WEIGHT = 0.15;

/** The words that make strewn debris an accent: remains. */
const ACCENT_DEBRIS_TAGS: readonly string[] = ['bone', 'bones', 'remains', 'skull'];

/** Each role's accents among its strewn pieces, and their weight against the rest's 1. */
const ACCENTS: Partial<Record<StampRole, { readonly tags: readonly string[]; readonly weight: number }>> = {
    tree: { tags: ACCENT_TREE_TAGS, weight: ACCENT_TREE_WEIGHT },
    debris: { tags: ACCENT_DEBRIS_TAGS, weight: ACCENT_DEBRIS_WEIGHT },
};

/** A wood's tree, green ones before those turned in their colour; rubble before bones; any other piece, its choices alike. */
export function pickDressing(random: Random, role: StampRole, choices: readonly RoleStamp[]): RoleStamp | undefined {
    const accent = ACCENTS[role];
    if (!accent) {
        return pick(random, choices);
    }
    const weight = (stamp: RoleStamp): number => (stamp.tags.some((t) => accent.tags.includes(t)) ? accent.weight : 1);
    const total = choices.reduce((sum, stamp) => sum + weight(stamp), 0);
    let left = random() * total;
    for (const stamp of choices) {
        left -= weight(stamp);
        if (left < 0) {
            return stamp;
        }
    }
    return choices.at(-1);
}

/** The radius of a piece's footprint however it is turned. */
const footprintRadius = (stamp: RoleStamp): number => Math.hypot(stamp.width, stamp.height) / 2;

/** Squares across the smallest piece a zone's dressing is spaced for. */
const MIN_DRESSING_SIZE = 1;

/**
 * The ground a piece standing outside keeps clear, `w` by `h` squares at `at` turned `turn` degrees: a chain of circles
 * along its length, each over a stretch no longer than it is wide, never one circle its whole length across (2026-11-05:
 * two 32-square runs of cliff face kept 16-square circles clear and left an encounter's marsh bare). A piece about as
 * long as it is wide keeps the one circle round its footprint.
 */
export function footprintClear(at: Point, w: number, h: number, turn: number): Standing[] {
    const long = Math.max(w, h);
    const short = Math.min(w, h);
    const count = Math.max(1, Math.ceil(long / Math.max(short, MIN_DRESSING_SIZE)));
    const stretch = long / count;
    const r = Math.hypot(short, stretch) / 2;
    const a = (turn * Math.PI) / 180;
    // Along its length: the image's x axis turned, or its y axis where it is drawn taller than wide.
    const along = w >= h ? { x: Math.cos(a), y: Math.sin(a) } : { x: -Math.sin(a), y: Math.cos(a) };
    return Array.from({ length: count }, (_, i) => {
        const t = -long / 2 + stretch * (i + 0.5);
        return { x: at.x + along.x * t, y: at.y + along.y * t, r };
    });
}

function dress(
    zone: ZoneIntent,
    outline: readonly Point[],
    dressing: Dressing,
    keepout: Keepout,
    choices: readonly RoleStamp[],
    standing: Standing[],
    random: Random,
): FeatureInput[] {
    if (choices.length === 0) {
        return [];
    }
    const polygon = flat(outline);
    const clump = noiseField(random, CLUMP_SCALE);
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    const bounds: Rect = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    const size = typicalSize(choices);
    // Spaced as for a piece at least a square across: small art (a tuft of sedge) never packs a zone by the hundred.
    const spacing = dressing.spread * Math.max(size, MIN_DRESSING_SIZE) * DENSITY_SPACING[zone.density];
    const inZone = (p: Point): boolean =>
        pointInPolygon(p, polygon) && !blocked(p, dressing.role, keepout, size / 2) && !keepout.camps.some((camp) => pointInPolygon(p, camp));
    const accept = (p: Point): boolean =>
        inZone(p) &&
        // Clumped: where the noise is low, fewer stand; in groves, none.
        clump(p.x, p.y) >= dressing.clumping * (dressing.groves ? 1 : random()) &&
        // Thinning towards the zone's edge.
        Math.min(1, depthInside(p, outline) / EDGE_FADE) >= random() * QUARTER * 2;
    const solid = SOLID_ROLES.includes(dressing.role);
    const stand = (p: Point): FeatureInput[] => {
        const stamp = pickDressing(random, dressing.role, choices);
        if (!stamp) {
            return [];
        }
        if (solid) {
            // A solid piece, however big, keeps its whole footprint off paths, buildings and every other solid piece.
            const r = footprintRadius(stamp);
            if (blocked(p, dressing.role, keepout, r, r) || standing.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + r)) {
                return [];
            }
            standing.push({ x: p.x, y: p.y, r });
        } else if (dressing.role === 'tree') {
            // A crown may run into other crowns, never over rocks, logs or works laid before it.
            const r = footprintRadius(stamp) * CROWN_REACH;
            if (standing.some((s) => s.canopy !== true && Math.hypot(s.x - p.x, s.y - p.y) < s.r + r)) {
                return [];
            }
            standing.push({ x: p.x, y: p.y, r, canopy: true });
        } else if (LITTER_ROLES.includes(dressing.role)) {
            const r = footprintRadius(stamp);
            // Its whole footprint off the ways and the water, not just its middle: the zone tested the middle at the
            // typical piece's size, and a ruin's flagstone floor ran its corner onto a river (2026-11-05 render).
            if (blocked(p, dressing.role, keepout, r, r) || standing.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + r)) {
                return [];
            }
            if (dressing.role !== 'flora') {
                standing.push({ x: p.x, y: p.y, r });
            }
        } else if (dressing.role === 'crater') {
            // A crater may cut a road, but no work stands in it and no two run together (2026-11-04: a silo and a
            // luggage pile drawn inside craters, two craters overlapping): it keeps clear of every standing piece, and
            // the works laid after it keep clear of it.
            const r = footprintRadius(stamp);
            if (standing.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + r)) {
                return [];
            }
            standing.push({ x: p.x, y: p.y, r });
        }
        // Drawn side-on, it stands as drawn; seen from above, any way round.
        return [{ type: 'stamp' as const, ...drawnAs(stamp), x: p.x, y: p.y, rotation: stamp.upright ? 0 : Math.floor(random() * FULL_TURN) }];
    };
    // A patch grows round each spot: its pieces close about it, each still only where the zone allows.
    const patched = (spots: readonly Point[]): Point[] => {
        const { patch } = dressing;
        if (!patch) {
            return [...spots];
        }
        return spots.flatMap((spot) => {
            const count = patch[0] + Math.floor(random() * (patch[1] - patch[0] + 1));
            // A piece that keeps others off its footprint (a shrub, a rock) has its patch-mates at least that footprint away,
            // or every one is refused and the patch is a lone piece (2026-11-05: a marsh's shrubs, patched, stood alone).
            const apart = dressing.role === 'flora' ? 0 : Math.SQRT2 * size;
            return Array.from({ length: count }, (_, i) => {
                // The first at the spot itself, the rest round it at a random bearing and reach.
                const reach = i === 0 ? 0 : apart + Math.sqrt(random()) * PATCH_REACH * size;
                const bearing = random() * 2 * Math.PI;
                return { x: spot.x + reach * Math.cos(bearing), y: spot.y + reach * Math.sin(bearing) };
            }).filter(inZone);
        });
    };
    const placed = patched(poissonDisc(bounds, spacing, accept, random)).flatMap(stand);
    // Clumping and thinning can leave a zone without any of its pieces (a camp with no tents): then it is dressed again evenly.
    return placed.length > 0 ? placed : patched(poissonDisc(bounds, spacing, inZone, random)).flatMap(stand);
}

/** Squares a perimeter piece stands inside the zone's edge, beyond half its own depth. */
const PERIMETER_INSET = 0.3;

/** The mean of a polygon's points: what a perimeter faces away from. */
function centreOf(outline: readonly Point[]): Point {
    return { x: outline.reduce((s, p) => s + p.x, 0) / outline.length, y: outline.reduce((s, p) => s + p.y, 0) / outline.length };
}

/**
 * The rotation (degrees clockwise) that turns a piece's front, the side
 * away from its back (image bottom once its turn brings its back up), to
 * face along `out`.
 */
function facing(out: Point, turn: number): number {
    const degrees = (Math.atan2(-out.x, out.y) * (FULL_TURN / 2)) / Math.PI;
    return (((Math.round(degrees) + turn) % FULL_TURN) + FULL_TURN) % FULL_TURN;
}

/**
 * Defences stood along the zone's edge, just inside it, every so many
 * squares, each front facing out from the zone's middle and its length along
 * the edge. Where a road, a building or another solid piece is in the way the
 * line breaks: a gate.
 */
function perimeter(
    outline: readonly Point[],
    dressing: Dressing,
    keepout: Keepout,
    choices: readonly RoleStamp[],
    standing: Standing[],
    random: Random,
): FeatureInput[] {
    const centre = centreOf(outline);
    const ring = [...outline, ...outline.slice(0, 1)];
    const out: FeatureInput[] = [];
    // What stood before this line keeps its pieces off by their whole reach; its own pieces only abut, end to end.
    const others = [...standing];
    const own: Standing[] = [];
    let carry = 0;
    let stamp = pick(random, choices);
    ring.reduce((a, b) => {
        const span = Math.hypot(b.x - a.x, b.y - a.y);
        let t = carry;
        for (; stamp && t < span; ) {
            const edge = { x: a.x + ((b.x - a.x) * t) / span, y: a.y + ((b.y - a.y) * t) / span };
            const toCentre = { x: centre.x - edge.x, y: centre.y - edge.y };
            const distance = Math.hypot(toCentre.x, toCentre.y) || 1;
            const inset = stamp.height / 2 + PERIMETER_INSET;
            const half = Math.max(stamp.width, stamp.height) / 2;
            // Stepped along the edge, spaced along the line drawn inside it, which runs shorter round a curve.
            const step = (dressing.spread * half * 2 * distance) / Math.max(distance - inset, half);
            const p = { x: edge.x + (toCentre.x / distance) * inset, y: edge.y + (toCentre.y / distance) * inset };
            const r = footprintRadius(stamp);
            const clear =
                !blocked(p, dressing.role, keepout, r, r) &&
                !others.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + r) &&
                !own.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + half);
            if (clear) {
                own.push({ x: p.x, y: p.y, r: half });
                standing.push({ x: p.x, y: p.y, r: half });
                out.push({ type: 'stamp', ...drawnAs(stamp), x: p.x, y: p.y, rotation: facing({ x: -toCentre.x, y: -toCentre.y }, stamp.turn) });
                stamp = pick(random, choices);
            }
            t += step;
        }
        // Carried on round the ring: an outline's sides are shorter than a step, so a step left over on one runs into the
        // next (2026-11-10 render, encounter feudal desert: carried only from a side a piece stood on, it never ran on past
        // the first short side, and a round camp stood one cannon and no palisade).
        carry = t - span;
        return b;
    });
    return out;
}

/** Rocks strewn along each river's banks. */
function banks(paths: readonly LaidPath[], keepout: Keepout, stamps: RoleIndex, random: Random, groundAt: GroundAt): FeatureInput[] {
    const rocksFor = rocksAt(stamps, groundAt);
    if (inHabitat(stamps, 'rock', BANK_HABITATS).length === 0) {
        return [];
    }
    return paths
        .filter((p) => p.kind === 'river')
        .flatMap((river) => {
            const out: FeatureInput[] = [];
            // Each stretch between control points, a rock every few squares on one bank or the other.
            river.points.reduce((a, b) => {
                const span = Math.hypot(b.x - a.x, b.y - a.y) || 1;
                const ux = (b.x - a.x) / span;
                const uy = (b.y - a.y) / span;
                // Uneven steps and a wandering distance from the water: strewn along the bank, never a row.
                for (let t = random() * BANK.step; t < span; t += BANK.step * (QUARTER * 2 + random())) {
                    // Out from the water's edge by the rock's own reach, so it lies on the bank, never in the river
                    // (2026-11-13 judge, sci-fi wasteland: a bank boulder set out by the water's half-width alone stood 15% in it).
                    const offset = BANK.offset * (QUARTER * 2 + random() * 2);
                    const side = random() < QUARTER * 2 ? 1 : -1;
                    // The bank's own ground there decides its rocks: a fen's bank takes a fen's stones.
                    const near = { x: a.x + ux * t - uy * (river.halfWidth + offset) * side, y: a.y + uy * t + ux * (river.halfWidth + offset) * side };
                    const stamp = pick(random, rocksFor(near));
                    const aside = (river.halfWidth + (stamp ? Math.max(stamp.width, stamp.height) / 2 : 0) + offset) * side;
                    const p = { x: a.x + ux * t - uy * aside, y: a.y + uy * t + ux * aside };
                    const clearOfBuildings = !blocked(p, 'rock', { ...keepout, paths: [] });
                    if (stamp && clearOfBuildings && random() < BANK.chance) {
                        out.push({ type: 'stamp', ...drawnAs(stamp), x: p.x, y: p.y, rotation: Math.floor(random() * FULL_TURN) });
                    }
                }
                return b;
            });
            return out;
        });
}

/**
 * A lake's water in its own shade and tint (a black moat), as the river out of it takes the same, so the two meet
 * unseen; nothing for any other zone, or a lake that names neither.
 */
function lakeShading(zone: ZoneIntent): { shade?: string; tint?: number } {
    if (zone.kind !== 'lake') {
        return {};
    }
    return { ...(zone.shade === undefined ? {} : { shade: zone.shade }), ...(zone.tint === undefined ? {} : { tint: zone.tint }) };
}

/** A lake's shore: reeds and rocks every few squares just outside its edge. */
const SHORE = { step: 1.6, chance: 0.55, offset: 0.4, reeds: 0.6 } as const;

/** Reeds and rocks round a lake's `outline`, on dry land clear of paths and buildings. */
function shore(outline: readonly Point[], keepout: Keepout, stamps: RoleIndex, random: Random, groundAt: GroundAt): FeatureInput[] {
    const reeds = inHabitat(stamps, 'flora', ['marsh']);
    const rocksFor = rocksAt(stamps, groundAt);
    const centre = centreOf(outline);
    const out: FeatureInput[] = [];
    [...outline, ...outline.slice(0, 1)].reduce((a, b) => {
        const span = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        for (let t = 0; t < span; t += SHORE.step) {
            const edge = { x: a.x + ((b.x - a.x) * t) / span, y: a.y + ((b.y - a.y) * t) / span };
            const away = Math.hypot(edge.x - centre.x, edge.y - centre.y) || 1;
            const p = { x: edge.x + ((edge.x - centre.x) / away) * SHORE.offset, y: edge.y + ((edge.y - centre.y) / away) * SHORE.offset };
            const role = random() < SHORE.reeds ? 'flora' : 'rock';
            const stamp = pick(random, role === 'flora' ? reeds : rocksFor(p));
            if (stamp && random() < SHORE.chance && !blocked(p, role, keepout)) {
                out.push({ type: 'stamp', ...drawnAs(stamp), x: p.x, y: p.y, rotation: stamp.upright ? 0 : Math.floor(random() * FULL_TURN) });
            }
        }
        return b;
    });
    return out;
}

/** Squares off a road's edge a waymark stands. */
const WAYMARK_GAP = 0.5;

/**
 * A waymark (a milestone, a wayside post) at each turn-off: where a road
 * leading to a building starts on another road, stood at the corner between
 * them, off both.
 */
function waymarks(paths: readonly LaidPath[], leads: readonly boolean[], stamps: RoleIndex, keepout: Keepout, random: Random): FeatureInput[] {
    const marks = stamps.get('waymark') ?? [];
    return paths.flatMap((spur, i) => {
        const [start, next] = spur.points;
        const stamp = pick(random, marks);
        if (leads[i] !== true || !start || !next || !stamp || spur.kind !== 'road') {
            return [];
        }
        const main = paths.find((p, j) => j !== i && p.kind === 'road' && distanceToPolyline(start, p.points) <= p.halfWidth + WAYMARK_GAP);
        if (!main) {
            return [];
        }
        const span = Math.hypot(next.x - start.x, next.y - start.y) || 1;
        const along = { x: (next.x - start.x) / span, y: (next.y - start.y) / span };
        // Out along the spur past the main road's edge, then aside off the spur's own.
        const out = main.halfWidth + WAYMARK_GAP;
        const aside = spur.halfWidth + WAYMARK_GAP;
        const spots = [1, -1].map((side) => ({ x: start.x + along.x * out - along.y * aside * side, y: start.y + along.y * out + along.x * aside * side }));
        const spot = spots.find((p) => !keepout.paths.some((path) => distanceToPolyline(p, path.points) < path.halfWidth + WAYMARK_GAP / 2));
        return spot ? [{ type: 'stamp' as const, ...drawnAs(stamp), x: spot.x, y: spot.y, rotation: squareTurn(stamp, random) }] : [];
    });
}

/** Squares within which two crossings are the same one. */
const SAME_CROSSING = 0.5;

/** Where two polylines cross, with the first one's direction there (a unit vector). */
function crossings(first: readonly Point[], second: readonly Point[]): { at: Point; along: Point }[] {
    const found: { at: Point; along: Point }[] = [];
    for (let i = 1; i < first.length; i++) {
        const a = first[i - 1];
        const b = first[i];
        for (let j = 1; a && b && j < second.length; j++) {
            const c = second[j - 1];
            const d = second[j];
            const hit = c && d ? segmentsCross(a, b, c, d) : null;
            // A crossing on a bend point touches the segments either side of it: it is one crossing.
            if (hit && !found.some((f) => Math.hypot(f.at.x - hit.x, f.at.y - hit.y) < SAME_CROSSING)) {
                const span = Math.hypot(b.x - a.x, b.y - a.y) || 1;
                found.push({ at: hit, along: { x: (b.x - a.x) / span, y: (b.y - a.y) / span } });
            }
        }
    }
    return found;
}

/** Where segment `a`–`b` crosses `c`–`d`, or null. */
function segmentsCross(a: Point, b: Point, c: Point, d: Point): Point | null {
    const r = { x: b.x - a.x, y: b.y - a.y };
    const s = { x: d.x - c.x, y: d.y - c.y };
    const denominator = r.x * s.y - r.y * s.x;
    if (denominator === 0) {
        return null;
    }
    const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / denominator;
    const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / denominator;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + r.x * t, y: a.y + r.y * t } : null;
}

/** Degrees off square an upright bridge (isometric, never turned) may lie from the road and still carry it. */
const UPRIGHT_BRIDGE_SLACK = 20;

/** The rotation that lays `stamp` along a road running `along`, or null when it would need a turn it cannot take. */
function bridgeRotation(stamp: RoleStamp, along: Point): number | null {
    const road = (Math.atan2(along.y, along.x) * (FULL_TURN / 2)) / Math.PI;
    // Its long side carries the road.
    const lengthwise = stamp.width >= stamp.height ? 0 : QUARTER_TURN;
    const rotation = ((Math.round(road + lengthwise + stamp.turn) % FULL_TURN) + FULL_TURN) % FULL_TURN;
    if (!stamp.upright) {
        return rotation;
    }
    const off = rotation % (FULL_TURN / 2);
    return Math.min(off, FULL_TURN / 2 - off) <= UPRIGHT_BRIDGE_SLACK ? 0 : null;
}

/** Tags of a bridge built to carry a road (a timber or stone road bridge), before a footbridge or a rope span. */
const ROAD_BRIDGE_TAGS: readonly string[] = ['road'];

/** How far past each bank a ford's stones run, in squares, and the step between them. */
const FORD_OVERRUN = 0.3;
const FORD_STONE_STEP = 0.8;
/** How far to either side of the road's line a ford's stones step, as a share of the road's half width. */
const FORD_STAGGER = 0.35;
/** A ford's stones are its smallest rocks: how many of the smallest it cycles through. */
const FORD_STONE_KINDS = 3;

/**
 * A ford's way across: stepping stones along the road's line, bank to bank, staggered either side of it (operator
 * 2026-11-13 of the gravel bar that replaced a road cut by the river: a pale smear across the water). Laid without the
 * random stream, so the map's layout holds: the smallest rocks, cycled, each turned its own way.
 */
function fordAt(at: Point, along: Point, roadHalf: number, riverHalf: number, rocks: readonly RoleStamp[]): FeatureInput[] {
    const small = [...rocks].sort((a, b) => a.width * a.height - b.width * b.height).slice(0, FORD_STONE_KINDS);
    if (small.length === 0) {
        return [];
    }
    const across = { x: -along.y, y: along.x };
    const span = riverHalf + FORD_OVERRUN;
    const count = Math.max(2, Math.round((2 * span) / FORD_STONE_STEP));
    return Array.from({ length: count + 1 }, (_, i) => i).flatMap((i) => {
        const stone = small[i % small.length];
        if (!stone) {
            return [];
        }
        const t = -span + (2 * span * i) / count;
        const side = (i % 2 === 0 ? -1 : 1) * roadHalf * FORD_STAGGER;
        return [
            {
                type: 'stamp' as const,
                ...drawnAs(stone),
                x: at.x + along.x * t + across.x * side,
                y: at.y + along.y * t + across.y * side,
                rotation: (i * FORD_STONE_TURN) % FULL_TURN,
            },
        ];
    });
}

/** Degrees each of a ford's stones turns from the last, so no two lie alike. */
const FORD_STONE_TURN = 73;

/** The sound bridges for a road, else any sound bridge. */
function roadBridges(stamps: RoleIndex): readonly RoleStamp[] {
    const sound = soundFirst(stamps.get('bridge') ?? []);
    const forRoads = sound.filter((art) => art.tags.some((tag) => ROAD_BRIDGE_TAGS.includes(tag)));
    return forRoads.length > 0 ? forRoads : sound;
}

/**
 * The art of the map's own setting where any is loaded, else all: a generic-tagged feudal timber bridge stood over a
 * grimdark wasteland's river beside the Imperium's own ferrocrete span (2026-11-13).
 */
function ownSetting(kinds: readonly RoleStamp[], settings: readonly string[]): readonly RoleStamp[] {
    const own = kinds.filter((art) => art.tags.some((tag) => tag !== GENERIC_SETTING && settings.includes(tag)));
    return own.length > 0 ? own : kinds;
}

const GENERIC_SETTING = 'setting-generic';

/** Squares a road runs straight on past each end of its bridge before it bends again, and over which it eases back. */
const BRIDGE_APPROACH = 1.5;
const BRIDGE_EASE = 4;

/**
 * Each bridged road run dead straight through its crossing, along the bridge and a little past each end (operator
 * 2026-11-13: "Road isn't square with the end of the bridge"; the bridge lay along the road only at the crossing, and
 * the road's curve left each end at an angle). A chart lays no bridges of its own; a ford keeps its road as it runs.
 */
function squaredAtBridges(paths: readonly LaidPath[], stamps: RoleIndex, charted: boolean): LaidPath[] {
    const reach = charted ? 0 : Math.max(0, ...spanning(roadBridges(stamps)).map((art) => Math.max(art.width, art.height) / 2));
    if (reach === 0) {
        return [...paths];
    }
    const rivers = paths.filter((p) => p.kind === 'river');
    return paths.map((path) => {
        if (path.kind !== 'road' || path.bridge === false) {
            return path;
        }
        const points = rivers.reduce<readonly Point[]>(
            (line, river) =>
                crossings(line, river.points).reduce(
                    (each, { at, along }) => straightThrough(each, at, along, reach + BRIDGE_APPROACH, path.doors ?? [false, false]),
                    line,
                ),
            path.points,
        );
        return { ...path, points };
    });
}

/** `line` with its points within `run` of `at` replaced by a straight run along `along` through it, `run` each way. */
function straightThrough(line: readonly Point[], at: Point, along: Point, run: number, doors: readonly [boolean, boolean]): readonly Point[] {
    // Its bends dropped further out than the straight run, so the road eases onto it: a bend kept just past the run
    // jogged the road sideways into the bridge's end (2026-11-13 render goal46, grimdark forest and wasteland).
    // Never a road's own ends: they are where it leaves the map or reaches a door (2026-11-13: a crossing near the top edge
    // of the roadside tavern's map dropped the road's start, and the road stopped short of the edge).
    // Nor the step before a door a road reaches, where it turns square to the wall: dropped, the road eased from the bridge
    // straight into the doorway askew, its edge running along the wall past the door (render goal101, woodland inn).
    const [lo, hi] = [doors[0] ? 1 : 0, line.length - 1 - (doors[1] ? 1 : 0)];
    const near = (q: Point, i: number): boolean => i > lo && i < hi && Math.hypot(q.x - at.x, q.y - at.y) <= run + BRIDGE_EASE;
    const first = line.findIndex(near);
    const last = line.length - 1 - [...line].reverse().findIndex((q, j) => near(q, line.length - 1 - j));
    // A crossing on a segment longer than the run has no point near it: the segment either side is cut at the crossing.
    const cut = first === -1 ? line.findIndex((q, i) => i > 0 && (q.x - at.x) * along.x + (q.y - at.y) * along.y > 0) : first;
    const before = line.slice(0, cut === -1 ? line.length : cut);
    const after = first === -1 ? line.slice(cut === -1 ? line.length : cut) : line.slice(last + 1);
    const step = (t: number): Point => ({ x: at.x + along.x * t, y: at.y + along.y * t });
    // A point in line a square past each end, so the curve drawn through the road's points (a spline, whose direction at
    // a point is set by its neighbours) leaves the straight run along it, not already turning towards the next bend.
    // And one point between the run and the road's own next bend, halfway between the axis carried on and that bend, so
    // the road turns back to its course gently, never in an elbow at the run's end.
    const eased = (bend: Point | undefined, sign: number): Point[] => {
        if (!bend) {
            return [];
        }
        const out = step(sign * (run + 1));
        const onAxis = step(sign * (run + 1 + Math.hypot(bend.x - out.x, bend.y - out.y) / 2));
        const half = { x: (bend.x + out.x) / 2, y: (bend.y + out.y) / 2 };
        return [{ x: (onAxis.x + half.x) / 2, y: (onAxis.y + half.y) / 2 }];
    };
    return [
        ...before,
        ...eased(before[before.length - 1], -1),
        step(-run - 1),
        step(-run),
        step(-run / 2),
        at,
        step(run / 2),
        step(run),
        step(run + 1),
        ...eased(after[0], 1),
        ...after,
    ];
}

/** The key prefix of a zone kept for a camp (`Keepout.camps`). */
const CAMP_KEY = 'camp';

/** How much wider than the deck each circle of a bridge's kept ground is, to cover its corners. */
const BRIDGE_GROUND_WIDEN = 1.2;

/**
 * Ground kept for each bridge a road will take over a river, laid before anything else stands: the named pieces moved
 * off roads and water were set down on the far side of a bridge's end (2026-11-13, warp wasteland: a hell rift on the
 * ferrocrete bridge's ramp). Along the road, as long and as wide as the longest bridge that could be drawn there.
 */
function bridgeGround(paths: readonly LaidPath[], stamps: RoleIndex, charted: boolean): Standing[] {
    const long = charted ? [] : spanning(roadBridges(stamps));
    // The longest bridge's length and its widest deck: its footprint along the road, never a disc round the crossing,
    // which left the boulders of a knoll beside a warp hills' river no room at all (2026-11-13).
    const reach = Math.max(0, ...long.map((art) => Math.max(art.width, art.height) / 2));
    const deck = Math.max(0, ...long.map((art) => Math.min(art.width, art.height) / 2));
    if (reach === 0) {
        return [];
    }
    const rivers = paths.filter((p) => p.kind === 'river');
    // Circles a little wider than the deck, run out to the bridge's ends, so its corners are kept too (a rift sat on the
    // end of a ferrocrete span, just past circles stopping a deck short of its end).
    const r = deck * BRIDGE_GROUND_WIDEN;
    const run = reach - deck / 2;
    const steps = Math.ceil(run / deck);
    return paths
        .filter((p) => p.kind === 'road' && p.bridge !== false)
        .flatMap((road) => rivers.flatMap((river) => crossings(road.points, river.points)))
        .flatMap(({ at, along }) =>
            Array.from({ length: 2 * steps + 1 }, (_, i) => {
                const t = ((i - steps) / Math.max(steps, 1)) * run;
                return { x: at.x + along.x * t, y: at.y + along.y * t, r };
            }),
        );
}

/**
 * A perimeter's barricades: the map's own setting's art drawn as a line (twice as long as deep or more) where any is
 * loaded (2026-11-13 render, grimdark desert: a camp's line drew deep sandbag and picket blocks as a few scattered
 * L-shapes, and a generic feudal stake run beside them). Its guns, and every other role, are drawn from all their art.
 */
function lineArt(choices: readonly RoleStamp[], role: StampRole, settings: readonly string[]): readonly RoleStamp[] {
    return role === 'barricade' ? spanning(ownSetting(choices, settings)) : choices;
}

/** How many times longer than wide a bridge's art must be to span a river with a road's width of deck. */
const SPANNING = 2;

/**
 * The bridges long enough to span a river where any is loaded, else all (operator 2026-11-12, of the encounter maps'
 * squat stone and timber slabs, a deck half again as long as wide and twice the road's width: "That bridge is still all
 * fucked up").
 */
function spanning(kinds: readonly RoleStamp[]): readonly RoleStamp[] {
    const long = kinds.filter((art) => Math.max(art.width, art.height) >= SPANNING * Math.min(art.width, art.height));
    return long.length > 0 ? long : kinds;
}

/**
 * A bridge wherever a road crosses a river, laid along the road, sound, and
 * built for a road where any such is loaded; a problem when a road needs one
 * and no stamp is a bridge.
 */
/** Squares a bridge's deck keeps from a building's walls. */
const BRIDGE_CLEARANCE = 0.5;

/** Squares between the points along a bridge's deck tested against the buildings. */
const BRIDGE_STEP = 0.5;

/**
 * Whether `stamp`, laid along the road at `at`, keeps its deck off every building: a nine-square span picked for a
 * crossing three squares from an inn ran into the inn's wall (library refresh render goal94, 2026-11-14, woodland inn).
 */
function bridgeClear(stamp: RoleStamp, at: Point, along: Point, buildings: readonly Rect[]): boolean {
    const half = Math.max(stamp.width, stamp.height) / 2;
    const reach = Math.min(stamp.width, stamp.height) / 2 + BRIDGE_CLEARANCE;
    const norm = Math.hypot(along.x, along.y) || 1;
    for (let t = -half; t <= half; t += BRIDGE_STEP) {
        const p = { x: at.x + (along.x / norm) * t, y: at.y + (along.y / norm) * t };
        if (buildings.some((b) => p.x > b.x - reach && p.x < b.x + b.w + reach && p.y > b.y - reach && p.y < b.y + b.h + reach)) {
            return false;
        }
    }
    return true;
}

function bridges(
    paths: readonly LaidPath[],
    stamps: RoleIndex,
    random: Random,
    settings: readonly string[],
    buildings: readonly Rect[],
): { features: FeatureInput[]; problems: ComposeProblem[] } {
    const sound = soundFirst(stamps.get('bridge') ?? []);
    const choices = ownSetting(roadBridges(stamps), settings);
    const features: FeatureInput[] = [];
    const problems: ComposeProblem[] = [];
    for (const road of paths.filter((p) => p.kind === 'road')) {
        const wanted = road.bridge;
        // A ford: waded, no bridge, nothing reported; the way across drawn as shallows over a gravel bar.
        if (wanted === false) {
            for (const river of paths.filter((p) => p.kind === 'river')) {
                features.push(
                    ...crossings(road.points, river.points).flatMap(({ at, along }) =>
                        fordAt(at, along, road.halfWidth, river.halfWidth, inHabitat(stamps, 'rock', BANK_HABITATS)),
                    ),
                );
            }
            continue;
        }
        // Art of the kind asked (the first tag any loaded art carries), else any road bridge.
        const asked: readonly RoleStamp[] = (wanted ?? []).map((tag) => sound.filter((art) => art.tags.includes(tag))).find((a) => a.length > 0) ?? [];
        const kinds = spanning(asked.length > 0 ? asked : choices);
        for (const river of paths.filter((p) => p.kind === 'river')) {
            for (const { at, along } of crossings(road.points, river.points)) {
                const fits = kinds.flatMap((stamp) => {
                    const rotation = bridgeRotation(stamp, along);
                    return rotation === null ? [] : [{ stamp, rotation }];
                });
                // Spans that keep off the buildings, where any does; one draw either way, so nothing else moves.
                const clear = fits.filter(({ stamp }) => bridgeClear(stamp, at, along, buildings));
                const chosen = pick(random, clear.length > 0 ? clear : fits);
                if (chosen) {
                    features.push({ type: 'stamp', ...drawnAs(chosen.stamp), x: at.x, y: at.y, rotation: chosen.rotation });
                } else {
                    problems.push({ kind: 'no-stamp', role: 'bridge', wantedIn: 'road' });
                }
            }
        }
    }
    return { features, problems };
}

/** Squares between a yard piece's footprint and the building's margin. */
const PROP_GAP = 0.3;

/** Squares between the spots along a wall a yard piece is tried at. */
const PROP_STEP = 0.5;

/** Each map edge as the side of a footprint facing it. */
const EDGE_SIDE: Readonly<Record<Edge, Side>> = { north: 'top', east: 'right', south: 'bottom', west: 'left' };

/** Each side of a footprint as the map edge it faces. */
const SIDE_EDGE: Readonly<Record<Side, Edge>> = { top: 'north', right: 'east', bottom: 'south', left: 'west' };

const OPPOSITE_SIDE: Readonly<Record<Side, Side>> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** Where `stamp` could stand in the yard beside `site`: clear of its margin, off paths and other pieces, nearest the middle of a side first. */
function yardSpot(site: Site, side: Edge | undefined, stamp: RoleStamp, keepout: Keepout, standing: readonly Standing[]): Point | null {
    // Out past everything the building has outside too: a well stands beyond the porch, not on it.
    const f = siteBounds(site);
    const r = footprintRadius(stamp);
    const front = site.front?.slot.side;
    const all: readonly Side[] = ['bottom', 'right', 'top', 'left'];
    const sides = side ? [EDGE_SIDE[side]] : [...(front ? [front] : []), ...all.filter((s) => s !== front)];
    for (const each of sides) {
        const [lo, hi] = each === 'top' || each === 'bottom' ? [f.x, f.x + f.w - 1] : [f.y, f.y + f.h - 1];
        const middle = (lo + hi) / 2;
        const spots: number[] = [];
        for (let at = lo; at <= hi; at += PROP_STEP) {
            spots.push(at);
        }
        spots.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
        for (const at of spots) {
            const p = OUTSIDE[each](f, at, BUILDING_MARGIN + r + PROP_GAP);
            const { map } = keepout;
            const onMap = p.x - r >= map.x && p.y - r >= map.y && p.x + r <= map.x + map.w && p.y + r <= map.y + map.h;
            if (onMap && !blocked(p, 'well', keepout, r, r) && !standing.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + r)) {
                return p;
            }
        }
    }
    return null;
}

/** The intent's props: each stood at its point, or in the yard beside its building, kept clear by what is scattered after. */
function placeProps(
    props: readonly PropIntent[],
    sites: readonly Site[],
    stamps: RoleIndex,
    keepout: Keepout,
    placed: Standing[],
    random: Random,
): { features: FeatureInput[]; problems: ComposeProblem[] } {
    const features: FeatureInput[] = [];
    const problems: ComposeProblem[] = [];
    for (const prop of props) {
        const stamp = pick(random, soundFirst(stamps.get(prop.role) ?? []));
        const lacking = missing(prop.role, 'beside' in prop ? prop.beside.building : OUTSIDE_PLACE, stamp);
        if (lacking) {
            problems.push(lacking);
        }
        if (!stamp) {
            continue;
        }
        const site = 'beside' in prop ? sites.find((s) => s.key === prop.beside.building) : undefined;
        const p = 'at' in prop ? prop.at : site ? yardSpot(site, prop.beside.side, stamp, keepout, placed) : null;
        if (p) {
            placed.push({ x: p.x, y: p.y, r: footprintRadius(stamp) });
            features.push({ type: 'stamp', ...drawnAs(stamp), x: p.x, y: p.y, rotation: squareTurn(stamp, random) });
        }
    }
    return { features, problems };
}

/** Where a piece outside was wanted, as a problem names it when it stands clear of any building. */
const OUTSIDE_PLACE = 'outside';

/** How far (squares) a yard's trodden earth reaches round its building, and what it is drawn in. */
const YARD_EARTH = 1.5;
const YARD_GROUND = 'floor.packed-dirt';

/**
 * A trodden yard's edge round `rect`: a rounded rectangle (a superellipse of
 * `roundness`), wandering in and out by smooth noise as ground worn by use
 * does, `points` round.
 */
const YARD_EDGE = { points: 64, roundness: 5, wander: 0.18, scale: 2.5 } as const;

function yardEdge(rect: Rect, random: Random): Point[] {
    const noise = noiseField(random, EDGE_SCALE);
    const centre = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    const exponent = 2 / YARD_EDGE.roundness;
    return Array.from({ length: YARD_EDGE.points }, (_, i) => {
        const a = (i / YARD_EDGE.points) * 2 * Math.PI;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const reach = 1 + YARD_EDGE.wander * (noise(cos * YARD_EDGE.scale, sin * YARD_EDGE.scale) * 2 - 1);
        return {
            x: centre.x + Math.sign(cos) * Math.abs(cos) ** exponent * (rect.w / 2) * reach,
            y: centre.y + Math.sign(sin) * Math.abs(sin) ** exponent * (rect.h / 2) * reach,
        };
    });
}

/** Squares out past a yard's building and its stores that an enclosure stands, and fodder stands beside it. */
const PEN_OUT = 2;

/**
 * A yard's enclosure for animals (a pen, a corral) out on the first of
 * `sides` with room for it, clear of the building, its stores' strip and
 * everything else; its fodder stacked at its side.
 */
/** Where a pen could stand on the first of `sides` with ground for it, out beyond the stores along the wall; null if none. */
function penSpot(site: Site, sides: readonly Side[], pen: RoleStamp, keepout: Keepout, standing: readonly Standing[]): { side: Side; spot: Point } | null {
    // Stood as if the building reached this far, so the stores along the wall keep their ground.
    const widened = { ...site, front: null, footprint: grown(site.footprint, PEN_OUT) };
    for (const side of sides) {
        const spot = yardSpot(widened, SIDE_EDGE[side], pen, keepout, standing);
        if (spot) {
            return { side, spot };
        }
    }
    return null;
}

function penOf(site: Site, sides: readonly Side[], pen: RoleStamp, stamps: RoleIndex, keepout: Keepout, standing: Standing[], random: Random): FeatureInput[] {
    const found = penSpot(site, sides, pen, keepout, standing);
    if (!found) {
        return [];
    }
    const { spot } = found;
    const r = footprintRadius(pen);
    standing.push({ x: spot.x, y: spot.y, r });
    const out: FeatureInput[] = [{ type: 'stamp', ...drawnAs(pen), x: spot.x, y: spot.y, rotation: squareTurn(pen, random) }];
    const fodder = pick(random, stamps.get('fodder') ?? []);
    if (fodder) {
        const fr = footprintRadius(fodder);
        // Beside the pen, along whichever side is clear.
        const beside = [0, 1, 2, 3]
            .map((q) => ({ x: spot.x + Math.cos((q * Math.PI) / 2) * (r + fr), y: spot.y + Math.sin((q * Math.PI) / 2) * (r + fr) }))
            .find((p) => !blocked(p, 'fodder', keepout, fr, fr) && !standing.some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + fr));
        if (beside) {
            standing.push({ x: beside.x, y: beside.y, r: fr });
            out.push({ type: 'stamp', ...drawnAs(fodder), x: beside.x, y: beside.y, rotation: squareTurn(fodder, random) });
        }
    }
    return out;
}

/** A turn for a piece stood outside: drawn side-on, it stands as drawn; seen from above, a square turn of any. */
function squareTurn(stamp: RoleStamp, random: Random): number {
    return stamp.upright ? 0 : Math.floor(random() * (FULL_TURN / QUARTER_TURN)) * QUARTER_TURN;
}

/**
 * A yard's stores along a wall: a clump by `chance` where one may start (else
 * `step` squares on), of two to `group` pieces `gap` off the wall, each after
 * the first standing a rank out before the last by `ranked`; `space` squares
 * of open wall (between its bounds) after each clump.
 */
const YARD = { step: 2.5, chance: 0.65, group: 3, gap: 0.1, ranked: 0.4, space: [1.5, 3.5] } as const;

/**
 * Stores stacked against a building's outside walls (all but its front) in
 * groups, clear of its annexes (a porch, an areaway), paths, water and one
 * another; and a cart or wagon standing by in the yard.
 */
function yardOf(site: Site, stamps: RoleIndex, keepout: Keepout, standing: Standing[], random: Random): FeatureInput[] {
    const front = site.front?.slot.side;
    const out: FeatureInput[] = [];
    // The yard is behind the building and round one side of it: its back, and a side beside the back, never the front.
    const back = OPPOSITE_SIDE[front ?? 'bottom'];
    const flanks = shuffled(
        random,
        (['top', 'right', 'bottom', 'left'] as const).filter((s) => s !== front && s !== back),
    );
    // The yard's side is where its pen has ground (never the front; a map edge or a river may leave a side none), a flank
    // before the back; with no pen, a flank.
    const pen = pick(random, stamps.get('enclosure') ?? []);
    const penSides: readonly Side[] = [...flanks, back];
    const penSide = pen ? penSpot(site, penSides, pen, keepout, standing)?.side ?? null : null;
    const flank = penSide !== null && penSide !== back ? penSide : flanks[0];
    // The cart stands by in the yard, beside the pen where the pen still has ground with it there, else on another side
    // (a flank, then the back), so both stand. A yard's is the smallest craft: a cart, not a freighter.
    const cart = [...(stamps.get('vehicle') ?? [])].sort((a, b) => a.width * a.height - b.width * b.height)[0];
    const unfronted = { ...site, front: null };
    const cartAt = (side: Side, withPen: boolean): Point | null => {
        const at = cart ? yardSpot(unfronted, SIDE_EDGE[side], cart, keepout, standing) : null;
        const leaves = (p: Point): boolean =>
            !pen || !cart || penSpot(site, [side], pen, keepout, [...standing, { x: p.x, y: p.y, r: footprintRadius(cart) }]) !== null;
        return at && (!withPen || leaves(at)) ? at : null;
    };
    const spot =
        (penSide ? cartAt(penSide, true) : null) ??
        penSides.filter((s) => s !== penSide).reduce<Point | null>((found, side) => found ?? cartAt(side, false), null) ??
        (penSide ? cartAt(penSide, false) : null);
    if (cart && spot) {
        standing.push({ x: spot.x, y: spot.y, r: footprintRadius(cart) });
        out.push({ type: 'stamp', ...drawnAs(cart), x: spot.x, y: spot.y, rotation: squareTurn(cart, random) });
    }
    if (pen) {
        out.push(...penOf(site, penSide ? [penSide, ...penSides.filter((s) => s !== penSide)] : penSides, pen, stamps, keepout, standing, random));
    }
    for (const side of flank ? [back, flank] : [back]) {
        out.push(...storesAlong(site, side, stamps.get('storage') ?? [], keepout, standing, random));
    }
    return out;
}

/**
 * A yard's stores along the `side` wall, in clumps with open wall between
 * them, never one unbroken line: each two or three pieces, some stacked a
 * rank out; clear of the building's annexes, paths, water and what stands.
 */
function storesAlong(site: Site, side: Side, stores: readonly RoleStamp[], keepout: Keepout, standing: Standing[], random: Random): FeatureInput[] {
    const f = site.footprint;
    const out: FeatureInput[] = [];
    const clear = (p: Point, r: number): boolean =>
        p.x - r >= keepout.map.x &&
        p.y - r >= keepout.map.y &&
        p.x + r <= keepout.map.x + keepout.map.w &&
        p.y + r <= keepout.map.y + keepout.map.h &&
        ![...site.annexes, ...site.clear].some((a) => p.x + r > a.x && p.x - r < a.x + a.w && p.y + r > a.y && p.y - r < a.y + a.h) &&
        !keepout.paths.some((path) => distanceToPolyline(p, path.points) < path.halfWidth + PATH_MARGIN + r) &&
        !keepout.waters.some((w) => pointInPolygon(p, flat(w))) &&
        ![...standing, ...keepout.props].some((s) => Math.hypot(s.x - p.x, s.y - p.y) < s.r + r);
    const [lo, hi] = side === 'top' || side === 'bottom' ? [f.x, f.x + f.w] : [f.y, f.y + f.h];
    let at = lo + random() * YARD.step;
    while (at < hi) {
        if (random() >= YARD.chance) {
            at += YARD.step;
            continue;
        }
        const size = 2 + Math.floor(random() * (YARD.group - 1));
        let along = at;
        let reach = at;
        for (let n = 0; n < size && along < hi; n++) {
            const stamp = pick(random, stores);
            if (!stamp) {
                break;
            }
            const r = Math.max(stamp.width, stamp.height) / 2;
            // After the first, a piece may stand before the last, a rank out from the wall, rather than beside it.
            const ranked = n > 0 && random() < YARD.ranked;
            const start = ranked ? along - 2 * r : along;
            // Out past the wall's drawn band (half of it lies outside the footprint's edge), never on it.
            const p = OUTSIDE[side](f, start + r - 0.5, WALL_BAND_SQUARES / 2 + r + YARD.gap + (ranked ? 2 * r : 0));
            // Within its own wall's run: never round the corner, into the next side's clumps.
            if (start >= lo && start + 2 * r <= hi && clear(p, r * 0.9)) {
                standing.push({ x: p.x, y: p.y, r });
                out.push({ type: 'stamp', ...drawnAs(stamp), x: p.x, y: p.y, rotation: squareTurn(stamp, random) });
            }
            if (!ranked) {
                along += 2 * r;
            }
            reach = Math.max(reach, along);
        }
        at = reach + YARD.space[0] + random() * (YARD.space[1] - YARD.space[0]);
    }
    return out;
}

/** Bare, worn patches of earth in woods. */
function wornEarth(zone: ZoneIntent, outline: readonly Point[], keepout: Keepout, random: Random): FeatureInput[] {
    // Only under trees, where it is the trodden floor between them; out on open grass it reads as mud stains.
    if (zone.kind !== 'woodland') {
        return [];
    }
    const polygon = flat(outline);
    const xs = outline.map((p) => p.x);
    const ys = outline.map((p) => p.y);
    const bounds: Rect = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    // A clearing's grass is unbroken: it keeps worn earth out as it keeps out logs.
    const accept = (p: Point): boolean => pointInPolygon(p, polygon) && !blocked(p, 'log', keepout) && random() < WORN.chance;
    return poissonDisc(bounds, WORN.spacing, accept, random).map((p) => {
        const radius = WORN.radius[0] + random() * (WORN.radius[1] - WORN.radius[0]);
        return { type: 'stroke' as const, biome: 'dirt' as const, radius, points: wander(p, radius, random) };
    });
}

/** A short wandering line from `start`, each step turning a little from the last. */
function wander(start: Point, radius: number, random: Random): Point[] {
    const points = [start];
    let heading = random() * Math.PI * 2;
    for (let i = 0; i < WORN.steps; i++) {
        const last = points.at(-1) ?? start;
        heading += (random() * 2 - 1) * QUARTER * Math.PI;
        const stride = radius * WORN.step * (QUARTER * 2 + random() * QUARTER * 2);
        points.push({ x: last.x + Math.cos(heading) * stride, y: last.y + Math.sin(heading) * stride });
    }
    return points;
}

/** A region's texture field: the role given, or none for its biome's own. */
const textured = (texture: string | null): { texture?: string } => (texture === null ? {} : { texture });

/** The outdoors of `intent` around `sites`: ground, zones, paths and what stands among them, its named pieces drawn from `nameable`. */
export function composeExterior(
    intent: MapIntent,
    sites: readonly Site[],
    stamps: RoleIndex,
    random: Random,
    preferences: Preferences,
    levelOf: (storey: number) => { readonly level?: string },
    confined: readonly string[] = [],
    nameable: RoleIndex = stamps,
): { features: FeatureInput[]; problems: ComposeProblem[]; paths: readonly LaidPath[]; crowns: readonly Crown[] } {
    const features: FeatureInput[] = [];
    const problems: ComposeProblem[] = [];
    // A painted blend (splats) is the map's open ground, and it draws beneath painted terrain: the ground, the zones'
    // own ground, worn earth and yards are painted into the blend instead, never laid over it as patches. Each is still
    // outlined, so a map's random draws (its roads, its dressing) are the same blended or not, and the map keeps its
    // ground (it is still out of doors, lit by the day). A zone given a texture of its own (a crop field) paints it.
    const blended = intent.splats.length > 0;
    if (intent.ground !== null) {
        const everywhere: ZoneIntent = { kind: 'meadow', area: { shape: 'everywhere' }, density: 'normal', texture: null, soft: false };
        const points = zoneOutline(everywhere, intent, noiseField(random, EDGE_SCALE));
        if (!blended) {
            features.push({ type: 'region', biome: intent.ground, points, ...textured(intent.groundTexture) });
        }
    }
    const outlines = intent.zones.map((zone) => ({ zone, outline: zoneOutline(zone, intent, noiseField(random, EDGE_SCALE)) }));
    const isLake = ({ zone }: { zone: ZoneIntent }): boolean => zone.kind === 'lake';
    // Water and paving lie over the paths, crisp to their outlines; every other zone's ground lies under them.
    const laidOver = ({ zone }: { zone: ZoneIntent }): boolean => zone.kind === 'lake' || zone.kind === 'paving';
    for (const { zone, outline } of outlines.filter((o) => !laidOver(o) && (!blended || o.zone.texture !== null))) {
        features.push({ type: 'region', biome: ZONE_GROUND[zone.kind], points: outline, ...textured(zone.texture) });
    }
    // A working yard's ground is trodden earth round the building, under its paths.
    for (const site of sites.filter((s) => s.yard)) {
        const points = yardEdge(grown(siteBounds(site), YARD_EARTH), random);
        if (!blended) {
            features.push({ type: 'region', biome: 'dirt', texture: YARD_GROUND, points });
        }
    }
    const keyed = new Map(outlines.flatMap(({ zone, outline }) => (zone.key === undefined ? [] : [[zone.key, outline] as const])));
    // A road goes round open water as it goes round a building (2026-11-04 render: an encounter's road ran straight
    // through both of a marsh's pools). A river runs out of its lake, and a road ending in one is meant to.
    const lakeBounds: readonly Rect[] = outlines.filter(isLake).map(({ outline }) => boundsOf(outline));
    const holds = (b: Rect, p: Point): boolean => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
    const atDoor = (anchor: Anchor): boolean => typeof anchor !== 'string' && 'building' in anchor && sites.some((s) => s.key === anchor.building);
    // Each keyed path's laid line, as it is laid, for the paths after it that join it.
    const joined = new Map<string, readonly Point[]>();
    const laidPaths: LaidPath[] = intent.paths.map((path) => {
        const halfWidth = (path.width ?? PATH_WIDTH[path.kind]) / 2;
        const [from, to] = pathEnds(path, intent, sites, { zones: keyed, paths: joined }, random);
        // Through each point it is asked to pass, in a smooth curve, winding between them: never turning at a corner.
        const stops = [from, ...path.via, to];
        const bends = stops.slice(1).flatMap((next, i) => meanderLine(stops[i] ?? from, next, path.meander, random).slice(i === 0 ? 0 : 1));
        const line = path.via.length === 0 ? bends : catmullRom(bends, VIA_SAMPLES);
        // Gone round in a curve, along the ellipse fitted in the lake's box grown by the road's clearance.
        const waters =
            path.kind === 'river'
                ? []
                : lakeBounds.filter((b) => !holds(b, from) && !holds(b, to)).map((b) => ({ ...grown(b, halfWidth + PATH_MARGIN), round: true as const }));
        const points = toDoors(detour(line, [...sites.map((site) => aroundSite(site, path, halfWidth, [from, to])), ...waters]), path, sites);
        if (path.key !== undefined) {
            joined.set(path.key, points);
        }
        return {
            kind: path.kind,
            ...(path.bridge === undefined ? {} : { bridge: path.bridge }),
            halfWidth,
            points,
            doors: [atDoor(path.from), atDoor(path.to)],
        };
    });
    const paths = squaredAtBridges(laidPaths, stamps, intent.scale !== 'battlemap');
    const props: Standing[] = [];
    const keepout: Keepout = {
        map: { x: 0, y: 0, w: intent.width, h: intent.height },
        sites,
        paths,
        clearings: outlines.filter(({ zone }) => zone.kind === 'clearing' || zone.kind === 'paving').map(({ outline }) => flat(outline)),
        hard: outlines.filter(({ zone }) => zone.kind === 'paving' && !zone.soft).map(({ outline }) => flat(outline)),
        waters: outlines.filter(({ zone }) => zone.kind === 'lake').map(({ outline }) => outline),
        props,
        camps: outlines.filter(({ zone }) => zone.key?.startsWith(CAMP_KEY) === true).map(({ outline }) => flat(outline)),
    };
    // A chart (a region, a world, a system) is its ground, zones, paths and the places it names: nothing scattered or worn.
    const charted = intent.scale !== 'battlemap';
    for (const { zone, outline } of charted ? [] : outlines) {
        const worn = wornEarth(zone, outline, keepout, random);
        if (!blended) {
            features.push(...worn);
        }
    }
    // On a chart a river broadens and narrows along its run, as a painted one does; on a battlemap it keeps the one width
    // its bridges are built across. Its own stream from the seed, so nothing else on the map moves.
    const widthNoise = noiseField(seededRandom(intent.seed + RIVER_WIDTH_STREAM), RIVER_WIDTH_SCALE);
    // Roads first, rivers over them: where a road fords, the water runs over it with the ford's stones on top (2026-11-13
    // render, sci-fi forest: a road listed after its river was drawn over the water and cut the river in two). A bridge
    // stands over both.
    const drawOrder = intent.paths.map((path, i) => ({ path, i })).sort((a, b) => Number(a.path.kind === 'river') - Number(b.path.kind === 'river'));
    drawOrder.forEach(({ path, i }) => {
        const laid = paths[i];
        if (laid) {
            const wanders = charted && path.kind === 'river';
            features.push({
                type: 'path',
                kind: path.kind,
                points: [...laid.points],
                halfWidth: laid.halfWidth,
                ...(wanders ? { halfWidths: riverWidths(laid.points, laid.halfWidth, widthNoise) } : {}),
                ...(path.liquid === undefined ? {} : { liquid: path.liquid }),
                ...(path.kind === 'river' && path.shade !== undefined ? { shade: path.shade } : {}),
                ...(path.kind === 'river' && path.tint !== undefined ? { tint: path.tint } : {}),
                ...(path.kind === 'river' && path.bed !== undefined ? { bed: path.bed } : {}),
                ...(path.kind === 'road' && path.texture !== undefined ? { texture: path.texture } : {}),
            });
        }
    });
    // Water lies over the land round it and over the paths' ends in it: each lake over its own bed, after every other zone's
    // ground and the paths, so a river out of a lake starts under its water, its square end and banks unseen.
    // Crisp-edged, bed and water alike: a feathered edge fades the lake out over the river leaving it, and the river's
    // water showing through that band draws the shore across the river as a hairline. Crisp, the lake stacks water on
    // bed as the river does, both tiled from the scene's origin, so the two meet unseen; the reeds and rocks of its
    // shore and the canopies over it soften the edge on land.
    for (const { zone, outline } of outlines.filter(laidOver)) {
        features.push(...(isLake({ zone }) ? [{ type: 'region' as const, biome: LAKE_BED, points: outline, sharp: true }] : []), {
            type: 'region',
            biome: ZONE_GROUND[zone.kind],
            points: outline,
            sharp: !zone.soft,
            ...(zone.blend === undefined ? {} : { blend: zone.blend }),
            ...lakeShading(zone),
            ...textured(zone.texture),
        });
    }
    // The bridges' ground is kept before anything stands; the bridges themselves are laid last, over it.
    props.push(...bridgeGround(paths, stamps, charted));
    // The intent's own pieces stand first, its named ones exactly where asked; everything scattered after keeps clear of them.
    for (const asked of intent.fixtures) {
        // A piece asked to keep clear moves off a road, the water or a building to the nearest free spot round its point.
        const at = asked.clear ? clearSpot(asked.at, Math.max(asked.width, asked.height) / 2, asked.role ?? 'fitting', keepout) : asked.at;
        if (at === null) {
            problems.push({ kind: 'no-room', piece: asked.name, wantedIn: OUTSIDE_PLACE });
            continue;
        }
        const fixture = { ...asked, at };
        const { placed, piece, boxed } = standingAt(fixture, nameable);
        if (boxed) {
            problems.push({ kind: 'placeholder', piece: fixture.name, wantedIn: OUTSIDE_PLACE });
        }
        // A piece on a level below the ground (a cave's lower galleries) stands there, and keeps nothing clear up here.
        if (fixture.storey === 0) {
            // Turned as standingAt turns it: upright art never, else its own angle or its facing's.
            const turn = piece.upright ? 0 : fixture.angle ?? FACING_TURN[fixture.facing];
            props.push(...footprintClear(fixture.at, piece.width, piece.height, turn));
        }
        const level = fixture.storey === 0 ? {} : levelOf(fixture.storey);
        features.push(...placed.map((s) => ({ type: 'stamp' as const, ...s, ...level })));
    }
    if (charted) {
        return { features, problems, paths, crowns: [] };
    }
    // Everything strewn out of doors keeps off the factions kept to their own rooms (a sanctum's warp flora in the garden).
    const strewn = withoutFactions(stamps, confined);
    const placedProps = placeProps(intent.props, sites, stamps, keepout, props, random);
    features.push(...placedProps.features);
    problems.push(...placedProps.problems);
    // Yards next: their stores against the walls, a cart standing by, before anything grows round them.
    for (const site of sites.filter((s) => s.yard)) {
        features.push(...yardOf(site, strewn, keepout, props, random));
    }
    // Solid pieces of every zone keep clear of one another; each zone's dressing lists its largest works first, so they stand first.
    const standing: Standing[] = [];
    outlines.forEach(({ zone, outline }, i) => {
        for (const dressing of ZONE_DRESSING[zone.kind]) {
            const choices = narrowed(inHabitat(strewn, dressing.role, ZONE_HABITATS[zone.kind]), preferences.get(zonePlace(i))?.get(dressing.role));
            const lacking = !dressing.optional && choices.every((s) => isPlaceholder(s.key)) ? missing(dressing.role, zone.kind, choices[0]) : null;
            if (lacking) {
                problems.push(lacking);
            }
            features.push(
                ...(dressing.perimeter
                    ? perimeter(outline, dressing, keepout, lineArt(choices, dressing.role, intent.settings), standing, random)
                    : dress(zone, outline, dressing, keepout, choices, standing, random)),
            );
        }
    });
    // The ground a point lies on, for what lines the water there: the zone round it (the last listed is drawn on top),
    // else the map's ground, else any open ground.
    const groundAt: GroundAt = (p) => {
        const around = outlines.filter(({ zone, outline }) => zone.kind !== 'lake' && pointInPolygon(p, flat(outline))).at(-1);
        if (around !== undefined) {
            return ZONE_HABITATS[around.zone.kind];
        }
        return intent.ground === null ? BANK_HABITATS : GROUND_HABITATS[intent.ground];
    };
    for (const { zone, outline } of outlines) {
        if (zone.kind === 'lake') {
            features.push(...shore(outline, keepout, strewn, random, groundAt));
        }
    }
    features.push(...banks(paths, keepout, strewn, random, groundAt));
    const crossed = bridges(paths, strewn, random, intent.settings, sites.map(siteBounds));
    features.push(...crossed.features);
    problems.push(...crossed.problems);
    const leads = intent.paths.map((p) => typeof p.to === 'object' && 'building' in p.to);
    features.push(...waymarks(paths, leads, strewn, keepout, random));
    // The trees' crowns, for the woods' edges that line of sight sees (`woodEdges`).
    const crowns = standing.filter((s) => s.canopy === true).map(({ x, y, r }) => ({ x, y, r }));
    return { features, problems, paths, crowns };
}
