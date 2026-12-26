// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Urban districts: an area of a city cut into blocks by streets and, deeper
 * in, narrow alleys; each block a building seen from above, its roof walled
 * round so no one walks into it, never a ruled grid: blocks stand back from
 * their streets by differing amounts, some lose a corner to a yard, and the
 * larger keep a courtyard open in their middle. Areas asked to stay open (a
 * chapel and its forecourt, a plaza) take no blocks. Seeded and pure.
 */
import { outlineRoomSpec, type Rect, type RoomBuild, type Side } from '../generate/floor-plan';
import { pick, randomInt, type Random } from '../generate/random';
import type { SceneSpecInput } from '../generate/spec';
import { boundsOf } from '../geometry/bounds';
import { pointInPolygon } from '../geometry/hit';
import type { Point } from '../geometry/spline';
import { perimeterSegments } from '../geometry/wall';
import { stableId } from '../tools/stable-id';
import type { DistrictIntent } from './intent';
import { namedArt, namedBox, standsAs } from './named';
import { isPlaceholder } from './placeholders';
import { drawnAs, type RoleIndex } from './roles';

type FeatureInput = SceneSpecInput['features'][number];

/** Splits deep enough to cut a street rather than an alley: the first this many. */
const STREET_DEPTH = 2;

/** A block's setback from its streets, in squares, at most. */
const MAX_SETBACK = 0.5;

/** Chance a block loses a corner to a yard, and the share of each side the yard takes at most. */
const NOTCH = { chance: 0.45, share: 0.45 } as const;

/** Blocks at least this many squares on each side may keep a courtyard (by this chance), between these shares of each side across. */
const COURTYARD = { min: 9, chance: 0.65, share: [0.24, 0.42] } as const;

/** Whether two boxes overlap. */
const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** `rect` grown by `by` on every side. */
const grown = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by });

/**
 * `block` cut back clear of every box in `keepOut`: for each it overlaps, the largest of the four parts beside the box
 * (left, right, above, below) still `least` squares across both ways; null where none is. A small piece (a well, a
 * lamp) near a block's edge so costs the block its corner, not the whole house (2026-11-06 brief: a district dropped
 * every block a small piece stood within an alley of). Trimming only ever shrinks, so no box is overlapped again.
 */
export function trimmedClear(block: Rect, keepOut: readonly Rect[], least: number): Rect | null {
    return keepOut.reduce<Rect | null>((kept, k) => {
        if (kept === null || !overlaps(kept, k)) {
            return kept;
        }
        const right = kept.x + kept.w;
        const bottom = kept.y + kept.h;
        const parts: Rect[] = [
            { ...kept, w: k.x - kept.x },
            { ...kept, x: k.x + k.w, w: right - (k.x + k.w) },
            { ...kept, h: k.y - kept.y },
            { ...kept, y: k.y + k.h, h: bottom - (k.y + k.h) },
        ];
        // The largest part, the first of equals.
        return parts
            .filter((p) => p.w >= least && p.h >= least)
            .reduce<Rect | null>((best, p) => (best === null || p.w * p.h > best.w * best.h ? p : best), null);
    }, block);
}

/**
 * `area` cut into blocks: each cut runs across the longer side, leaving a
 * street (an alley once deep enough) between its halves, until a part is no
 * bigger than a block may be.
 */
function blocksIn(area: Rect, district: DistrictIntent, random: Random, depth = 0): Rect[] {
    const [least, most] = district.block;
    const alongX = area.w >= area.h;
    const span = alongX ? area.w : area.h;
    const gap = depth < STREET_DEPTH ? district.street : district.alley;
    if (span <= most || span - gap < 2 * least) {
        return [area];
    }
    // Somewhere in the middle half, so blocks come in differing sizes.
    const at = least + random() * Math.max(0, span - gap - 2 * least);
    const [first, second]: Rect[] = alongX
        ? [
              { ...area, w: at },
              { ...area, x: area.x + at + gap, w: area.w - at - gap },
          ]
        : [
              { ...area, h: at },
              { ...area, y: area.y + at + gap, h: area.h - at - gap },
          ];
    return [first, second].flatMap((part) => (part === undefined ? [] : blocksIn(part, district, random, depth + 1)));
}

