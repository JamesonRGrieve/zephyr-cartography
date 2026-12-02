// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { ART_SQUARE, squarePx, toMetres } from './units';

describe('toMetres', () => {
    it('measures every unit a grid may name, in any case, a trailing full stop ignored', () => {
        expect(toMetres({ distance: 5, units: 'ft' })).toBeCloseTo(1.524);
        expect(toMetres({ distance: 1.5, units: 'm' })).toBe(1.5);
        expect(toMetres({ distance: 2, units: 'Metres' })).toBe(2);
        expect(toMetres({ distance: 1, units: 'km' })).toBe(1000);
        expect(toMetres({ distance: 1, units: 'mi.' })).toBeCloseTo(1609.344);
        expect(toMetres({ distance: 0.1, units: 'au' })).toBeCloseTo(14_959_787_070);
    });

    it('is nothing for a unit no one can measure, or no distance', () => {
        expect(toMetres({ distance: 1, units: 'squares' })).toBeNull();
        expect(toMetres({ distance: 1, units: '' })).toBeNull();
        expect(toMetres({ distance: 0, units: 'm' })).toBeNull();
    });
});

describe('squarePx', () => {
    it('draws 5 ft art at its true size on any grid', () => {
        // 100 px a 5 ft square on a 5 ft grid; 66 px a metre, so a 5 ft square is 100.6 px.
        expect(squarePx(100, ART_SQUARE, ART_SQUARE)).toBeCloseTo(100);
        expect(squarePx(66, { distance: 1, units: 'm' }, ART_SQUARE)).toBeCloseTo(100.58, 1);
        // A 1.5 m grid at 100 px: the art's 1.524 m square is 101.6 px.
        expect(squarePx(100, { distance: 1.5, units: 'm' }, ART_SQUARE)).toBeCloseTo(101.6, 1);
    });

    it('keeps the grid’s own square where either length cannot be measured', () => {
        expect(squarePx(70, { distance: 1, units: 'squares' }, ART_SQUARE)).toBe(70);
        expect(squarePx(70, { distance: 1, units: 'm' }, { distance: 1, units: 'hexes' })).toBe(70);
    });
});
