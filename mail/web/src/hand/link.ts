/** Addresses that are pressed in other programs: they open a new mail here, when the person has said so in the settings. */
import type { Address } from '../../../shared/types.ts';
import { mailtoOf } from '../../../shared/message-page.ts';
import { framed } from '../lib/store.ts';
import { compose } from '../write/index.tsx';

const people = (all: string[]): Address[] => all.map((one) => { const [, name = '', email = one] = /^([^<]*)<([^<>]+)>$/.exec(one) ?? []; return { name: name.trim(), email: email.trim() }; });
/** People, subject and text stand in the editor. Nothing is sent. */
export function openLink(address: string): void { const said = mailtoOf(address); if (said) compose('new', { to: people(said.to), cc: people(said.cc), bcc: people(said.bcc), subject: said.subject, text: said.text }); }

export const canOpen = (): boolean => !framed && 'registerProtocolHandler' in navigator;
/** The browser asks the person whether they agree, and keeps the answer. It tells no page what it was. */
export const openHere = (): void => navigator.registerProtocolHandler('mailto', `${location.origin}/#mailto=%s`);