/** The stretches of `x0`..`x1` beside `strips`, a street's width `gap` clear of each, as [from, to] runs. */
function besideRuns(x0: number, x1: number, strips: readonly Rect[], gap: number): [number, number][] {
    const runs: [number, number][] = [];
    let from = x0;
    for (const strip of [...strips].sort((a, b) => a.x - b.x)) {
        if (strip.x - gap > from) {
            runs.push([from, strip.x - gap]);
        }
        from = Math.max(from, strip.x + strip.w + gap);
    }
    if (from < x1) {
        runs.push([from, x1]);
    }
    return runs;
}

/**
 * `area` less every box in `kept` (each grown by a street's width `gap`), as boxes packed up against them: the area is
 * cut into bands at every kept box's top and bottom, each band's free runs between the boxes taken as strips. A run
 * holding the strips above it carries them on down, with what it has beside them as strips a street clear of them;
 * otherwise (or where that leaves more ground bare) the run is one strip a street's width below them, so no two blocks
 * cut from them ever share a wall (operator, 2026-10-02: buildings physically touching). Strips thinner than `least`
 * are left as open ground.
 *
 * Cutting round each box in turn left a strip beside the first box the area's whole height, so the ground beside a
 * narrower box under it (a chapel's forecourt under the chapel) was a sliver too thin for a house, and lay bare
 * (2026-11-24: seven-square bands between a chapel's approach and its district).
 */
function carve(area: Rect, kept: readonly Rect[], gap: number, least: number): Rect[] {
    const right = area.x + area.w;
    const bottom = area.y + area.h;
    const holes = kept.map((box) => grown(box, gap)).filter((hole) => overlaps(area, hole));
    const edges = [...new Set([area.y, bottom, ...holes.flatMap((hole) => [hole.y, hole.y + hole.h])])]
        .filter((y) => y >= area.y && y <= bottom)
        .sort((a, b) => a - b);
    /** The free runs of a band, left to right: the area's width less every hole across it. */
    const runsOf = (y0: number, y1: number): [number, number][] => {
        const across = holes
            .filter((hole) => hole.y < y1 && hole.y + hole.h > y0)
            .map((hole): [number, number] => [Math.max(area.x, hole.x), Math.min(right, hole.x + hole.w)])
            .sort((a, b) => a[0] - b[0]);
        const runs: [number, number][] = [];
        let from = area.x;
        for (const [x0, x1] of across) {
            if (x0 > from) {
                runs.push([from, x0]);
            }
            from = Math.max(from, x1);
        }
        if (from < right) {
            runs.push([from, right]);
        }
        return runs;
    };
    const strips: Rect[] = [];
    /** The strips still growing down from the band above, by their run. */
    let growing: Rect[] = [];
    for (const [i, y0] of edges.entries()) {
        const y1 = edges[i + 1];
        if (y1 === undefined || y1 <= y0) {
            continue;
        }
        const next: Rect[] = [];
        for (const [x0, x1] of runsOf(y0, y1)) {
            const over = growing.filter((strip) => strip.x < x1 && x0 < strip.x + strip.w);
            if (over.length === 0) {
                next.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
                continue;
            }
            // The strips above carry on down where the run holds them all, with what the run has beside them (a street
            // clear of them) as strips of their own; else the run is one strip, a street below them. Whichever leaves
            // less ground bare: a run half a square wider must not cut a quarter in two, nor a sliver too thin for a
            // house stand where the whole run would hold one.
            const held = over.every((strip) => strip.x >= x0 && strip.x + strip.w <= x1);
            const beside = held ? besideRuns(x0, x1, over, gap) : [];
            const widths = [...over.map((strip) => strip.w), ...beside.map(([b0, b1]) => b1 - b0)];
            const usable = widths.reduce((sum, w) => sum + (w >= least ? w : 0), 0);
            if (held && (x1 - x0 - usable) * (y1 - y0) <= gap * (x1 - x0)) {
                next.push(...over.map((strip) => ({ ...strip, h: y1 - strip.y })), ...beside.map(([b0, b1]) => ({ x: b0, y: y0, w: b1 - b0, h: y1 - y0 })));
                continue;
            }
            next.push({ x: x0, y: y0 + gap, w: x1 - x0, h: y1 - y0 - gap });
        }
        strips.push(...growing.filter((strip) => !next.some((going) => going.x === strip.x && going.y === strip.y)));
        growing = next;
    }
    strips.push(...growing);
    return strips.filter((strip) => strip.w >= least && strip.h >= least);
}

