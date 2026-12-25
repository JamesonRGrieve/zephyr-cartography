// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The composer: a map intent in, an ordinary scene spec out, seeded and
 * repeatable. Ground and outdoor zones are laid first, then roads and
 * rivers, then each building: its rooms laid out by purpose and adjacency,
 * walled, doored and furnished. What it could not do (rooms that do not
 * fit, adjacency it could not give, roles no loaded stamp fills) is reported
 * as problems, never thrown. Everything is placed in grid squares from the
 * map's top-left corner. Pure and unit-tested.
 */
import type { DoorSlot, Rect, RoomBuild, RoomCorner, Side } from '../generate/floor-plan';
import { OPPOSITE_SIDE, roomSpec } from '../generate/floor-plan';
import { type Random, seededRandom } from '../generate/random';
import { SCENE_SPEC_SCHEMA_VERSION, type SceneSpecInput } from '../generate/spec';
import { boundsOf } from '../geometry/bounds';
import type { Point } from '../geometry/spline';
import type { BiomeKind } from '../tools/biome';
import { DAYLIGHT_MAX_DARKNESS } from '../tools/daylight';
import { WALL_BAND_SQUARES } from '../tools/materials';
import { type Flight, flightFor, narrowestFlight, type StormDoorway, stormDoorway, wayDownOver, withStairTags } from './access';
import { chartMarks } from './chart-marks';
import { curtainFeatures, type GateDressing, moatOutlines } from './curtain';
import { grown } from './detour';
import { districtFeatures } from './district';
import { composeExterior, type LaidPath } from './exterior';
import { type Box, type ComposedStamp, furnishRoom, type RoomFloor } from './furnish';
import { hewnFeatures, joinNetworks, openIntoBuildings } from './hewn';
import { type BuildingIntent, type FixtureIntent, type MapIntent, mapDepth, mapHeight, WALL_SIDES, type ZoneIntent } from './intent';
import { type BuildingLayout, doorsOf } from './layout';
import { type LinkPlaces, linkFeatures, quietStairsUnderWays } from './links';
import { FACING_TURN } from './named';
import { drawPlaceholders, isPlaceholder, missing, placeholder, withPlaceholders } from './placeholders';
import { platformFeatures } from './platform';
import { NO_PREFERENCES, narrowedIndex, type Preferences, roomPlace } from './preferences';
import { type ComposeProblem, distinctProblems } from './problems';
import { drawnAs, givesLight, offColdGround, type RoleIndex, type RoleStamp, strewable, withoutFactions } from './roles';
import { flawsOf, layOutStoreys, type Storeys, type Well, type Wells } from './storeys';
import { tokenFeatures } from './tokens';
import { triggerFeatures } from './triggers';
import { type WindowSlot, windowSlots } from './windows';
import { woodEdges } from './wood-edges';

type FeatureInput = SceneSpecInput['features'][number];
type SceneSettingsInput = NonNullable<SceneSpecInput['scene']>;

/** A composed map: the spec to build, and what the composer could not do. */
export interface Composition {
    readonly spec: SceneSpecInput;
    readonly problems: readonly ComposeProblem[];
}

/** A building's footprint: where the intent puts it, else centred on the map. */
export function footprintOf(building: Pick<BuildingIntent, 'at' | 'width' | 'height'>, intent: Pick<MapIntent, 'width' | 'height'>): Rect {
    return {
        x: building.at?.x ?? Math.floor((intent.width - building.width) / 2),
        y: building.at?.y ?? Math.floor((intent.height - building.height) / 2),
        w: building.width,
        h: building.height,
    };
}

/** The sides of `rect` that are the footprint's outside walls. */
function outerSides(rect: Rect, footprint: Rect): Side[] {
    const sides: Side[] = [];
    if (rect.y === footprint.y) {
        sides.push('top');
    }
    if (rect.x + rect.w === footprint.x + footprint.w) {
        sides.push('right');
    }
    if (rect.y + rect.h === footprint.y + footprint.h) {
        sides.push('bottom');
    }
    if (rect.x === footprint.x) {
        sides.push('left');
    }
    return sides;
}

const stampFeature = (s: ComposedStamp): FeatureInput => ({
    type: 'stamp',
    stamp: s.stamp,
    x: s.x,
    y: s.y,
    rotation: s.rotation,
    ...(s.scale === undefined ? {} : { scale: s.scale }),
    ...(s.reads === undefined ? {} : { reads: s.reads }),
    ...(s.readsHidden === true ? { readsHidden: true } : {}),
    ...(s.mirror === true ? { mirror: true } : {}),
    ...(s.variant === undefined ? {} : { variant: s.variant }),
    ...(s.door === undefined ? {} : { door: s.door }),
    ...(s.flags === undefined ? {} : { flags: s.flags }),
    ...(s.trap === true ? { trap: true } : {}),
    ...(s.hidden === true ? { hidden: true } : {}),
    ...(s.trapNote === undefined ? {} : { trapNote: s.trapNote }),
});

/**
 * Lanes in a stairwell: one flight for a building of two floors, or a spiral
 * stair through any number (it winds on up from where it arrives); for more
 * floors of straight flights, a switchback of two side by side, each floor's
 * flight beside the one that arrives from below, so no two flights' ways
 * between floors overlap.
 */
const stairLanes = (stair: RoleStamp, floorsAbove: number): number => (floorsAbove > 1 && !winds(stair) ? 2 : 1);

/**
 * A spiral stair: seen the same from above as from below and turned like a
 * plan, so its steps on every floor are one stair climbing on from one spot
 * (operator 2026-10-03: a tower's middle floors drew two spirals side by side).
 */
const winds = (stair: RoleStamp): boolean => stair.tags.includes('spiral') && !stair.upright && footOf(stair) === null;

/** A building's name in problems, room keys and places: its key, else its place in the intent. */
export const buildingName = (building: BuildingIntent, index: number): string => building.key ?? `building-${index + 1}`;

/** A storey's name in problems and room keys: the building's own for the ground floor, else with its floor (above) or cellar (below). */
export function storeyName(called: string, storey: number): string {
    if (storey === 0) {
        return called;
    }
    return storey > 0 ? `${called}/floor-${storey + 1}` : `${called}/cellar-${-storey}`;
}

/** What composing a storey needs: its building, name in keys and problems, footprint, stamps, the floor it keeps clear, its level, and the time of day. */
interface StoreyContext {
    readonly building: BuildingIntent;
    readonly called: string;
    readonly footprint: Rect;
    readonly stamps: RoleIndex;
    /** What its rooms' named pieces draw from: `stamps`, and the art kept for pieces a map names. */
    readonly nameable: RoleIndex;
    readonly random: Random;
    /** Floor left clear on every storey: the stairwell. */
    readonly reserved: readonly Box[];
    readonly onLevel: { level?: string };
    readonly night: boolean;
    readonly preferences: Preferences;
    /** Faction settings kept to the rooms naming them (`withoutFactions`): strewn in no other room. */
    readonly confined: readonly string[];
    /** Under a roof on a map out of doors: the day kept out but through windows and outer doors. */
    readonly indoors: boolean;
    /** Windows in its outer walls (above ground, where the building has them). */
    readonly windowed: boolean;
    /** Above ground on a map out of doors: where a room may name its own window sides. */
    readonly windowable: boolean;
    /** Ground outside kept clear (a storm door's areaway and its approach): no window opens over it. */
    readonly keptClear: readonly Rect[];
}

/**
 * A roofed room's darkness, whatever the time of day: full, above the range a
 * scene's global light shines in (Foundry drops global light wherever a
 * region leaves the darkness outside its range), so the day falls only
 * through the room's windows and outer doors, and its lamps light the rest.
 * It ships switched off (operator, 2026-12-15, "Make it standard", after
 * players saw a tavern's rooms black in play: its few lamps lit little of
 * them), so the scene's light reaches every room; the GM switches a room's
 * darkness on from its region where a room should be dark.
 */
const KEEP_DAY_OUT = { kind: 'darkness', mode: 'override', modifier: 1, disabled: true } as const;

/**
 * The ground a window's art takes across its wall: as wide as the widest window art (`WINDOW_SPAN`) centred on its slot,
 * half a square either side of the wall line.
 */
function windowBox(slot: WindowSlot, room: Rect): Rect {
    const middle = slot.at + slot.width / 2;
    const along = { from: middle - WINDOW_SPAN / 2, span: WINDOW_SPAN };
    const line = { top: room.y, bottom: room.y + room.h, left: room.x, right: room.x + room.w }[slot.side];
    return slot.side === 'top' || slot.side === 'bottom'
        ? { x: along.from, y: line - 0.5, w: along.span, h: 1 }
        : { x: line - 0.5, y: along.from, w: 1, h: along.span };
}

/** Ground kept clear outside a storey: on the ground floor, a storm door's areaway and the square round it. */
const keptClearOn = (storey: number, doorway: StormDoorway | null): Rect[] => (storey === 0 && doorway ? [grown(doorway.areaway, STAIR_APPROACH)] : []);

