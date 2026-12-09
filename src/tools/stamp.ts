// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Placed stamps: a pack stamp realised on the scene as a native Tile, plus
 * whatever its behaviour generates (walls, lights, doors, transitions). A
 * placed stamp records its resolved image, footprint and behaviour at
 * placement time, so it is fully described by the feature itself. The scene
 * stays intact without the pack, and a generator can place stamps from plain
 * data. Model, placement, variant change, footprint and parser. Pure and
 * unit-tested.
 */
import { physicsOf } from '../compose/physics';
import { composedRole } from '../compose/roles';
import { shadowStandOf } from '../compose/shadow-cast';
import { boxCorners, boxPoint, type OrientedRectangle } from '../geometry/rectangle';
import type { Point } from '../geometry/spline';
import { type CatalogStamp, clampVariantIndex, computeTilePlacement, effectiveProperties, resolveVariant } from '../stamps/catalog';
import { type PlacedBehaviour, placedBehaviourSchema } from '../stamps/schema';
import { parseCssHex } from './colour';
import type { DoorState } from './documents';
import { NEW_FEATURE, parseFeatureCommon, type FeatureCommon } from './feature-common';
import { type ForeignFlags, NO_FLAGS, parseForeignFlags } from './foreign-flags';
import { isPoint, isRecord, numberOr, stringArray, stringOrNull } from './guards';
import { parseSubmapLink, type SubmapLink } from './submap';
import { parseSwitchTargets, type SwitchTarget } from './switch-targets';

/** A stamp placement request: everything a human or a generator states to place one. */
export interface StampPlacement {
    /** Catalog key, `<moduleId>:<stamp id>`. */
    readonly stamp: string;
    readonly variant?: number;
    /** World point the stamp is centred on. */
    readonly x: number;
    readonly y: number;
    /** Degrees clockwise. */
    readonly rotation?: number;
    /** Multiplier over the stamp's authored grid footprint. */
    readonly scale?: number;
    readonly elevation?: number;
    /** Snap the footprint's top-left corner to the scene grid. */
    readonly snap?: boolean;
    /** What players read on it by hovering over it (a sign's words); none by default. */
    readonly reads?: string;
    /** Its reading starts hidden from players, for the GM to reveal; shown by default. */
    readonly readsHidden?: boolean;
    /** Drawn flipped left to right (the far end of a counter, capped by its end piece); as drawn by default. */
    readonly mirror?: boolean;
    /** Drawn only, with none of its behaviour (walls, lights, doors, a way between levels): another placement of it carries that. */
    readonly inert?: boolean;
    /** How many levels a way between levels reaches each way it goes; 1 (the next) by default. */
    readonly reach?: number;
    /** A door stamp's door is a secret door (a wall to look at until found); a plain door by default. */
    readonly secretDoor?: boolean;
    /** A door stamp's door starts in this state, whatever its picture's (a shut slab locked); its picture's by default. */
    readonly doorState?: DoorState;
    /** Other modules' flags, written onto every document it generates (a door's lock and tests, a terminal's menu). */
    readonly flags?: ForeignFlags;
    /** Armed as a trap whatever its pack says: hidden from players, a card whispered to the GMs the first time a token moves onto it. */
    readonly trap?: boolean;
    /** The `#rrggbb` its tinted part takes, whatever its palette would pick (a tint mask's stamps only). */
    readonly tintColour?: string;
    /** A trap's word to the GM when it is set off: what it does and the test to call for. */
    readonly trapNote?: string;
    /** Its tile hidden from players until the GM shows it (a secret hatch), whatever its pack says. */
    readonly hidden?: boolean;
    /** Under a storey of its building: drawn on its own level only, never seen from the levels above; seen by default. */
    readonly covered?: boolean;
}

