// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The stamps the composer can use, by role: every loaded stamp its pack or
 * its tags give a role (see `role-tags.ts`) and, when the intent names
 * settings, carrying one of their tags, with its footprint in grid squares
 * and how it wants to stand. Pure and unit-tested.
 */
import type { CatalogStamp } from '../stamps/catalog';
import type { StampAnchor, StampBack, StampHabitat, StampRole, StampTransitionDirection, StampTransitionKind } from '../stamps/schema';
import type { ForeignFlags } from '../tools/foreign-flags';
import { type MapScale, ROOM_PURPOSES, type RoomPurpose } from './intent';
import { habitatsOf, placementOf, roleFromTags, suitsScale } from './role-tags';

/** A named piece's door over what its door art shows: a secret door, or one starting in a state. */
export interface PieceDoor {
    readonly secret?: boolean | undefined;
    readonly state?: DoorState | undefined;
}

/** A door's state as a pack's variants name it. */
type DoorState = NonNullable<CatalogStamp['variants'][number]['doorState']>;

/** A run's two ends as drawn, its back up: `start` at the left, `end` at the right. */
export type RunEnd = 'start' | 'end';

/**
 * A stamp as the composer handles it: turned so its back is up. `width` runs
 * along its back and `height` is its depth, in grid squares, and `turn` is
 * the rotation (degrees) that brings the image's back edge to the top, added
 * to wherever it is placed.
 */
export interface RoleStamp {
    /** Catalog key, as a scene spec's stamp names it. */
    readonly key: string;
    readonly role: StampRole;
    readonly width: number;
    readonly height: number;
    readonly turn: number;
    readonly against: StampAnchor;
    /** Squares of open floor kept in front of it. */
    readonly clearance: number;
    /** Drawn side-on (a tower, a tent): never turned, so it always stands as drawn. */
    readonly upright: boolean;
    /** The ground a land stamp belongs on (none said: it dresses no outdoor zone). */
    readonly habitats: readonly StampHabitat[];
    /** How it joins levels (a stair's, ladder's or storm door's transition), or null. */
    readonly climb: { readonly kind: StampTransitionKind; readonly direction: StampTransitionDirection } | null;
    /** From outside the map's settings: a way between levels its settings have none of. */
    readonly borrowed: boolean;
    /** The kinds of room its tags say it belongs in (a `medicae` bed, a `cell` bunk); none: any room. */
    readonly purposes: readonly RoomPurpose[];
    /** Its descriptive tags, for a fixture asking for particular art (a `reception` counter, not a food stall). */
    readonly tags: readonly string[];
    /** Drawn at this multiple of its art's own size, `width` and `height` already so: a named fixture's art fitted to the size asked. */
    readonly scale?: number;
    /** For a door stamp, the variant that shows each door state it draws (its first variant for that state). */
    readonly doorStates?: Readonly<Partial<Record<DoorState, number>>>;
    /**
     * A run of modules: drawn as `count` of `module` side by side along its
     * width (a wall of shelving units), between two of `cap` where its pack
     * draws an end piece: `cap` as drawn at the right-hand end, mirrored at
     * the left (a counter's rounded ends, a table's end boards). An `open`
     * end has no cap: it butts square against another run (an L-shaped
     * counter's legs).
     */
    readonly run?: { readonly count: number; readonly module: RoleStamp; readonly cap?: RoleStamp; readonly open?: readonly RunEnd[] };
    /** What players read on this piece by hovering over it: a named fixture's words (a sign's). */
    readonly reads?: string;
    /** Its reading starts hidden from players, for the GM to reveal. */
    readonly readsHidden?: true;
    /** A named piece's door over its picture's: secret, or starting in a state. */
    readonly door?: PieceDoor;
    /** Other modules' flags a named piece writes onto its documents. */
    readonly flags?: ForeignFlags;
    /** A named piece armed as a trap whatever its art. */
    readonly trap?: true;
    /** A named piece whose art is hidden from players until the GM shows it (a secret hatch). */
    readonly hidden?: true;
    /** Each of its art's variants' state, in the words of its pack (`ajar`, `lit`), by variant; omitted where none says. */
    readonly states?: readonly string[];
    /** Each variant's image resolution (its long side in pixels), by variant; omitted where none says. */
    readonly sharpness?: readonly number[];
    /**
     * Each variant's size in grid squares, as `width` and `height` are its
     * drawn variant's (back to the top), by variant; null for one drawn
     * another way (side-on among plans), never asked for by state. Omitted
     * where none says.
     */
    readonly sizes?: readonly ({ readonly width: number; readonly height: number } | null)[];
    /** The variant it is drawn in (a named piece's state); omitted, its default. */
    readonly variant?: number;
    /** For a run piece, the gate and corner pieces of its kind (never drawn alone): what a named piece may ask for by its tag. */
    readonly parts?: readonly RoleStamp[];
    /**
     * Drawn only for a piece a map names, never strewn: `named`, side-on art beside art of its role seen from above, or
     * art with no whole picture (a cache drawn only cratered and burnt) or a fire barrel beside other art of its role;
     * `cold`, art of arctic ground alone off that ground, and then only for a piece asking for the cold.
     */
    readonly askedOnly?: 'named' | 'cold';
    /** Which of its pictures give no light, for a role that lights a room (a swept hearth, an unlit lamp); omitted where all do. */
    readonly unlit?: { readonly byDefault: boolean; readonly variants: readonly number[] };
}