/** Whether two rects share any area. */
const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** One storey's rooms and furniture. */
function composeStorey(layout: BuildingLayout, context: StoreyContext): { features: FeatureInput[]; problems: ComposeProblem[] } {
    const { building, called, footprint, stamps, nameable, random, reserved, onLevel, night, preferences, confined, indoors, windowed, windowable, keptClear } =
        context;
    const artOf = new Map([...stamps.values(), ...nameable.values()].flat().map((s) => [s.key, s]));
    const problems: ComposeProblem[] = layout.unmet.map(([room, other]) => ({ kind: 'not-beside', building: called, room, other }));
    const rooms: FeatureInput[] = [];
    const furniture: FeatureInput[] = [];
    // Doorways hung with door art: the art is the door (it is the native door in the gap), so each room's wall gaps there for
    // it, never runs on behind it (operator 2026-10-03: "The doors are fucking embedded in walls. The walls should gap
    // for the doors").
    const hung = new Map(
        layout.doors.flatMap((d) => {
            const rect = layout.rooms.find((r) => r.key === d.room)?.rect;
            const door = rect === undefined ? null : hungDoor(d.slot, rect, stamps, building.doorTags);
            return door === null ? [] : [[d, { ...door, ...onLevel }] as const];
        }),
    );
    for (const room of layout.rooms) {
        // Furnished inside its walls' inner faces: a composed building's walls are always drawn, half their thickness into the room.
        const inset = WALL_BAND_SQUARES / 2;
        const floor: RoomFloor = {
            key: room.key,
            purpose: room.intent.purpose,
            rect: { x: room.rect.x + inset, y: room.rect.y + inset, w: room.rect.w - 2 * inset, h: room.rect.h - 2 * inset },
            doors: doorsOf(layout, room.key),
            outer: outerSides(room.rect, footprint),
            entrance: layout.doors.find((d) => d.room === room.key && d.to === null)?.slot.side ?? null,
            fixtures: room.intent.fixtures,
            furnish: room.intent.furnish,
            grime: room.intent.grime,
        };
        // A chamfered room's cut corners are masonry: nothing stands in them.
        const chamfer = room.intent.chamfer ?? 0;
        // Where another room wraps a cut corner, the corner is solid masonry between them; against the open void it stays void.
        const others = layout.rooms.filter((r) => r.key !== room.key).map((r) => r.rect);
        const enclosed = (corner: readonly Point[]): boolean => {
            const [apex] = corner;
            return (
                apex !== undefined &&
                others.some((r) => [-1, 1].some((dx) => [-1, 1].some((dy) => inRect(r, { x: apex.x + dx * NUDGE, y: apex.y + dy * NUDGE }))))
            );
        };
        const cut = chamferCorners(room.rect, chamfer, room.intent.chamferAt);
        const corners = cut.filter(enclosed);
        const place = preferences.get(roomPlace(called, room.key));
        const preferred = narrowedIndex(nameable, place);
        // A faction kept to its own rooms is strewn only in them; the room's named pieces still draw it.
        const strewn = withoutFactions(
            narrowedIndex(stamps, place),
            confined.filter((faction) => !room.intent.factions.includes(faction)),
        );
        const furnished = furnishRoom(floor, strewn, random, [...reserved, ...cut.map(boundsOf)], preferred);
        // A swept hearth or an unlit lamp lights nothing: a room with no other keeps its own light by night.
        const glows = furnished.stamps.some((s) => {
            const art = artOf.get(s.stamp);
            return art !== undefined && givesLight(art, s.variant);
        });
        // Its own doorways, and each neighbour's into it as an opening in its side of the wall: the door is the neighbour's to draw.
        const slots = layout.doors.flatMap((d) => {
            if (hung.has(d) && d.room === room.key) {
                // Its art is the door: the wall gaps for it, an opening the art fills; a door to the outside still lets the day in.
                const gap = { ...d.slot, open: true, arch: true };
                return [indoors && d.to === null ? { ...gap, daylight: true } : gap];
            }
            if (d.room === room.key) {
                const animated = building.doorAnimation === null ? d.slot : { ...d.slot, animation: building.doorAnimation };
                // A door to the outside lets the day in while it stands open.
                return [indoors && d.to === null ? { ...animated, daylight: true } : animated];
            }
            if (d.to !== room.key) {
                return [];
            }
            // A secret door stays wall to look at from both sides; any other opens this room's side of the wall to it.
            const side = OPPOSITE_SIDE[d.slot.side];
            return [d.slot.secret === true ? { ...d.slot, side } : { ...d.slot, side, open: true, arch: true }];
        });
        rooms.push(...corners.map((points): FeatureInput => ({ type: 'region', biome: 'rock', texture: building.wall, sharp: true, points, ...onLevel })));
        // No window over ground kept clear outside: the Leaning Lantern's north window stood over its storm doors' areaway.
        // A room naming its window sides has them on those of its outer walls whatever the building says; else the building's.
        const outer = outerSides(room.rect, footprint);
        const asked = room.intent.windows;
        const windowSides = asked === null ? (windowed ? outer : []) : windowable ? outer.filter((side) => asked.includes(side)) : [];
        const windows =
            windowSides.length > 0
                ? windowSlots(room.rect, windowSides, slots, chamfer).filter((slot) => !keptClear.some((rect) => overlaps(windowBox(slot, room.rect), rect)))
                : [];
        furniture.push(...windows.flatMap((slot) => hungWindow(slot, room.rect, stamps) ?? []).map((w) => ({ ...w, ...onLevel })));
        rooms.push({
            ...roomSpec(
                room.rect,
                [...slots, ...windows],
                { floor: room.intent.floor ?? building.floor, wall: building.wall, wallKind: building.wallKind, ceiling: true },
                chamfer,
                room.intent.chamferAt,
            ),
            key: `${called}:${room.key}`,
            // By night a room is lit by its hearth and lamps, not a flat light; one with neither keeps its own.
            lit: !(night && glows),
            // Under its roof the day never shines but through its windows and outer doors: the scene's global light is kept out.
            ...(indoors ? { effects: [KEEP_DAY_OUT] } : {}),
            ...onLevel,
        });
        furniture.push(...furnished.stamps.map((s) => ({ ...stampFeature(s), ...onLevel })));
        problems.push(...furnished.missing.flatMap((role) => missing(role, `${called}/${room.key}`, stamps.get(role)?.[0]) ?? []));
        problems.push(...furnished.boxed.map((piece) => ({ kind: 'placeholder' as const, piece, wantedIn: `${called}/${room.key}` })));
        problems.push(...furnished.crowded.map((piece) => ({ kind: 'no-room' as const, piece, wantedIn: `${called}/${room.key}` })));
        problems.push(...furnished.borrowed.map((role) => ({ kind: 'borrowed-art' as const, role, wantedIn: `${called}/${room.key}` })));
    }
    return { features: [...rooms, ...hung.values(), ...furniture], problems };
}

/** How far (squares) door art's width may differ from its doorway's and still hang there. */
const DOOR_FIT = 0.25;

/** The turn that stands a piece's back to each wall of a room. */
const BACK_TO_WALL: Readonly<Record<Side, number>> = { top: 0, right: 90, bottom: 180, left: 270 };

/**
 * Door art hung in the doorway `slot` of a room over `rect`: top-down art
 * with a door, carrying one of `tags` (any, when none), as wide as the
 * doorway give or take; laid along the wall across the doorway, scaled to
 * its width, in the variant showing its state (open where the doorway stands
 * open, else closed). None for an archway, a secret door (wall to look at)
 * or where no such art is loaded: the room then draws the doorway itself.
 */
function hungDoor(slot: DoorSlot, rect: Rect, stamps: RoleIndex, tags: readonly string[]): FeatureInput | null {
    if (slot.arch === true || slot.secret === true) {
        return null;
    }
    const width = slot.width ?? 1;
    const fits = (stamps.get('door') ?? []).filter(
        (s) =>
            !s.upright &&
            s.doorStates !== undefined &&
            !isPlaceholder(s.key) &&
            (tags.length === 0 || tags.some((t) => s.tags.includes(t))) &&
            Math.abs(s.width - width) <= DOOR_FIT,
    );
    const art = [...fits].sort((a, b) => Math.abs(a.width - width) - Math.abs(b.width - width))[0];
    if (art === undefined) {
        return null;
    }
    const mid = slot.at + width / 2;
    const centre: Readonly<Record<Side, Point>> = {
        top: { x: mid, y: rect.y },
        bottom: { x: mid, y: rect.y + rect.h },
        left: { x: rect.x, y: mid },
        right: { x: rect.x + rect.w, y: mid },
    };
    const states = art.doorStates ?? {};
    // Art's door takes its state from the variant it shows: a locked doorway whose art draws no lock keeps the room's own door, which locks.
    if (slot.locked === true && states.locked === undefined) {
        return null;
    }
    const shown = slot.locked === true ? states.locked : slot.open === true ? states.open : undefined;
    const variant = shown ?? states.closed ?? 0;
    return {
        type: 'stamp',
        stamp: art.key,
        ...centre[slot.side],
        rotation: (BACK_TO_WALL[slot.side] + art.turn) % FULL_TURN,
        variant,
        scale: (art.scale ?? 1) * (width / art.width),
    };
}

