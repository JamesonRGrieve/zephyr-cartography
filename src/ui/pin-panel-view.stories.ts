// SPDX-License-Identifier: AGPL-3.0-or-later
/** Stories for the map pin panel; each keeps its own pin, so the controls work in Storybook. */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { DEMO_ICONS } from '../stamps/fixtures';
import { type IconCatalog, searchIcons } from '../tools/icon-catalog';
import { NEW_PIN, type PinSettings } from '../tools/pin';
import { renderPinPanel, type JournalChoice, type PinLabels } from './pin-panel-view';

export interface PinPanelArgs {
    readonly settings: PinSettings;
    readonly journal: readonly JournalChoice[];
    /** The hosted icons the packs index; null, none (no picker). */
    readonly icons: IconCatalog | null;
    /** What the icon search starts with. */
    readonly iconQuery: string;
}

/** Named as Foundry's own Note sheet names them. */
const LABELS: PinLabels = {
    text: 'Text Label',
    entry: 'Journal Entry',
    page: 'Page',
    none: 'None',
    icon: 'Entry Icon',
    browse: 'Browse for Entry Icon',
    global: 'Globally Visible',
    size: 'Icon Size',
    readable: 'Players read it on hover (a sign; no icon drawn)',
    iconSearch: 'Search icons',
    iconNone: 'No icon matches.',
};

/** A stand-in for Foundry's file picker: the path it would return. */
const PICKED = 'icons/svg/tankard.svg';

/** Mount an interactive panel inside a stand-in Foundry window scoped for the module's styles. */
export function mountPinPanel(args: PinPanelArgs): HTMLElement {
    const windowEl = document.createElement('div');
    windowEl.className = 'zephyr-cartography zc-story-window';
    const root = document.createElement('div');
    windowEl.append(root);
    let settings = args.settings;
    let query = args.iconQuery;
    const render = (): void => {
        const icons = args.icons === null ? null : { query, found: searchIcons(args.icons, query) };
        renderPinPanel(root, { settings, journal: args.journal, icons }, LABELS, {
            set: (next) => {
                settings = next;
                render();
            },
            browse: () => {
                settings = { ...settings, icon: PICKED };
                render();
            },
            searchIcons: (next) => {
                query = next;
                render();
            },
        });
    };
    render();
    return windowEl;
}

const JOURNAL: readonly JournalChoice[] = [
    {
        id: 'je-district',
        name: 'Residence District 4',
        pages: [
            { id: 'pg-lodge', name: 'Transit Lodge' },
            { id: 'pg-chapel', name: 'District 4 Chapel' },
        ],
    },
    { id: 'je-sump', name: 'The Sump', pages: [{ id: 'pg-bar', name: 'The bar' }] },
];

const meta: Meta<PinPanelArgs> = {
    title: 'Notes/Map Pin Panel',
    excludeStories: ['mountPinPanel'],
    render: mountPinPanel,
    args: { settings: NEW_PIN, journal: JOURNAL, icons: null, iconQuery: '' },
};

export default meta;

type Story = StoryObj<PinPanelArgs>;

export const NewPin: Story = {};

export const ChapelPage: Story = {
    args: { settings: { ...NEW_PIN, text: 'District 4 Chapel', entry: 'je-district', page: 'pg-chapel', icon: 'icons/svg/temple.svg', global: true } },
};

export const ReadableSign: Story = {
    args: { settings: { ...NEW_PIN, text: 'OPEN LATE', readable: true, size: 60 } },
};

export const HostedIconSearch: Story = {
    args: { settings: { ...NEW_PIN, text: 'Old keep' }, icons: DEMO_ICONS, iconQuery: 'castle' },
};

export const HostedIconChosen: Story = {
    args: {
        settings: { ...NEW_PIN, text: 'Old keep', icon: searchIcons(DEMO_ICONS, 'castle ruins')[0]?.url ?? null },
        icons: DEMO_ICONS,
        iconQuery: 'castle',
    },
};

export const HostedIconNothingFound: Story = {
    args: { icons: DEMO_ICONS, iconQuery: 'dragon' },
};

export const EntryNoLongerInTheJournal: Story = {
    args: { settings: { ...NEW_PIN, text: 'Lost note', entry: 'je-gone', page: 'pg-gone' } },
};