/**
 * The variant of a door stamp showing each door state: the first sound one seen from above, where the door is drawn so
 * (`flat`), else the first of all (thirteen one-shots hung Airlock Door's side view, listed before its plan, 2026-12-24).
 */
function doorStatesOf(stamp: CatalogStamp, flat: boolean): Partial<Record<DoorState, number>> {
    const states: Partial<Record<DoorState, number>> = {};
    const take = (suits: (v: CatalogStamp['variants'][number]) => boolean): void => {
        stamp.variants.forEach((v, i) => {
            if (v.doorState !== undefined && states[v.doorState] === undefined && suits(v)) {
                states[v.doorState] = i;
            }
        });
    };
    take((v) => v.flaw === undefined && seenFromAbove(stamp, v) === flat);
    take(() => true);
    return states;
}

/**
 * Tags that say which kinds of room a piece belongs in without naming one:
 * a cooking pot is a kitchen's, a reliquary a shrine's, never a guest's
 * bedroom. (A tavern's table serves as well for a guest's writing table.)
 */
const PURPOSE_TAGS: Readonly<Record<string, readonly RoomPurpose[]>> = {
    cooking: ['kitchen'],
    kitchenware: ['kitchen'],
    // A cook's stove or station, and the kit he cooks with, are a kitchen's or a mess's.
    cook: ['kitchen', 'mess'],
    // Coal is kept by a kitchen's or a smithy's fire or in a store, never in a guest's room with no grate (render goal92).
    coal: ['kitchen', 'storage', 'workshop', 'factory'],
    // Flour is a kitchen's or a store's, never a guest's floor (a flour bin stood by a guest's bed, render goal93).
    flour: ['kitchen', 'storage'],
    // Strewn rushes are a store's, a barracks' or a cell's bedding: a heap of them by a taproom's wall reads as a bale
    // dropped among the tables (render goal95).
    rush: ['storage', 'barracks', 'cell'],
    // A spider's web two squares across is a forgotten store's or a cell's, never a taproom's floor (render goal105).
    spider: ['storage', 'cell'],
    reliquary: ['shrine', 'chapel'],
    offering: ['shrine', 'chapel'],
    votive: ['shrine', 'chapel'],
    // A chamber pot goes under a guest's bed, never out on a taproom's floor.
    chamber: ['bedroom'],
    // A traveller's pack is set down where its owner sleeps, never in a kitchen, a store or a corridor.
    adventuring: ['bedroom', 'barracks'],
    // A table spread with maps is a war room's, and a throne a commander's or a chapel's: never a taproom's tables and stools,
    // nor a lobby's seats (a hall is a reception or a corridor as often as a lord's; a great hall names its throne).
    map: ['command'],
    // A war room's holotable, two squares across, is a command deck's, never a hab bedroom's little table (Solenne review
    // render goal109, 2026-11-16: one filled Jorl's bunk room).
    holographic: ['command'],
    // A hololith or holo-table is the same war room's, never a shuttle cabin's or a guest's table (goal109: one filled the
    // Vigil Ledger's cabin).
    hololith: ['command'],
    holo: ['command'],
    // A machinist's bench, vise and all, is a workshop's, a factory's, an armoury's or a store's: never a home kitchen's work
    // surface (Solenne review render goal109: four stood round the Mora family's kitchen-diner). Kitchens work at prep tables.
    workbench: ['workshop', 'factory', 'armoury', 'storage'],
    // A reagent test kit or a rack of test tubes is a medicae's or an interrogator's, never strewn on a family's dining
    // table (three lay about the Mora home; in this campaign the blood reagent is a story piece).
    test: ['medicae', 'interrogation'],
    // A council's presiding chair is a command room's or a chapel's, never a hab's spare seat.
    presiding: ['command', 'chapel'],
    // The Solenne review's scan of every render (goal109): an enforcer's stasis evidence locker in hab units, smugglers'
    // caches and contraband in offices and on a ship's quarterdeck, munitions and weapon cases in a bar and an archive,
    // augmetic parts on a family's shelves and troop seats in a living room. Each is kept to the rooms that hold it.
    evidence: ['storage', 'office', 'interrogation', 'command'],
    contraband: ['storage'],
    // A hip flask and an ashtray are a drinker's and a smoker's: a bar, a mess, quarters or a command post, never a
    // scholam's student desks (Solenne review render goal121, 2026-11-18: eleven flasks and nine ashtrays on them).
    flask: ['bar', 'common-room', 'mess', 'bedroom', 'barracks', 'command', 'cell'],
    ashtray: ['bar', 'common-room', 'mess', 'bedroom', 'barracks', 'command'],
    // Liquor and amasec too (goal122, 2026-11-18: an orange liquor bottle still stood on a student's desk), kept by a bar's shelves,
    // a mess, quarters, a command post, a kitchen or a store.
    liquor: ['bar', 'common-room', 'mess', 'bedroom', 'barracks', 'command', 'kitchen', 'storage'],
    rotgut: ['bar', 'common-room', 'mess', 'bedroom', 'barracks', 'command', 'kitchen', 'storage'],
    amasec: ['bar', 'common-room', 'mess', 'bedroom', 'barracks', 'command', 'kitchen', 'storage'],
    smuggler: ['storage'],
    munitions: ['armoury', 'storage', 'barracks'],
    // Ammunition likewise: a scholam's classroom stacked green ammo crates in its corner (review preview 2026-11-16).
    ammo: ['armoury', 'storage', 'barracks', 'command'],
    weapon: ['armoury', 'barracks', 'command', 'storage'],
    weapons: ['armoury', 'barracks', 'command', 'storage'],
    razor: ['armoury', 'storage'],
    kennel: ['storage'],
    containment: ['storage', 'medicae', 'interrogation'],
    augmetic: ['workshop', 'medicae', 'storage'],
    bionic: ['workshop', 'medicae', 'storage'],
    troop: ['barracks', 'mess', 'command'],
    // Effluent's green stain is a works' or a store's floor, never a wash-house's or a home's: strewn as grime it read as moss
    // (the laundromat's hall, Solenne review render goal112, 2026-11-16; twice before on the corpse-paste maps).
    effluent: ['factory', 'storage'],
    // Coolant's green pool likewise: a works' floor under its machines, never a wash-house's (render goal113, the laundromat).
    coolant: ['factory', 'workshop', 'storage'],
    // Light through stained glass falls in a chapel or a shrine, never as a coloured smear strewn on a hab's floor (an audit of
    // the decals strewn as grime, 2026-11-16).
    coloured: ['chapel', 'shrine'],
    // A salvage bin of scrap is a store's, a workshop's or a works', never strewn four to a family's living room (the Mora
    // residence, render goal112).
    salvage: ['storage', 'workshop', 'factory'],
    // A laundry bin heaped with linen is where people sleep or its store, never the middle of a mess, a hold or a council's
    // corridor (Solenne review renders goal111-112).
    laundry: ['bedroom', 'barracks', 'cell', 'storage'],
    throne: ['command', 'chapel'],
    // Fish hung to dry is a kitchen's, never strewn as a shelf through a wizard's laboratory.
    fish: ['kitchen'],
    // A fireplace in a wall warms the rooms people sit and sleep in; a kitchen cooks at its own hearth or stove.
    fireplace: ['common-room', 'bar', 'hall', 'bedroom', 'office'],
    // A baker's table, dough on it, is a kitchen's; an architect's drafting table an office's or a workshop's: neither is
    // a guest's writing table (both stood in an inn's guest rooms).
    baker: ['kitchen'],
    drafting: ['office', 'workshop'],
    // An open fire in an iron bowl lights a hall, a shrine or a barracks, never a guest's bedroom on wooden boards.
    brazier: ['common-room', 'bar', 'hall', 'shrine', 'chapel', 'mess', 'command', 'armoury', 'barracks', 'factory', 'interrogation', 'cell', 'workshop'],
    // Firewood is stacked by a hearth or in a store, never in a guest's bedroom with no fire to feed.
    firewood: ['kitchen', 'storage', 'common-room', 'bar', 'hall', 'mess', 'workshop', 'barracks'],
    // An apothecary's and a naturalist's wares and a cobbler's bench belong to their trade's rooms, never a taproom's
    // tables and walls (library refresh render goal86, 2026-11-14: perfume and potion bottles dressed a tavern's tables,
    // specimen jars and a cobbler's bench stood in its taproom); perfume is a lady's, on her dresser.
    potion: ['workshop', 'office', 'medicae', 'storage'],
    specimen: ['workshop', 'office', 'medicae'],
    perfume: ['bedroom'],
    cobbler: ['workshop'],
    // The same render's taproom tables were a draper's cloth-bolt tables, star-chart and astrolabe tables, its bar a
    // weaponsmith's counter, with a chest tomb, a genie bottle, holy water and a smith's horseshoe and quench barrels
    // about it: each keeps to its trade's rooms.
    cloth: ['workshop', 'storage'],
    chart: ['office', 'workshop'],
    astrolabe: ['office', 'workshop'],
    scrying: ['office', 'workshop', 'shrine'],
    genie: ['office', 'workshop', 'storage'],
    holy: ['shrine', 'chapel'],
    tomb: ['shrine', 'chapel'],
    merchant: ['office', 'storage'],
    // A bank's wall of deposit boxes is a counting house's office, never an inn's store; a council table a commander's
    // or a clerk's, never a taproom's; a log for a seat stands out on a porch; an apothecary's drawers in his own rooms.
    deposit: ['office'],
    council: ['command', 'office'],
    log: ['porch'],
    apothecary: ['medicae', 'workshop', 'office'],
    // A forge's hearth is a smithy's, never a kitchen's fire; an alchemist's bench his laboratory's; coin scales a counting
    // house's table or a strongroom's.
    forge: ['workshop', 'factory'],
    alchemist: ['workshop', 'office'],
    coin: ['office', 'storage'],
    // A smith's grinding bench and workbench are his forge's, never a taproom's seats or an inn kitchen's table; a
    // wand case and an enchanter's counter are a wizard's (the counter was both inn presets' bar).
    sharpening: ['workshop', 'armoury'],
    smith: ['workshop', 'factory'],
    wand: ['office', 'workshop'],
    enchanter: ['office', 'workshop'],
    // A priest's vestments and prayer things are a chapel's, or a devout trooper's or prisoner's: never a taproom's.
    vestment: ['shrine', 'chapel'],
    prayer: ['shrine', 'chapel', 'barracks', 'cell'],
    weaponsmith: ['workshop', 'armoury'],
    horseshoe: ['workshop', 'factory'],
    quench: ['workshop', 'factory'],
};