/** Door art carrying one of `tags`, `width` squares wide, hung as in a room's top wall, then stood on `centre` and turned `rotation`. */
function doorArtAt(
    { width, open: ajar }: { readonly width: number; readonly open: boolean },
    centre: Point,
    rotation: number,
    stamps: RoleIndex,
    tags: readonly string[],
): FeatureInput | null {
    const door = hungDoor({ side: 'top', at: 0, width, open: ajar }, { x: 0, y: 0, w: width, h: 1 }, stamps, tags);
    return door?.type === 'stamp' ? { ...door, ...centre, rotation: ((door.rotation ?? 0) + rotation) % FULL_TURN } : null;
}

/** The ground a map's curtain gates show in their passages, and the door art hung in a gate that asks for some, as in a doorway. */
function gateDressing(intent: MapIntent, stamps: RoleIndex): GateDressing {
    const painted = intent.groundTexture !== null && /^floor\..+/u.test(intent.groundTexture) ? intent.groundTexture : null;
    return {
        ground: painted ?? intent.ground,
        hang: (gate, centre, rotation) =>
            gate.doorTags.length === 0 ? null : doorArtAt({ width: gate.width, open: gate.state === 'open' }, centre, rotation, stamps, gate.doorTags),
    };
}

/** Window art no deeper than this share of its width: a band laid along a wall, never a square symbol or a pane on a stand. */
const WINDOW_BAND = 0.5;

/** Window art no wider than this, in squares: a window and the wall either side of it, never a whole frontage. */
const WINDOW_SPAN = 2.5;

/** Tags of window art showing it broken, for a ruin, never a lived-in building's window. */
const BROKEN_WINDOW: readonly string[] = ['shattered', 'broken', 'smashed', 'boarded'];

/**
 * Window art set in the window `slot` of a room over `rect` (2026-12-03, Saltmere Docks: a tavern's window onto the stair
 * showed nothing in its wall): top-down art tagged `window`, a band along a wall, whole, centred on the slot and laid
 * along the wall with its back outward, in a picture standing open where one is (a window lets the day in). None where
 * no such art is loaded: the wall's own window stays as it is.
 */
function hungWindow(slot: WindowSlot, rect: Rect, stamps: RoleIndex): FeatureInput | null {
    const art = [...stamps.values()]
        .flat()
        .filter(
            (s) =>
                !s.upright &&
                !isPlaceholder(s.key) &&
                s.tags.includes('window') &&
                !s.tags.some((t) => BROKEN_WINDOW.includes(t)) &&
                s.height <= s.width * WINDOW_BAND &&
                s.width <= WINDOW_SPAN,
        )
        .sort((a, b) => a.key.localeCompare(b.key))[0];
    if (art === undefined) {
        return null;
    }
    const mid = slot.at + slot.width / 2;
    const centre: Readonly<Record<Side, Point>> = {
        top: { x: mid, y: rect.y },
        bottom: { x: mid, y: rect.y + rect.h },
        left: { x: rect.x, y: mid },
        right: { x: rect.x + rect.w, y: mid },
    };
    const opened = (art.states ?? []).findIndex((state) => /\bopen\b/u.test(state));
    return {
        type: 'stamp',
        stamp: art.key,
        ...centre[slot.side],
        rotation: (BACK_TO_WALL[slot.side] + art.turn) % FULL_TURN,
        ...(opened >= 0 ? { variant: opened } : art.variant === undefined ? {} : { variant: art.variant }),
        ...(art.scale === undefined ? {} : { scale: art.scale }),
    };
}

/** Degrees in a full turn. */
const FULL_TURN = 360;

/** The triangles a chamfer of `c` squares cuts from `rect`'s corners `at`, each with its apex (the rect's corner) first; none for square corners. */
function chamferCorners({ x, y, w, h }: Rect, c: number, at: readonly RoomCorner[]): Point[][] {
    if (c <= 0) {
        return [];
    }
    const triangles: Readonly<Record<RoomCorner, Point[]>> = {
        'top-left': [
            { x, y },
            { x: x + c, y },
            { x, y: y + c },
        ],
        'top-right': [
            { x: x + w, y },
            { x: x + w, y: y + c },
            { x: x + w - c, y },
        ],
        'bottom-right': [
            { x: x + w, y: y + h },
            { x: x + w - c, y: y + h },
            { x: x + w, y: y + h - c },
        ],
        'bottom-left': [
            { x, y: y + h },
            { x, y: y + h - c },
            { x: x + c, y: y + h },
        ],
    };
    return at.map((corner) => triangles[corner]);
}

/**
 * A storey above the ground over only part of the footprint (a commander's
 * office over its stair core): the rest is flat roof in `texture` over the
 * storey `below`, never a view down into its rooms; drawn first, under the
 * storey's own rooms. It follows each room below, cut corners cut, never the
 * footprint's rectangle, which would roof the void beside a tapered hull's
 * bow. None for a whole storey, or with no storey below (the ground, a
 * cellar, or one that did not fit).
 */
function roofOf(
    layout: BuildingLayout,
    below: BuildingLayout | null,
    {
        footprint,
        texture,
        onLevel,
        build,
    }: { readonly footprint: Rect; readonly texture: string; readonly onLevel: { readonly level?: string }; readonly build: RoomBuild },
): FeatureInput[] {
    if (!below || covers(layout, footprint)) {
        return [];
    }
    return below.rooms.map(
        (r): FeatureInput => ({
            type: 'region',
            biome: 'rock',
            texture,
            sharp: true,
            points: roomSpec(r.rect, [], build, r.intent.chamfer ?? 0, r.intent.chamferAt).points,
            ...onLevel,
        }),
    );
}

/** The texture of a building's flat roof under a partial storey: its own `roof`, else its wall material. */
const roofTextureOf = (building: { readonly roof?: string | undefined; readonly wall: string }): string => building.roof ?? building.wall;

/** The layout of the storey under an upper `storey`; null for the ground, a cellar, or one that did not fit. */
const storeyBelow = (storeys: Storeys, storey: number): BuildingLayout | null =>
    storey === 1 ? storeys.ground : storey > 1 ? storeys.floors[storey - 2] ?? null : null;

/** Whether `layout`'s rooms, which never overlap, cover the whole of `footprint`. */
const covers = (layout: BuildingLayout, footprint: Rect): boolean =>
    layout.rooms.reduce((area, r) => area + r.rect.w * r.rect.h, 0) >= footprint.w * footprint.h;

/** Squares off a corner at which to look for a room wrapping it. */
const NUDGE = 0.01;

/** Whether `p` lies inside `r`. */
const inRect = (r: Rect, p: Point): boolean => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;

/** A storey's level: its key on a map with levels, else none. */
type LevelOf = (storey: number) => { level?: string };

/** What composing a building needs from the map: its stamps, randomness, the level of each storey, the time of day and the stamps chosen for each place. */
interface MapContext {
    readonly stamps: RoleIndex;
    /** What its named pieces draw from: `stamps`, and the art kept for pieces a map names. */
    readonly nameable: RoleIndex;
    readonly random: Random;
    readonly levelOf: LevelOf;
    readonly night: boolean;
    readonly preferences: Preferences;
    /** Faction settings kept to the rooms naming them. */
    readonly confined: readonly string[];
    /** The map's cellar levels: the deepest building's cellars. */
    readonly depth: number;
    /** The map is out of doors (a battlemap with ground): its buildings keep the day out but through windows and outer doors. */
    readonly outdoor: boolean;
}

/**
 * Whether `building`'s storey has another over it (its rooms, or roof where it stops short): what stands on it is
 * hidden beneath that storey, so it is drawn on its own level only. The top storey is open to the sky; a cellar (below
 * 0) is seen from no storey above, so it needs no covering.
 */
const coveredIn =
    (building: BuildingIntent) =>
    (storey: number): boolean =>
        storey >= 0 && storey < building.floors.length;

/**
 * A way's flights, one on each storey but the top of its run, each in the
 * lane beside the one below; in a well lying turned, the flights turned a
 * quarter with it, their lanes down it rather than across. Over each, the
 * floor above shows the way down: `wayDown` (a ladder's well) fitted to the
 * opening, else a dark frame. A flight drawn only as a way down seen from
 * above stands in the floor above, the way between the floors, and a
 * labelled box stands where it rises from, for want of its foot's art.
 */