/** A placed stamp; its one point is the footprint centre. */
export interface StampFeature extends FeatureCommon {
    readonly type: 'stamp';
    /** Catalog key, `<moduleId>:<stamp id>`. */
    readonly stamp: string;
    /** The stamp's pack name at placement, for its documents' names. */
    readonly name: string;
    readonly variant: number;
    /** Module-served image URL of the current variant. */
    readonly src: string;
    /** Footprint size in scene px. */
    readonly width: number;
    readonly height: number;
    readonly rotation: number;
    readonly scale: number;
    /** Elevation above its level's floor (scene distance units). */
    readonly elevation: number;
    /** Scene px per grid square the stamp was placed at; converts behaviour radii given in grid units. */
    readonly gridSize: number;
    readonly behaviour: PlacedBehaviour;
    /** Traced outline loops as footprint fractions, for `alpha` occlusion; null when not traced. */
    readonly silhouette: Point[][] | null;
    /** The interior scene an enterable stamp leads into, or null. */
    readonly submap: SubmapLink | null;
    /** UUID of the Item Piles container token backing a container stamp, or null. */
    readonly pile: string | null;
    /** For a light switch, what it turns on and off; empty for every other stamp. */
    readonly switchTargets: readonly SwitchTarget[];
    /** For a building with its floors in this scene, the levels of its upper floors, bottom to top; empty otherwise. */
    readonly floors: readonly string[];
    /** What players read on it by hovering over it (a sign's words, a plaque's), or null. */
    readonly reads: string | null;
    /** Its reading is hidden from players until the GM reveals it (Note sheet); followed back from play. */
    readonly readsHidden: boolean;
    /** Drawn flipped left to right, before its turn: everything placed on its art (lights, outline) flips with it. */
    readonly mirror: boolean;
    /** How many levels its way between levels (a transition) reaches each way it goes: a spiral stair through a tower's every floor. */
    readonly reach: number;
    /** Its door is a secret door: a wall to look at until found. */
    readonly secretDoor: boolean;
    /** Other modules' flags on every document it generates; the engine carries them and never reads them. */
    readonly flags: ForeignFlags;
    /** Armed as a trap by its placement, whatever its pack says; kept armed through variant changes. */
    readonly trapped: boolean;
    /** The `#rrggbb` the GM chose for its tinted part, or null for its palette's seeded pick (`tools/tint.ts`). */
    readonly tintColour: string | null;
    /** A trap's word to the GM when it is set off (its card's note), or null. */
    readonly trapNote: string | null;
    /** Its tile hidden from players by its placement (a secret hatch), whatever its pack says; kept through variant changes. */
    readonly tileHidden: boolean;
    /** Under a storey of its building (a roof or rooms over it): its tile is on its own level only, never seen from those above. */
    readonly covered: boolean;
}

/** Grid size assumed for a persisted stamp that predates the field. */
const FALLBACK_GRID_SIZE = 100;

const NO_BEHAVIOUR: PlacedBehaviour = {
    light: null,
    occlusion: null,
    physical: null,
    door: null,
    doorState: null,
    transition: null,
    enterable: false,
    container: false,
};

/**
 * The behaviour a stamp carries in one variant (variant overrides applied).
 * Where its pack says nothing of what it hides, bars or slows, its role and
 * tags do (a tall shelf walled round, a table crossed at a cost; see
 * `physicsOf`); a pack's own word, `null` included, always wins.
 */
export function behaviourOf(stamp: CatalogStamp, index: number): PlacedBehaviour {
    const props = effectiveProperties(stamp, index);
    const role = composedRole(stamp);
    const derived = physicsOf(role, stamp.tags);
    const shadow = shadowOf(stamp, role);
    const variant = resolveVariant(stamp, index);
    // A pack's null (no terrain, no hazard in this variant) is its word too: only a field it never sets is the role's.
    const terrainUnsaid = stamp.terrain === undefined && variant.terrain === undefined;
    const hazardUnsaid = stamp.hazard === undefined && variant.hazard === undefined;
    // A chest or a locker holds things as Item Piles where its pack never says either way.
    const pile = stamp.container === undefined && variant.container === undefined && derived.container === true ? { type: 'container' as const } : props.pile;
    // Armed where its pack says so, else where its tags name it a trap; a sprung variant says it is not.
    const trap = variant.trap ?? stamp.trap ?? stamp.tags.includes(TRAP_TAG);
    return {
        light: props.light,
        occlusion: props.occlusion ?? derived.occlusion ?? null,
        physical: props.physical ?? derived.physical ?? null,
        door: stamp.door ?? null,
        doorState: props.doorState ?? null,
        transition: stamp.transition ?? null,
        enterable: stamp.enterable,
        container: pile !== null,
        pile,
        particles: props.particles,
        sound: props.sound,
        // An armed trap is hidden from players until it is sprung.
        tile: trap ? { ...(props.tile ?? derived.tile), hidden: true } : props.tile ?? derived.tile ?? null,
        surface: props.surface,
        terrain: terrainUnsaid ? derived.terrain ?? null : props.terrain,
        hazard: hazardUnsaid ? derived.hazard ?? null : props.hazard,
        trap,
        ways: [...props.ways],
        ...(shadow > 0 ? { shadow } : {}),
        ...tintOf(stamp, variant),
    };
}

