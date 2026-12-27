/**
 * What stands in a card, so that it can be opened again. `key` stays the same: what was saved after all is then not saved twice.
 * `from`: the number of the line above the mail that it was opened from. Only this one is seen to when it is saved, for two windows can each have been refused with other words. Where it is not known, it is the last one.
 * `was`: the key it had until the same card was saved in another window. An old message at the foot still knows it by that one.
 * `instead`: the key of a press of which nobody knows what became, and `first`: what that was called. The person has looked, and makes the thing anew. When this is saved, that one is seen to.
 */
export type Project = { id: string; name: string; seenBy: string };
export type TaskDraft = { key: string; was?: string; from?: number; instead?: string; first?: string; title: string; who: string; due: string; project: string; /** Without the way back to the mail, which always stands at its end. It goes along only while `quote` is on, and is kept without it. */ text: string; quote: boolean; /** Projects that were found by their name and are not in Deft's list. */ found: Project[] };
export type PageDraft = { key: string; was?: string; from?: number; instead?: string; first?: string; title: string; text: string; audience: 'me' | 'team' };
/** The times are values of a field: "2026-12-10T14:00". */
export type EventDraft = { key: string; was?: string; from?: number; instead?: string; first?: string; title: string; start: string; end: string; place: string; /** It is on its way to Deft for a permission, and the person has typed something in it. It is kept nowhere else. */ typed?: true };
/** A card with what was typed in it. */
export type Card = { kind: 'task'; kept: TaskDraft } | { kind: 'save'; kept: PageDraft } | { kind: 'event'; kept: EventDraft };