function flights(
    way: { readonly stair: RoleStamp; readonly wayDown: RoleStamp | undefined },
    well: Well,
    run: { readonly count: number; readonly lowest: number; readonly covered: (storey: number) => boolean },
    levelOf: LevelOf,
): FeatureInput[] {
    const { stair, wayDown } = way;
    const { count, lowest, covered } = run;
    if (winds(stair) && count > 1) {
        return spiral(stair, well, run, levelOf);
    }
    const lanes = stairLanes(stair, count);
    return Array.from({ length: count }, (_, n): FeatureInput[] => {
        const lane = (n % lanes) * stair.width + stair.width / 2;
        const [x, y] = well.turned ? [well.x + well.w / 2, well.y + lane] : [well.x + lane, well.y + well.h / 2];
        const [width, height] = well.turned ? [stair.height, stair.width] : [stair.width, stair.height];
        const turned = well.turned ? QUARTER_TURN : 0;
        const above = levelOf(lowest + n + 1);
        const rotation = (stair.turn + turned) % FULL_TURN;
        const foot = footOf(stair);
        if (foot !== null) {
            const box = placeholder('stairs', foot, width, height);
            return [
                { type: 'stamp', ...drawnAs(stair), x, y, rotation, ...above },
                { type: 'stamp', stamp: box.key, x, y, ...levelOf(lowest + n) },
            ];
        }
        // Where it comes up, the floor above is open: the way down seen from above, its own art, else a dark hatchway, framed.
        const opening: FeatureInput = wayDown
            ? {
                  type: 'stamp',
                  ...drawnAs(wayDown),
                  x,
                  y,
                  rotation: (wayDown.turn + turned) % FULL_TURN,
                  scale: (wayDown.scale ?? 1) * Math.min(stair.width / wayDown.width, stair.height / wayDown.height),
                  // The flight below is the way between the floors; this only shows it.
                  inert: true,
                  // Set in its storey's floor: under another storey it is drawn on its own level only, as that storey's
                  // own pieces are, or a cellar's trapdoor in a taproom shows through the guest rooms over it.
                  ...(covered(lowest + n + 1) ? { covered: true } : {}),
                  ...above,
              }
            : { type: 'shape', kind: 'rectangle', x, y, width, height, stroke: OPENING.stroke, fill: OPENING.fill, ...above };
        return [{ type: 'stamp', ...drawnAs(stair), x, y, rotation, ...levelOf(lowest + n) }, opening];
    }).flat();
}

/**
 * The flights a building's stair tags choose (`ways`), and what it falls back on
 * where they find no well (`spare`): any flight of the material named, in any
 * picture, as the state asked may be drawn only on the flight that found none.
 */
function stairChoices(stamps: RoleIndex, building: BuildingIntent): { ways: RoleIndex; spare: RoleIndex } {
    return {
        ways: withStairTags(stamps, building.stairTags, building.stairState ?? undefined),
        spare: withStairTags(stamps, building.stairTags, undefined, false),
    };
}

/**
 * The flights down into a building's cellars, standing in `cellarWell`, with
 * their problems; where its cellar is secret, what shows the way down on the
 * ground floor is hidden from players, and where it is sealed the top flight,
 * the one up to the ground floor, is left out.
 */
function cellarFlights(
    down: Flight | null,
    cellarWell: Storeys['cellarWell'],
    building: BuildingIntent,
    called: string,
    map: { readonly stamps: RoleIndex; readonly levelOf: LevelOf },
): { features: FeatureInput[]; problems: ComposeProblem[] } {
    if (!down?.stair || !cellarWell) {
        return { features: [], problems: [] };
    }
    const laid = flights(
        { stair: down.stair, wayDown: wayDownOver(down.stair, map.stamps) },
        cellarWell,
        { count: building.cellars.length - (building.cellarSealed ? 1 : 0), lowest: -building.cellars.length, covered: coveredIn(building) },
        map.levelOf,
    );
    return {
        features: building.cellarHidden ? laid.map((f) => hiddenOn(f, map.levelOf(0))) : laid,
        problems: footProblems(down.stair, `${called}/cellar`),
    };
}

/**
 * `feature` hidden from players when it stands on `on` (a secret cellar's hatch on the ground floor, card 425): a
 * stamp's tile, a drawn opening's shape. Its way between the levels stays, for the GM's region layer alone.
 */
function hiddenOn(feature: FeatureInput, on: { level?: string }): FeatureInput {
    if (feature.type !== 'stamp' && feature.type !== 'shape') {
        return feature;
    }
    return feature.level === on.level ? { ...feature, hidden: true } : feature;
}

/**
 * A spiral stair through `run.count` floors from one spot: the one way
 * between them all stands on the lowest, reaching every floor above it, and
 * each floor above shows its steps winding on (`inert`).
 */
function spiral(stair: RoleStamp, well: Well, run: { readonly count: number; readonly lowest: number }, levelOf: LevelOf): FeatureInput[] {
    const [x, y] = well.turned ? [well.x + well.w / 2, well.y + stair.width / 2] : [well.x + stair.width / 2, well.y + well.h / 2];
    const rotation = (stair.turn + (well.turned ? QUARTER_TURN : 0)) % FULL_TURN;
    const steps = (n: number, way: { readonly reach: number } | { readonly inert: true }): FeatureInput => ({
        type: 'stamp',
        ...drawnAs(stair),
        x,
        y,
        rotation,
        ...way,
        ...levelOf(run.lowest + n),
    });
    return [steps(0, { reach: run.count }), ...Array.from({ length: run.count }, (_, n) => steps(n + 1, { inert: true }))];
}

/** Squares kept clear before each end of a stairwell: room to step off the flight at its foot, and onto it at its head. */
const STAIR_APPROACH = 1;

/**
 * A stairwell and the floor kept clear before both its ends, along the way
 * its flights climb (across a turned well): whichever end the art's foot is
 * at, nothing stands where a token steps off or onto the stair. An end
 * against a wall keeps only wall clear.
 */
export function withApproaches(well: Well): Box[] {
    const { x, y, w, h } = well;
    const ends: Box[] = well.turned
        ? [
              { x: x - STAIR_APPROACH, y, w: STAIR_APPROACH, h },
              { x: x + w, y, w: STAIR_APPROACH, h },
          ]
        : [
              { x, y: y - STAIR_APPROACH, w, h: STAIR_APPROACH },
              { x, y: y + h, w, h: STAIR_APPROACH },
          ];
    return [well, ...ends];
}

/**
 * For `stair` drawn only as a way down seen from above (a ladder's hatch),
 * not as the flight that climbs, the label of the box standing where it
 * rises from: its kind, going up (`ladder up`); null for a flight that climbs.
 */
const footOf = (stair: RoleStamp): string | null => (stair.climb?.direction === 'down' ? `${stair.climb.kind} up` : null);

/** The labelled box a building's flights of `stair` leave for want of their foot's art, in `wantedIn`. */
function footProblems(stair: RoleStamp, wantedIn: string): ComposeProblem[] {
    const foot = footOf(stair);
    return foot === null ? [] : [{ kind: 'placeholder', piece: foot, wantedIn }];
}

/** Degrees in a quarter turn. */
const QUARTER_TURN = 90;

/** How an opening in the floor above a flight is drawn: near black, framed in dark timber. */
const OPENING = {
    stroke: { colour: '#4a3220', width: 4, alpha: 1 },
    fill: { colour: '#140d08', alpha: 0.9 },
} as const;

/**
 * `building`'s storeys round wells for the flights `asked`; where they come
 * out flawed (a broad stairwell in a small stair core finds no well, a long
 * flight fits between no corridor's doorways and lands in a bedroom), laid
 * out again round the narrowest flights of the same kinds among `spare`
 * (every flight its stair tags allow, not only the best matched), kept where
 * that lays better.
 */
function laidOut(
    building: BuildingIntent,
    footprint: Rect,
    asked: { readonly up: Flight | null; readonly down: Flight | null },
    map: MapContext,
    spare: RoleIndex,
): { up: Flight | null; down: Flight | null; storeys: Storeys | null } {
    const lay = (ways: typeof asked): Storeys | null =>
        layOutStoreys(
            building,
            footprint,
            { up: wellFor(ways.up?.stair, building.floors.length), down: wellFor(ways.down?.stair, building.cellars.length) },
            map.random,
        );
    // A flight with no well is the worst flaw; then each room cut off from one it opens onto, and a landing in a bedroom.
    const flaws = (ways: typeof asked, laid: Storeys | null): number => {
        if (laid === null) {
            return Number.POSITIVE_INFINITY;
        }
        const unwelled = (ways.up?.stair !== undefined && laid.stairwell === null) || (ways.down?.stair !== undefined && laid.cellarWell === null);
        return (unwelled ? UNWELLED_FLAWS : 0) + flawsOf(laid);
    };
    const storeys = lay(asked);
    const flawed = flaws(asked, storeys);
    const narrow = { up: asked.up && narrowestFlight(asked.up, spare), down: asked.down && narrowestFlight(asked.down, spare) };
    const narrower = narrow.up?.stair !== asked.up?.stair || narrow.down?.stair !== asked.down?.stair;
    if (flawed === 0 || !narrower) {
        return { ...asked, storeys };
    }
    // A long straight flight that fits between no doorways of a corridor: the narrowest flight of its kind, where that lays better.
    const retried = lay(narrow);
    return flaws(narrow, retried) < flawed ? { ...narrow, storeys: retried } : { ...asked, storeys };
}

