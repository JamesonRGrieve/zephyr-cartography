// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { squareAt, trapCard, type TrapCardText } from './trap-card';

const text: TrapCardText = {
    title: 'Trap: {trap}',
    triggerTitle: 'Trigger: {trap}',
    where: '{token} at square {square}',
    whereOnLevel: '{token} at square {square}, {level}',
};
const format = (template: string, values: Readonly<Record<string, string>>): string =>
    template.replace(/\{(\w+)\}/gu, (whole, key: string) => values[key] ?? whole);

describe('trapCard', () => {
    it('names the trap, who set it off and where, and what it does', () => {
        const card = trapCard(
            {
                kind: 'trap',
                trap: 'Hidden floor plate',
                readAloud: '',
                note: ' Dodge (-10) or fall 3 m. ',
                token: 'Shade',
                level: 'Upper catacomb caves',
                square: { column: 42, row: 18 },
            },
            text,
            format,
        );
        expect(card).toEqual({
            title: 'Trap: Hidden floor plate',
            where: 'Shade at square 42, 18, Upper catacomb caves',
            readAloud: null,
            note: 'Dodge (-10) or fall 3 m.',
        });
    });

    it('calls a trigger a trigger, and keeps what to read aloud apart from what happens', () => {
        const square = { column: 1, row: 2 };
        const card = trapCard(
            { kind: 'trigger', trap: 'The Arrival', readAloud: ' A click. ', note: 'Scarabs.', token: 'Gus', level: null, square },
            text,
            format,
        );
        expect(card).toEqual({ title: 'Trigger: The Arrival', where: 'Gus at square 1, 2', readAloud: 'A click.', note: 'Scarabs.' });
    });

    it('leaves the level out on a scene of one, and the note where the map says nothing', () => {
        const card = trapCard({ kind: 'trap', trap: 'Pit', readAloud: '', note: '  ', token: 'Gus', level: null, square: { column: 1, row: 2 } }, text, format);
        expect(card).toEqual({ title: 'Trap: Pit', where: 'Gus at square 1, 2', readAloud: null, note: null });
    });
});

describe('squareAt', () => {
    it('counts squares from 1 from the map’s corner', () => {
        expect(squareAt({ x: 4120, y: 1700 }, { x: 0, y: 0 }, 100)).toEqual({ column: 42, row: 18 });
        expect(squareAt({ x: 150, y: 150 }, { x: 100, y: 100 }, 66)).toEqual({ column: 1, row: 1 });
        expect(squareAt({ x: 10, y: 10 }, { x: 0, y: 0 }, 0)).toEqual({ column: 11, row: 11 });
    });
});
