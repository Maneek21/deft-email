/** Addresses that are pressed in other programs: they open a new mail here, when the person has said so in the settings. */
import type { Address } from '../../../shared/types.ts';
import { mailtoOf } from '../../../shared/message-page.ts';
import { framed } from '../lib/store.ts';
import type { Body } from '../data/versions.ts';
import { asHtml, compose } from '../write/index.tsx';

const people = (all: string[]): Address[] => all.map((one) => { const [, name = '', email = one] = /^([^<]*)<([^<>]+)>$/.exec(one) ?? []; return { name: name.trim(), email: email.trim() }; });
/** The subject and the text of an address, for a new message. They are words, never looks. */
export const wordsOf = ({ subject = '', text = '' }: { subject?: string; text?: string }): Partial<Body> => ({ subject: subject.replace(/\s+/g, ' ').trim().slice(0, 2000), html: text.trim() && asHtml(text.slice(0, 100_000)) });
/** People, subject and text stand in the editor. Nothing is sent. */
export function openLink(address: string): void { const said = mailtoOf(address); if (said) compose('new', { to: people(said.to), cc: people(said.cc), bcc: people(said.bcc), ...wordsOf(said) }); }

export const canOpen = (): boolean => !framed && 'registerProtocolHandler' in navigator;
/** The browser asks the person whether they agree, and keeps the answer. It tells no page what it was. */
export const openHere = (): void => navigator.registerProtocolHandler('mailto', `${location.origin}/#mailto=%s`);