/** What a flight without a well counts against its storeys: more than every other flaw a layout can have. */
const UNWELLED_FLAWS = 1000;

/** The size of the well a way of `count` flights of `stair` needs, or null without one. */
const wellFor = (stair: RoleStamp | undefined, count: number): Wells['up'] =>
    stair && count > 0 ? { w: stair.width * stairLanes(stair, count), h: stair.height } : null;

/** The top cellar with the storm door's own door through its wall. */
function withStormDoor(layout: BuildingLayout, doorway: StormDoorway): BuildingLayout {
    const { through } = doorway;
    const across = through.side === 'top' || through.side === 'bottom';
    // The room inside the wall at the door: the one whose edge on that side holds the door's square.
    const room = layout.rooms.find((r) => {
        const edge = { top: r.rect.y, bottom: r.rect.y + r.rect.h, left: r.rect.x, right: r.rect.x + r.rect.w }[through.side];
        const areaway = doorway.areaway;
        const wall = { top: areaway.y + areaway.h, bottom: areaway.y, left: areaway.x + areaway.w, right: areaway.x }[through.side];
        const [lo, hi] = across ? [r.rect.x, r.rect.x + r.rect.w] : [r.rect.y, r.rect.y + r.rect.h];
        return edge === wall && through.at >= lo && through.at + 1 <= hi;
    });
    return room ? { ...layout, doors: [...layout.doors, { room: room.key, to: AREAWAY, slot: through }] } : layout;
}

/** The storm door's areaway's key among a building's rooms. */
const AREAWAY = 'areaway';

/**
 * One building's storeys, rooms, furniture and flights, or a problem when
 * its ground floor's rooms cannot fit; `called` names it in its rooms' keys
 * and in problems. Floors stand above the ground floor and cellars below
 * it, each way round a well of its own; storm doors lead into the top
 * cellar from outside, through an areaway annexed to the building.
 */
function composeBuilding(
    building: BuildingIntent,
    called: string,
    footprint: Rect,
    map: MapContext,
): { features: FeatureInput[]; problems: ComposeProblem[]; ground: BuildingLayout | null; annexes: Rect[]; clear: Rect[] } {
    const { stamps, nameable, random, levelOf, night, preferences, confined, depth, outdoor } = map;
    // Windows in a building's outer walls out of doors, where it has them; cellars are below ground, with none.
    const windowableOn = (storey: number): boolean => outdoor && storey >= 0;
    const windowedOn = (storey: number): boolean => windowableOn(storey) && building.windows;
    const { ways, spare } = stairChoices(stamps, building);
    // A flight must not open onto a level beneath where it climbs from: the map's cellar levels lie under every ground floor.
    const asked = {
        up: building.floors.length > 0 ? flightFor(building.floorAccess, ways, random, { wantedIn: called, below: depth > 0 }) : null,
        down:
            building.cellars.length > 0
                ? flightFor(building.cellarAccess, ways, random, { wantedIn: `${called}/cellar`, below: depth > building.cellars.length })
                : null,
    };
    const { up, down, storeys } = laidOut(building, footprint, asked, { ...map, stamps: ways }, spare);
    if (!storeys) {
        return {
            features: [],
            problems: [{ kind: 'rooms-do-not-fit', building: called, width: building.width, height: building.height }],
            ground: null,
            annexes: [],
            clear: [],
        };
    }
    const { stairwell, cellarWell } = storeys;
    const doorway =
        building.stormDoor !== null && building.cellars.length > 0
            ? stormDoorway(building.stormDoor, footprint, stamps, random, { wantedIn: `${called}/storm-door`, below: depth > 1 })
            : null;
    const features: FeatureInput[] = [];
    const problems: ComposeProblem[] = [...(up?.problems ?? []), ...(down?.problems ?? []), ...(doorway?.problems ?? [])];
    // The ground floor keeps both wells clear, a floor the one up, a cellar the one down.
    const reservedOn = (storey: number): Box[] => [
        ...(storey >= 0 && stairwell ? withApproaches(stairwell) : []),
        ...(storey <= 0 && cellarWell ? withApproaches(cellarWell) : []),
    ];
    const storeyList: [number, BuildingLayout | null][] = [
        [0, storeys.ground],
        ...storeys.floors.map((layout, n): [number, BuildingLayout | null] => [n + 1, layout]),
        ...storeys.cellars.map((layout, n): [number, BuildingLayout | null] => [
            -(n + 1),
            layout && doorway && n === 0 ? withStormDoor(layout, doorway) : layout,
        ]),
    ];
    for (const [storey, layout] of storeyList) {
        const storeyCalled = storeyName(called, storey);
        if (!layout) {
            problems.push({ kind: 'rooms-do-not-fit', building: storeyCalled, width: building.width, height: building.height });
            continue;
        }
        const below = storeyBelow(storeys, storey);
        const build = { floor: building.floor, wall: building.wall, wallKind: building.wallKind, ceiling: true };
        features.push(...roofOf(layout, below, { footprint, texture: roofTextureOf(building), onLevel: levelOf(storey), build }));
        const composed = composeStorey(layout, {
            building,
            called: storeyCalled,
            footprint,
            stamps,
            nameable,
            random,
            reserved: reservedOn(storey),
            onLevel: levelOf(storey),
            night,
            preferences,
            confined,
            indoors: outdoor,
            windowed: windowedOn(storey),
            windowable: windowableOn(storey),
            keptClear: keptClearOn(storey, doorway),
        });
        // A storey with another over it (its rooms, or roof where it stops short) is hidden beneath it: its pieces are drawn
        // on their own level only, or what stands astride its walls (shutters, doors) shows past the edge of the roof above.
        const covered = coveredIn(building)(storey);
        features.push(...(covered ? composed.features.map((f) => (f.type === 'stamp' ? { ...f, covered: true } : f)) : composed.features));
        problems.push(...composed.problems);
    }
    if (up?.stair && !stairwell) {
        problems.push({ kind: 'no-stairwell', building: called });
    }
    if (down?.stair && !cellarWell) {
        problems.push({ kind: 'no-stairwell', building: `${called}/cellar` });
    }
    // Each flight stands on the lower storey and climbs to the one above: up from the ground floor, up from each cellar.
    if (up?.stair && stairwell) {
        problems.push(...footProblems(up.stair, called));
        features.push(
            ...flights(
                { stair: up.stair, wayDown: wayDownOver(up.stair, stamps) },
                stairwell,
                { count: building.floors.length, lowest: 0, covered: coveredIn(building) },
                levelOf,
            ),
        );
    }
    const cellar = cellarFlights(down, cellarWell, building, called, { stamps, levelOf });
    problems.push(...cellar.problems);
    features.push(...cellar.features);
    if (doorway) {
        features.push(...stormDoorFeatures(doorway, building, called, levelOf));
    }
    const porch = building.porch === null ? null : porchOf(storeys.ground, footprint, building.porch);
    if (porch) {
        const place = preferences.get(roomPlace(called, PORCH));
        // A porch is out of doors: no faction kept to its rooms is strewn on it.
        const furnished = furnishRoom(porch.floor, withoutFactions(narrowedIndex(stamps, place), confined), random, [], narrowedIndex(nameable, place));
        features.push(boardsOver(porch.floor.rect, levelOf(0)), ...furnished.stamps.map((s) => ({ ...stampFeature(s), ...levelOf(0) })));
        problems.push(...furnished.missing.flatMap((role) => missing(role, `${called}/${PORCH}`, stamps.get(role)?.[0]) ?? []));
        problems.push(...furnished.boxed.map((piece) => ({ kind: 'placeholder' as const, piece, wantedIn: `${called}/${PORCH}` })));
    }
    return {
        features,
        problems,
        ground: storeys.ground,
        annexes: [...(doorway ? [doorway.areaway] : []), ...(porch ? [porch.floor.rect] : [])],
        // A square round the areaway: its storm doors stand flung open over its edges, and a yard's stores keep off where one
        // steps onto the way down (a firewood stack, a barrel row on the doors' leaves), with no part of the building there.
        clear: doorway ? [grown(doorway.areaway, STAIR_APPROACH)] : [],
    };
}

/** The porch's name among a building's places. */
const PORCH = 'porch';

/**
 * A porch `depth` squares deep along the front door's wall, the entrance
 * room's stretch of it, as a floor to furnish: open on its three outer
 * sides, the building's wall behind it with the front door in it.
 */
function porchOf(ground: BuildingLayout, footprint: Rect, depth: number): { floor: RoomFloor } | null {
    const front = ground.doors.find((d) => d.to === null);
    const room = front && ground.rooms.find((r) => r.key === front.room);
    if (!front || !room) {
        return null;
    }
    const { side } = front.slot;
    const along = room.rect;
    const rects: Readonly<Record<Side, Rect>> = {
        top: { x: along.x, y: footprint.y - depth, w: along.w, h: depth },
        bottom: { x: along.x, y: footprint.y + footprint.h, w: along.w, h: depth },
        left: { x: footprint.x - depth, y: along.y, w: depth, h: along.h },
        right: { x: footprint.x + footprint.w, y: along.y, w: depth, h: along.h },
    };
    const wall = OPPOSITE_SIDE[side];
    const unwalled = (['top', 'right', 'bottom', 'left'] as const).filter((s) => s !== wall);
    const rect = rects[side];
    return {
        floor: {
            key: PORCH,
            purpose: 'porch',
            rect,
            doors: [{ side: wall, at: front.slot.at }],
            outer: unwalled,
            entrance: wall,
            fixtures: [...porchPosts(rect, wall), PORCH_LAMP(wall)],
        },
    };
}