/** The kinds of room `tags` name, or say a piece belongs in. */
const purposesOf = (tags: readonly string[]): RoomPurpose[] =>
    ROOM_PURPOSES.filter((purpose) => tags.includes(purpose) || tags.some((tag) => PURPOSE_TAGS[tag]?.includes(purpose) === true));

/**
 * Small pieces a room holds many of (crates, barrels and sacks; a room's clutter; what is set on a table; lamps): their
 * side-on art stays for a piece a map names, but is never strewn beside art seen from above. Strewn for variety, about
 * fifty side-on pieces lay among plans on thirty-five of the grimdark one-shots (2026-12-23). A room's matched furniture
 * is drawn one way only, named or not.
 */
const NAMED_SIDE_ON_ROLES: readonly StampRole[] = ['storage', 'chest', 'clutter', 'tabletop', 'light'];

/**
 * Roles a map is unplayable without (a way between levels; a bed in a guest
 * room): other settings' stamps are kept too, flagged. A bed is borrowed only
 * when the map's settings have none; ways between levels keep both, the
 * settings' own taken first (`access.ts`), as the way wanted may be one only
 * another setting draws.
 */
const BORROWED_ROLES: readonly StampRole[] = ['stairs', 'bed'];

/** A piece of a run a pack draws apart, never drawn alone: the end that caps it, the corner that turns it, the gate through it. */
type RunPart = 'end' | 'corner' | 'gate';

