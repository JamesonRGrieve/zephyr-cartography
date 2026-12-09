// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { ART_SQUARE, chartSquare, squarePx, toMetres } from './units';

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

describe('chartSquare', () => {
    it('gives chart art its own map’s square, and battlemap art none', () => {
        expect(chartSquare('city')).toEqual({ distance: 5, units: 'm' });
        expect(chartSquare('regional')).toEqual({ distance: 1, units: 'km' });
        expect(chartSquare('planet')).toEqual({ distance: 100, units: 'km' });
        expect(chartSquare('system')).toEqual({ distance: 0.1, units: 'au' });
        expect(chartSquare('interior')).toBeUndefined();
        expect(chartSquare('exterior')).toBeUndefined();
    });

    it('draws a town house at the brief’s size on a town and at its true size on a battlemap', () => {
        const town = chartSquare('city') ?? ART_SQUARE;
        // 100 px a 5 m town square: the house art's own px.
        expect(squarePx(100, { distance: 5, units: 'm' }, town)).toBe(100);
        // On a 1 m battlemap square the same 5 m square spans five.
        expect(squarePx(100, { distance: 1, units: 'm' }, town)).toBe(500);
        // A region's town art fills its 1 km square, never shrinking to nothing.
        expect(squarePx(100, { distance: 1, units: 'km' }, chartSquare('regional') ?? ART_SQUARE)).toBe(100);
    });
});
