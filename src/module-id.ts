// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The Foundry module id — the single source for everything keyed by it: the
 * scene-flag scope, the settings namespace, and the served `modules/<id>/` root.
 */
export const MODULE_ID = 'zephyr-cartography';

/**
 * The module's own region behaviour sub-type: a trap's card to the GMs (`foundry/trap-alert.ts`), declared under
 * `documentTypes.RegionBehavior` in module.json, so Foundry names it `<module id>.<type>`.
 */
export const TRAP_ALERT_TYPE = `${MODULE_ID}.trapAlert` as const;