/** What a district keeps clear of besides its own open ground: the map's buildings and named pieces (boxes), its roads and rivers. */
export interface DistrictClearance {
    readonly boxes: readonly Rect[];
    readonly paths: readonly { readonly points: readonly Point[]; readonly halfWidth: number }[];
}

/** Nothing to keep clear of but the district's own open ground. */
const NO_CLEARANCE: DistrictClearance = { boxes: [], paths: [] };

/** Squares between points sampled along a path when testing what stands near it. */
const PATH_SAMPLE = 0.5;

/**
 * Street grime: decals (stains, soot, cracks) strewn per square of a block's walls at `perSquare` of the full measure,
 * within `reach` squares of the wall (most right at its foot), a few `tries` each before giving up a spot; laid in `run`s
 * of `least` to `most` decals, each `step` of a decal's width on from the last, so they overlap into one smear. Strewn up to 1.6 squares out it read as separate spots in the street (2026-11-24 review).
 */
const STREET_GRIME = { perSquare: 0.6, reach: 0.5, tries: 6, run: { least: 2, most: 5, mean: 3.5, step: 0.45 } } as const;

/**
 * Grime gathered in the streets along the blocks' walls, as dirt gathers at a wall's foot (Solenne review 2026-11-24:
 * a chapel approach's streets read as clean open concrete; a brief's painted ground cannot know where the blocks
 * stand). Laid flat, never on a block, the map's own pieces, the street's pieces or the ground kept open, and only where
 * `streetGrime` asks for it.
 */
function streetGrime(
    district: DistrictIntent,
    blocks: readonly Rect[],
    clear: readonly Rect[],
    stamps: RoleIndex,
    random: Random,
    level: { level?: string },
): FeatureInput[] {
    // Plain dirt only: a decal kept to a kind of room (effluent's green stain, coloured light) reads as moss or a spill strewn in a street.
    const decals = (stamps.get('decal') ?? []).filter((s) => !isPlaceholder(s.key) && s.askedOnly === undefined && s.purposes.length === 0);
    if (district.streetGrime <= 0 || decals.length === 0) {
        return [];
    }
    // The map's pieces, the ground kept open and the street's own pieces (a stain lay on a public stair): grime overlaps only grime.
    const taken = [...blocks, ...clear];
    const { area } = district;
    const features: FeatureInput[] = [];
    /** A decal against `side` of `block`, `along` squares from the side's start and `out` from the wall, if its spot is free. */
    const lay = (block: Rect, side: Side, decal: (typeof decals)[number], along: number, out: number): boolean => {
        const turn = decal.upright ? 0 : BACK_TO_BLOCK[side];
        const [w, h] = turn % HALF_TURN !== 0 ? [decal.height, decal.width] : [decal.width, decal.height];
        const box: Record<Side, Rect> = {
            top: { x: block.x + along, y: block.y - out - h, w, h },
            bottom: { x: block.x + along, y: block.y + block.h + out, w, h },
            left: { x: block.x - out - w, y: block.y + along, w, h },
            right: { x: block.x + block.w + out, y: block.y + along, w, h },
        };
        const at = box[side];
        const inside = at.x >= area.x && at.y >= area.y && at.x + at.w <= area.x + area.w && at.y + at.h <= area.y + area.h;
        if (!inside || taken.some((other) => overlaps(at, other))) {
            return false;
        }
        features.push({ type: 'stamp', ...drawnAs(decal), x: at.x + w / 2, y: at.y + h / 2, rotation: turn, ...level });
        return true;
    };
    for (const block of blocks) {
        // Laid in runs: a few decals overlapping along the wall's foot read as one smear of dirt, where single ones beaded
        // along it as separate dabs (2026-11-24 review of the chapel approach's crops).
        const runs = Math.round((2 * (block.w + block.h) * STREET_GRIME.perSquare * district.streetGrime) / STREET_GRIME.run.mean);
        for (let n = 0; n < runs; n++) {
            const side = pick(random, SIDES);
            const first = pick(random, decals);
            if (side === undefined || first === undefined) {
                break;
            }
            const span = (side === 'top' || side === 'bottom' ? block.w : block.h) - first.width;
            for (let attempt = 0; attempt < STREET_GRIME.tries; attempt++) {
                const start = random() * Math.max(0, span);
                if (!lay(block, side, first, start, random() ** 3 * STREET_GRIME.reach)) {
                    continue;
                }
                const runLength = randomInt(random, STREET_GRIME.run.least, STREET_GRIME.run.most);
                for (let k = 1; k < runLength; k++) {
                    const next = pick(random, decals) ?? first;
                    const along = start + k * STREET_GRIME.run.step * first.width;
                    if (along > span || !lay(block, side, next, along, random() ** 3 * STREET_GRIME.reach)) {
                        break;
                    }
                }
                break;
            }
        }
    }
    return features;
}