/** A variant's tint and the mask it is drawn through; nothing without a mask, or where the variant says `tint: null`. */
function tintOf(stamp: CatalogStamp, variant: ReturnType<typeof resolveVariant>): Pick<PlacedBehaviour, 'tint'> {
    const tint = variant.tint === undefined ? stamp.tint : variant.tint;
    return tint === undefined || tint === null || variant.tintMask === undefined ? {} : { tint: { ...tint, mask: variant.tintMask } };
}

/** How tall a stamp stands for its drop shadow: its pack's own word (null: flat), else as its role and tags say. */
function shadowOf(stamp: CatalogStamp, role: ReturnType<typeof composedRole>): number {
    return stamp.shadow === undefined ? shadowStandOf(role, stamp.tags) : stamp.shadow ?? 0;
}

/** `behaviour` armed as a trap, its tile hidden from players until sprung, when `trap`; else as it is. */
function armed(behaviour: PlacedBehaviour, trap: boolean): PlacedBehaviour {
    return trap ? { ...behaviour, trap: true, tile: { ...behaviour.tile, hidden: true } } : behaviour;
}

/**
 * `behaviour` with its tile hidden from players when `secret`: a secret door's art would show where the wall should
 * read as plain wall (render tomb1130r24: a bulkhead half drawn on the gallery's side). Its wall stays the native
 * secret door; the GM sees the art and shows it when the door is found.
 */
function concealed(behaviour: PlacedBehaviour, secret: boolean): PlacedBehaviour {
    return secret ? { ...behaviour, tile: { ...behaviour.tile, hidden: true } } : behaviour;
}

/** The tag that names a stamp a trap (a pressure plate, a spike pit, a tripwire). */
const TRAP_TAG = 'trap';

