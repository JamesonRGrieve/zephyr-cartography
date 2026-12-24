// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { habitatsOf, holdsSetDown, isSurface, placementOf, roleFromTags, suitsScale } from './role-tags';

describe('roleFromTags', () => {
    it('reads what a stamp is from its tags, the most specific rule first', () => {
        expect(roleFromTags(['terminal', 'console', 'setting-grimdark-human'])).toBe('console');
        expect(roleFromTags(['terminal', 'desk'])).toBe('desk');
        // A pine is a tree: the tundra's snow-laden and frozen pines.
        expect([roleFromTags(['snow', 'laden', 'pine']), roleFromTags(['dead', 'frozen', 'pine'])]).toEqual(['tree', 'tree']);
        expect(roleFromTags(['desk', 'lamp'])).toBe('light');
        // Benches no one sits on: a cobbler's is worked at, armour laid on one is an armoury's display.
        expect(roleFromTags(['cobbler', 'bench'])).toBe('workbench');
        expect(roleFromTags(['armour', 'bench'])).toBe('rack');
        expect(roleFromTags(['long', 'bench'])).toBe('bench');
        // A fireplace built into a wall is a house's hearth; a fireplace alone is what a map names.
        expect(roleFromTags(['wall', 'fireplace', 'setting-fantasy'])).toBe('hearth');
        expect(roleFromTags(['fireplace', 'setting-fantasy'])).toBe('fitting');
        // A basket of carrots is stores: its 'root' names a vegetable, not a tree's roots on the forest floor.
        expect(roleFromTags(['root', 'vegetables', 'setting-fantasy'])).toBe('storage');
        // A barrel of acid is an alchemist's, set where a map names it: never a yard's stores.
        expect(roleFromTags(['acid', 'barrel', 'setting-fantasy'])).toBe('fitting');
        expect(roleFromTags(['wine', 'barrel'])).toBe('storage');
        // A bank's wall of deposit boxes is shelving, never a mineral deposit strewn as rock; goods under a tarp are stores.
        expect(roleFromTags(['deposit', 'box', 'wall', 'setting-fantasy'])).toBe('shelf');
        // A fallen or burnt tree trunk is a log, never a chest; a trunk alone is still a chest.
        expect(roleFromTags(['fallen', 'burnt', 'trunk', 'setting-generic'])).toBe('log');
        expect(roleFromTags(['trunk', 'setting-fantasy'])).toBe('chest');
        // A felled tree lies on the ground as litter, kept off crowns: never a standing tree for its kind's name.
        expect(roleFromTags(['felled', 'pine', 'setting-fantasy', 'setting-generic'])).toBe('log');
        expect(roleFromTags(['felled', 'oak', 'setting-fantasy'])).toBe('log');
        expect(roleFromTags(['pine', 'setting-fantasy'])).toBe('tree');
        expect(roleFromTags(['crystal', 'deposit'])).toBe('rock');
        expect(roleFromTags(['tarp', 'covered', 'goods'])).toBe('storage');
        // Steps cut through a cliff are the hillside's, set where a map draws its edge: never a building's stair.
        expect(roleFromTags(['cliff', 'stair', 'hillside', 'escarpment', 'stairs'])).toBe('fitting');
        // A crystal ball is a seer's fitting, a crystal cluster the ground's rock.
        expect(roleFromTags(['top', 'down', 'crystal', 'ball', 'stand'])).toBe('fitting');
        // An alchemist's bench is worked at, never sat on; a plain bench is a seat.
        expect(roleFromTags(['alchemist', 'bench'])).toBe('workbench');
        // A cook's kit is a pot on its embers, never a kitchen's hearth; a cook stove is.
        expect(roleFromTags(['cook', 'kit'])).toBe('clutter');
        expect(roleFromTags(['cook', 'stove'])).toBe('hearth');
        expect(roleFromTags(['wooden', 'bench'])).toBe('bench');
        expect(roleFromTags(['crystal', 'cluster'])).toBe('rock');
        // A vegetable patch grows in a garden: never stores in a cellar, as a basket of vegetables is.
        expect(roleFromTags(['vegetable', 'patch', 'setting-fantasy'])).toBe('fitting');
        expect(roleFromTags(['vegetable', 'rows', 'setting-fantasy'])).toBe('fitting');
        expect(roleFromTags(['green', 'vegetables'])).toBe('storage');
        expect(roleFromTags(['tree', 'roots'])).toBe('tree');
        expect(roleFromTags(['gnarled', 'roots'])).toBe('flora');
        // Votive candles and censers are a shrine's, a candle cluster a room's lamp.
        expect(roleFromTags(['candle', 'bank', 'setting-fantasy'])).toBe('icon');
        expect(roleFromTags(['censer', 'stand'])).toBe('icon');
        expect(roleFromTags(['candle', 'cluster'])).toBe('light');
        expect(roleFromTags(['interrogation', 'chair'])).toBe('restraint');
        expect(roleFromTags(['shrine', 'shelf'])).toBe('shelf');
        expect(roleFromTags(['bookcase', 'setting-fantasy'])).toBe('shelf');
        // Tagged tabletop, it is set on a table, even a candle (it still gives its light there) or a bread board.
        expect(roleFromTags(['tabletop', 'candle'])).toBe('tabletop');
        expect(roleFromTags(['tabletop', 'bread', 'board'])).toBe('tabletop');
        expect(roleFromTags(['flower', 'bed', 'setting-fantasy'])).toBe('flora');
        expect(roleFromTags(['double', 'bed'])).toBe('bed');
        expect(roleFromTags(['high', 'backed', 'settle'])).toBe('bench');
        // A counter's lifting gate is part of the counter; a gate in a wall is a door.
        expect(roleFromTags(['brass', 'counter', 'gate', 'counter-gate'])).toBe('counter');
        expect(roleFromTags(['picket', 'gate'])).toBe('door');
        expect(roleFromTags(['prep', 'table', 'setting-fantasy'])).toBe('workbench');
        expect(roleFromTags(['chopping', 'block'])).toBe('workbench');
        // Every tag of a combination: table clutter lies on a table, a table alone is one, clutter alone is clutter.
        expect(roleFromTags(['table', 'clutter', 'setting-fantasy'])).toBe('tabletop');
        expect(roleFromTags(['tavern', 'table'])).toBe('table');
        expect(roleFromTags(['tavern', 'clutter'])).toBe('clutter');
        expect(roleFromTags(['sandbag', 'emplacement'])).toBe('emplacement');
        expect(roleFromTags(['sandbag', 'wall'])).toBe('barricade');
        expect(roleFromTags(['cargo', 'hauler'])).toBe('vehicle');
        expect(roleFromTags(['bunk', 'bed'])).toBe('bed');
        expect(roleFromTags(['woodland', 'debris'])).toBe('debris');
        // A bedroom's wardrobe and drawers are dressers, a padded or easy chair an armchair; a locker stays a store's.
        expect(roleFromTags(['oak', 'wardrobe'])).toBe('dresser');
        expect(roleFromTags(['chest', 'of', 'drawers'])).toBe('dresser');
        expect(roleFromTags(['wooden', 'chest'])).toBe('chest');
        expect(roleFromTags(['washstand'])).toBe('dresser');
        expect(roleFromTags(['padded', 'chair'])).toBe('armchair');
        expect(roleFromTags(['wingback'])).toBe('armchair');
        expect(roleFromTags(['metal', 'locker'])).toBe('storage');
        expect(placementOf('armchair', [], undefined).against).toBe('corner');
        expect(placementOf('dresser', [], undefined).against).toBe('wall');
        expect(suitsScale('dresser', 'exterior')).toBe(false);
    });

    it('never strews a mark that says something, a thing laid flat, or a run’s strip as grime: each is a fitting', () => {
        expect(roleFromTags(['cult', 'graffito', 'decal', 'sigil', 'six-limbed'])).toBe('fitting');
        // A ritual circle filed as a decal is a story mark too: placed by name, never strewn over a floor as grime.
        expect(roleFromTags(['sorcerous', 'ritual', 'circle', 'decal', 'setting-grimdark-chaotic'])).toBe('fitting');
        expect(roleFromTags(['hung', 'bedsheet', 'decal'])).toBe('fitting');
        expect(roleFromTags(['cart', 'route', 'wear', 'decal', 'segment'])).toBe('fitting');
        expect(roleFromTags(['violet', 'scorch'])).toBe('fitting');
        expect(roleFromTags(['brood', 'resin', 'growth', 'decal'])).toBe('fitting');
        // Leaf litter is a wood's ground cover, not grime indoors.
        expect(roleFromTags(['leaf', 'litter', 'decal'])).toBe('flora');
        // Grime is still grime, and a counter's segment still a counter.
        expect(roleFromTags(['oil', 'stain'])).toBe('decal');
        expect(roleFromTags(['service', 'counter', 'segment'])).toBe('counter');
    });

    it('makes a stamp nothing in its tags describes a fitting, drawn only where named, and a trap always one, never scattered', () => {
        expect(roleFromTags(['czech', 'barge', 'setting-modern'])).toBe('fitting');
        expect(roleFromTags([])).toBe('fitting');
        expect(roleFromTags(['pressure', 'plate', 'trap'])).toBe('fitting');
        // A spiked pit is still a trap, not a light or a hazard's scenery to strew.
        expect(roleFromTags(['spike', 'pit', 'trap', 'lamp'])).toBe('fitting');
    });
});