/** Roles whose runs a pack may draw in parts: a table's sections and ends, a counter's segments, corner and gate. */
const RUN_ROLES: readonly StampRole[] = ['table', 'bench', 'counter', 'shelf', 'storage', 'console'];

/** The part of a run `tags` say a stamp of `role` is, if it is one. */
function partOf(role: StampRole, tags: readonly string[]): RunPart | undefined {
    if (!RUN_ROLES.includes(role)) {
        return undefined;
    }
    if (tags.includes('counter-gate')) {
        return 'gate';
    }
    if (tags.includes('counter-corner')) {
        return 'corner';
    }
    return tags.includes('counter-end') || tags.includes('end') ? 'end' : undefined;
}

/** Tags that say which part of a run a piece is, not what it is made of, so never pair a section with its end. */
const PART_WORDS: ReadonlySet<string> = new Set([
    'end',
    'section',
    'module',
    'segment',
    'corner',
    'gate',
    'counter-end',
    'counter-corner',
    'counter-gate',
    'counter-segment',
]);

/** What a run piece is made of, by its tags (oak, steel, brass): neither its role, its setting nor its part. */
const kindOf = (stamp: RoleStamp): string[] => stamp.tags.filter((tag) => tag !== stamp.role && !tag.startsWith('setting-') && !PART_WORDS.has(tag));

