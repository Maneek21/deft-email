/** One mailbox at the made-up Google and our provider in front of it. */
import { startFakeGoogle, type FakeGoogle, type GoogleMailbox } from '../../../../test/fake-google/index.ts';
import type { Outside, World } from '../../../../test/provider-suite.ts';
import { GmailProvider, type Settings } from '../provider.ts';
import type { SignIn } from '../sign-in.ts';
import { Meter } from '../meter.ts';

export const NAME = 'Maya Lindqvist', never = new AbortController().signal;
let count = 0;
export type Desk = { google: FakeGoogle; box: GoogleMailbox; email: string; provider: GmailProvider; /** What was written down, the newest last. */ kept: SignIn[]; more(settings?: Partial<Settings>): GmailProvider; close(): Promise<void> };
/** Each has an address of its own, because what one address uses is counted together. */
export async function desk(settings: Partial<Settings> = {}, now?: () => number): Promise<Desk> {
  const google = await startFakeGoogle(now ? { now } : {}), email = `maya${++count}@studio.example`, box = google.account(email, NAME), kept: SignIn[] = [], all: GmailProvider[] = [];
  const more = (other: Partial<Settings> = {}) => { const one = new GmailProvider({ email, signIn: { refresh: kept.at(-1)?.refresh ?? google.grant(email) }, client: google.config, net: {}, keep: (signIn) => { kept.push(signIn); }, meter: new Meter(settings.clock), ...settings, ...other }); all.push(one); return one; };
  return { google, box, email, kept, more, provider: more(), close: async () => { for (const one of all) await one.close(); await google.stop(); } };
}

/** No mail server takes a name this long, so Google refuses it. It is the only way in which one person alone is refused at the door there. */
export const REFUSED = `${'nobody'.repeat(11)}@northwind.example`;
export const world = async (): Promise<World> => {
  const { google, box, provider, close } = await desk(), refOf = (subject: string) => box.mails().find((one) => Buffer.from(one.raw).toString('latin1').includes(`Subject: ${subject}\r\n`))!.ref;
  const deliver = ({ from, ...mail }: Outside) => box.deliver({ ...mail, ...(from ? { from: { name: '', email: from } } : {}) });
  return {
    provider, email: box.email, people: { good: 'ines@northwind.example', bad: REFUSED },
    deliver: async (mail) => { deliver(mail); }, deliverTwice: async (mail) => { box.copy(deliver(mail)); },
    elsewhere: async (subject, change) => { if (change === 'delete') box.removeElsewhere(refOf(subject)); else box.elsewhere(refOf(subject), change); },
    went: async () => box.went.map((one) => ({ to: one.to, wire: Buffer.from(one.wire).toString('utf8') })),
    signOut: async () => google.takeAway(box.email), loseState: async () => box.loseState(), loseSendAnswer: async () => { google.behaviour.loseSendAnswer = true; }, close,
  };
};
