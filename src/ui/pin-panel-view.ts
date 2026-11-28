// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The map pin panel: its text, the journal entry and page it opens (chosen
 * from the world's journal), its icon (typed or browsed for) and its size,
 * whether everyone sees it, and whether players read it on hover with no icon
 * drawn (a sign's words). Where the packs index hosted icons, a search picks
 * one, drawn from where it is hosted. Named with Foundry's own Note sheet
 * strings. A pure function from the pin's settings, the journal and the icon
 * search to elements; unit-tested under happy-dom.
 */
import type { FoundIcon } from '../tools/icon-catalog';
import type { PinSettings } from '../tools/pin';
import { button, choice, el, fieldWithAction, focusKey, labelledCheckbox, labelledInput, replacePreservingFocus } from './dom';

/** A journal entry a pin can open, and its pages. */
export interface JournalChoice {
    readonly id: string;
    readonly name: string;
    readonly pages: readonly { readonly id: string; readonly name: string }[];
}

/** The hosted-icon search: what was searched for and the icons found. */
interface IconPicker {
    readonly query: string;
    readonly found: readonly FoundIcon[];
}

export interface PinPanel {
    readonly settings: PinSettings;
    readonly journal: readonly JournalChoice[];
    /** The hosted-icon search, or null where no pack indexes icons (no picker shown). */
    readonly icons: IconPicker | null;
}

export interface PinLabels {
    readonly text: string;
    readonly entry: string;
    readonly page: string;
    /** The "opens nothing" / "the whole entry" choice. */
    readonly none: string;
    readonly icon: string;
    readonly browse: string;
    readonly global: string;
    /** The icon's size, in px; left empty, Foundry's own. */
    readonly size: string;
    readonly readable: string;
    /** The hosted-icon search field. */
    readonly iconSearch: string;
    /** Shown when a search finds no icon. */
    readonly iconNone: string;
}

export interface PinHandlers {
    readonly set: (settings: PinSettings) => void;
    /** Pick the icon with Foundry's file picker. */
    readonly browse: () => void;
    /** Search the hosted icons for `query`. */
    readonly searchIcons: (query: string) => void;
}

/** The icon search's field and what it found, each a button that makes it the pin's icon. */
function iconPicker(picker: IconPicker, chosen: string | null, labels: PinLabels, handlers: PinHandlers, choose: (url: string) => void): HTMLElement[] {
    const searchId = 'zc-pin-icon-search';
    const label = el('label', 'zc-field');
    label.htmlFor = searchId;
    label.append(el('span', 'zc-field-label', labels.iconSearch));
    const search = el('input', 'zc-control');
    search.id = searchId;
    search.type = 'search';
    search.value = picker.query;
    focusKey(search, searchId);
    search.addEventListener('input', () => {
        handlers.searchIcons(search.value);
    });
    label.append(search);
    if (picker.query.trim() !== '' && picker.found.length === 0) {
        return [label, el('p', 'tw-text-xs tw-m-0', labels.iconNone)];
    }
    const list = el('ul', 'tw-grid tw-grid-cols-8 tw-gap-1 tw-p-0 tw-m-0 tw-max-h-48 tw-overflow-y-auto');
    for (const icon of picker.found) {
        const item = el('li', 'tw-list-none');
        const pick = button('zc-tile tw-flex tw-items-center tw-justify-center tw-w-full', '', `icon:${icon.set}:${icon.name}`, () => {
            choose(icon.url);
        });
        pick.setAttribute('aria-pressed', String(icon.url === chosen));
        pick.setAttribute('aria-label', icon.name);
        pick.title = `${icon.name} · ${icon.credit}`;
        // An icon's SVG has no size of its own: drawn at a fixed size, it never fills the tile's width.
        const img = el('img', 'tw-w-8 tw-h-8 tw-object-contain tw-pointer-events-none');
        img.src = icon.url;
        img.alt = '';
        img.loading = 'lazy';
        img.draggable = false;
        pick.append(img);
        item.append(pick);
        list.append(item);
    }
    return [label, list];
}

/** Select value standing for "none" (no real id is empty). */
const NONE = '';

export function renderPinPanel(root: HTMLElement, panel: PinPanel, labels: PinLabels, handlers: PinHandlers): void {
    const { settings } = panel;
    const set = (change: Partial<PinSettings>): void => {
        handlers.set({ ...settings, ...change });
    };
    // An entry no longer in the journal stays selectable, so opening the panel never silently changes the pin.
    const entries: readonly JournalChoice[] =
        settings.entry === null || panel.journal.some((e) => e.id === settings.entry)
            ? panel.journal
            : [...panel.journal, { id: settings.entry, name: settings.entry, pages: [] }];
    const pages = entries.find((e) => e.id === settings.entry)?.pages ?? [];
    const browse = button('tw-text-xs', '…', 'pin-browse', handlers.browse);
    browse.setAttribute('aria-label', labels.browse);
    browse.title = labels.browse;
    replacePreservingFocus(root, [
        labelledInput(labels.text, 'text', settings.text, 'pin-text', (text) => {
            set({ text });
            return true;
        }),
        choice(
            'zc-pin-entry',
            labels.entry,
            [[NONE, labels.none] as const, ...entries.map((e) => [e.id, e.name] as const)],
            settings.entry ?? NONE,
            (entry) => {
                // Another entry's pages are not this one's.
                set({ entry: entry === NONE ? null : entry, page: null });
            },
        ),
        choice(
            'zc-pin-page',
            labels.page,
            [[NONE, labels.none] as const, ...pages.map((p) => [p.id, p.name] as const)],
            pages.some((p) => p.id === settings.page) ? settings.page ?? NONE : NONE,
            (page) => {
                set({ page: page === NONE ? null : page });
            },
        ),
        fieldWithAction(
            labelledInput(labels.icon, 'text', settings.icon ?? '', 'pin-icon', (typed) => {
                set({ icon: typed.trim() === '' ? null : typed.trim() });
                return true;
            }),
            browse,
        ),
        ...(panel.icons === null
            ? []
            : iconPicker(panel.icons, settings.icon, labels, handlers, (icon) => {
                  set({ icon });
              })),
        labelledInput(labels.size, 'number', settings.size === null ? '' : String(settings.size), 'pin-size', (typed) => {
            if (typed.trim() === '') {
                set({ size: null });
                return true;
            }
            const size = Number(typed);
            if (!Number.isFinite(size) || size <= 0) {
                return false;
            }
            set({ size });
            return true;
        }),
        labelledCheckbox(labels.global, settings.global, 'pin-global', (everywhere) => {
            set({ global: everywhere });
        }),
        labelledCheckbox(labels.readable, settings.readable, 'pin-readable', (readable) => {
            set({ readable });
        }),
    ]);
}