/** `stamp` drawn `depth` deep, its proportions kept. */
function atDepth(stamp: RoleStamp, depth: number): RoleStamp {
    const scale = depth / stamp.height;
    return { ...stamp, width: stamp.width * scale, height: depth, scale: (stamp.scale ?? 1) * scale };
}

/** `section` between two of `end`, fitted to its depth: the shortest whole piece its parts make (a table, a counter). */
function capped(section: RoleStamp, end: RoleStamp): RoleStamp {
    const cap = atDepth(end, section.height);
    return { ...section, width: section.width + 2 * cap.width, run: { count: 1, module: section, cap } };
}

/**
 * Chart scales, whose art is painted three-quarter by convention and placed as a plan symbol: a town's house, a region's
 * castle. Their perspective labels say how each picture is drawn, for galleries and training sets, and never change how
 * it composes (2026-11-24: labelling a town's houses `isometric` or `front` would have left a town only its few plan-view
 * lots and roofs, a role keeping only its art seen from above).
 */
const CHART_SCALES: readonly CatalogStamp['scale'][] = ['city', 'regional', 'planet', 'system'];

/** Whether `variant` of `stamp` is drawn looking down on the piece (straight down or in one-point perspective), so turns like a plan. */
function seenFromAbove(stamp: CatalogStamp, variant: CatalogStamp['variants'][number]): boolean {
    if (CHART_SCALES.includes(stamp.scale)) {
        return true;
    }
    const perspective = variant.perspective ?? stamp.perspective;
    return perspective === 'orthographic' || perspective === 'central';
}

/**
 * How `stamp`, of `role`, stands as the composer handles it: sized in grid
 * squares from `variant`, its back turned to the top. Art seen from above,
 * straight down or in one-point perspective, turns to face any wall;
 * isometric or front art's back is the image's top whatever the pack says,
 * and it is never turned.
 */
function roleStampOf(stamp: CatalogStamp, role: StampRole, variant: CatalogStamp['variants'][number], inSetting: boolean): RoleStamp {
    const placement = placementOf(role, stamp.tags, stamp.placement);
    const flat = seenFromAbove(stamp, variant);
    const back = flat ? placement.back : 'top';
    // A back on the image's left or right runs along its height.
    const sideways = back === 'left' || back === 'right';
    const w = variant.width / stamp.referenceGridSize;
    const h = variant.height / stamp.referenceGridSize;
    // Each variant's size as this one is sized, its back turned alike; none for one drawn another way (side-on beside plans).
    const sizes = stamp.variants.map((v) => {
        const [vw, vh] = [v.width / stamp.referenceGridSize, v.height / stamp.referenceGridSize];
        return seenFromAbove(stamp, v) === flat ? { width: sideways ? vh : vw, height: sideways ? vw : vh } : null;
    });
    return {
        key: stamp.key,
        role,
        width: sideways ? h : w,
        height: sideways ? w : h,
        turn: TURN_TO_TOP[back],
        against: placement.against,
        clearance: placement.clearance,
        upright: placement.upright || !flat,
        habitats: habitatsOf(role, stamp.tags, stamp.habitats),
        climb: stamp.transition ? { kind: stamp.transition.kind, direction: stamp.transition.direction } : null,
        borrowed: !inSetting,
        purposes: purposesOf(stamp.tags),
        tags: stamp.tags,
        ...(stamp.door === undefined ? {} : { doorStates: doorStatesOf(stamp, flat) }),
        ...unlitOf(stamp, role),
        // A state to ask for only where there is another to choose from.
        ...(stamp.variants.length > 1
            ? { states: stamp.variants.map((v) => v.state), sharpness: stamp.variants.map((v) => pixelsOf(v.resolution)), sizes }
            : {}),
    };
}

/** Roles whose pieces light the room they stand in. */
const LIGHT_SOURCES: readonly StampRole[] = ['light', 'hearth'];

/** Which pictures of `stamp`, of a role that lights a room, give no light by its pack (a variant's own light before the stamp's). */
function unlitOf(stamp: CatalogStamp, role: StampRole): Pick<RoleStamp, 'unlit'> {
    if (!LIGHT_SOURCES.includes(role)) {
        return {};
    }
    const variants = stamp.variants.flatMap((v, i) => ((v.light === undefined ? stamp.light : v.light) ? [] : [i]));
    return variants.length === 0 ? {} : { unlit: { byDefault: variants.includes(stamp.defaultVariant), variants } };
}

/** Whether `art`, drawn in `variant` (omitted: its default), lights the room it stands in. */
export function givesLight(art: RoleStamp, variant?: number): boolean {
    const dark = variant === undefined ? art.unlit?.byDefault : art.unlit?.variants.includes(variant);
    return LIGHT_SOURCES.includes(art.role) && dark !== true;
}

