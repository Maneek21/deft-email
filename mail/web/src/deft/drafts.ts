/** What stands in a card, so that it can be opened again. `key` stays the same: what was saved after all is then not saved twice. */
export type Project = { id: string; name: string; seenBy: string };
export type TaskDraft = { key: string; title: string; who: string; due: string; project: string; /** Without the way back to the mail, which always stands at its end. */ text: string; quote: boolean; /** Projects that were found by their name and are not in Deft's list. */ found: Project[] };
export type PageDraft = { key: string; title: string; text: string; audience: 'me' | 'team' };
/** The times are values of a field: "2026-12-10T14:00". */
export type EventDraft = { key: string; title: string; start: string; end: string; place: string };
