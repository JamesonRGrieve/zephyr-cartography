// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The module's own region behaviour for an armed trap (operator 2026-12-01: "A
 * GM only card should pop up in chat"): the first time a token moves into the
 * region, the active GM's client whispers the GMs a card naming the trap, who
 * set it off, where, and what it does (`tools/trap-card.ts`); then, once only,
 * the behaviour is spent. It replaces pausing the game, which in Session 27
 * stopped the table with no word why. The GM pauses by hand if the moment
 * wants it. Declared in module.json (`documentTypes.RegionBehavior`).
 */
import { I18N } from '../i18n';
import { TRAP_ALERT_TYPE } from '../module-id';
import { squareAt, trapCard } from '../tools/trap-card';
import { format } from './localize';

const fields = foundry.data.fields;

/** The trap alert's data: the trap's name, its note, and whether it is spent once set off. */
interface TrapAlertSchema extends foundry.data.fields.DataSchema {
    trap: foundry.data.fields.StringField<{ required: true; blank: true; initial: '' }>;
    note: foundry.data.fields.StringField<{ required: true; blank: true; initial: '' }>;
    once: foundry.data.fields.BooleanField<{ initial: true }>;
}

/** The token an event names, if it names one. */
function tokenOf(data: object): TokenDocument.Implementation | null {
    // eslint-disable-next-line no-restricted-syntax -- boundary: a region event's data is typed as a bare object
    const token: unknown = Reflect.get(data, 'token');
    return token instanceof TokenDocument ? token : null;
}

/** The card's HTML, built from nodes, its text escaped as text. */
function cardHtml(card: ReturnType<typeof trapCard>): string {
    const root = document.createElement('div');
    root.className = 'zephyr-cartography-trap-card';
    const title = document.createElement('h3');
    title.textContent = card.title;
    const where = document.createElement('p');
    where.textContent = card.where;
    root.append(title, where);
    if (card.note !== null) {
        const note = document.createElement('p');
        note.textContent = card.note;
        root.append(note);
    }
    return root.outerHTML;
}

class TrapAlertRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType<TrapAlertSchema> {
    static override defineSchema(): TrapAlertSchema {
        return {
            trap: new fields.StringField({ required: true, blank: true, initial: '' }),
            note: new fields.StringField({ required: true, blank: true, initial: '' }),
            once: new fields.BooleanField({ initial: true }),
        };
    }

    static override events = {
        [CONST.REGION_EVENTS.TOKEN_MOVE_IN]: async function onTokenMoveIn(this: TrapAlertRegionBehaviorType, moved: RegionDocument.RegionEvent): Promise<void> {
            // One card, from one client: the active GM's.
            if (game.user?.isActiveGM !== true) {
                return;
            }
            const token = tokenOf(moved.data);
            const scene = this.scene;
            const levelId = token?.level ?? null;
            const level = levelId === null || scene === null ? null : scene.levels.get(levelId)?.name ?? null;
            const size = scene?.grid.size ?? 1;
            const centre = token ? { x: token.x + (token.width * size) / 2, y: token.y + (token.height * size) / 2 } : { x: 0, y: 0 };
            const corner = { x: canvas?.dimensions?.sceneX ?? 0, y: canvas?.dimensions?.sceneY ?? 0 };
            const card = trapCard(
                {
                    trap: this.trap,
                    note: this.note,
                    token: token?.name ?? '?',
                    level: (scene?.levels.size ?? 0) > 1 ? level : null,
                    square: squareAt(centre, corner, size),
                },
                I18N.trap,
                format,
            );
            // Spent before the card goes out, so a second token stepping on in the same moment cannot card it twice, and
            // whoever sees the card sees the trap already spent.
            if (this.once) {
                await this.parent.update({ disabled: true });
            }
            await ChatMessage.create({ content: cardHtml(card), whisper: ChatMessage.getWhisperRecipients('GM').map((user) => user.id) });
        },
    };
}

declare global {
    interface DataModelConfig {
        RegionBehavior: { [TRAP_ALERT_TYPE]: typeof TrapAlertRegionBehaviorType };
    }
}

/** Register the trap alert behaviour; call once, at init. */
export function registerTrapAlert(): void {
    CONFIG.RegionBehavior.dataModels[TRAP_ALERT_TYPE] = TrapAlertRegionBehaviorType;
    CONFIG.RegionBehavior.typeIcons[TRAP_ALERT_TYPE] = 'fa-solid fa-triangle-exclamation';
}
