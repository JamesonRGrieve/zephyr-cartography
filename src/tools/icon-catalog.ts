// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Hosted map icons: a pack's icon index names sets of icons (a set's id, title
 * and licence, and its icons' names) and the URL template that serves any one
 * of them (Iconify's: `https://api.iconify.design/{set}/{name}.svg?color={color}`),
 * so a pin's icon links to the hosted picture rather than a copy in the pack
 * (operator, 2026-11-24). This is the index's defensive parser, the search
 * the pin panel's picker runs over it, and the URL an icon is drawn from.
 * Pure and unit-tested.
 */
import { isRecord } from './guards';

/** One set of icons: who made it, under what licence, and its icons' names. */
interface IconSet {
    readonly id: string;
    readonly title: string;
    readonly license: string;
    readonly attribution: string | null;
    readonly icons: readonly string[];
}

/** Every loaded pack's icon sets, each with the template its pack serves it by. */
export interface IconCatalog {
    readonly sets: readonly (IconSet & { readonly urlTemplate: string })[];
}

export const NO_ICONS: IconCatalog = { sets: [] };

/** An icon found by a search: its set, its name, the URL it is drawn from, and its set's credit (title, licence, author). */
export interface FoundIcon {
    readonly set: string;
    readonly name: string;
    readonly url: string;
    readonly credit: string;
}

/** A set's credit as a picker shows it: `Game Icons (CC-BY-3.0, GameIcons)`. */
function creditOf(set: IconSet): string {
    const terms = [set.license, set.attribution].filter((t): t is string => t !== null && t !== '');
    return terms.length === 0 ? set.title : `${set.title} (${terms.join(', ')})`;
}

/** How many icons a search shows at most: enough to choose from, few enough to draw at once. */
const ICON_RESULTS = 60;

/** The colour an icon is asked for when none is chosen: white, which Foundry's own icon tint colours as it does its own icons. */
const ICON_COLOUR = '#ffffff';

/** A set's id or an icon's name: lowercase words joined by hyphens (`game-icons`, `castle-ruins`). */
const SLUG = /^[a-z\d]+(?:-[a-z\d]+)*$/u;

/** A template naming its set and its icon, either served by Foundry (module-relative) or hosted over HTTPS. */
function isTemplate(template: string): boolean {
    const scheme = /^([a-z][a-z\d+.-]*):/iu.exec(template)?.[1];
    return template.includes('{set}') && template.includes('{name}') && (scheme === undefined || scheme.toLowerCase() === 'https');
}

// eslint-disable-next-line no-restricted-syntax -- boundary: one set of a fetched icon index, untyped JSON narrowed to an IconSet or null
function parseSet(id: string, v: unknown): IconSet | null {
    if (!SLUG.test(id) || !isRecord(v) || !Array.isArray(v['icons'])) {
        return null;
    }
    const icons = v['icons'].filter((icon): icon is string => typeof icon === 'string' && SLUG.test(icon));
    const title = typeof v['title'] === 'string' && v['title'].trim() !== '' ? v['title'] : id;
    const license = typeof v['license'] === 'string' ? v['license'] : '';
    const attribution = typeof v['attribution'] === 'string' && v['attribution'].trim() !== '' ? v['attribution'] : null;
    return icons.length === 0 ? null : { id, title, license, attribution, icons };
}

/**
 * A fetched icon index as a catalog: its template and every well-formed set; nothing at all where the template is not
 * one (no `{set}` and `{name}`, or a scheme other than HTTPS). A served template is resolved by `served`.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: a fetched icon index arrives as untyped JSON; this narrows it to a catalog, dropping anything malformed
export function parseIconIndex(v: unknown, served: (path: string) => string = (path) => path): IconCatalog {
    if (!isRecord(v) || typeof v['urlTemplate'] !== 'string' || !isTemplate(v['urlTemplate']) || !isRecord(v['sets'])) {
        return NO_ICONS;
    }
    const urlTemplate = served(v['urlTemplate']);
    const sets = Object.entries(v['sets']).flatMap(([id, set]) => {
        const parsed = parseSet(id, set);
        return parsed === null ? [] : [{ ...parsed, urlTemplate }];
    });
    return { sets };
}

/** Several packs' catalogs as one: a set two packs both offer is the first's. */
export function mergeIconCatalogs(catalogs: readonly IconCatalog[]): IconCatalog {
    const seen = new Set<string>();
    return {
        sets: catalogs.flatMap((c) =>
            c.sets.filter((set) => {
                const fresh = !seen.has(set.id);
                seen.add(set.id);
                return fresh;
            }),
        ),
    };
}

/** The URL an icon is drawn from, in `colour` (`#rrggbb`) where its template takes one. */
export function iconUrl(template: string, set: string, icon: string, colour: string = ICON_COLOUR): string {
    return template
        .replaceAll('{set}', encodeURIComponent(set))
        .replaceAll('{name}', encodeURIComponent(icon))
        .replaceAll('{color}', encodeURIComponent(colour));
}

/** How well a name answers the words searched for: an exact name first, then one starting with them, then any; 0, not at all. */
function rank(icon: string, words: readonly string[], phrase: string): number {
    if (!words.every((w) => icon.includes(w))) {
        return 0;
    }
    if (icon === phrase) {
        return 3;
    }
    return icon.startsWith(phrase) ? 2 : 1;
}

/**
 * The icons whose names hold every word of `query` (any case, spaces or hyphens between them), best first and in
 * set order within a rank, at most `limit`; none for an empty query. A query `set:words` searches that set alone.
 */
export function searchIcons(catalog: IconCatalog, query: string, colour: string = ICON_COLOUR, limit: number = ICON_RESULTS): FoundIcon[] {
    const scoped = /^([a-z\d-]+):(.*)$/iu.exec(query.trim());
    const only = scoped?.[1]?.toLowerCase();
    const words = (scoped?.[2] ?? query)
        .toLowerCase()
        .split(/[\s-]+/u)
        .filter((w) => w !== '');
    if (words.length === 0) {
        return [];
    }
    const phrase = words.join('-');
    const found = catalog.sets
        .filter((set) => only === undefined || set.id === only)
        .flatMap((set) =>
            set.icons.flatMap((icon) => {
                const score = rank(icon, words, phrase);
                return score === 0 ? [] : [{ score, set, icon }];
            }),
        );
    // A stable sort keeps set order within a rank.
    return found
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ set, icon }) => ({ set: set.id, name: icon, url: iconUrl(set.urlTemplate, set.id, icon, colour), credit: creditOf(set) }));
}
