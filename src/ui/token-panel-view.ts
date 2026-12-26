// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The token panel: who is meant to stand at a token, written here while no
 * actor fills it, and the actor the GM picks to fill it, dropped from the Actors sidebar or a compendium, or
 * typed as a UUID. A filled token can be turned back into its placeholder.
 * A pure function from the token's settings to elements; unit-tested under
 * happy-dom.
 */
import type { TokenSettings } from '../tools/token';
import { actionRow, button, el, labelledInput, replacePreservingFocus } from './dom';

export interface TokenPanel {
    readonly settings: TokenSettings;
    /** The picked actor's name; null with none picked, or where its UUID names none. */
    readonly actorName: string | null;
    /** The last pick named no actor: said until the next. */
    readonly refused: boolean;
}

export interface TokenLabels {
    readonly intended: string;
    readonly unnamed: string;
    readonly name: string;
    readonly description: string;
    readonly actor: string;
    readonly drop: string;
    readonly uuid: string;
    readonly refused: string;
    readonly unbind: string;
}

export interface TokenActions {
    /** Say who the placeholder is meant for. */
    readonly describe: (name: string | null, description: string) => void;
    /** Fill the token with the actor `uuid` names. */
    readonly pick: (uuid: string) => void;
    /** Turn the token back into its placeholder. */
    readonly unbind: () => void;
}

/** The UUID of the actor a drop carries (Foundry's `{ type, uuid }` drag data); null for anything else. */
export function droppedActor(data: string): string | null {
    try {
        // eslint-disable-next-line no-restricted-syntax -- boundary: drag data is whatever was dragged
        const parsed: unknown = JSON.parse(data);
        if (typeof parsed !== 'object' || parsed === null || !('type' in parsed) || !('uuid' in parsed)) {
            return null;
        }
        return parsed.type === 'Actor' && typeof parsed.uuid === 'string' && parsed.uuid !== '' ? parsed.uuid : null;
    } catch {
        return null;
    }
}

export function renderTokenPanel(root: HTMLElement, panel: TokenPanel, labels: TokenLabels, actions: TokenActions): void {
    const { actor, intent } = panel.settings;
    const children: HTMLElement[] = [];
    if (intent && actor === null) {
        children.push(
            labelledInput(labels.name, 'text', intent.name ?? '', 'token-name', (typed) => {
                const meant = typed.trim();
                actions.describe(meant === '' ? null : meant, intent.description);
                return true;
            }),
            labelledInput(labels.description, 'text', intent.description, 'token-description', (typed) => {
                actions.describe(intent.name, typed.trim());
                return true;
            }),
        );
    } else if (intent) {
        const meant = el('section', 'zc-fields');
        meant.append(el('strong', '', intent.name ?? labels.unnamed), el('p', '', intent.description));
        meant.setAttribute('aria-label', labels.intended);
        children.push(meant);
    }
    const target = el('div', 'zc-drop', actor === null ? labels.drop : `${labels.actor}: ${panel.actorName ?? actor}`);
    target.addEventListener('dragover', (ev) => {
        ev.preventDefault();
    });
    target.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const uuid = droppedActor(ev.dataTransfer?.getData('text/plain') ?? '');
        if (uuid !== null) {
            actions.pick(uuid);
        }
    });
    children.push(
        target,
        labelledInput(labels.uuid, 'text', actor ?? '', 'token-actor', (typed) => {
            const uuid = typed.trim();
            if (uuid !== '') {
                actions.pick(uuid);
            }
            return uuid !== '';
        }),
    );
    if (panel.refused) {
        const said = el('p', 'zc-note', labels.refused);
        said.setAttribute('role', 'alert');
        children.push(said);
    }
    if (actor !== null && intent) {
        children.push(actionRow([button('', labels.unbind, 'token-unbind', actions.unbind)]));
    }
    replacePreservingFocus(root, children);
}