/**
 * A porch's lamp: a sconce on the building's wall by the door (operator,
 * 2026-10-02: any light art stood there, an open brazier on the boards).
 */
const PORCH_LAMP = (wall: Side): FixtureIntent => ({
    name: 'porch lamp',
    role: 'light',
    tags: ['wall', 'sconce'],
    width: 0.3,
    height: 0.4,
    facing: 'bottom',
    fixed: false,
    open: [],
    mirror: false,
    count: 1,
    place: { wall, along: 'start', standoff: 0 },
});

/** Squares between a porch's posts along its open front, at most; how far in from its edges they stand; how thick each is. */
const PORCH_POST_SPAN = 3;
const PORCH_POST_INSET = 0.2;
const PORCH_POST_SIZE = 0.3;

/**
 * The posts holding up a porch's roof (operator, 2026-10-02: a porch with no
 * posts): one at each outer corner of `rect` and along its open front between
 * them, no more than a span apart; `wall` is the building's side of it.
 */
function porchPosts(rect: Rect, wall: Side): FixtureIntent[] {
    const front = OPPOSITE_SIDE[wall];
    const across = front === 'top' || front === 'bottom';
    const [span, depth] = across ? [rect.w, rect.h] : [rect.h, rect.w];
    const run = span - 2 * PORCH_POST_INSET;
    const count = Math.max(2, Math.ceil(run / PORCH_POST_SPAN) + 1);
    const out = (front === 'bottom' || front === 'right' ? depth - PORCH_POST_INSET : PORCH_POST_INSET) / depth;
    return Array.from({ length: count }, (_, i) => {
        const along = (PORCH_POST_INSET + (run * i) / (count - 1)) / span;
        return {
            name: 'porch post',
            role: 'fitting',
            tags: ['post'],
            width: PORCH_POST_SIZE,
            height: PORCH_POST_SIZE,
            facing: 'bottom',
            fixed: false,
            open: [],
            mirror: false,
            count: 1,
            place: { at: across ? { x: along, y: out } : { x: out, y: along } },
        };
    });
}

/** Boards laid over `rect` on the ground, crisp-edged: a porch's deck, storm doors without their art. */
function boardsOver(rect: Rect, level: { level?: string }): FeatureInput {
    return crispRegion(rect, BOARDS, level, 'dirt');
}

/** The texture boards are drawn in outside: a porch's deck, storm doors without their art. */
const BOARDS = 'floor.wooden-planks';

/**
 * A band `depth` squares deep of the building's wall material laid round the
 * outside of its footprint, crisp-edged, broken where a doorway goes out: the
 * heavy masonry of a chapel or a bunker, its drawn walls the band's inner face.
 * On each of the levels `above` the ground floor the masonry closes over the
 * doorways: looked down on from upstairs, a front door is wall like the rest.
 */
function wallBand(
    footprint: Rect,
    depth: number,
    textures: { readonly wall: string; readonly floor: string },
    doorways: readonly DoorSlot[],
    level: { level?: string },
    cut: Readonly<Partial<Record<RoomCorner, number>>> = {},
    above: readonly { level?: string }[] = [],
): FeatureInput[] {
    const { x, y, w, h } = footprint;
    const [tl, tr, br, bl] = [cut['top-left'] ?? 0, cut['top-right'] ?? 0, cut['bottom-right'] ?? 0, cut['bottom-left'] ?? 0];
    // Each side's strip, the corners with the top and bottom, as [start, end] along it and its box for a stretch; a corner
    // its room cuts (a barge's raked bow) stops both strips short of it, a diagonal band of its own across the cut.
    const sides: Readonly<Record<Side, { from: number; to: number; box: (a: number, b: number) => Rect }>> = {
        top: { from: tl > 0 ? x + tl : x - depth, to: tr > 0 ? x + w - tr : x + w + depth, box: (a, b) => ({ x: a, y: y - depth, w: b - a, h: depth }) },
        bottom: { from: bl > 0 ? x + bl : x - depth, to: br > 0 ? x + w - br : x + w + depth, box: (a, b) => ({ x: a, y: y + h, w: b - a, h: depth }) },
        left: { from: y + tl, to: y + h - bl, box: (a, b) => ({ x: x - depth, y: a, w: depth, h: b - a }) },
        right: { from: y + tr, to: y + h - br, box: (a, b) => ({ x: x + w, y: a, w: depth, h: b - a }) },
    };
    // Each cut corner's band: the cut's own edge inside, out to where the two strips' outer faces end.
    const diagonals: Point[][] = [
        ...(tl > 0
            ? [
                  [
                      { x: x + tl, y },
                      { x, y: y + tl },
                      { x: x - depth, y: y + tl },
                      { x: x + tl, y: y - depth },
                  ],
              ]
            : []),
        ...(tr > 0
            ? [
                  [
                      { x: x + w - tr, y },
                      { x: x + w - tr, y: y - depth },
                      { x: x + w + depth, y: y + tr },
                      { x: x + w, y: y + tr },
                  ],
              ]
            : []),
        ...(br > 0
            ? [
                  [
                      { x: x + w, y: y + h - br },
                      { x: x + w + depth, y: y + h - br },
                      { x: x + w - br, y: y + h + depth },
                      { x: x + w - br, y: y + h },
                  ],
              ]
            : []),
        ...(bl > 0
            ? [
                  [
                      { x: x + bl, y: y + h },
                      { x: x + bl, y: y + h + depth },
                      { x: x - depth, y: y + h - bl },
                      { x, y: y + h - bl },
                  ],
              ]
            : []),
    ];
    const corners = diagonals.map((points): FeatureInput => ({ type: 'region', biome: 'rock', texture: textures.wall, sharp: true, points, ...level }));
    return [
        ...corners,
        ...WALL_SIDES.flatMap((side) => {
            const { from, to, box } = sides[side];
            const gaps = doorways.filter((d) => d.side === side).map((d) => [d.at, d.at + (d.width ?? 1)] as const);
            const cuts = [from, ...gaps.flat().sort((a, b) => a - b), to];
            const stretches: Rect[] = [];
            for (let i = 0; i + 1 < cuts.length; i += 2) {
                const [a = from, b = to] = [cuts[i], cuts[i + 1]];
                if (b > a) {
                    stretches.push(box(a, b));
                }
            }
            // The masonry, and each doorway's passage through it paved as the building's floor: a threshold, not a hole.
            return [
                ...stretches.map((r) => crispRegion(r, textures.wall, level)),
                ...gaps.flatMap(([a, b]) => [
                    crispRegion(box(a, b), textures.floor, level),
                    ...above.map((storey) => crispRegion(box(a, b), textures.wall, storey)),
                ]),
            ];
        }),
    ];
}

/** The corners of `footprint` a ground room cuts (`chamfer` at a corner it shares with the footprint), by how far. */
function cutCorners(footprint: Rect, ground: BuildingLayout | null): Partial<Record<RoomCorner, number>> {
    const { x, y, w, h } = footprint;
    const at: Readonly<Record<RoomCorner, Point>> = {
        'top-left': { x, y },
        'top-right': { x: x + w, y },
        'bottom-right': { x: x + w, y: y + h },
        'bottom-left': { x, y: y + h },
    };
    const cut: Partial<Record<RoomCorner, number>> = {};
    for (const room of ground?.rooms ?? []) {
        const c = room.intent.chamfer ?? 0;
        const r = room.rect;
        const own: Readonly<Record<RoomCorner, Point>> = {
            'top-left': { x: r.x, y: r.y },
            'top-right': { x: r.x + r.w, y: r.y },
            'bottom-right': { x: r.x + r.w, y: r.y + r.h },
            'bottom-left': { x: r.x, y: r.y + r.h },
        };
        for (const corner of c > 0 ? room.intent.chamferAt : []) {
            if (Math.abs(own[corner].x - at[corner].x) < 1e-6 && Math.abs(own[corner].y - at[corner].y) < 1e-6) {
                cut[corner] = c;
            }
        }
    }
    return cut;
}

/** `rect` laid crisp-edged in `texture`, as ground of `biome` (stone, unless said). */
const crispRegion = ({ x, y, w, h }: Rect, texture: string, level: { level?: string }, biome: BiomeKind = 'rock'): FeatureInput => ({
    type: 'region',
    biome,
    texture,
    sharp: true,
    points: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
    ],
    ...level,
});

