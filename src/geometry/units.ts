// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Real-world lengths on a scene's grid. A scene's grid says how far a square
 * is (`distance` in `units`); a stamp pack says how far the square its art was
 * drawn at is (its reference square: the generated art's is 5 ft at 100 px).
 * From the two, art is drawn at its true size on any grid: a 5 ft crate is
 * 5 ft across on a 1 m grid as on a 5 ft one (operator 2026-12-01: "ALL
 * BATTLE MAPS MUST BE 1m PER SQUARE", the art downscaled to fit). Pure and
 * unit-tested.
 */

/** A length as a grid states it: a distance in units. */
export interface GridLength {
    readonly distance: number;
    readonly units: string;
}

/** The square the generated art is drawn at: Foundry's own default, 5 ft. */
export const ART_SQUARE: GridLength = { distance: 5, units: 'ft' };

/** Metres in one of each unit a grid may name, by the words Foundry and game systems write. */
const METRES: Readonly<Record<string, number>> = {
    m: 1,
    meter: 1,
    meters: 1,
    metre: 1,
    metres: 1,
    km: 1000,
    ft: 0.3048,
    feet: 0.3048,
    foot: 0.3048,
    mi: 1609.344,
    mile: 1609.344,
    miles: 1609.344,
    au: 149_597_870_700,
};

/** `span` in metres, or null for a unit no one can measure (a blank, "squares", a game's own). */
export function toMetres(span: GridLength): number | null {
    const per = METRES[span.units.trim().toLowerCase().replace(/\.$/u, '')];
    return per === undefined || !(span.distance > 0) ? null : span.distance * per;
}

/**
 * Scene px across a square drawn at `square` (a pack's reference square) on a
 * grid of `gridSize` px per `grid`: the art's square at its true size. Where
 * either length cannot be measured, the grid's own square, as before units.
 */
export function squarePx(gridSize: number, grid: GridLength, square: GridLength): number {
    const gridMetres = toMetres(grid);
    const squareMetres = toMetres(square);
    return gridMetres === null || squareMetres === null ? gridSize : (gridSize / gridMetres) * squareMetres;
}
