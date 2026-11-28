// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { iconUrl, mergeIconCatalogs, NO_ICONS, parseIconIndex, searchIcons } from './icon-catalog';

const HOSTED = 'https://api.iconify.design/{set}/{name}.svg?color={color}';

const index = {
    urlTemplate: HOSTED,
    sets: {
        'game-icons': { title: 'Game Icons', license: 'CC-BY-3.0', attribution: 'GameIcons', icons: ['castle', 'castle-ruins', 'old-castle', 'tower-flag'] },
        'tabler': { title: 'Tabler Icons', license: 'MIT', icons: ['castle', 'map-pin', 'BAD name', 7] },
    },
};

describe('parseIconIndex', () => {
    it('reads every well-formed set with its licence and template, dropping malformed names', () => {
        const catalog = parseIconIndex(index);
        expect(catalog.sets.map((s) => s.id)).toEqual(['game-icons', 'tabler']);
        expect(catalog.sets[0]).toMatchObject({ title: 'Game Icons', license: 'CC-BY-3.0', attribution: 'GameIcons', urlTemplate: HOSTED });
        expect(catalog.sets[1]).toMatchObject({ attribution: null, icons: ['castle', 'map-pin'] });
    });

    it('takes a template Foundry serves from the pack, resolved, and refuses one that is not a template or not over HTTPS', () => {
        const served = parseIconIndex({ ...index, urlTemplate: 'icons/{set}/{name}.svg' }, (path) => `modules/pack/${path}`);
        expect(served.sets[0]?.urlTemplate).toBe('modules/pack/icons/{set}/{name}.svg');
        for (const urlTemplate of ['http://example.org/{set}/{name}.svg', 'https://example.org/{name}.svg', 'javascript:{set}{name}']) {
            expect(parseIconIndex({ ...index, urlTemplate })).toEqual(NO_ICONS);
        }
    });

    it('is nothing for anything that is not an index, and drops a set with no icons or a bad id', () => {
        expect(parseIconIndex(null)).toEqual(NO_ICONS);
        expect(parseIconIndex({ urlTemplate: HOSTED, sets: [] })).toEqual(NO_ICONS);
        expect(
            parseIconIndex({ urlTemplate: HOSTED, sets: { 'empty': { icons: [] }, 'Bad Id': { icons: ['a'] }, 'ok': { icons: ['a'] } } }).sets.map((s) => s.id),
        ).toEqual(['ok']);
    });
});

describe('mergeIconCatalogs', () => {
    it('keeps every pack’s sets, a set two packs offer as the first loaded has it', () => {
        const first = parseIconIndex(index);
        const second = parseIconIndex({ urlTemplate: 'icons/{set}/{name}.svg', sets: { tabler: { icons: ['other'] }, lucide: { icons: ['map'] } } });
        const merged = mergeIconCatalogs([first, second]);
        expect(merged.sets.map((s) => s.id)).toEqual(['game-icons', 'tabler', 'lucide']);
        expect(merged.sets[1]?.icons).toEqual(['castle', 'map-pin']);
    });
});

describe('iconUrl', () => {
    it('fills the template, the colour escaped', () => {
        expect(iconUrl(HOSTED, 'game-icons', 'castle', '#c0ffee')).toBe('https://api.iconify.design/game-icons/castle.svg?color=%23c0ffee');
        expect(iconUrl('icons/{set}/{name}.svg', 'tabler', 'map-pin')).toBe('icons/tabler/map-pin.svg');
    });
});

describe('searchIcons', () => {
    const catalog = parseIconIndex(index);

    it('finds names holding every word, the exact name first, then those starting with it, in set order within a rank', () => {
        expect(searchIcons(catalog, 'castle').map((f) => `${f.set}:${f.name}`)).toEqual([
            'game-icons:castle',
            'tabler:castle',
            'game-icons:castle-ruins',
            'game-icons:old-castle',
        ]);
        expect(searchIcons(catalog, 'Ruins  CASTLE').map((f) => f.name)).toEqual(['castle-ruins']);
        expect(searchIcons(catalog, 'map pin').map((f) => f.name)).toEqual(['map-pin']);
    });

    it('searches one set when asked, stops at the limit, and gives each its URL in the colour asked', () => {
        expect(searchIcons(catalog, 'tabler:castle').map((f) => f.set)).toEqual(['tabler']);
        expect(searchIcons(catalog, 'castle', '#000000', 2)).toHaveLength(2);
        expect(searchIcons(catalog, 'tower', '#000000')[0]?.url).toBe('https://api.iconify.design/game-icons/tower-flag.svg?color=%23000000');
        // Each carries its set's credit, which CC BY asks be shown.
        expect(searchIcons(catalog, 'tower')[0]?.credit).toBe('Game Icons (CC-BY-3.0, GameIcons)');
        expect(searchIcons(catalog, 'map pin')[0]?.credit).toBe('Tabler Icons (MIT)');
    });

    it('finds nothing for an empty query or an unknown word', () => {
        expect(searchIcons(catalog, '   ')).toEqual([]);
        expect(searchIcons(catalog, 'dragon')).toEqual([]);
    });
});
