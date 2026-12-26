/** The name that people outside see on a mail. The server writes it into the mail, and the page shows it under "From" while somebody writes. */
import type { Mailbox } from './types.ts';

/** A mailbox that nobody has given a name is called by its address, and that is no name. */
export const hasName = ({ name }: Pick<Mailbox, 'name'>): boolean => name.trim() !== '' && !/^\S+@\S+$/.test(name.trim());
/** What is taken when a mailbox is shared and nobody has chosen. */
export const namesFor = (box: Pick<Mailbox, 'name'>): 'mailbox' | 'writer' => (hasName(box) ? 'mailbox' : 'writer');
/** `address`: the name that stands beside the address in this mailbox. `writer`: the one who presses Send. */
export function nameOutside(box: Pick<Mailbox, 'name' | 'shared' | 'names'>, address: string, writer: string): string {
  if (!box.shared || (box.names ?? 'address') === 'address') return address;
  return box.names === 'mailbox' && hasName(box) ? box.name : writer;
}
