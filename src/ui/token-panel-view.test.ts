// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it } from 'vitest';
import type { TokenSettings } from '../tools/token';
import { droppedActor } from './token-panel-view';
import * as stories from './token-panel-view.stories';

function mount(story: { readonly args?: Partial<stories.TokenPanelArgs> }): HTMLElement {
    const args = { ...stories.default.args, ...story.args };
    const none: TokenSettings = { actor: null, intent: null, name: null, hidden: false, disposition: null, size: null };
    const root = stories.mountTokenPanel({ settings: args.settings ?? none, actors: args.actors ?? {} });
    document.body.replaceChildren(root);
    return root;
}

function field(root: HTMLElement, key: string): HTMLInputElement {
    const input = root.querySelector<HTMLInputElement>(`[data-zc-focus="${key}"]`);
    if (!input) {
        throw new Error(`no field ${key}`);
    }
    return input;
}

function type(root: HTMLElement, key: string, text: string): void {
    const input = field(root, key);
    input.value = text;
    input.dispatchEvent(new Event('change'));
}

const typeUuid = (root: HTMLElement, uuid: string): void => {
    type(root, 'token-actor', uuid);
};

const unbind = (root: HTMLElement): HTMLButtonElement | null => root.querySelector<HTMLButtonElement>('[data-zc-focus="token-unbind"]');

describe('token panel', () => {
    beforeEach(() => {
        document.body.replaceChildren();
    });

    it('shows who is meant, and offers nothing to turn back while no actor is picked', () => {
        const root = mount(stories.Placeholder);
        expect(field(root, 'token-description').value).toBe('A nervous enginseer at the logic-engine');
        expect(root.textContent).toContain('Drop an actor here');
        expect(unbind(root)).toBeNull();
    });

    it('fills the token from a typed UUID and turns it back, its description kept', () => {
        const root = mount(stories.Placeholder);
        typeUuid(root, ' Actor.enginseer ');
        expect(root.textContent).toContain('Actor: Magos Vell');
        expect(root.textContent).toContain('A nervous enginseer at the logic-engine');
        unbind(root)?.click();
        expect(root.textContent).toContain('Drop an actor here');
        expect(field(root, 'token-description').value).toBe('A nervous enginseer at the logic-engine');
    });

    it('takes a name and description for a placeholder just placed, an empty name being none', () => {
        const root = mount(stories.JustPlaced);
        type(root, 'token-description', ' A gate guard ');
        type(root, 'token-name', 'Guard');
        expect(field(root, 'token-description').value).toBe('A gate guard');
        expect(field(root, 'token-name').value).toBe('Guard');
        type(root, 'token-name', ' ');
        expect(field(root, 'token-name').value).toBe('');
    });

    it('says so when a UUID names no actor, leaving the token as it was', () => {
        const root = mount(stories.Placeholder);
        typeUuid(root, 'Actor.nobody');
        expect(root.querySelector('[role="alert"]')?.textContent).toBe('No actor has that UUID.');
        expect(root.textContent).toContain('Drop an actor here');
    });

    it('offers no turning back for a token the map never described', () => {
        expect(unbind(mount(stories.Filled))).not.toBeNull();
        expect(unbind(mount(stories.NeverDescribed))).toBeNull();
    });

    it('takes a dropped actor and nothing else', () => {
        expect(droppedActor('{"type":"Actor","uuid":"Compendium.world.npcs.Actor.a"}')).toBe('Compendium.world.npcs.Actor.a');
        expect(droppedActor('{"type":"Item","uuid":"Item.a"}')).toBeNull();
        expect(droppedActor('{"type":"Actor"}')).toBeNull();
        expect(droppedActor('null')).toBeNull();
        expect(droppedActor('not json')).toBeNull();
    });
});