/** Squares of verge kept between a path's edge and a block. */
const PATH_VERGE = 0.5;

/** Whether `a` lies wholly within `b`. */
const within = (a: Rect, b: Rect): boolean => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/** Whether any point along `path` lies within its half-width and a verge of `block`: a block across or against a road. */
function nearPath(block: Rect, path: DistrictClearance['paths'][number]): boolean {
    const reach = grown(block, path.halfWidth + PATH_VERGE);
    const inReach = (p: Point): boolean => p.x >= reach.x && p.x <= reach.x + reach.w && p.y >= reach.y && p.y <= reach.y + reach.h;
    return path.points.some((p, i) => {
        const next = path.points[i + 1];
        if (next === undefined) {
            return inReach(p);
        }
        const steps = Math.max(1, Math.ceil(Math.hypot(next.x - p.x, next.y - p.y) / PATH_SAMPLE));
        return Array.from({ length: steps + 1 }, (_, s) => ({ x: p.x + ((next.x - p.x) * s) / steps, y: p.y + ((next.y - p.y) * s) / steps })).some(inReach);
    });
}

/** A block's outline: its box, standing back from its streets, perhaps (where `notchable`) with a corner cut away to a yard. */
function blockOutline(block: Rect, random: Random, notchable: boolean): Point[] {
    const inset = (): number => random() * MAX_SETBACK;
    const [fromLeft, fromTop, fromRight, fromBottom] = [inset(), inset(), inset(), inset()];
    const x0 = block.x + fromLeft;
    const y0 = block.y + fromTop;
    const x1 = block.x + block.w - fromRight;
    const y1 = block.y + block.h - fromBottom;
    const corners: Point[] = [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
    ];
    if (!notchable || random() >= NOTCH.chance) {
        return corners;
    }
    // One corner cut back: the outline turns in and out round the yard it leaves, still clockwise.
    const corner = randomInt(random, 0, 3);
    const nx = Math.max(1, Math.round((x1 - x0) * NOTCH.share * (0.5 + random() / 2)));
    const ny = Math.max(1, Math.round((y1 - y0) * NOTCH.share * (0.5 + random() / 2)));
    const cut: readonly Point[][] = [
        [
            { x: x0, y: y0 + ny },
            { x: x0 + nx, y: y0 + ny },
            { x: x0 + nx, y: y0 },
        ],
        [
            { x: x1 - nx, y: y0 },
            { x: x1 - nx, y: y0 + ny },
            { x: x1, y: y0 + ny },
        ],
        [
            { x: x1, y: y1 - ny },
            { x: x1 - nx, y: y1 - ny },
            { x: x1 - nx, y: y1 },
        ],
        [
            { x: x0 + nx, y: y1 },
            { x: x0 + nx, y: y1 - ny },
            { x: x0, y: y1 - ny },
        ],
    ];
    return corners.flatMap((p, i) => (i === corner ? cut[i] ?? [p] : [p]));
}

