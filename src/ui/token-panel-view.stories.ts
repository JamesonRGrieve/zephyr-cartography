// SPDX-License-Identifier: AGPL-3.0-or-later
/** Stories for the token panel; each keeps its own token, so picking and turning back work in Storybook. */
import type { Meta, StoryObj } from '@storybook/html-vite';
import { boundToken, describedToken, makeToken, NEW_TOKEN, type TokenSettings, tokenSettingsOf, unboundToken } from '../tools/token';
import { renderTokenPanel, type TokenLabels } from './token-panel-view';

export interface TokenPanelArgs {
    readonly settings: TokenSettings;
    /** The actors that can be picked, by UUID. */
    readonly actors: Readonly<Record<string, string>>;
}

const LABELS: TokenLabels = {
    intended: 'Who is meant to stand here',
    unnamed: 'Unnamed',
    name: 'Name',
    description: 'Who is meant',
    actor: 'Actor',
    drop: 'Drop an actor here',
    uuid: 'Actor UUID',
    refused: 'No actor has that UUID.',
    unbind: 'Turn back into a placeholder',
};

/** Mount an interactive panel inside a stand-in Foundry window scoped for the module's styles. */
export function mountTokenPanel(args: TokenPanelArgs): HTMLElement {
    const windowEl = document.createElement('div');
    windowEl.className = 'zephyr-cartography zc-story-window';
    const root = document.createElement('div');
    windowEl.append(root);
    let token = makeToken('token', { x: 0, y: 0 }, args.settings);
    let refused = false;
    const render = (): void => {
        const actorName = token.actor === null ? null : args.actors[token.actor] ?? null;
        renderTokenPanel(root, { settings: tokenSettingsOf(token), actorName, refused }, LABELS, {
            describe: (meant, description) => {
                token = describedToken(token, meant, description) ?? token;
                render();
            },
            pick: (uuid) => {
                refused = args.actors[uuid] === undefined;
                token = refused ? token : boundToken(token, uuid);
                render();
            },
            unbind: () => {
                refused = false;
                token = unboundToken(token) ?? token;
                render();
            },
        });
    };
    render();
    return windowEl;
}

const intent = { name: 'Enginseer', description: 'A nervous enginseer at the logic-engine', size: 1 };
const PLACEHOLDER: TokenSettings = { actor: null, intent, name: intent.name, hidden: true, disposition: 'neutral', size: 1 };
const ACTORS = { 'Actor.enginseer': 'Magos Vell' };

const meta: Meta<TokenPanelArgs> = {
    title: 'Tokens/Token Panel',
    excludeStories: ['mountTokenPanel'],
    render: mountTokenPanel,
    args: { settings: PLACEHOLDER, actors: ACTORS },
};

export default meta;

type Story = StoryObj<TokenPanelArgs>;

export const Placeholder: Story = {};

export const JustPlaced: Story = { args: { settings: NEW_TOKEN } };

export const Filled: Story = { args: { settings: { ...PLACEHOLDER, actor: 'Actor.enginseer', name: null, size: null } } };

export const NeverDescribed: Story = { args: { settings: { ...PLACEHOLDER, actor: 'Actor.enginseer', intent: null } } };
