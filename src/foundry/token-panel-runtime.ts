// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The token window: opened from the button the module adds to the Token HUD
 * of a token it placed, or with the token tool in Foundry's Tokens controls.
 * It shows who the map means to stand there and takes the actor to fill it
 * with. The token itself is the controller's.
 */
import type { CartographyController } from '../canvas/controller';
import { I18N } from '../i18n';
import { renderTokenPanel, type TokenLabels } from '../ui/token-panel-view';
import { localize } from './localize';
import { isActor } from './tokens';
import { createViewWindow } from './view-window';

const PANEL_WIDTH = 380;

function labels(): TokenLabels {
    const said = I18N.tokens;
    return {
        intended: localize(said.intended),
        unnamed: localize(said.unnamed),
        name: localize(said.name),
        description: localize(said.description),
        actor: localize(said.actor),
        drop: localize(said.drop),
        uuid: localize(said.uuid),
        refused: localize(said.refused),
        unbind: localize(said.unbind),
    };
}

/**
 * Fill the token feature `id` with the actor `uuid` names, or (null) turn it
 * back into its placeholder; false when the UUID names no actor, or the
 * feature takes no such change.
 */
export async function fillToken(controller: CartographyController, id: string, uuid: string | null): Promise<boolean> {
    if (uuid !== null && !isActor(await foundry.utils.fromUuid(uuid))) {
        return false;
    }
    return controller.setTokenActor(id, uuid);
}

export interface TokenPanelRuntime {
    /** Open the panel for a token feature. */
    readonly edit: (tokenFeatureId: string) => void;
}

export function registerTokenPanel(controller: () => CartographyController | null): TokenPanelRuntime {
    let featureId: string | null = null;
    let refused = false;

    const panel = createViewWindow({
        id: 'token',
        title: () => localize(I18N.tokens.title),
        width: PANEL_WIDTH,
        render: (root) => {
            const active = controller();
            const id = featureId;
            const settings = id !== null && active ? active.tokenSettings(id) : null;
            if (!active || id === null || !settings) {
                root.replaceChildren();
                return;
            }
            const found = settings.actor === null ? null : foundry.utils.fromUuidSync(settings.actor);
            const actorName = found !== null && 'name' in found && typeof found.name === 'string' ? found.name : null;
            renderTokenPanel(root, { settings, actorName, refused }, labels(), {
                describe: (meant, description) => {
                    panel.apply(async () => active.describeToken(id, meant, description));
                },
                pick: (uuid) => {
                    panel.apply(async () => {
                        refused = uuid !== settings.actor && !(await fillToken(active, id, uuid));
                    });
                },
                unbind: () => {
                    refused = false;
                    panel.apply(async () => fillToken(active, id, null));
                },
            });
        },
    });

    const edit = (id: string): void => {
        featureId = id;
        refused = false;
        panel.open();
        panel.refresh();
    };

    Hooks.on('renderTokenHUD', (hud, element) => {
        const token = hud.document;
        const id = game.user?.isGM === true && typeof token?.id === 'string' ? controller()?.featureForToken(token.id) ?? null : null;
        const column = element.querySelector('.col.right');
        if (id === null || !column) {
            return;
        }
        const hudButton = document.createElement('button');
        hudButton.type = 'button';
        hudButton.className = 'control-icon';
        hudButton.dataset['tooltip'] = localize(I18N.tokens.title);
        hudButton.setAttribute('aria-label', localize(I18N.tokens.title));
        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-user-pen';
        icon.inert = true;
        hudButton.append(icon);
        hudButton.addEventListener('click', () => {
            edit(id);
        });
        column.append(hudButton);
    });

    return { edit };
}
