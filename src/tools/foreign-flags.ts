// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Flags another module or the game system keeps on a piece's documents (a
 * door's lock and the tests that open it, a terminal's menu), authored on the
 * piece and written onto every document it generates. The engine never reads
 * them; it only carries them. Its own scope is never among them, so nothing
 * authored can overwrite what the engine notes for itself. Pure.
 */
import { MODULE_ID } from '../module-id';
import { isRecord } from './guards';

/** A JSON value, as a document's flags hold. */
// Mutable as zod's own JSON type is, so authored flags pass straight into a scene spec. Its arrays and objects are
// interfaces, expanded only as needed: an alias recursing in place ran Playwright's argument types too deep.
type FlagValue = string | number | boolean | null | FlagArray | FlagObject;
/** A JSON array of flag values. */
type FlagArray = FlagValue[];
/** A JSON object of flag values. */
interface FlagObject {
    [key: string]: FlagValue;
}

/** Flags by scope (a module or system id), each scope's own keys and values. */
export type ForeignFlags = Readonly<Record<string, Readonly<Record<string, FlagValue>>>>;

/** No flags. */
export const NO_FLAGS: ForeignFlags = {};

// eslint-disable-next-line no-restricted-syntax -- boundary: validates a persisted or authored JSON value of any shape
function flagValue(v: unknown): FlagValue | undefined {
    if (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
        return v;
    }
    if (Array.isArray(v)) {
        const items = v.map(flagValue);
        return items.every((item): item is FlagValue => item !== undefined) ? items : undefined;
    }
    if (isRecord(v)) {
        const entries = Object.entries(v).map(([key, value]) => [key, flagValue(value)] as const);
        return entries.every((entry): entry is readonly [string, FlagValue] => entry[1] !== undefined) ? Object.fromEntries(entries) : undefined;
    }
    return undefined;
}

/**
 * Flags from persisted or authored data: each scope an object of JSON values.
 * A scope that is not one, holds a value JSON cannot, or is the engine's own
 * is dropped; anything else is none.
 */
// eslint-disable-next-line no-restricted-syntax -- boundary: parses an untyped flags object, keeping only well-formed scopes
export function parseForeignFlags(v: unknown): ForeignFlags {
    if (!isRecord(v) || Array.isArray(v)) {
        return NO_FLAGS;
    }
    const scopes = Object.entries(v).flatMap(([scope, values]) => {
        const parsed = scope === MODULE_ID ? undefined : flagValue(values);
        return parsed !== undefined && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? [[scope, parsed] as const] : [];
    });
    return Object.fromEntries(scopes);
}

/** Whether there are any flags to write. */
export const hasFlags = (flags: ForeignFlags | undefined): flags is ForeignFlags => flags !== undefined && Object.keys(flags).length > 0;