/** A pack resolution step (`512`, `2K`) as the long side in pixels; 0 where the pack does not say. */
const pixelsOf = (resolution: string | undefined): number =>
    resolution === undefined ? 0 : resolution.endsWith('K') ? Number(resolution.slice(0, -1)) * 1024 : Number(resolution);

/** The turn that brings each image edge to the top (clockwise, as Foundry turns tiles). */
const TURN_TO_TOP: Readonly<Record<StampBack, number>> = { top: 0, right: 270, bottom: 180, left: 90 };

export type RoleIndex = ReadonlyMap<StampRole, readonly RoleStamp[]>;

/**
 * `art` as a placed stamp names it: its key, and the variant it is drawn in
 * where that is not its default (art seen from above where the default is
 * side-on, a named state). Every placement goes through this, so none draws
 * the default picture the composer sized and turned another for.
 */
export const drawnAs = (art: RoleStamp): { readonly stamp: string; readonly variant?: number } => ({
    stamp: art.key,
    ...(art.variant === undefined ? {} : { variant: art.variant }),
});

/** Words of a variant's state showing its piece wrecked. */
export const WRECKED_STATE = /\b(burnt|burned|cratered|destroyed|ruined|broken|wrecked|smashed|toppled|collapsed|shattered)\b/u;

/**
 * The variant `stamp` is drawn in: its default, unless that one is drawn side-on and another looks down on the piece, then
 * that one, which turns. A whole picture before a wrecked one (a ship's hold drew a Munitions Cache's "cratered burnt cache",
 * the first of its pictures seen from above; Solenne review render goal115, 2026-11-16); and where every picture seen from
 * above is wrecked and the default is whole, the whole default as drawn (that cache's only plan views are cratered).
 * Never a flawed picture (`flaw`) where the stamp has a sound one: a flawed default gives way to the first sound picture,
 * seen from above where one is (40k b50, 2026-12-13: the private Floor Cracks' lettered take strewn as grime). Only a
 * stamp whose every picture is flawed is left on its default, and `roleIndex` composes none of those.
 */
function plannedVariant(stamp: CatalogStamp): number {
    const sound = (v: CatalogStamp['variants'][number]): boolean => v.flaw === undefined;
    const planOf = (whole: boolean): number => stamp.variants.findIndex((v) => sound(v) && seenFromAbove(stamp, v) && (!whole || !WRECKED_STATE.test(v.state)));
    const defaultSeen = stamp.variants[stamp.defaultVariant];
    if (defaultSeen !== undefined && !sound(defaultSeen)) {
        const plan = planOf(true);
        const firstSound = plan >= 0 ? plan : stamp.variants.findIndex(sound);
        return firstSound >= 0 ? firstSound : stamp.defaultVariant;
    }
    if (defaultSeen === undefined || seenFromAbove(stamp, defaultSeen)) {
        return stamp.defaultVariant;
    }
    const firstWhole = planOf(true);
    if (firstWhole >= 0) {
        return firstWhole;
    }
    const wrecked = WRECKED_STATE.test(defaultSeen.state) ? planOf(false) : -1;
    return wrecked >= 0 ? wrecked : stamp.defaultVariant;
}

/** Tags of art showing its piece wrecked (a ruined well, a collapsed span): a ruin's art. */
const WRECKED_TAGS: readonly string[] = ['ruined', 'ruin', 'broken', 'destroyed', 'collapsed', 'wrecked', 'abandoned'];

/** `choices` but the wrecked, where any sound art is left: a lived-in place's well stands whole (operator, 2026-10-02). */
export function soundFirst(choices: readonly RoleStamp[]): readonly RoleStamp[] {
    const sound = choices.filter((art) => !art.tags.some((tag) => WRECKED_TAGS.includes(tag)));
    return sound.length > 0 ? sound : choices;
}

/** The gate and corner pieces `index` holds for `role` on its run pieces (a counter's lifting gate, its corner), for a named piece asking for one. */
export function partsOf(index: RoleIndex, role: StampRole): readonly RoleStamp[] {
    const parts = (index.get(role) ?? []).flatMap((s) => s.parts ?? []);
    return parts.filter((part, i) => parts.findIndex((other) => other.key === part.key) === i);
}

/** Setting tags naming a faction: its art stands only in maps that name it. */
const FACTION_SETTINGS: readonly string[] = [
    'setting-grimdark-communist',
    'setting-grimdark-undead',
    'setting-grimdark-chaotic',
    'setting-grimdark-elven',
    'setting-grimdark-orcish',
];
/**
 * Each demon power is a faction of its own: its art (`setting-demon-<power>`) also carries the chaotic setting, so a
 * map naming chaos for a cult's room took every power's altars, trees and lamps too (wizard's tower, 2026-11-06).
 */