/** Squares wide a block's front door is, and how far inside it its way to the building's own map stands. */
const BLOCK_DOOR = 1;

const ORIGIN: Point = { x: 0, y: 0 };

/**
 * A block's outline with a front door in the middle of its longest side, and
 * the square just inside that door (operator, 2026-10-02: every building in a
 * town has a door, its way to the building's map just inside, so a token gets
 * in only through a door left unlocked). The outline runs clockwise, so the
 * inside of a side is to its right.
 */
export function withFrontDoor(outline: readonly Point[]): { readonly points: Point[]; readonly door: number; readonly inside: Rect } {
    const sides = perimeterSegments(outline);
    const spans = sides.map((side) => Math.hypot(side.b.x - side.a.x, side.b.y - side.a.y));
    const longest = spans.indexOf(Math.max(...spans));
    // An outline with no sides (never a block's) takes its door at the origin.
    const { a, b } = sides[longest] ?? { a: ORIGIN, b: ORIGIN };
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const dir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const half = BLOCK_DOOR / 2;
    const doorFrom = { x: mid.x - dir.x * half, y: mid.y - dir.y * half };
    const doorTo = { x: mid.x + dir.x * half, y: mid.y + dir.y * half };
    const inward = { x: -dir.y, y: dir.x };
    const centre = { x: mid.x + inward.x * half, y: mid.y + inward.y * half };
    return {
        points: [...outline.slice(0, longest + 1), doorFrom, doorTo, ...outline.slice(longest + 1)],
        door: longest + 1,
        inside: { x: centre.x - half, y: centre.y - half, w: BLOCK_DOOR, h: BLOCK_DOOR },
    };
}

/** The middle of a block's front door and the turn that stands its back outward (0 in a top wall, 90 in a right one). */
function doorwayOf({ points, door }: ReturnType<typeof withFrontDoor>): { readonly centre: Point; readonly turn: number } {
    const [a, b] = [points[door] ?? ORIGIN, points[door + 1] ?? ORIGIN];
    // The outline runs clockwise, so outward lies to the left of the way it runs.
    const out = { x: b.y - a.y, y: a.x - b.x };
    return {
        centre: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        turn: (Math.round((Math.atan2(out.x, -out.y) * HALF_TURN) / Math.PI) + 2 * HALF_TURN) % (2 * HALF_TURN),
    };
}

/** The street before a front door: a square of the door's width out from its wall, for whoever goes in or out. */
function doorstepOf({ centre, turn }: ReturnType<typeof doorwayOf>): Rect {
    const angle = (turn * Math.PI) / HALF_TURN;
    const [x, y] = [centre.x + (Math.sin(angle) * BLOCK_DOOR) / 2, centre.y - (Math.cos(angle) * BLOCK_DOOR) / 2];
    return { x: x - BLOCK_DOOR / 2, y: y - BLOCK_DOOR / 2, w: BLOCK_DOOR, h: BLOCK_DOOR };
}

/** The door art a map hangs in a block's front door centred on `centre`, its back turned `turn`; null: a plain door. */
export type StreetDoor = (width: number, centre: Point, turn: number) => FeatureInput | null;

/** The turn that stands a piece against a block's `side`, outside it: its back (the image's top) to the block. */
const BACK_TO_BLOCK: Readonly<Record<Side, number>> = { top: 180, right: 270, bottom: 0, left: 90 };

const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];