/** The storm door's areaway, walled on the top cellar with its door through, and the piece that joins it to the ground. */
function stormDoorFeatures(doorway: StormDoorway, building: BuildingIntent, called: string, levelOf: LevelOf): FeatureInput[] {
    const cellar = levelOf(-1);
    const areaway: FeatureInput = {
        ...roomSpec(doorway.areaway, [doorway.door], { floor: building.floor, wall: building.wall, wallKind: building.wallKind, ceiling: true }),
        key: `${called}:${AREAWAY}`,
        lit: true,
        ...cellar,
    };
    const { piece } = doorway;
    if (!piece) {
        return [areaway];
    }
    const joined: FeatureInput = {
        type: 'stamp',
        ...drawnAs(piece.stamp),
        x: piece.x,
        y: piece.y,
        rotation: piece.rotation,
        ...(piece.onGround ? levelOf(0) : cellar),
    };
    if (piece.onGround) {
        // Below the storm doors, what climbs up to them: drawn only, the doors' own region being the way between the levels.
        const { foot } = doorway;
        const climb: FeatureInput[] = foot
            ? [{ type: 'stamp', ...drawnAs(foot.stamp), x: foot.x, y: foot.y, rotation: foot.rotation, inert: true, ...cellar }]
            : [];
        return [areaway, joined, ...climb];
    }
    // Without storm door art, the flight stands below; on the ground the doors are boards over the areaway, so it is seen and found.
    return [areaway, joined, boardsOver(doorway.areaway, levelOf(0))];
}

/** The level key of each storey: cellars below (numbered down), the ground, floors above. */
function levelKey(storey: number): string {
    if (storey === 0) {
        return GROUND_LEVEL;
    }
    return storey > 0 ? `floor-${storey + 1}` : `${CELLAR_KEY}${-storey}`;
}

/** What a cellar level's key starts with. */
const CELLAR_KEY = 'cellar-';

/** The colour round a cellar's walls on a map with no backdrop: the dark of the earth it is dug into. */
const UNDERGROUND = '#0c0c0e';

/**
 * The scene's levels for a map whose deepest building has `depth` cellars
 * and tallest `height` floors, bottom to top: the cellars, then the scene's
 * own floor as the ground, then the floors above.
 */
function levelsFor(intent: MapIntent, depth: number, height: number): { key: string; name: string; existing?: boolean; visibleLevels?: string[] }[] {
    const cellars = Array.from({ length: depth }, (_, i) => {
        const n = depth - i;
        const named =
            intent.buildings.find((b) => b.cellars[n - 1]?.name !== undefined)?.cellars[n - 1]?.name ??
            intent.hewn.find((h) => h.storey === -n && h.name !== undefined)?.name;
        return { key: levelKey(-n), name: named ?? (n === 1 ? CELLAR_NAME : `${CELLAR_NAME} ${n}`) };
    });
    const floors = Array.from({ length: height }, (_, i) => {
        const named = intent.buildings.find((b) => b.floors[i]?.name !== undefined)?.floors[i]?.name ?? (i === 0 ? intent.platforms[0]?.name : undefined);
        // An upper storey sees the storeys below it down to the ground: the yard, the road, the ground floor's roofs round it.
        const below = Array.from({ length: i + 1 }, (_unused, storey) => levelKey(storey));
        return { key: levelKey(i + 1), name: named ?? `Floor ${i + 2}`, visibleLevels: below };
    });
    return [...cellars, { key: GROUND_LEVEL, name: groundName(intent), existing: true }, ...floors];
}

/** The scene's own level's name: a cave network's cut on it (“Upper caves”), else the ground floor. */
function groundName(intent: MapIntent): string {
    return intent.hewn.find((h) => h.storey === 0 && h.name !== undefined)?.name ?? GROUND_LEVEL_NAME;
}

/** A cellar level's name when the intent gives none. */
const CELLAR_NAME = 'Cellar';

/** Offset from the map's seed of the outdoors' own random stream. */
const OUTDOOR_STREAM = 0x9e3779b9;

/** Offset from the map's seed of the moats' own random stream: their banks never move with anything else. */
const MOAT_STREAM = 0x85ebca6b;

/** Squares a prop stood at a point keeps clear round it from a district's blocks: a well with room to draw from it. */
const PROP_CLEARANCE = 1.5;

/** The square `side` squares across centred on `at`: a piece's footprint whichever way it is turned. */
const squareAround = (at: Point, side: number): Rect => ({ x: at.x - side / 2, y: at.y - side / 2, w: side, h: side });

/** Degrees in half a turn, to read a piece's turn in radians. */
const HALF_TURN_DEGREES = 180;

/**
 * The box a named piece outside takes: its width by its height turned as it lies (its `angle`, else its facing), round
 * its point. A square of its longest side made a long thin piece (an 8 by 0.25 kerb) a broad block that a district
 * carved a street round (2026-11-24: a garrison's side blocks lost to its street kerbs).
 */
function footprintAround(fixture: {
    readonly at: Point;
    readonly width: number;
    readonly height: number;
    readonly angle?: number | undefined;
    readonly facing: Side;
}): Rect {
    const radians = ((fixture.angle ?? FACING_TURN[fixture.facing]) * Math.PI) / HALF_TURN_DEGREES;
    const [cos, sin] = [Math.abs(Math.cos(radians)), Math.abs(Math.sin(radians))];
    const w = fixture.width * cos + fixture.height * sin;
    const h = fixture.width * sin + fixture.height * cos;
    return { x: fixture.at.x - w / 2, y: fixture.at.y - h / 2, w, h };
}

/**
 * How dark each lighting leaves the scene, never with Foundry's global
 * light: by night lit by its lights alone; dim (an interior, the underhive)
 * half dark, each room lit by its own light and its lamps, the walls cutting
 * the light as Foundry casts it. By day the scene is left as it is.
 */
const LIGHTING_SCENE = {
    day: null,
    dim: { darkness: 0.55, globalLight: false },
    night: { darkness: 0.85, globalLight: false },
} as const;

/** A map out of doors: a battlemap with ground under it (a chart, or an interior on a bare scene, is not). */
function isOutdoor(intent: MapIntent): boolean {
    return intent.scale === 'battlemap' && intent.ground !== null;
}

/**
 * The scene's lighting. Out of doors, the day lights the scene: Foundry's
 * global light shines while the darkness is a day's (up to
 * DAYLIGHT_MAX_DARKNESS), so whatever drives the scene's darkness (a game
 * system's clock) brings day and night, and roofed rooms keep it out. Indoors
 * and on charts, as `lighting` says.
 */
function sceneLighting(lighting: MapIntent['lighting'], outdoor: boolean): SceneSettingsInput | null {
    const asked = LIGHTING_SCENE[lighting];
    if (!outdoor) {
        return asked;
    }
    return { ...(asked === null ? {} : { darkness: asked.darkness }), globalLight: true, globalLightDarkness: { min: 0, max: DAYLIGHT_MAX_DARKNESS } };
}

/** The ground level's key and name on a map with levels. */
const GROUND_LEVEL = 'ground';
const GROUND_LEVEL_NAME = 'Ground floor';

/** Ground a map lies on that is arctic: where art of arctic ground alone is drawn. */
const COLD_GROUND: readonly BiomeKind[] = ['snow', 'ice', 'tundra'];