const DEMON_SETTING_PREFIX = 'setting-demon-';
const isFaction = (tag: string): boolean => FACTION_SETTINGS.includes(tag) || tag.startsWith(DEMON_SETTING_PREFIX);

/**
 * `index` without the art of any of `factions` (setting tags): what a place strews where a faction the map names is
 * kept to its own rooms. A wizard's tower names chaos for its sanctum, and its garden, study and cellar were strewn with
 * warp flora and altars too (2026-11-06); named pieces still draw from the whole index.
 */
export function withoutFactions(index: RoleIndex, factions: readonly string[]): RoleIndex {
    if (factions.length === 0) {
        return index;
    }
    return new Map([...index].map(([role, list]) => [role, list.filter((s) => !s.tags.some((tag) => factions.includes(tag)))]));
}

/**
 * The role `stamp` is composed in: its pack's, else its tags'; none where
 * its pack says null. Art drawn at a scale its role never takes (a room's
 * horse stall, a street stall's counter out on a promenade) cannot furnish
 * as that role, but a map can still name it: a fitting.
 */
export function composedRole(stamp: CatalogStamp, mapScale: MapScale = 'battlemap'): StampRole | undefined {
    const tagged = stamp.role === null ? undefined : stamp.role ?? roleFromTags(stamp.tags);
    return tagged !== undefined && !suitsScale(tagged, stamp.scale, mapScale) && suitsScale('fitting', stamp.scale, mapScale) ? 'fitting' : tagged;
}

/** What a pack appends to a variant's state for its redraw with no ground painted round the piece. */
export const NO_GROUND = ', no ground';

/** The stamps of `stamps` carrying every word of one of `tags`. */
export function carrying(stamps: readonly RoleStamp[], tags: readonly (readonly string[])[]): RoleStamp[] {
    return stamps.filter((s) => tags.some((words) => words.every((w) => s.tags.includes(w))));
}

/**
 * The variant to draw for variant `i`: its redraw with no ground painted round it (its state with `NO_GROUND`
 * appended) where the pack has one, else itself. Ground painted into a building's art clashes with the map's own
 * textures (operator, 2026-10-04: "We can't have random lawn textures as part of the stamps").
 */
export function groundFree(variants: readonly { readonly state: string }[], i: number): number {
    const own = variants[i]?.state;
    if (own === undefined || own.endsWith(NO_GROUND)) {
        return i;
    }
    const twin = variants.findIndex((v) => v.state === `${own}${NO_GROUND}`);
    return twin >= 0 ? twin : i;
}

/** Whether `art` belongs on arctic ground alone (a "Snowy" twin): drawn elsewhere only where a piece asks for the cold. */
export const arcticOnly = (art: RoleStamp): boolean => art.habitats.length > 0 && art.habitats.every((habitat) => habitat === 'arctic');

/** `index` with art of arctic ground alone kept for pieces that ask for the cold: what a map off that ground composes from. */
export function offColdGround(index: RoleIndex): RoleIndex {
    return new Map([...index].map(([role, list]) => [role, list.map((s) => (arcticOnly(s) ? { ...s, askedOnly: 'cold' as const } : s))] as const));
}

/** A blast's scorch, the mark of a fight: only where a map names it, never strewn as a floor's dirt (a wash-house, 2026-12-26). */
const blastMark = (art: RoleStamp): boolean => art.role === 'decal' && art.tags.includes('blast');

/** `index` without the art only a named piece draws: what a map strews and furnishes from. */
export function strewable(index: RoleIndex): RoleIndex {
    return new Map([...index].map(([role, list]) => [role, list.filter((s) => s.askedOnly === undefined && !blastMark(s))] as const));
}

/**
 * Index `stamps` by role, keeping only those carrying one of `settings` when
 * any are given. Isometric and front art stands as drawn, never turned:
 * turned half round it is upside down. Art seen from above (orthographic, or central
 * one-point perspective) turns like a plan, and a role with any such art
 * uses only that.
 */