/**
 * Street pieces against the blocks' frontages: now and then (the district's
 * `frontage` share of blocks) one stands in the street against a side of a
 * block, its back to the wall, clear of every other block, piece and front
 * door and inside the district. In its art where a pack draws it, else a box.
 */
function frontagePieces(
    district: DistrictIntent,
    blocks: readonly Rect[],
    stamps: RoleIndex,
    random: Random,
    level: { level?: string },
    standing: readonly Rect[],
): { features: FeatureInput[]; boxed: string[]; spots: Rect[] } {
    const features: FeatureInput[] = [];
    const boxed: string[] = [];
    const spots: Rect[] = [];
    // The map's own pieces too (2026-11-24: a public stair stood on a chapel's buttress in the street beside it).
    const taken: Rect[] = [...blocks, ...standing];
    for (const block of blocks) {
        const choice = district.streetPieces[randomInt(random, 0, district.streetPieces.length - 1)];
        const side = SIDES[randomInt(random, 0, SIDES.length - 1)];
        if (choice === undefined || side === undefined || random() >= district.frontage) {
            continue;
        }
        const art = namedArt(choice, stamps);
        const piece = art ?? namedBox(choice);
        const turn = piece.upright ? 0 : BACK_TO_BLOCK[side];
        const across = turn % HALF_TURN !== 0;
        const [w, h] = across ? [piece.height, piece.width] : [piece.width, piece.height];
        const t = random();
        const box: Record<Side, Rect> = {
            top: { x: block.x + t * Math.max(0, block.w - w), y: block.y - h, w, h },
            bottom: { x: block.x + t * Math.max(0, block.w - w), y: block.y + block.h, w, h },
            left: { x: block.x - w, y: block.y + t * Math.max(0, block.h - h), w, h },
            right: { x: block.x + block.w, y: block.y + t * Math.max(0, block.h - h), w, h },
        };
        const at = box[side];
        const inside =
            at.x >= district.area.x &&
            at.y >= district.area.y &&
            at.x + at.w <= district.area.x + district.area.w &&
            at.y + at.h <= district.area.y + district.area.h;
        if (!inside || taken.some((other) => overlaps(at, other))) {
            continue;
        }
        taken.push(at);
        spots.push(at);
        if (art === undefined) {
            boxed.push(choice.name);
        }
        features.push(...standsAs(piece, { x: at.x + at.w / 2, y: at.y + at.h / 2 }, turn).map((s) => ({ type: 'stamp' as const, ...s, ...level })));
    }
    return { features, boxed, spots };
}

/** Pieces a roof carries, at least and at most, and how far in from its edge (squares) they keep. */
const ROOF = { pieces: [1, 3], margin: 0.8 } as const;

/**
 * Squares of roof each of `ROOF.pieces` is written for; a larger roof takes proportionally more, up to `ROOF_SCALE_MAX`
 * times, and tries several spots for each (Solenne review render goal109, 2026-11-16: the spire courtyard's blocks, eight
 * squares across, read as empty walled boxes where the prompt asks for "a patchwork of vents, conduit housings").
 */
const ROOF_AREA_NOMINAL = 16;
const ROOF_SCALE_MAX = 4;
const ROOF_TRIES = 6;

/**
 * What stands on a block's roof: a few of the district's roof pieces, each
 * inside the roof clear of its edge, of its courtyard (`court`), of the way in
 * through its front door (`inside`) and of one another, turned square at random. In its art where a pack draws it, else
 * a box.
 */
