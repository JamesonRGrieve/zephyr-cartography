// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { onStandard, SCALE_STANDARD, standardGrid } from './scale-standard';

describe('the universal scale standard', () => {
    it('is 1 m a battlemap square, 5 m a town’s, 1 km a region’s, 100 km a world’s, 0.1 AU a star system’s', () => {
        expect(SCALE_STANDARD).toEqual({
            battlemap: { distance: 1, units: 'm' },
            city: { distance: 5, units: 'm' },
            regional: { distance: 1, units: 'km' },
            planet: { distance: 100, units: 'km' },
            system: { distance: 0.1, units: 'au' },
        });
    });

    it('grids a battlemap at 1 m over its 5 ft art, and a chart at its standard over the art’s own px', () => {
        expect(standardGrid('battlemap', 100)).toEqual({ size: 66, distance: 1, units: 'm' });
        expect(standardGrid('city', 100)).toEqual({ size: 100, distance: 5, units: 'm' });
        expect(standardGrid('system', 120)).toEqual({ size: 120, distance: 0.1, units: 'au' });
    });

    it('never grids finer than Foundry allows', () => {
        expect(standardGrid('battlemap', 60).size).toBe(50);
    });

    it('takes art drawn at another square', () => {
        expect(standardGrid('battlemap', 100, { distance: 2, units: 'm' }).size).toBe(50);
        expect(standardGrid('battlemap', 200, { distance: 1, units: 'm' }).size).toBe(200);
    });

    it('says whether a grid is on its standard, whatever unit says it', () => {
        expect(onStandard('battlemap', { distance: 1, units: 'm' })).toBe(true);
        expect(onStandard('battlemap', { distance: 1000, units: 'km' })).toBe(false);
        expect(onStandard('battlemap', { distance: 1.5, units: 'm' })).toBe(false);
        expect(onStandard('battlemap', { distance: 5, units: 'ft' })).toBe(false);
        expect(onStandard('regional', { distance: 1000, units: 'm' })).toBe(true);
        expect(onStandard('city', { distance: 5, units: 'squares' })).toBe(false);
    });
});
