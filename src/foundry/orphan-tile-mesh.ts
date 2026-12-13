// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A tile destroyed while it draws leaves no picture behind. Foundry 14.368's
 * `Tile#_draw` awaits its texture, then adds its mesh to the canvas's primary
 * group without asking whether the tile was destroyed meanwhile; `draw` then
 * returns before the tile is ever refreshed. So when the canvas is torn down
 * while a draw's tiles are still loading (a level viewed, a scene redrawn), each
 * of them leaves a mesh on the new canvas at the scene's corner, at its
 * texture's own size, for good (2026-12-13: a manor's dead trees, well and a
 * door leaf over its cellar's void). This takes such a mesh away again, and
 * only one the destroyed tile made itself: the live tile of the same id shares
 * its mesh by name, and that is never touched. It extends whatever tile class is
 * configured, so another module's own override still applies.
 */

/** Install the tile class over the configured one; call once, at setup, after other modules' init. */
export function registerOrphanTileMeshes(): void {
    const Base = CONFIG.Tile.objectClass;
    class OrphanSafeTile extends Base {
        protected override async _draw(options: Parameters<InstanceType<typeof Base>['_draw']>[0]): Promise<void> {
            await super._draw(options);
            if (!this.destroyed) {
                return;
            }
            const primary = canvas?.primary;
            const mesh = primary?.tiles.get(this.objectId);
            if (primary && mesh?.object === this) {
                primary.removeTile(this);
            }
        }
    }
    CONFIG.Tile.objectClass = OrphanSafeTile;
}
