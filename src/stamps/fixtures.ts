// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A small demonstration catalog for stories: a few stamps across categories,
 * scales and perspectives, with multi-variant entries. Images are inline SVG
 * data URIs, so stories need no pack assets. It is loaded through the real
 * pack parser, so the fixtures are valid packs by construction. Its hosted
 * icons are inline SVG too, so the icon picker's stories fetch nothing.
 */
import type { IconCatalog } from '../tools/icon-catalog';
import { type CatalogStamp, loadPacks } from './catalog';

/**
 * A data-URI icon template drawing `shape` in the icon's colour, its name as the SVG's title: each part escaped on its
 * own, so `{color}` and `{name}` stay placeholders.
 */
function iconTemplate(shape: (fill: string) => string): string {
    const [before = '', after = ''] = shape('\u0000').split('\u0000');
    const head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><title>';
    return `data:image/svg+xml,${encodeURIComponent(head)}{name}${encodeURIComponent(`</title>${before}`)}{color}${encodeURIComponent(`${after}</svg>`)}`;
}

/** Two demonstration icon sets: round icons and square ones, recoloured as Iconify recolours its icons. */
export const DEMO_ICONS: IconCatalog = {
    sets: [
        {
            id: 'game-icons',
            title: 'Game Icons',
            license: 'CC-BY-3.0',
            attribution: 'GameIcons',
            icons: ['castle', 'castle-ruins', 'old-castle', 'tower-flag', 'anvil', 'tavern-sign'],
            urlTemplate: iconTemplate((fill) => `<circle cx="12" cy="12" r="9" fill="${fill}"/>`),
        },
        {
            id: 'tabler',
            title: 'Tabler Icons',
            license: 'MIT',
            attribution: null,
            icons: ['castle', 'map-pin', 'building-church'],
            urlTemplate: iconTemplate((fill) => `<rect x="4" y="4" width="16" height="16" rx="2" fill="${fill}"/>`),
        },
    ],
};

function swatch(fill: string, label: string): string {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="4" y="4" width="56" height="56" rx="6" fill="${fill}"/><text x="32" y="38" font-size="12" text-anchor="middle" fill="#fff">${label}</text></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const DEMO_STAMPS = [
    {
        id: 'brass-lamp',
        name: 'Brass Lamp',
        category: 'Lighting',
        tags: ['lamp', 'brass', 'setting-grimdark-human'],
        scale: 'interior',
        perspective: 'top-down',
        light: { dim: 4, bright: 2, color: '#ffcc88' },
        variants: [
            { state: 'lit', image: swatch('#c89b3c', 'lit'), width: 100, height: 100 },
            { state: 'unlit', image: swatch('#5a4a2a', 'off'), width: 100, height: 100, light: null },
        ],
    },
    {
        id: 'wall-torch',
        name: 'Wall Torch',
        category: 'Lighting',
        tags: ['lamp', 'fire', 'setting-fantasy'],
        scale: 'interior',
        perspective: 'isometric',
        variants: [{ state: 'burning', image: swatch('#d2531f', 'fire'), width: 50, height: 100 }],
    },
    {
        id: 'bulkhead-door',
        name: 'Bulkhead Door',
        category: 'Doors',
        tags: ['metal', 'heavy', 'setting-grimdark-human', 'setting-modern'],
        scale: 'interior',
        perspective: 'top-down',
        door: { type: 'door' },
        variants: [
            { state: 'closed', image: swatch('#56606b', 'shut'), width: 100, height: 25, doorState: 'closed' },
            { state: 'open', image: swatch('#3a424b', 'open'), width: 100, height: 25, doorState: 'open' },
            { state: 'breached', image: swatch('#7b2e2e', 'hole'), width: 100, height: 25, doorState: 'open' },
        ],
    },
    {
        id: 'supply-crate',
        name: 'Supply Crate',
        category: 'Storage',
        tags: ['metal', 'loot', 'setting-modern'],
        scale: 'interior',
        perspective: 'top-down',
        container: true,
        variants: [{ state: 'sealed', image: swatch('#4f6b3a', 'box'), width: 100, height: 100 }],
    },
    {
        id: 'residence-block',
        name: 'Residence Block',
        category: 'Structures',
        tags: ['residence', 'heavy', 'setting-grimdark-human'],
        scale: 'city',
        perspective: 'top-down',
        enterable: true,
        variants: [{ state: 'intact', image: swatch('#6b6b7b', 'residence'), width: 400, height: 300 }],
    },
] as const;

export function demoCatalog(): readonly CatalogStamp[] {
    return loadPacks([{ moduleId: 'demo-pack', manifest: { schemaVersion: 1, id: 'demo-pack', name: 'Demo pack', stamps: DEMO_STAMPS } }]).stamps;
}
