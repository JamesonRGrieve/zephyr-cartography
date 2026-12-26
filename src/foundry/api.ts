// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The module's public API, at `game.modules.get('zephyr-cartography').api`:
 * for macros, other modules and the e2e suite. It exposes the same
 * declarative surface the tools use (the controller, scene specs and the
 * floor-plan generator), so anything a GM can draw can be scripted.
 */
import type { CartographyController } from '../canvas/controller';
import type { RealizeReport } from '../canvas/realize';
import { parseMapIntent } from '../compose/intent';
import { DEFAULT_FLOOR_PLAN, generateFloorPlan, type FloorPlanOptions } from '../generate/floor-plan';
import { parseSceneSpec, type SceneSpec, type SpecIssue } from '../generate/spec';
import type { Uvtt } from '../generate/uvtt';
import { MODULE_ID } from '../module-id';
import type { CatalogStamp } from '../stamps/catalog';
import { parseSun } from '../tools/sun';
import { buildOnScene, type ComposeOutcome, composeOnScene } from './build-spec';
import { terrainImagesLoading } from './pixi-surface';
import { gmNotesModeOn, setGmNotesMode } from './readable-note';
import { migrateFeatureFlags } from './scene-store';
import { SUN_FLAG } from './shadow-layer';
import { spawnInto, type SpawnResult } from './spawner';
import { fillToken } from './token-panel-runtime';
import { exportViewedLevel, type UvttExportOptions } from './uvtt-export';

/** Revision of the API shape; additive changes keep it. */
const API_VERSION = 1;

type BuildOutcome = { readonly ok: true; readonly report: RealizeReport } | { readonly ok: false; readonly issues: readonly SpecIssue[] };

interface CartographyApi {
    readonly version: number;
    /** The controller of the viewed scene, or null before its canvas is ready. */
    readonly controller: () => CartographyController | null;
    /** Validate a scene spec and build it on the viewed scene, from its top-left corner. */
    // eslint-disable-next-line no-restricted-syntax -- boundary: a macro or module passes any value; it is validated as a scene spec
    readonly buildSpec: (spec: unknown) => Promise<BuildOutcome>;
    /** A floor-plan scene spec; options not given take the generator's defaults. */
    readonly generateFloorPlan: (options?: Partial<FloorPlanOptions>) => SceneSpec;
    /**
     * Validate a map intent, compose it from the loaded packs' stamps, and
     * build it on the viewed scene as one undo step; what the composer could
     * not do comes back as problems.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: a macro or module passes any value; it is validated as a map intent
    readonly compose: (intent: unknown) => Promise<ComposeOutcome>;
    /**
     * Spawn an area's tokens into its region (painted ground, a room or a
     * zone, by feature id). Foundry's own errors (no room left inside, no
     * permission) are thrown as they are.
     */
    readonly spawn: (featureId: string) => Promise<SpawnResult>;
    /**
     * Fill a placeholder token (by feature id) with the actor `uuid` names, or
     * (null) turn it back into its placeholder, as one undo step. False, and
     * nothing changed, when the UUID names no actor, or the feature is no
     * token, is already so, or was never described.
     */
    readonly setTokenActor: (featureId: string, uuid: string | null) => Promise<boolean>;
    /** How many terrain images are still loading; the drawn map is complete once none are. */
    readonly terrainImagesLoading: () => number;
    /**
     * The viewed level as Universal VTT (`.dd2vtt`): its walls, doors and
     * lights, and `image` (base64, at `imageGridSize` px per square) or else
     * the level's own background art. Null with no scene viewed, or no image
     * to give it.
     */
    readonly exportUvtt: (options?: UvttExportOptions) => Promise<Uvtt | null>;
    /**
     * Move every world scene that still keeps its features in its flag (one
     * saved before features had files of their own, or imported since) into
     * its own file, as the active GM does at startup. Only the active GM, who
     * may write files, moves any; returns how many scenes moved.
     */
    readonly migrateFeatures: () => Promise<number>;
    /**
     * Stand a scene's sun (the viewed scene's, else `sceneId`'s), which its
     * drop shadows fall away from: `{ azimuth, elevation }` in degrees, the
     * azimuth a compass bearing, the elevation above the horizon (below it,
     * no shadows); null for the default. A game system's calendar drives it.
     * False, and nothing written, for anything that is no sun or a scene
     * the user may not change.
     */
    // eslint-disable-next-line no-restricted-syntax -- boundary: a macro, module or system passes any value; it is validated as a sun
    readonly setSun: (sun: unknown, sceneId?: string) => Promise<boolean>;
    /**
     * GM notes mode for this client: on, the GM's hidden Notes (room reminders) are drawn and the Notes layer takes
     * the cursor; off, they are gone so they never cover a token. A game system's toolbar tool turns it on when picked
     * and off when left. Players never see hidden Notes either way.
     */
    readonly setGmNotesMode: (on: boolean) => void;
    /** Whether GM notes mode is on for this client. */
    readonly gmNotesMode: () => boolean;
}

