// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * One universal scale per kind of map (operator 2026-12-01: "ALL BATTLE MAPS
 * MUST BE 1m PER SQUARE. WE MUST HAVE A STANDARD PER MAP SIZE AND IT MUST BE
 * UNIVERSAL"; the other classes chosen the same day): a battlemap square is
 * 1 m, a town's 5 m, a region's 1 km, a world's 100 km, a star system's
 * 0.1 AU. A battlemap's art keeps its own true size, so its grid is laid over
 * the art at the standard (5 ft art at 100 px is 66 px per 1 m square); a
 * chart's art is drawn to the piece it stands for, so its squares are the
 * standard's at the art's own px. Pure and unit-tested.
 */
import { ART_SQUARE, type GridLength, squarePx, toMetres } from '../geometry/units';
import type { MapScale } from './intent';

/** How far one square is on each kind of map. */
export const SCALE_STANDARD: Readonly<Record<MapScale, GridLength>> = {
    battlemap: { distance: 1, units: 'm' },
    city: { distance: 5, units: 'm' },
    regional: { distance: 1, units: 'km' },
    planet: { distance: 100, units: 'km' },
    system: { distance: 0.1, units: 'au' },
};

/** A scene grid: px per square, and how far a square is. */
export interface StandardGrid extends GridLength {
    readonly size: number;
}

/** Foundry's least grid size, px. */
const MIN_GRID_SIZE = 50;

/**
 * The grid a map of `scale` is laid with, its art drawn at `artSize` px per
 * `artSquare`: a battlemap's square is the standard's true length at the art's
 * resolution, a chart's the art's own px.
 */
export function standardGrid(scale: MapScale, artSize: number, artSquare: GridLength = ART_SQUARE): StandardGrid {
    const standard = SCALE_STANDARD[scale];
    if (scale !== 'battlemap') {
        return { size: artSize, ...standard };
    }
    // The art's px per its square, scaled to the standard's: 100 px per 5 ft is 66 px per metre.
    const size = Math.max(MIN_GRID_SIZE, Math.round(squarePx(artSize, artSquare, standard)));
    return { size, ...standard };
}

/** Whether `grid` is at `scale`'s standard: the same length a square, in any unit that says it. */
export function onStandard(scale: MapScale, grid: GridLength): boolean {
    const metres = toMetres(grid);
    const standard = toMetres(SCALE_STANDARD[scale]);
    return metres !== null && standard !== null && Math.abs(metres - standard) <= standard * 1e-6;
}
