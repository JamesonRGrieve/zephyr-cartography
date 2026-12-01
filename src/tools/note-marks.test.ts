// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { changesHidden, noteMarked, noteShown } from './note-marks';

describe('a Note’s marks', () => {
    it('read true only where the module set them so', () => {
        const flags = { 'zephyr-cartography': { readable: true, hidden: false } };
        expect(noteMarked(flags, 'readable')).toBe(true);
        expect(noteMarked(flags, 'hidden')).toBe(false);
        expect(noteMarked({ 'zephyr-cartography': { hidden: 'yes' } }, 'hidden')).toBe(false);
        expect(noteMarked({ other: { hidden: true } }, 'hidden')).toBe(false);
        expect(noteMarked({ 'zephyr-cartography': 3 }, 'readable')).toBe(false);
        expect(noteMarked(null, 'readable')).toBe(false);
    });

    it('tell a change to the hidden mark from any other change', () => {
        expect(changesHidden({ 'zephyr-cartography': { hidden: false } })).toBe(true);
        expect(changesHidden({ 'zephyr-cartography': { '-=hidden': null } })).toBe(true);
        expect(changesHidden({ 'zephyr-cartography': { readable: true } })).toBe(false);
        expect(changesHidden({ other: { hidden: true } })).toBe(false);
        expect(changesHidden(undefined)).toBe(false);
    });
});

describe('noteShown', () => {
    it('shows a Note not hidden as Foundry decides', () => {
        expect(noteShown(false, false, false, true)).toBe(true);
        expect(noteShown(false, true, false, false)).toBe(false);
    });

    it('never shows a hidden Note to a player, in GM notes mode or not', () => {
        expect(noteShown(true, false, false, true)).toBe(false);
        expect(noteShown(true, false, true, true)).toBe(false);
    });

    it('shows the GM a hidden Note only in GM notes mode, so it never covers a token outside it', () => {
        expect(noteShown(true, true, false, true)).toBe(false);
        expect(noteShown(true, true, true, true)).toBe(true);
        expect(noteShown(true, true, true, false)).toBe(false);
    });
});
