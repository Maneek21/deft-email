/** The labels a person made, and the addresses they can send from. https://developers.google.com/workspace/gmail/api/guides/labels and /guides/alias_and_signature_settings */
import type { Address } from '../../../shared/types.ts';
import { Trouble } from '../imap/words.ts';
import { isGone, No, type Api } from './api.ts';

type Label = { id: string; name: string; type?: 'system' | 'user'; color?: { backgroundColor?: string } };
export type SendAs = Address;
type Alias = { sendAsEmail: string; displayName?: string; isPrimary?: boolean; verificationStatus?: string };

const list = async (api: Api, signal: AbortSignal): Promise<Label[]> => ((await api.ask<{ labels?: Label[] }>({ is: 'labels', path: 'labels' }, 'person', signal)).labels ?? []).filter((one) => one.type === 'user');
const at = (id: string) => `labels/${encodeURIComponent(id)}`;

/** With the colour that Gmail puts behind the name. The list does not say it, so each label is asked for: that costs as little as anything can. */
export async function labels(api: Api, signal: AbortSignal): Promise<{ ref: string; name: string; color: string | null }[]> {
  const all = await list(api, signal), colours = await api.many<Label>(all.map(({ id }) => ({ is: 'label', path: at(id) })), 'person', signal);
  return all.map(({ id, name }, i) => { const one = colours[i], color = one instanceof No ? undefined : one?.color?.backgroundColor; return { ref: id, name, color: color && /^#[0-9a-f]{6}$/i.test(color) ? color : null }; });
}

const words = (error: unknown, name: string): unknown => {
  if (!(error instanceof No)) return error;
  if (error.status === 409) return new Trouble('taken', `There is a label “${name}” in Gmail already.`, 'Choose another name.');
  if (error.status === 404) return new Trouble('no-folder', 'This label is not there any more.', 'Nothing to do.');
  if (error.status === 400) return new Trouble('taken', `Gmail does not take “${name}” as the name of a label.`, 'Choose another name.');
  return error;
};
export async function make(api: Api, name: string, signal: AbortSignal): Promise<{ ref: string; name: string }> {
  try { const made = await api.ask<Label>({ is: 'changeLabel', method: 'POST', path: 'labels', json: { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }, single: true }, 'person', signal); return { ref: made.id, name: made.name }; }
  catch (error) { throw words(error, name); }
}
/**
 * In Gmail a label lies in another one by its name, `Work/Plans`. So those inside get their new names too, as in Gmail itself. They come first and the label itself last: when it breaks off in between, it still has its
 * old name, and the next try goes on with those that are left. Whether all the new names are free is looked at before anything is changed.
 */
export async function rename(api: Api, id: string, name: string, signal: AbortSignal): Promise<{ ref: string; name: string }> {
  const all = await list(api, signal), old = all.find((one) => one.id === id), call = (ref: string, to: string) => api.ask<Label>({ is: 'changeLabel', method: 'PATCH', path: at(ref), json: { name: to } }, 'person', signal);
  if (!old) throw new Trouble('no-folder', 'This label is not there any more.', 'Nothing to do.');
  if (old.name === name) return { ref: id, name };
  const steps = [...all.filter((it) => it.name.startsWith(`${old.name}/`)).map((one) => ({ id: one.id, to: `${name}${one.name.slice(old.name.length)}` })), { id, to: name }], going = new Set(steps.map((one) => one.id));
  const taken = steps.find(({ to }) => all.some((other) => !going.has(other.id) && other.name.toLowerCase() === to.toLowerCase()));
  if (taken) throw words(new No('taken', '', '', 409), taken.to);
  for (const one of steps) try { await call(one.id, one.to); } catch (error) { throw words(error, one.to); }
  return { ref: id, name };
}
/** The mail stays where it is. */
export async function drop(api: Api, id: string, signal: AbortSignal): Promise<{ ok: true } | { ok: false; text: string }> {
  try { await api.ask({ is: 'changeLabel', method: 'DELETE', path: at(id) }, 'person', signal); return { ok: true }; }
  catch (error) {
    if (isGone(error)) return { ok: true };
    if (error instanceof No && error.status < 500) return { ok: false, text: 'This label belongs to Gmail and cannot be deleted.' };
    throw error;
  }
}

/** The main address first. One that waits to be confirmed can not be used. An address without a name of its own goes out with the name of the main one, as Gmail does it. */
export async function sendAs(api: Api, signal: AbortSignal): Promise<SendAs[]> {
  const all = (await api.ask<{ sendAs?: Alias[] }>({ is: 'sendAs', path: 'settings/sendAs' }, 'person', signal)).sendAs ?? [], main = all.find((one) => one.isPrimary);
  return all.filter((one) => one.isPrimary || one.verificationStatus === 'accepted').sort((a, b) => Number(b.isPrimary ?? false) - Number(a.isPrimary ?? false)).map((one) => ({ name: one.displayName || main?.displayName || '', email: one.sendAsEmail }));
}
