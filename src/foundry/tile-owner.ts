// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The feature that generated a tile, for the Tile HUD's controls (the stamp's variant bar, the interior button): the
 * tile's own flag where that names a feature the scene holds, else the controller's records. A scene imported into
 * another world keeps its tiles' flags while its features can take new ids, so a flag alone may name a feature that is
 * gone. Boundary code: reads a Foundry document's flags.
 */
import type { CartographyController } from '../canvas/controller';
import { MODULE_ID } from '../module-id';
import { isRecord, stringOrNull } from '../tools/guards';

// eslint-disable-next-line no-restricted-syntax -- boundary: a tile document's flags are arbitrary JSON; reads the owning feature id we wrote
function flaggedFeatureId(flags: unknown): string | null {
    const scoped = isRecord(flags) ? flags[MODULE_ID] : null;
    return isRecord(scoped) ? stringOrNull(scoped['featureId']) : null;
}

/** The id of the feature that generated `tile`, or null where none on the scene did. */
// eslint-disable-next-line no-restricted-syntax -- boundary: a tile document's flags are arbitrary JSON, narrowed by flaggedFeatureId
export function tileOwner(active: CartographyController, tile: { readonly id: string | null; readonly flags: unknown }): string | null {
    const flagged = flaggedFeatureId(tile.flags);
    if (flagged !== null && active.getFeature(flagged) !== null) {
        return flagged;
    }
    return tile.id === null ? null : active.featureForTile(tile.id);
}