function roofPieces(
    district: DistrictIntent,
    outline: readonly Point[],
    court: Rect | null,
    inside: Rect,
    stamps: RoleIndex,
    random: Random,
    level: { level?: string },
): { features: FeatureInput[]; boxed: string[] } {
    const roof = boundsOf(outline);
    // Wholly on the roof: a block that lost a corner has none there.
    const onRoof = (r: Rect): boolean =>
        [
            { x: r.x, y: r.y },
            { x: r.x + r.w, y: r.y },
            { x: r.x + r.w, y: r.y + r.h },
            { x: r.x, y: r.y + r.h },
        ].every((p) =>
            pointInPolygon(
                p,
                outline.flatMap((q) => [q.x, q.y]),
            ),
        );
    const features: FeatureInput[] = [];
    const boxed: string[] = [];
    // A vent stood right behind two doors of a landing pad's blocks (2026-12-26).
    const taken: Rect[] = court === null ? [inside] : [inside, grown(court, ROOF.margin / 2)];
    const scale = Math.min(ROOF_SCALE_MAX, Math.max(1, (roof.w * roof.h) / ROOF_AREA_NOMINAL));
    const count = district.roofPieces.length === 0 ? 0 : Math.round(randomInt(random, ROOF.pieces[0], ROOF.pieces[1]) * scale);
    for (let n = 0, tries = 0; n < count && tries < count * ROOF_TRIES; tries++) {
        const choice = district.roofPieces[randomInt(random, 0, district.roofPieces.length - 1)];
        if (choice === undefined) {
            break;
        }
        const art = namedArt(choice, stamps);
        const piece = art ?? namedBox(choice);
        const turn = piece.upright ? 0 : randomInt(random, 0, 3) * (HALF_TURN / 2);
        const [w, h] = turn % HALF_TURN !== 0 ? [piece.height, piece.width] : [piece.width, piece.height];
        const room = { x: roof.x + ROOF.margin, y: roof.y + ROOF.margin, w: roof.w - 2 * ROOF.margin - w, h: roof.h - 2 * ROOF.margin - h };
        const at = { x: room.x + random() * Math.max(0, room.w), y: room.y + random() * Math.max(0, room.h), w, h };
        if (room.w < 0 || room.h < 0 || !onRoof(at) || taken.some((t) => overlaps(t, at))) {
            continue;
        }
        taken.push(at);
        n += 1;
        if (art === undefined) {
            boxed.push(choice.name);
        }
        features.push(...standsAs(piece, { x: at.x + w / 2, y: at.y + h / 2 }, turn).map((s) => ({ type: 'stamp' as const, ...s, ...level })));
    }
    return { features, boxed };
}

/** Degrees in a half turn. */
const HALF_TURN = 180;

/**
 * The blocks `district` builds: each a walled roof (a room floored in its
 * roof), a large one round a courtyard (a room floored in the street's paving
 * within it), none on the ground kept open; and its streets' pieces against
 * their frontages, with the names of those no art draws. `hang` gives the
 * art its front doors are hung with; the wall gaps for it, as it is the door.
 */