/** Compose `intent` with the stamps `stamps` offers, drawing each place's pieces from those `preferences` chose for it (none: any). */
export function composeMap(intent: MapIntent, loaded: RoleIndex, preferences: Preferences = NO_PREFERENCES): Composition {
    const random = seededRandom(intent.seed);
    // Art of arctic ground alone (a Snowy twin) is composed only on cold ground: its plain twin shares every tag, and every
    // way a role is drawn (props, waymarks, yards, named pieces) would otherwise take it as often as the plain one
    // (2026-12-03: a temperate inn's rain butts and outhouse, a grassland well and shrine, a road's cliff, all snowy).
    const cold = intent.ground !== null && COLD_GROUND.includes(intent.ground);
    // A piece naming the cold still draws it there: a frost chamber's ice in a cave, which has no ground to be cold.
    const offered = cold ? loaded : offColdGround(loaded);
    // A role no loaded stamp fills still stands where it is wanted, as a labelled box its size.
    const stamps = withPlaceholders(strewable(offered));
    const nameable = withPlaceholders(offered);
    // Factions some room keeps to itself (a tower's sanctum naming chaos): strewn in those rooms alone, never outside.
    const confined = [
        ...new Set(
            intent.buildings.flatMap((b) => [b.rooms, ...b.floors.map((f) => f.rooms), ...b.cellars.map((c) => c.rooms)].flat().flatMap((r) => r.factions)),
        ),
    ];
    const outdoors = withoutFactions(nameable, confined);
    // Levels below the ground: a building's cellars, or a cave cut on storeys below it.
    const depth = mapDepth(intent);
    // A raised platform stands on the level above the ground.
    const height = mapHeight(intent);
    // A map with a building of more than one storey puts everything on levels: outside and the ground floors on the ground level.
    const layered = depth + height > 0;
    // A backdrop is each level's colour; a map of one storey then names the scene's own floor to carry it.
    const { backdrop } = intent;
    const bare = layered ? levelsFor(intent, depth, height) : backdrop === null ? [] : [{ key: GROUND_LEVEL, name: groundName(intent), existing: true }];
    // A cellar lies in the earth: round its walls is nothing to see, never the scene's grey, whatever the map's backdrop is.
    // A painted blend covers the whole ground level, so its backdrop is never seen there; and a blend bound to a level
    // under a background colour exported black (a layered map's ground, 2026-11-06). The other storeys keep the colour.
    const painted = layered && intent.splats.length > 0;
    const levels = bare.map((l) => {
        const colour = painted && l.key === GROUND_LEVEL ? null : backdrop ?? (l.key.startsWith(CELLAR_KEY) ? UNDERGROUND : null);
        return colour === null ? l : { ...l, backgroundColor: colour };
    });
    const levelOf: LevelOf = (storey) => (layered ? { level: levelKey(storey) } : {});
    const night = intent.lighting === 'night';
    const outdoor = isOutdoor(intent);
    const scene = sceneLighting(intent.lighting, outdoor);
    const composed = intent.buildings.map((building, i) => {
        const footprint = footprintOf(building, intent);
        return {
            building,
            footprint,
            ...composeBuilding(building, buildingName(building, i), footprint, {
                stamps,
                nameable,
                random,
                levelOf,
                night,
                preferences,
                confined,
                depth,
                outdoor,
            }),
        };
    });
    // Raised platforms over the ground, each with its stair up from it: after the buildings, so they move nothing in them.
    const platforms = platformFeatures(intent.platforms, { stamps, nameable, random, ground: levelOf(0), above: levelOf(1), below: depth > 0 });
    // Curtain walls round baileys and camps; nothing outdoors grows or stands on their masonry.
    const curtains = intent.curtains.flatMap((c) => curtainFeatures(c, levelOf(0), gateDressing(intent, stamps)));
    const masonry = curtains.flatMap((f): Rect[] => (f.type === 'room' ? [boundsOf(f.points)] : []));
    // A curtain's moat is still water like any lake: its shore dressed, nothing growing in it.
    const moatRandom = seededRandom(intent.seed + MOAT_STREAM);
    const moats = intent.curtains.flatMap((c) =>
        moatOutlines(c, moatRandom).map(
            (points): ZoneIntent => ({ kind: 'lake', area: { shape: 'polygon', points }, density: 'normal', texture: null, soft: false }),
        ),
    );
    const exterior = composeExterior(
        { ...intent, zones: [...intent.zones, ...moats] },
        [
            ...composed.map(({ building, footprint, ground, annexes, clear }) => ({
                key: building.key,
                footprint,
                front: ground?.doors.find((d) => d.to === null) ?? null,
                annexes,
                clear,
                yard: building.yard,
            })),
            ...masonry.map((footprint) => ({ key: undefined, footprint, front: null, annexes: [], clear: [], yard: false })),
        ],
        stamps,
        // Its own stream from the seed: rearranging a room never replants the woods outside.
        seededRandom(intent.seed + OUTDOOR_STREAM),
        preferences,
        levelOf,
        confined,
        nameable,
    );
    // Out of doors is the ground level's, but for a piece set on a level below it (a cave's lower galleries).
    const outside = layered
        ? exterior.features.map((f) => ({ ...f, level: 'level' in f && f.level !== undefined ? f.level : GROUND_LEVEL }))
        : exterior.features;
    // Heavy masonry round a building's footprint, over the ground outside and broken at its doorways out.
    const bands = composed.flatMap(({ building, footprint, ground }) =>
        building.wallBand === null
            ? []
            : wallBand(
                  footprint,
                  building.wallBand,
                  { wall: building.wall, floor: building.floor },
                  (ground?.doors ?? []).filter((d) => d.to === null).map((d) => d.slot),
                  levelOf(0),
                  cutCorners(footprint, ground),
                  building.floors.map((_, n) => levelOf(n + 1)),
              ),
    );
    // Passages hewn through the rock, walled along their ragged edges.
    // And the city's blocks, walled so none is walked into, their streets dressed against the frontages.
    // Each keeps clear of what else stands on the map: its buildings and their annexes, its named pieces and props outside
    // (a town's well), its roads and rivers, and the districts laid before it (two quarters never meet wall to wall).
    const standing: Rect[] = [
        ...composed.flatMap(({ footprint, annexes, clear }) => [footprint, ...annexes, ...clear]),
        ...intent.fixtures.map(footprintAround),
        ...intent.props.flatMap((p) => ('at' in p ? [squareAround(p.at, PROP_CLEARANCE)] : [])),
    ];
    const districts = intent.districts.map((d, i) =>
        districtFeatures(
            d,
            outdoors,
            random,
            levelOf(0),
            {
                boxes: [...standing, ...intent.districts.slice(0, i).map((earlier) => earlier.area)],
                paths: exterior.paths,
            },
            (width, centre, turn) => (d.doorTags.length === 0 ? null : doorArtAt({ width, open: false }, centre, turn, stamps, d.doorTags)),
        ),
    );
    // Networks cut on one level open into each other where they overlap (joinNetworks).
    // A cut that runs into a building stops at its walls (openIntoBuildings).
    const hewnProblems: ComposeProblem[] = [];
    const hewn = [
        ...openIntoBuildings(
            joinNetworks(
                intent.hewn.map((network) =>
                    hewnFeatures(network, intent, random, levelOf(network.storey), (problem) => {
                        hewnProblems.push(problem);
                    }),
                ),
            ),
            composed.flatMap(({ footprint, annexes }) => [footprint, ...annexes]),
            levelOf(0).level,
        ),
        ...districts.flatMap((d) => d.features),
    ];
    const streetBoxes = districts.flatMap((d) => d.boxed.map((piece) => ({ kind: 'placeholder' as const, piece, wantedIn: 'street' })));
    // Ways to other maps: over an edge a road runs off, over a place, or just inside a building's front door. The
    // intent's own check holds every place to one on the map, so only a way into a building left unbuilt (reported as
    // its rooms not fitting) goes without its zone.
    const ways = intent.key === undefined ? [] : linkFeatures(intent.key, intent.links, linkPlaces(intent, composed, exterior.paths), levelOf);
    // Ground first, then roads and rivers, then vegetation, then the buildings standing on it all.
    const features = drawPlaceholders([
        ...outside,
        ...hewn,
        ...curtains,
        ...bands,
        // A stair drawn where a way over an area leads down to another map is that way's picture, never a level change of its own.
        ...quietStairsUnderWays(
            composed.flatMap((c) => c.features),
            intent.links,
            levelOf,
            new Set((stamps.get('stairs') ?? []).map((s) => s.key)),
        ),
        ...platforms.features,
        ...ways,
        // The woods' edges, which hide what is in a wood and beyond it from line of sight, never each tree on its own.
        ...woodEdges(exterior.crowns, intent.width, intent.height, levelOf(0)),
        // Its names and orbits over it all.
        ...chartMarks(intent, levelOf(0), levelOf),
        // The lines that set something off when crossed.
        ...triggerFeatures(intent, levelOf),
        // And who stands on it.
        ...tokenFeatures(intent, levelOf),
    ]);
    return {
        spec: {
            schemaVersion: SCENE_SPEC_SCHEMA_VERSION,
            units: 'grid',
            levels,
            features,
            ...(scene === null ? {} : { scene }),
            ...(intent.sceneFlags === undefined ? {} : { sceneFlags: intent.sceneFlags }),
            // The ground's painted blend lies on the ground level, under everything else, on a map of several levels. A map
            // of one has nothing to keep it off, so it lies on every level: a backdrop alone names the scene's own level,
            // and a blend bound to it exported black under the level's background colour (renders 2026-11-06).
            ...(intent.splats.length === 0 ? {} : { splats: layered ? intent.splats.map((s) => ({ ...s, level: GROUND_LEVEL })) : intent.splats }),
        },
        problems: distinctProblems([...exterior.problems, ...streetBoxes, ...hewnProblems, ...composed.flatMap((c) => c.problems), ...platforms.problems]),
    };
}

/** Where a map's ways can stand: its buildings' front doors, the roads laid on it and its named pieces outside. */
function linkPlaces(
    intent: MapIntent,
    composed: readonly { readonly building: BuildingIntent; readonly ground: BuildingLayout | null }[],
    paths: readonly LaidPath[],
): LinkPlaces {
    const fronts = new Map(
        composed.flatMap(({ building, ground }) => {
            const front = ground?.doors.find((d) => d.to === null);
            const room = front && ground?.rooms.find((r) => r.key === front.room);
            return building.key !== undefined && front && room ? [[building.key, { slot: front.slot, room: room.rect }] as const] : [];
        }),
    );
    const fixtures = new Map(intent.fixtures.map((f) => [f.name, { x: f.at.x - f.width / 2, y: f.at.y - f.height / 2, w: f.width, h: f.height }] as const));
    return { width: intent.width, height: intent.height, fronts, paths, fixtures };
}
