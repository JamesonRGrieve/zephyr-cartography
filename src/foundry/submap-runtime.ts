// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Foundry wiring for submaps: an "Interior" button on the Tile HUD of every
 * enterable stamp opens the interior panel. From there the GM creates a new
 * interior scene, links an existing one (imported scenes included), opens the
 * linked interior, or unlinks it. Every change is the controller's.
 */
import type { CartographyController, StampCatalog } from '../canvas/controller';
import { I18N } from '../i18n';
import { MODULE_ID } from '../module-id';
import { isRecord, stringOrNull } from '../tools/guards';
import { DEFAULT_TRAVEL } from '../tools/submap';
import { renderSubmapPanel, type SubmapLabels } from '../ui/submap-view';
import { format, localize } from './localize';
import { createViewWindow } from './view-window';

const PANEL_WIDTH = 420;

function labels(): SubmapLabels {
    const s = I18N.submap;
    return {
        linkedTo: (scene) => format(s.linkedTo, { scene }),
        notLinked: localize(s.notLinked),
        createInterior: localize(s.createInterior),
        linkExisting: localize(s.linkExisting),
        scene: localize(s.scene),
        link: localize(s.link),
        open: localize(s.open),
        unlink: localize(s.unlink),
        noScenes: localize(s.noScenes),
        travel: {
            heading: localize(s.travel),
            placement: localize(s.placement),
            placements: { relative: localize(s.placements.relative), center: localize(s.placements.center), random: localize(s.placements.random) },
            // Foundry's own Teleport Token field labels.
            snap: localize('BEHAVIOR.TYPES.teleportToken.FIELDS.snap.label'),
            revealed: localize('BEHAVIOR.TYPES.teleportToken.FIELDS.revealed.label'),
            transition: localize(s.transition),
            noTransition: localize(s.noTransition),
            duration: localize(s.duration),
            prompt: localize(s.prompt),
        },
        floors: {
            heading: localize(s.floors.heading),
            count: localize(s.floors.count),
            add: localize(s.floors.add),
            remove: localize(s.floors.remove),
            none: localize(s.floors.none),
            list: (floors) => format(s.floors.list, { floors }),
        },
    };
}

/** Foundry's scene transitions (`CONFIG.Canvas.sceneTransitions`, 14.359), by key and their own localised name. */
function sceneTransitions(): [string, string][] {
    // eslint-disable-next-line no-restricted-syntax -- boundary: fvtt-types does not declare CONFIG.Canvas.sceneTransitions; it is read and narrowed here
    const transitions: unknown = Reflect.get(CONFIG.Canvas, 'sceneTransitions');
    if (!isRecord(transitions)) {
        return [];
    }
    return Object.entries(transitions).map(([key, transition]) => {
        const label = isRecord(transition) ? stringOrNull(transition['label']) : null;
        return [key, localize(label ?? `SCENE.Transition.Types.${key}`)];
    });
}

// eslint-disable-next-line no-restricted-syntax -- boundary: a tile's flags are arbitrary JSON; reads the owning feature id we wrote
function flaggedFeatureId(flags: unknown): string | null {
    const scoped = isRecord(flags) ? flags[MODULE_ID] : null;
    return isRecord(scoped) ? stringOrNull(scoped['featureId']) : null;
}

export function registerSubmapRuntime(controller: () => CartographyController | null, catalog: StampCatalog): void {
    let stampId: string | null = null;

    const stampName = (active: CartographyController, id: string): string => {
        const feature = active.getFeature(id);
        return feature?.type === 'stamp' ? catalog.get(feature.stamp)?.name ?? '' : '';
    };

    const panel = createViewWindow({
        id: 'submap',
        title: () => localize(I18N.submap.title),
        width: PANEL_WIDTH,
        render: (root) => {
            const active = controller();
            const id = stampId;
            if (!active || id === null) {
                root.replaceChildren();
                return;
            }
            const link = active.submapOf(id);
            const current = canvas?.scene?.id;
            const scenes = (game.scenes?.contents ?? []).filter((s) => s.id !== current).map((s) => ({ id: s.id, name: s.name }));
            const run = (action: () => Promise<unknown>): void => {
                panel.apply(action);
            };
            const panelState = {
                stampName: stampName(active, id),
                linkedScene: link?.sceneName ?? null,
                scenes,
                travel: link?.travel ?? DEFAULT_TRAVEL,
                transitions: sceneTransitions(),
                floors: active.buildingFloors(id).map((levelId) => active.levels.find((level) => level.id === levelId)?.name ?? levelId),
            };
            renderSubmapPanel(root, panelState, labels(), {
                addFloors: (count) => {
                    const building = stampName(active, id);
                    const start = active.buildingFloors(id).length;
                    const names = Array.from({ length: count }, (_, i) => format(I18N.submap.floors.name, { stamp: building, n: String(start + i + 1) }));
                    run(async () => active.addBuildingFloors(id, names));
                },
                removeFloors: () => {
                    run(async () => active.removeBuildingFloors(id));
                },
                setTravel: (travel) => {
                    run(async () => active.setSubmapTravel(id, travel));
                },
                createInterior: () => {
                    run(async () => active.createInterior(id, format(I18N.submap.defaultName, { stamp: stampName(active, id) })));
                },
                link: (sceneId) => {
                    run(async () => active.linkSubmap(id, sceneId));
                },
                open: () => {
                    const interior = link ? game.scenes?.get(link.scene) : undefined;
                    void interior?.view();
                },
                unlink: () => {
                    run(async () => active.unlinkSubmap(id));
                },
            });
        },
    });

    Hooks.on('renderTileHUD', (hud, html) => {
        const active = controller();
        const tile = hud.document;
        // The tile's flag where it names a feature the scene holds; an imported scene's features have new ids, its flags not.
        const flagged = tile ? flaggedFeatureId(tile.flags) : null;
        const featureId = flagged !== null && active?.getFeature(flagged) ? flagged : tile && tile.id !== null ? active?.featureForTile(tile.id) : null;
        const feature = featureId != null && active ? active.getFeature(featureId) : null;
        const column = html.querySelector('.col.left');
        if (!column || feature?.type !== 'stamp' || !feature.behaviour.enterable) {
            return;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'control-icon';
        button.setAttribute('aria-label', localize(I18N.submap.hud));
        button.title = localize(I18N.submap.hud);
        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-door-open';
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon);
        button.addEventListener('click', (clickEvent) => {
            clickEvent.preventDefault();
            stampId = feature.id;
            panel.open();
            panel.refresh();
        });
        column.append(button);
    });
}
