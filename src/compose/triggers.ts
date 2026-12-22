// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The map intent's triggers as scene spec features: each a thin line zone
 * across a passage, like a tripwire, with nothing drawn there. The first token
 * whose path crosses it stops, the game pauses, and the GMs get a card with
 * what to read aloud and what happens (`foundry/trap-alert.ts`). Pure and
 * unit-tested.
 */
import type { SceneSpecInput } from '../generate/spec';
import type { MapIntent } from './intent';

type FeatureInput = SceneSpecInput['features'][number];

/** Squares across a trigger's line: thin enough to read as a line, and wider than a pixel at any grid size. */
const LINE_WIDTH = 0.2;

const DEGREES_PER_RADIAN = 180 / Math.PI;

/** The intent's triggers as line zones, each on the level `levelOf` gives its storey. */
export function triggerFeatures(intent: Pick<MapIntent, 'triggers'>, levelOf: (storey: number) => { readonly level?: string }): FeatureInput[] {
    return intent.triggers.map(({ name: called, from, to, storey, readAloud, happens }): FeatureInput => {
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        return {
            type: 'zone',
            x: from.x,
            y: from.y,
            shape: { kind: 'line', length: Math.hypot(dx, dy), width: LINE_WIDTH },
            rotation: Math.atan2(dy, dx) * DEGREES_PER_RADIAN,
            name: `Trigger: ${called}`,
            effects: [{ kind: 'trigger', name: called, readAloud, happens, once: true }],
            ...levelOf(storey),
        };
    });
}