describe('suitsScale', () => {
    it('furnishes rooms from interior stamps and yards from exterior ones; land and storage serve either', () => {
        expect(suitsScale('altar', 'interior')).toBe(true);
        expect(suitsScale('altar', 'exterior')).toBe(false);
        expect(suitsScale('structure', 'exterior')).toBe(true);
        expect(suitsScale('structure', 'interior')).toBe(false);
        expect(suitsScale('storage', 'exterior')).toBe(true);
        expect(suitsScale('rock', 'interior')).toBe(true);
        // A fitting stands in a room or a yard, never drawn at a city's scale.
        expect(suitsScale('fitting', 'interior')).toBe(true);
        expect(suitsScale('fitting', 'exterior')).toBe(true);
        expect(suitsScale('fitting', 'city')).toBe(false);
        // A chart's art never stands on a battlemap, whatever its role: a regional supply pin is no crate in a store.
        for (const scale of ['city', 'regional', 'planet', 'system']) {
            expect(suitsScale('storage', scale)).toBe(false);
            expect(suitsScale('rock', scale)).toBe(false);
        }
    });

    it('draws a chart (a town, a region, a world, a system) only from named art of its own scale', () => {
        expect(suitsScale('fitting', 'regional', 'regional')).toBe(true);
        expect(suitsScale('fitting', 'system', 'system')).toBe(true);
        // A town map draws its cottages and barns from city art; a region draws a whole town as one stamp of its own scale.
        expect(suitsScale('fitting', 'city', 'city')).toBe(true);
        expect(suitsScale('fitting', 'city', 'regional')).toBe(false);
        expect(suitsScale('fitting', 'regional', 'city')).toBe(false);
        expect(suitsScale('fitting', 'city', 'system')).toBe(false);
        // Nothing of another scale, and nothing scattered or furnished: a chart's trees are not a yard's.
        expect(suitsScale('fitting', 'exterior', 'regional')).toBe(false);
        expect(suitsScale('fitting', 'regional', 'system')).toBe(false);
        expect(suitsScale('tree', 'regional', 'regional')).toBe(false);
        expect(suitsScale('tree', 'exterior', 'regional')).toBe(false);
    });
});

