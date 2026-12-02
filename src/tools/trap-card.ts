// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What a trap tells the GM when a token sets it off (operator 2026-12-01: "A
 * GM only card should pop up in chat", in place of pausing the game, which
 * left the table wondering why it had stopped). The card names the trap, who
 * set it off, where (its level and square), and the trap's note: what it does
 * and the test to call for. Pure and unit-tested; the boundary whispers it
 * (`foundry/trap-alert.ts`).
 */

/** What is known when a trap is set off. */
export interface TrapEvent {
    /** The trap's name, as its piece is named. */
    readonly trap: string;
    /** What it does and the test to call for; blank where the map says nothing. */
    readonly note: string;
    /** The token that set it off. */
    readonly token: string;
    /** The level it was set off on, by name; null on a scene of one level. */
    readonly level: string | null;
    /** The square, counted from the map's top-left corner from 1, column then row. */
    readonly square: { readonly column: number; readonly row: number };
}

/** The card's words, each localised by the boundary from these keys and values. */
export interface TrapCard {
    readonly title: string;
    /** Who set it off and where, as one line. */
    readonly where: string;
    /** The trap's note, if it has one. */
    readonly note: string | null;
}

/** Fills `{name}` placeholders in a localised template. */
export type Format = (template: string, values: Readonly<Record<string, string>>) => string;

/** The localised templates a card is written from. */
export interface TrapCardText {
    readonly title: string;
    readonly where: string;
    readonly whereOnLevel: string;
}

/** The card for `fired`, in `text`'s language. */
export function trapCard(fired: TrapEvent, text: TrapCardText, format: Format): TrapCard {
    const square = `${String(fired.square.column)}, ${String(fired.square.row)}`;
    const where =
        fired.level === null
            ? format(text.where, { token: fired.token, square })
            : format(text.whereOnLevel, { token: fired.token, square, level: fired.level });
    const note = fired.note.trim();
    return { title: format(text.title, { trap: fired.trap }), where, note: note === '' ? null : note };
}

/** The square a scene point stands in, counted from 1 from the map's corner, on a grid of `size` px. */
export function squareAt(
    point: { readonly x: number; readonly y: number },
    corner: { readonly x: number; readonly y: number },
    size: number,
): TrapEvent['square'] {
    const step = size > 0 ? size : 1;
    return { column: Math.floor((point.x - corner.x) / step) + 1, row: Math.floor((point.y - corner.y) / step) + 1 };
}
