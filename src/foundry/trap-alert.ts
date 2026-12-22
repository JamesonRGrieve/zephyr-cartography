// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The module's own region behaviour for an armed trap and for a trigger (a
 * line across a passage, an area effect of kind `trigger`): the first time a token
 * moves into the region, whoever moves it, its movement stops there and the
 * game pauses (operator 2026-12-21), and the active GM's client whispers the
 * GMs a card naming the trap, who set it off, where, and what it does
 * (`tools/trap-card.ts`), so the pause says why (operator 2026-12-01: "A GM
 * only card should pop up in chat"); then, once only, the behaviour is spent.
 * Foundry's own Pause Game skips a token the GM moves; this one does not.
 * Declared in module.json (`documentTypes.RegionBehavior`).
 */
import { I18N } from '../i18n';
import { TRAP_ALERT_TYPE } from '../module-id';
import { squareAt, trapCard } from '../tools/trap-card';
import { format, localize } from './localize';

const fields = foundry.data.fields;

/** The alert's data: a trap or a trigger, its name, what to read aloud, what happens (`note`), and whether it is spent once set off. */
interface TrapAlertSchema extends foundry.data.fields.DataSchema {
    kind: foundry.data.fields.StringField<{ required: true; choices: ['trap', 'trigger']; initial: 'trap' }>;
    trap: foundry.data.fields.StringField<{ required: true; blank: true; initial: '' }>;
    readAloud: foundry.data.fields.StringField<{ required: true; blank: true; initial: '' }>;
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
    // What the players hear, set apart as a quotation, then what the GM does with it.
    const section = (heading: string, tag: 'blockquote' | 'p', words: string | null): void => {
        if (words === null) {
            return;
        }
        const subtitle = document.createElement('h4');
        subtitle.textContent = heading;
        const body = document.createElement(tag);
        body.textContent = words;
        root.append(subtitle, body);
    };
    section(localize(I18N.trap.readAloud), 'blockquote', card.readAloud);
    section(localize(I18N.trap.happens), 'p', card.note);
    return root.outerHTML;
}

class TrapAlertRegionBehaviorType extends foundry.data.regionBehaviors.RegionBehaviorType<TrapAlertSchema> {
    static override defineSchema(): TrapAlertSchema {
        return {
            // One made before triggers had their own word is a trap until the GM says otherwise.
            kind: new fields.StringField({ required: true, choices: ['trap', 'trigger'], initial: 'trap' }),
            trap: new fields.StringField({ required: true, blank: true, initial: '' }),
            readAloud: new fields.StringField({ required: true, blank: true, initial: '' }),
            note: new fields.StringField({ required: true, blank: true, initial: '' }),
            once: new fields.BooleanField({ initial: true }),
        };
    }

    static override events = {
        [CONST.REGION_EVENTS.TOKEN_MOVE_IN]: async function onTokenMoveIn(this: TrapAlertRegionBehaviorType, moved: RegionDocument.RegionEvent): Promise<void> {
            const token = tokenOf(moved.data);
            // Only the client that moved the token may stop it, and before anything is awaited: later, the rest of its path has run.
            if (moved.user.isSelf) {
                token?.stopMovement();
            }
            // One pause and one card, from one client: the active GM's.
            if (game.user?.isActiveGM !== true) {
                return;
            }
            game.togglePause?.(true, { broadcast: true });
            const scene = this.scene;
            const levelId = token?.level ?? null;
            const level = levelId === null || scene === null ? null : scene.levels.get(levelId)?.name ?? null;
            const size = scene?.grid.size ?? 1;
            const centre = token ? { x: token.x + (token.width * size) / 2, y: token.y + (token.height * size) / 2 } : { x: 0, y: 0 };
            const corner = { x: canvas?.dimensions?.sceneX ?? 0, y: canvas?.dimensions?.sceneY ?? 0 };
            const card = trapCard(
                {
                    kind: this.kind,
                    trap: this.trap,
                    readAloud: this.readAloud,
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