export function roleIndex(stamps: readonly CatalogStamp[], settings: readonly string[], mapScale: MapScale = 'battlemap'): RoleIndex {
    const index = new Map<StampRole, RoleStamp[]>();
    const borrowed = new Map<StampRole, RoleStamp[]>();
    const orthographic = new Set<string>();
    // Art drawn in a wreck's picture, having no whole one seen from above.
    const wrecked = new Set<string>();
    // The end pieces of runs, set apart to cap the sections of their kind.
    const ends: RoleStamp[] = [];
    // A run's gates, corners and a counter's ends, kept out of every list, carried by the run pieces of their kind.
    const apart: RoleStamp[] = [];
    for (const stamp of stamps) {
        const chosen = plannedVariant(stamp);
        const drawn = groundFree(stamp.variants, chosen);
        const variant = stamp.variants[drawn];
        const role = composedRole(stamp, mapScale);
        // A faction's own art (communist, chaotic, orcish...) is in a map only where the map names that faction, whatever broader
        // setting it also carries: a human fortress never climbs orcish stairs.
        const factionless = stamp.tags.every((tag) => !isFaction(tag) || settings.includes(tag));
        const inSetting = (settings.length === 0 || stamp.tags.some((tag) => settings.includes(tag))) && factionless;
        // A stair joins floors only if it carries a transition.
        if (role === undefined || variant === undefined || !suitsScale(role, stamp.scale, mapScale) || (role === 'stairs' && stamp.transition === undefined)) {
            continue;
        }
        // A stamp whose every picture is a flawed take (a lettered, side-on or ground-painted cut kept as a variant) is
        // never chosen by role: strewn, furnished or dressed it draws the flaw (40k b50, 2026-12-13).
        if (variant.flaw !== undefined) {
            continue;
        }
        if (!inSetting && !BORROWED_ROLES.includes(role)) {
            continue;
        }
        const own = roleStampOf(stamp, role, variant, inSetting);
        const entry = drawn === stamp.defaultVariant ? own : { ...own, variant: drawn };
        // Seen from above: preferred where a role has any.
        if (seenFromAbove(stamp, variant)) {
            orthographic.add(stamp.key);
        }
        if (WRECKED_STATE.test(variant.state)) {
            wrecked.add(stamp.key);
        }
        const part = partOf(role, stamp.tags);
        if (part !== undefined) {
            if (part === 'end') {
                ends.push(entry);
            }
            // A counter's end is also asked for by its tag, to close a leg laid by hand; a table's only ever caps its run.
            if (inSetting && (part !== 'end' || stamp.tags.includes('counter-end'))) {
                apart.push(entry);
            }
            continue;
        }
        const into = inSetting ? index : borrowed;
        into.set(role, [...(into.get(role) ?? []), entry]);
    }
    // A section with an end piece of its kind, drawn as it is, stands capped at both ends, never with its cut ends bare. An
    // end drawn side-on never caps a section seen from above (a tavern's back bar, 2026-12-24).
    const withEnds = (entry: RoleStamp): RoleStamp => {
        const kind = kindOf(entry);
        const ofKind = (piece: RoleStamp): boolean => piece.role === entry.role && kindOf(piece).some((tag) => kind.includes(tag));
        const end = RUN_ROLES.includes(entry.role) ? ends.find((piece) => ofKind(piece) && piece.upright === entry.upright) : undefined;
        const parts = RUN_ROLES.includes(entry.role) ? apart.filter(ofKind) : [];
        const withParts = parts.length === 0 ? entry : { ...entry, parts };
        return end === undefined ? withParts : capped(withParts, end);
    };
    for (const into of [index, borrowed]) {
        for (const [role, list] of into) {
            into.set(role, list.map(withEnds));
        }
    }
    // Art drawn straight down is preferred within the map's settings and, apart, among what is borrowed; borrowed art comes
    // last, flagged, for whoever needs a way between levels the settings lack (`access.ts` takes the settings' own first).
    // Small pieces keep their side-on art for a piece a map names. Fittings are each one thing named by its tags (a
    // pict-recorder, an iron maiden), no two alike: all their art stays.
    const preferFlat = (role: StampRole, list: readonly RoleStamp[]): readonly RoleStamp[] => {
        const flat = list.filter((s) => orthographic.has(s.key));
        if (flat.length === 0 || role === 'fitting') {
            return list;
        }
        if (!NAMED_SIDE_ON_ROLES.includes(role)) {
            return flat;
        }
        // A cache drawn only as a burnt crater lay among an intact store's crates (Stack Nine, 2026-12-24).
        // Nor is a barrel with a fire in it stores: two burned beside a bunker store's rations and ammunition (40k b67, same day).
        const whole = flat.filter((s) => !wrecked.has(s.key) && !(role === 'storage' && s.tags.includes('burn')));
        const strewn = new Set((whole.length > 0 ? whole : flat).map((s) => s.key));
        return list.map((s) => (strewn.has(s.key) ? s : { ...s, askedOnly: 'named' as const }));
    };
    const roles = new Set([...index.keys(), ...borrowed.keys()]);
    return new Map(
        [...roles].map((role) => {
            const own = preferFlat(role, index.get(role) ?? []);
            const lent = preferFlat(role, borrowed.get(role) ?? []);
            return [role, role === 'stairs' || own.length === 0 ? [...own, ...lent] : own];
        }),
    );
}