export function districtFeatures(
    district: DistrictIntent,
    stamps: RoleIndex,
    random: Random,
    level: { level?: string },
    clear: DistrictClearance = NO_CLEARANCE,
    hang: StreetDoor = () => null,
): { features: FeatureInput[]; boxed: string[] } {
    const build = (floor: string): RoomBuild => ({ floor, wall: district.wall, wallKind: 'solid', ceiling: true });
    const outlines: Point[][] = [];
    const onRoofs: FeatureInput[] = [];
    const boxed: string[] = [];
    /** A block's roof pieces, kept for after the buildings, so they stand on the roofs. */
    const dressRoof = (outline: readonly Point[], court: Rect | null, inside: Rect): void => {
        const roofed = roofPieces(district, outline, court, inside, stamps, random, level);
        onRoofs.push(...roofed.features);
        boxed.push(...roofed.boxed);
    };
    // What else stands on the map, less what already lies in its own open ground (a square's stalls and lamps). The large
    // (a building, an earlier district) are carved out like open ground, a street round them; the small (a well, a
    // shrine) only take the house they would stand in, an alley clear, leaving it a yard: carving every lamp post out
    // with a street round it shredded the ground beside a square into slivers no house fits (operator, 2026-10-02: a
    // well in a house; then an empty strip down a town).
    const standing = clear.boxes.filter((box) => overlaps(grown(box, district.street), district.area) && !district.keepOpen.some((kept) => within(box, kept)));
    const large = standing.filter((box) => Math.min(box.w, box.h) >= district.block[0]);
    const small = standing.filter((box) => Math.min(box.w, box.h) < district.block[0]);
    const doorsteps: Rect[] = [];
    const buildings = carve(district.area, [...district.keepOpen, ...large], district.street, district.block[0])
        .flatMap((part) => blocksIn(part, district, random))
        // House-sized blocks: a road takes only those it runs across or against; a small piece cuts back the block it
        // stands in or beside, an alley clear, taking it only where what is left would be no house.
        .filter((block) => !clear.paths.some((path) => nearPath(block, path)))
        .flatMap((block) => {
            const trimmed = trimmedClear(
                block,
                small.map((box) => grown(box, district.alley)),
                district.block[0],
            );
            return trimmed === null ? [] : [trimmed];
        })
        .flatMap((block): FeatureInput[] => {
            // A large block keeps a courtyard in its middle; a smaller one may lose a corner to a yard instead.
            const courtyard = block.w >= COURTYARD.min && block.h >= COURTYARD.min && random() < COURTYARD.chance;
            const outline = blockOutline(block, random, !courtyard);
            outlines.push(outline);
            const roofing = district.roofs[randomInt(random, 0, district.roofs.length - 1)] ?? 'floor.deck-plating';
            const front = withFrontDoor(outline);
            const doorway = doorwayOf(front);
            doorsteps.push(doorstepOf(doorway));
            const art = hang(BLOCK_DOOR, doorway.centre, doorway.turn);
            const door =
                art === null
                    ? { segment: front.door, type: 'door' as const, state: 'closed' as const, sound: null, animation: null }
                    : { segment: front.door, type: 'opening' as const, state: 'open' as const, sound: null, animation: null };
            const hung = art === null ? [] : [{ ...art, ...level }];
            const roof: FeatureInput = { ...outlineRoomSpec(front.points, build(roofing), [door]), ...level };
            // The way into the building's own map, just inside its door; leading nowhere until the GM links it.
            const { inside } = front;
            const way: FeatureInput = {
                type: 'zone',
                x: inside.x + inside.w / 2,
                y: inside.y + inside.h / 2,
                shape: { kind: 'rectangle', width: inside.w, height: inside.h },
                name: 'Door',
                link: { region: stableId(`block:${String(block.x)},${String(block.y)}`), targets: [], placement: 'center' },
                ...level,
            };
            if (!courtyard) {
                dressRoof(outline, null, inside);
                return [roof, way, ...hung];
            }
            // Its size and where it lies differ block to block, never nearer the edge than a quarter of the block.
            const share = (): number => COURTYARD.share[0] + random() * (COURTYARD.share[1] - COURTYARD.share[0]);
            const cw = Math.round(block.w * share());
            const ch = Math.round(block.h * share());
            const cx = block.x + Math.round(block.w / 4 + random() * Math.max(0, block.w / 2 - cw));
            const cy = block.y + Math.round(block.h / 4 + random() * Math.max(0, block.h / 2 - ch));
            const court: Point[] = [
                { x: cx, y: cy },
                { x: cx + cw, y: cy },
                { x: cx + cw, y: cy + ch },
                { x: cx, y: cy + ch },
            ];
            dressRoof(outline, { x: cx, y: cy, w: cw, h: ch }, inside);
            // Drawn after the roof, so it lies over it: a room within a room is drawn above it.
            return [roof, { ...outlineRoomSpec(court, build(district.courtyard)), ...level }, way, ...hung];
        });
    const dressed = frontagePieces(district, outlines.map(boundsOf), stamps, random, level, [...clear.boxes, ...doorsteps]);
    const grime = streetGrime(district, outlines.map(boundsOf), [...clear.boxes, ...district.keepOpen, ...dressed.spots], stamps, random, level);
    // Grime lies flat under the street's pieces: first among them in the drawing order.
    return { features: [...buildings, ...onRoofs, ...grime, ...dressed.features], boxed: [...boxed, ...dressed.boxed] };
}