declare global {
    interface ModuleConfig {
        'zephyr-cartography': { api: CartographyApi };
    }
    /** This module's own code only runs while it is active, so `game.modules.get` always finds it. */
    interface RequiredModules {
        'zephyr-cartography': true;
    }
}

/**
 * `stamps` lists every stamp the loaded packs offer, for composing, and
 * `packsSettled` resolves once they have loaded and the draw layer has been
 * rebuilt for them: building waits for it, and builds with the controller it
 * leaves (one torn down mid-build would leave its features undrawn).
 */
export function registerApi(controller: () => CartographyController | null, stamps: () => readonly CatalogStamp[], packsSettled: () => Promise<void>): void {
    const api: CartographyApi = {
        version: API_VERSION,
        controller,
        buildSpec: async (spec) => {
            const parsed = parseSceneSpec(spec);
            if (!parsed.ok) {
                return { ok: false, issues: parsed.issues };
            }
            await packsSettled();
            const active = controller();
            if (!active) {
                return { ok: false, issues: [{ path: '', message: 'no scene is being viewed' }] };
            }
            return { ok: true, report: await buildOnScene(active, parsed.spec) };
        },
        generateFloorPlan: (options = {}) => generateFloorPlan({ ...DEFAULT_FLOOR_PLAN, ...options }),
        compose: async (intent) => {
            const parsed = parseMapIntent(intent);
            if (!parsed.ok) {
                return { ok: false, issues: parsed.issues };
            }
            await packsSettled();
            const active = controller();
            if (!active) {
                return { ok: false, issues: [{ path: '', message: 'no scene is being viewed' }] };
            }
            return composeOnScene(active, parsed.intent, stamps());
        },
        spawn: async (featureId) => {
            const active = controller();
            const settings = active?.areaSettings(featureId) ?? null;
            const regionId = active?.areaRegionId(featureId) ?? null;
            return settings === null || regionId === null ? { spawned: 0, missing: [] } : spawnInto(regionId, settings.spawn);
        },
        setTokenActor: async (featureId, uuid) => {
            const active = controller();
            return active !== null && fillToken(active, featureId, uuid);
        },
        terrainImagesLoading,
        exportUvtt: async (options = {}) => exportViewedLevel(options),
        migrateFeatures: migrateFeatureFlags,
        setGmNotesMode: (on) => {
            setGmNotesMode(on);
        },
        gmNotesMode: gmNotesModeOn,
        setSun: async (sun, sceneId) => {
            const scene = sceneId === undefined ? canvas?.scene : game.scenes?.get(sceneId);
            const user = game.user;
            if (!user || scene?.canUserModify(user, 'update') !== true) {
                return false;
            }
            if (sun === null) {
                await scene.unsetFlag(MODULE_ID, SUN_FLAG);
                return true;
            }
            const parsed = parseSun(sun);
            if (parsed === null) {
                return false;
            }
            await scene.setFlag(MODULE_ID, SUN_FLAG, parsed);
            return true;
        },
    };
    Hooks.once('init', () => {
        const cartography = game.modules?.get(MODULE_ID);
        if (cartography !== undefined) {
            cartography.api = api;
        }
    });
}