describe('placementOf', () => {
    it('stands a piece as its role does, with whatever its pack says of the image over that', () => {
        expect(placementOf('altar', [], undefined)).toEqual({ against: 'wall', clearance: 1.5, back: 'top', upright: false });
        expect(placementOf('barricade', [], undefined)).toMatchObject({ back: 'bottom' });
        expect(placementOf('structure', [], undefined)).toMatchObject({ upright: true });
        expect(placementOf('bed', [], { back: 'left' })).toEqual({ against: 'wall', clearance: 0, back: 'left', upright: false });
        expect(placementOf('structure', [], { upright: false })).toMatchObject({ upright: false });
    });

    it('stands crates in corners but a locker against a wall, as its tags say', () => {
        expect(placementOf('storage', ['ammo', 'crate'], undefined).against).toBe('corner');
        expect(placementOf('storage', ['metal', 'locker'], undefined).against).toBe('wall');
        expect(placementOf('storage', ['metal', 'locker'], { against: 'free' }).against).toBe('free');
    });
});

describe('habitatsOf', () => {
    it('keeps land on its ground: the pack’s word, else its tags’, else its role’s usual', () => {
        expect(habitatsOf('rock', ['cave', 'boulder'], [])).toEqual(['cave']);
        expect(habitatsOf('rock', ['ice', 'formation'], [])).toEqual(['arctic']);
        expect(habitatsOf('rock', ['boulder'], [])).toEqual(['forest', 'grassland', 'rocky', 'desert', 'ruin']);
        expect(habitatsOf('rock', ['rock', 'formation'], ['rocky', 'desert'])).toEqual(['rocky', 'desert']);
        expect(habitatsOf('debris', ['metal', 'debris'], [])).toEqual(['urban']);
        // A bog log lies in a marsh, not the woods a log usually does.
        expect(habitatsOf('log', ['bog', 'log'], [])).toEqual(['marsh']);
        // A jungle's vine tangle is no temperate wood's undergrowth: it is strewn nowhere, set only where a map names it.
        expect(habitatsOf('shrub', ['jungle', 'overgrowth'], [])).toEqual([]);
        expect(habitatsOf('shrub', ['bush', 'overgrowth'], [])).toEqual(['forest', 'grassland', 'marsh']);
    });

    it('keeps the pack’s own ground for a role that is not land: a Snowy twin of a fitting is arctic ground’s alone', () => {
        // The Leaning Lantern drew Snowy Water Butt: a fitting's "arctic" was dropped, so nothing could keep it off a temperate yard.
        expect(habitatsOf('fitting', ['snowy', 'water', 'butt'], ['arctic'])).toEqual(['arctic']);
        expect(habitatsOf('fitting', ['water', 'butt'], [])).toEqual([]);
    });

    it('knows wild ground cover by its tags, and leaves lily pads, which float on open water, to be placed by hand', () => {
        expect(['reed', 'sedge', 'tussock', 'cattail', 'bulrush', 'fern', 'bracken', 'wildflower', 'tuft'].map((tag) => roleFromTags([tag]))).toEqual(
            Array.from({ length: 9 }, () => 'flora'),
        );
        expect(roleFromTags(['drowned', 'stump'])).toBe('log');
        expect(roleFromTags(['wetland'])).toBe('debris');
        // A cot-side cabinet stands by a bed: a nightstand, never taken for the cot.
        expect(roleFromTags(['top-down', 'cot', 'cabinet'])).toBe('nightstand');
        expect(roleFromTags(['camp', 'cot'])).toBe('bed');
        // Lily pads float on open water, never strewn on a marsh's mud: a fitting, placed where named.
        expect(roleFromTags(['lily', 'pads'])).toBe('fitting');
    });

    it('grows nothing planted in the wild, and fungus only in a wood or a cave', () => {
        // A flower bed, a potted shrub: tended by someone, so no zone of wild ground is dressed with them.
        expect(habitatsOf('flora', ['flower', 'bed'], [])).toEqual([]);
        expect(habitatsOf('shrub', ['potted', 'shrub'], [])).toEqual([]);
        expect(habitatsOf('flora', ['mushroom', 'cluster'], [])).toEqual(['cave', 'forest']);
        // What the pack says still stands.
        expect(habitatsOf('flora', ['flower', 'bed'], ['grassland'])).toEqual(['grassland']);
    });

    it('gives what is not land no habitat: it stands on any ground', () => {
        expect(habitatsOf('structure', ['bunker', 'forest'], [])).toEqual([]);
    });
});

describe('holdsSetDown', () => {
    it('holds what is set down on a surface or a shelf, though a shelf is never a surface to dress', () => {
        expect(holdsSetDown('shelf', [])).toBe(true);
        expect(holdsSetDown('table', [])).toBe(true);
        expect(holdsSetDown('seat', [])).toBe(false);
        expect(holdsSetDown(null, ['shelf'])).toBe(false);
        expect(isSurface('shelf', [])).toBe(false);
    });
});
