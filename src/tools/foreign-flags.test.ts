// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { MODULE_ID } from '../module-id';
import { hasFlags, NO_FLAGS, parseForeignFlags } from './foreign-flags';

describe('parseForeignFlags', () => {
    it('keeps each scope of JSON values, nested arrays and objects included', () => {
        const flags = { 'wh40k-rpg': { door: { lock: 'sealed', methods: [{ skill: 'security', modifier: -10 }, null] }, tag: 'armoury' } };
        expect(parseForeignFlags(flags)).toEqual(flags);
    });

    it('drops the engine’s own scope, a scope that is not an object, and one holding what JSON cannot', () => {
        expect(
            parseForeignFlags({
                [MODULE_ID]: { featureId: 'x' },
                listed: [1, 2],
                plain: 'text',
                broken: { n: Number.NaN },
                kept: { a: 1 },
            }),
        ).toEqual({ kept: { a: 1 } });
    });

    it('reads anything else as none', () => {
        expect(parseForeignFlags(undefined)).toEqual(NO_FLAGS);
        expect(parseForeignFlags([{ a: 1 }])).toEqual(NO_FLAGS);
        expect(hasFlags(NO_FLAGS)).toBe(false);
        expect(hasFlags(undefined)).toBe(false);
        expect(hasFlags({ s: { a: 1 } })).toBe(true);
    });
});