/** Text for players to read, or null for none (nothing, or only blanks). */
// eslint-disable-next-line no-restricted-syntax -- boundary: reads persisted or placement text of any shape
function readsOf(v: unknown): string | null {
    return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** The same stamp with `reads` for players to read on hover, or nothing to read. */
export function withStampReads(stamp: StampFeature, reads: string | null): StampFeature {
    return { ...stamp, reads: readsOf(reads) };
}

/**
 * Scene distance units across one of `stamp`'s own squares (the square its pack's heights and offsets are given in):
 * its art's square at its true size, `stamp.gridSize` px, so 5 ft art stands 1.524 m a square on a 1 m grid. Without
 * the scene's px per square (0), the scene's own square.
 */
export function squareDistance(stamp: StampFeature, gridSize: number, gridDistance: number): number {
    return gridSize > 0 ? gridDistance * (stamp.gridSize / gridSize) : gridDistance;
}

/** A `#rrggbb` colour, or null for anything else. */
// eslint-disable-next-line no-restricted-syntax -- boundary: a persisted or asked-for colour, validated here
function tintColourOf(v: unknown): string | null {
    return typeof v === 'string' && parseCssHex(v) !== null ? v.toLowerCase() : null;
}

/** The same stamp with its tinted part in `colour`, or back to its palette's pick (null). */
export function withTintColour(stamp: StampFeature, colour: string | null): StampFeature {
    return { ...stamp, tintColour: tintColourOf(colour) };
}

/** The same stamp with its reading hidden from players, or revealed. */
export function withReadsHidden(stamp: StampFeature, hidden: boolean): StampFeature {
    return { ...stamp, readsHidden: hidden };
}

/** Place a catalog stamp. The footprint scales from the pack's reference grid to `gridSize`. */
export function makeStamp(id: string, stamp: CatalogStamp, placement: StampPlacement, gridSize: number): StampFeature {
    const variant = clampVariantIndex(stamp, placement.variant ?? stamp.defaultVariant);
    const image = resolveVariant(stamp, variant);
    const scale = placement.scale ?? 1;
    const rect = computeTilePlacement({
        variant: image,
        x: placement.x,
        y: placement.y,
        gridSize,
        referenceGridSize: stamp.referenceGridSize,
        scale,
        snap: placement.snap ?? false,
    });
    // The placed point is where the variant's anchor stands (its centre, unless a hinge is said): the centre lies off it.
    const rotation = placement.rotation ?? 0;
    const mirror = placement.mirror === true;
    const anchor = boxPoint({ centre: { x: 0, y: 0 }, width: rect.width, height: rect.height, rotation }, anchorOf(image.anchor, mirror));
    const drawn = placement.inert === true ? NO_BEHAVIOUR : behaviourOf(stamp, variant);
    // A door asked of art that is no door (a rubble heap across a collapsed tunnel) makes it one: its wall across its
    // long axis, opened in play once the way is cleared (operator 2026-11-30: "A collapsed tunnel that needs to be
    // cleared").
    const asked = placement.secretDoor === true || placement.doorState !== undefined;
    const behaviour = asked && !drawn.door && placement.inert !== true ? { ...drawn, door: { type: 'door' as const } } : drawn;
    return {
        type: 'stamp',
        id,
        stamp: stamp.key,
        name: stamp.name,
        variant,
        src: image.image,
        points: [{ x: rect.x + rect.width / 2 - anchor.x, y: rect.y + rect.height / 2 - anchor.y }],
        width: rect.width,
        height: rect.height,
        rotation,
        scale,
        elevation: placement.elevation ?? 0,
        gridSize,
        // A door asked to start in another state than its picture's (a shut slab locked) starts so; a piece asked to be
        // a trap is armed (and hidden) whatever its pack says.
        behaviour: concealed(
            armed(behaviour.door && placement.doorState !== undefined ? { ...behaviour, doorState: placement.doorState } : behaviour, placement.trap === true),
            placement.secretDoor === true || placement.hidden === true,
        ),
        silhouette: null,
        submap: null,
        pile: null,
        switchTargets: [],
        floors: [],
        reads: readsOf(placement.reads),
        readsHidden: placement.readsHidden === true,
        mirror,
        reach: placement.reach ?? 1,
        secretDoor: placement.secretDoor === true,
        flags: placement.flags ?? NO_FLAGS,
        trapped: placement.trap === true,
        tintColour: tintColourOf(placement.tintColour),
        trapNote: readsOf(placement.trapNote),
        tileHidden: placement.hidden === true,
        covered: placement.covered === true,
        ...NEW_FEATURE,
    };
}

/** The middle of an image, where it stands on its placed point unless its variant says another `anchor`. */
const IMAGE_CENTRE: Point = { x: 0.5, y: 0.5 };

/** A variant's anchor as a fraction of its image as drawn (a mirrored image's runs from its other side). */
function anchorOf(anchor: Point | undefined, mirror: boolean): Point {
    const at = anchor ?? IMAGE_CENTRE;
    return mirror ? { x: 1 - at.x, y: at.y } : at;
}

/** The footprint centre. */
export function stampCentre(feature: StampFeature): Point {
    return feature.points[0] ?? { x: 0, y: 0 };
}

/** Switch to another variant, keeping where its anchor stands (the centre, unless a hinge is said), rotation and scale. */
export function withStampVariant(feature: StampFeature, stamp: CatalogStamp, index: number, gridSize: number): StampFeature {
    const at = stampPoint(feature, resolveVariant(stamp, feature.variant).anchor ?? IMAGE_CENTRE);
    const placed = makeStamp(
        feature.id,
        stamp,
        { stamp: stamp.key, variant: index, x: at.x, y: at.y, scale: feature.scale, rotation: feature.rotation, mirror: feature.mirror, reach: feature.reach },
        gridSize,
    );
    // Only what the variant decides changes; everything else the stamp carries (its links, pile, documents, level…) stays.
    return {
        ...feature,
        name: placed.name,
        variant: placed.variant,
        src: placed.src,
        points: placed.points,
        width: placed.width,
        height: placed.height,
        gridSize: placed.gridSize,
        behaviour: concealed(armed(placed.behaviour, feature.trapped), feature.secretDoor || feature.tileHidden),
        silhouette: placed.silhouette,
    };
}

/** Move, resize or rotate the footprint (e.g. after the GM edits the tile natively). */
export function withStampFrame(
    feature: StampFeature,
    frame: { readonly centre: Point; readonly width: number; readonly height: number; readonly rotation: number },
): StampFeature {
    return { ...feature, points: [{ x: frame.centre.x, y: frame.centre.y }], width: frame.width, height: frame.height, rotation: frame.rotation };
}

/**
 * A point given as fractions of the footprint (0,0 = top-left, 1,1 = bottom-right
 * of the unrotated image) in world coordinates, with the stamp's rotation applied.
 */
export function stampPoint(feature: StampFeature, fraction: Point): Point {
    // A mirrored stamp's art runs right to left: a point on it lies as far from its right edge as it was from its left.
    return boxPoint(stampBox(feature), feature.mirror ? { x: 1 - fraction.x, y: fraction.y } : fraction);
}

/** The stamp's footprint as a box about its centre. */
function stampBox(feature: StampFeature): OrientedRectangle {
    return { centre: stampCentre(feature), width: feature.width, height: feature.height, rotation: feature.rotation };
}

/** A door stamp's wall: through the centre along the footprint's long side, so a door image spans its doorway. */
export function stampDoorAxis(feature: StampFeature): { readonly a: Point; readonly b: Point } {
    return feature.width >= feature.height
        ? { a: stampPoint(feature, { x: 0, y: 0.5 }), b: stampPoint(feature, { x: 1, y: 0.5 }) }
        : { a: stampPoint(feature, { x: 0.5, y: 0 }), b: stampPoint(feature, { x: 0.5, y: 1 }) };
}

/** The footprint's four corners, clockwise from top-left, with rotation applied about the centre. */
export function stampCorners(feature: StampFeature): Point[] {
    return boxCorners(stampBox(feature));
}

// eslint-disable-next-line no-restricted-syntax -- boundary: validates a persisted behaviour snapshot; an unreadable one degrades to inert rather than dropping the stamp (which would orphan its tile)
function parseBehaviour(v: unknown): PlacedBehaviour {
    const result = placedBehaviourSchema.safeParse(v);
    return result.success ? result.data : NO_BEHAVIOUR;
}

// eslint-disable-next-line no-restricted-syntax -- boundary: validates a persisted silhouette (loops of points); anything unreadable means untraced
function parseSilhouette(v: unknown): Point[][] | null {
    if (!Array.isArray(v)) {
        return null;
    }
    const loops = v.map((loop) => (Array.isArray(loop) ? loop.filter(isPoint).map((p) => ({ x: p.x, y: p.y })) : [])).filter((loop) => loop.length >= 3);
    return loops.length > 0 ? loops : null;
}

// eslint-disable-next-line no-restricted-syntax -- boundary: parses one untyped scene-flag entry, validating shape and returning a narrow StampFeature or null
export function parseStamp(v: unknown): StampFeature | null {
    if (!isRecord(v) || v['type'] !== 'stamp' || typeof v['id'] !== 'string' || typeof v['stamp'] !== 'string' || typeof v['src'] !== 'string') {
        return null;
    }
    const centre = Array.isArray(v['points']) ? v['points'].find(isPoint) : undefined;
    const width = numberOr(v['width'], 0);
    const height = numberOr(v['height'], 0);
    if (!centre || width <= 0 || height <= 0) {
        return null;
    }
    return {
        type: 'stamp',
        id: v['id'],
        stamp: v['stamp'],
        // A stamp saved before names were kept falls back to its id within the pack.
        name: stringOrNull(v['name']) ?? v['stamp'].slice(v['stamp'].indexOf(':') + 1),
        variant: Math.max(0, Math.trunc(numberOr(v['variant'], 0))),
        src: v['src'],
        points: [{ x: centre.x, y: centre.y }],
        width,
        height,
        rotation: numberOr(v['rotation'], 0),
        scale: numberOr(v['scale'], 1),
        elevation: numberOr(v['elevation'], 0),
        gridSize: numberOr(v['gridSize'], FALLBACK_GRID_SIZE),
        behaviour: parseBehaviour(v['behaviour']),
        silhouette: parseSilhouette(v['silhouette']),
        submap: parseSubmapLink(v['submap']),
        pile: stringOrNull(v['pile']),
        switchTargets: parseSwitchTargets(v['switchTargets']),
        floors: stringArray(v['floors']),
        reads: readsOf(v['reads']),
        readsHidden: v['readsHidden'] === true,
        mirror: v['mirror'] === true,
        // A stamp saved before reaches were kept reaches the next level.
        reach: Math.max(1, Math.trunc(numberOr(v['reach'], 1))),
        secretDoor: v['secretDoor'] === true,
        flags: parseForeignFlags(v['flags']),
        trapped: v['trapped'] === true,
        tintColour: tintColourOf(v['tintColour']),
        trapNote: readsOf(v['trapNote']),
        tileHidden: v['tileHidden'] === true,
        // A stamp saved before coverings were kept is seen from above, as it always was.
        covered: v['covered'] === true,
        ...parseFeatureCommon(v),
    };
}
