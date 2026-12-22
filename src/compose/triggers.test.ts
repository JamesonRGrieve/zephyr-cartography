// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { parseSceneSpec } from '../generate/spec';
import { composeMap } from './compose';
import { parseMapIntent } from './intent';
import { triggerFeatures } from './triggers';

const arrival = {
    name: 'The Arrival',
    from: { x: 4, y: 6 },
    to: { x: 4, y: 9 },
    storey: -1,
    readAloud: 'Something skitters.',
    happens: 'Scarabs in 1d5 rounds.',
};
const base = { schemaVersion: 1, seed: 1, width: 20, height: 20 };

describe('triggerFeatures', () => {
    it('lays a thin line from one point to the other on its storey’s level, with nothing drawn', () => {
        const [line, ...rest] = triggerFeatures({ triggers: [arrival] }, (storey) => ({ level: `storey-${String(storey)}` }));
        expect(rest).toEqual([]);
        expect(line).toEqual({
            type: 'zone',
            x: 4,
            y: 6,
            shape: { kind: 'line', length: 3, width: 0.2 },
            rotation: 90,
            name: 'Trigger: The Arrival',
            effects: [{ kind: 'trigger', name: 'The Arrival', readAloud: 'Something skitters.', happens: 'Scarabs in 1d5 rounds.', once: true }],
            level: 'storey--1',
        });
    });

    it('is composed into the map’s spec, as a valid scene spec takes it, with no stamp', () => {
        const parsed = parseMapIntent({ ...base, ground: null, triggers: [{ name: 'The Arrival', from: { x: 4, y: 6 }, to: { x: 7, y: 6 } }] });
        if (!parsed.ok) {
            throw new Error(JSON.stringify(parsed.issues));
        }
        const { spec } = composeMap(parsed.intent, new Map());
        expect(spec.features).toEqual([expect.objectContaining({ type: 'zone', name: 'Trigger: The Arrival', rotation: 0 })]);
        expect(parseSceneSpec(spec).ok).toBe(true);
    });

    it('refuses one with no length, off the map, or on a storey the map lacks', () => {
        const paths = (trigger: object): string[] => {
            const parsed = parseMapIntent({ ...base, triggers: [{ name: 'T', from: { x: 1, y: 1 }, to: { x: 3, y: 1 }, ...trigger }] });
            return parsed.ok ? [] : parsed.issues.map((issue) => issue.path);
        };
        expect(paths({})).toEqual([]);
        expect(paths({ to: { x: 1, y: 1 } })).toEqual(['triggers.0.to']);
        expect(paths({ to: { x: 21, y: 1 } })).toEqual(['triggers.0.to']);
        expect(paths({ from: { x: -1, y: 1 } })).toEqual(['triggers.0.from']);
        expect(paths({ storey: -1 })).toEqual(['triggers.0.storey']);
        expect(paths({ name: '' })).toEqual(['triggers.0.name']);
    });
});
