// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { chartMarks, ORBIT_STROKE } from './chart-marks';
import { composeMap } from './compose';
import { parseMapIntent } from './intent';

describe('chartMarks', () => {
    it('rings a star through its worlds with faint orbits, and writes each place’s name where asked', () => {
        const marks = chartMarks(
            {
                orbits: [{ centre: { x: 7, y: 15 }, radius: 12 }],
                labels: [{ text: 'Dunmarch', at: { x: 20, y: 13 }, size: 40, colour: '#f0e8d0', font: 'Signika', hidden: false, pin: false }],
                fixtures: [],
            },
            { level: 'ground' },
        );
        expect(marks).toEqual([
            { type: 'shape', kind: 'ellipse', x: 7, y: 15, width: 24, height: 24, stroke: ORBIT_STROKE, fill: null, level: 'ground' },
            { type: 'label', x: 20, y: 13, text: 'Dunmarch', fontSize: 40, colour: '#f0e8d0', fontFamily: 'Signika', level: 'ground' },
        ]);
        // Faint: a guide, never a ring competing with the worlds on it.
        expect(ORBIT_STROKE.alpha).toBeLessThan(0.5);
        // A name the party has not learnt is the GM's alone until revealed.
        const secret = chartMarks(
            {
                orbits: [],
                labels: [{ text: 'The Kingsbarrow', at: { x: 5, y: 5 }, size: 40, colour: '#f0e8d0', font: '', hidden: true, pin: false }],
                fixtures: [],
            },
            {},
        );
        expect(secret).toEqual([expect.objectContaining({ type: 'label', text: 'The Kingsbarrow', hidden: true })]);
    });

    it('names a place on a pin read on hover, shown to everyone, instead of writing it over the art where asked', () => {
        const marks = chartMarks(
            {
                orbits: [],
                labels: [{ text: 'Market Square', at: { x: 30, y: 24 }, size: 120, colour: '#f4ecd6', font: '', hidden: false, pin: true }],
                fixtures: [],
            },
            { level: 'ground' },
        );
        expect(marks).toEqual([{ type: 'pin', x: 30, y: 24, text: 'Market Square', global: true, readable: true, size: 3, hidden: false, level: 'ground' }]);
    });

    it('stands a label given a storey on that storey’s level: a GM’s hidden hover note on a room below ground', () => {
        const levels = (storey: number): { level: string } => ({ level: storey === 0 ? 'ground' : `cellar${String(-storey)}` });
        const marks = chartMarks(
            {
                orbits: [],
                labels: [
                    {
                        text: 'THE ARMOURY: racked gauss flayers',
                        at: { x: 4, y: 4 },
                        size: 36,
                        colour: '#000000',
                        font: '',
                        hidden: true,
                        pin: true,
                        storey: -5,
                    },
                    { text: 'Gate', at: { x: 1, y: 1 }, size: 36, colour: '#000000', font: '', hidden: false, pin: true },
                ],
                fixtures: [],
            },
            { level: 'ground' },
            levels,
        );
        expect(marks).toEqual([
            expect.objectContaining({ type: 'pin', text: 'THE ARMOURY: racked gauss flayers', hidden: true, readable: true, level: 'cellar5' }),
            expect.objectContaining({ type: 'pin', text: 'Gate', level: 'ground' }),
        ]);
    });

    it('breaks an orbit round each world standing on it, never across it, and keeps the star at its centre off it', () => {
        const parsed = parseMapIntent({
            schemaVersion: 1,
            seed: 1,
            width: 30,
            height: 30,
            fixtures: [
                { name: 'world', role: 'fitting', tags: ['world'], width: 2, height: 2, at: { x: 17, y: 15 } },
                { name: 'star', role: 'fitting', tags: ['star'], width: 6, height: 6, at: { x: 7, y: 15 } },
            ],
            orbits: [{ centre: { x: 7, y: 15 }, radius: 10 }],
        });
        if (!parsed.ok) {
            throw new Error('the intent does not parse');
        }
        const marks = chartMarks(parsed.intent, {});
        // One arc round the rest of the ring, open where the world stands.
        expect(marks).toHaveLength(1);
        const [arc] = marks;
        if (arc?.type !== 'shape' || arc.kind !== 'line' || !arc.points) {
            throw new Error('no arc');
        }
        const clear = Math.min(...arc.points.map((p) => Math.hypot(p.x - 17, p.y - 15)));
        expect(clear).toBeGreaterThanOrEqual(1 + 0.35 - 0.01);
        // Its ends lie either side of the world: the arc runs nearly all the way round.
        expect(arc.points.length).toBeGreaterThan(200);
    });

    it('draws a map’s labels and orbits over everything it composes, its labels in their defaults where none are given', () => {
        const parsed = parseMapIntent({
            schemaVersion: 1,
            seed: 1,
            width: 30,
            height: 20,
            labels: [{ text: 'The Hill Town', at: { x: 10, y: 5 } }],
            orbits: [{ centre: { x: 15, y: 10 }, radius: 6 }],
        });
        if (!parsed.ok) {
            throw new Error('the intent does not parse');
        }
        const { features } = composeMap(parsed.intent, new Map()).spec;
        expect(features.slice(-2)).toMatchObject([
            { type: 'shape', kind: 'ellipse', width: 12 },
            { type: 'label', text: 'The Hill Town', fontSize: 36, colour: '#2b2118', fontFamily: '' },
        ]);
        expect(parseMapIntent({ schemaVersion: 1, seed: 1, width: 30, height: 20, orbits: [{ centre: { x: 1, y: 1 }, radius: 0 }] }).ok).toBe(false);
    });
});
