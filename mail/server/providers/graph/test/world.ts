/** One mailbox at the made-up Microsoft and our provider in front of it. */
import { startFakeMicrosoft, type FakeMicrosoft, type MicrosoftMailbox } from '../../../../test/fake-microsoft/index.ts';
import type { Outside, World } from '../../../../test/provider-suite.ts';
import { Hours } from '../../gmail/test/world.ts';
import { Meter, meters, type Clock } from '../meter.ts';
import { GraphProvider, type Settings } from '../provider.ts';
import { LOOKS } from '../send.ts';
import type { SignIn } from '../sign-in.ts';

LOOKS.ms = [5, 20, 60];
export const NAME = 'Maya Lindqvist', never = new AbortController().signal;
let count = 0;
export type Desk = { microsoft: FakeMicrosoft; box: MicrosoftMailbox; email: string; provider: GraphProvider; /** What was written down, the newest last. */ kept: SignIn[]; more(settings?: Partial<Settings>): GraphProvider; close(): Promise<void> };
type About = Partial<Settings> & { time?: Clock; personal?: boolean; archive?: boolean; isPublic?: boolean };
/** Each has an address of its own, because what one address uses is counted together. */
export async function desk({ time, personal, archive, isPublic, ...rest }: About = {}): Promise<Desk> {
  const microsoft = await startFakeMicrosoft({ ...(time ? { now: time.now } : {}), ...(isPublic ? { isPublic } : {}) }), email = `maya${++count}@studio.example`, box = microsoft.account(email, NAME, { ...(personal ? { personal } : {}), ...(archive === undefined ? {} : { archive }) }), kept: SignIn[] = [], all: GraphProvider[] = [], meter = new Meter(time);
  const more = (other: Partial<Settings> = {}) => { const one = new GraphProvider({ email, signIn: { refresh: kept.at(-1)?.refresh ?? microsoft.grant(email) }, client: microsoft.config, net: {}, keep: (signIn) => { kept.push(signIn); }, meter, ...rest, ...other }); all.push(one); return one; };
  return { microsoft, box, email, kept, more, provider: more(), close: async () => { for (const one of all) await one.close(); await microsoft.stop(); } };
}

/** No mail server takes a name this long. It is the only way in which one person alone is refused at the door there. */
export const REFUSED = `${'nobody'.repeat(11)}@northwind.example`;
export const world = async (about: About = {}): Promise<World> => {
  const { microsoft, box, provider, close } = await desk(about), refOf = (subject: string) => box.mails().find((one) => one.subject === subject)!.ref;
  const deliver = ({ from, ...mail }: Outside) => box.deliver({ ...mail, ...(from ? { from: { name: '', email: from } } : {}) });
  return {
    provider, email: box.email, people: { good: 'ines@northwind.example', bad: REFUSED },
    deliver: async (mail) => { deliver(mail); }, deliverTwice: async (mail) => { box.copy(deliver(mail)); },
    elsewhere: async (subject, change) => { if (change === 'delete') box.removeElsewhere(refOf(subject)); else box.elsewhere(refOf(subject), change); },
    went: async () => box.went.map((one) => ({ to: one.to, wire: Buffer.from(one.wire).toString('utf8') })),
    signOut: async () => microsoft.takeAway(box.email), loseState: async () => box.loseState(), loseSendAnswer: async () => { microsoft.behaviour.loseSendAnswer = true; }, close,
  };
};

/** A desk where nobody has to wait for the pauses of Microsoft. */
export async function quick(about: About = {}): Promise<Desk & { time: Hours }> {
  let running = () => 0;
  const time = new Hours(() => running() > 0), it = await desk({ ...about, time }), { close } = it;
  running = () => it.microsoft.running;
  return { ...it, time, close: async () => { await close(); time.stop(); } };
}
/** For tests through the whole server, which has no other clock for this: a minute of Microsoft passes in a few milliseconds. */
export const hurry = (email: string, times = 5000): void => { const began = Date.now(); meters.set(email.toLowerCase(), new Meter({ now: () => began + (Date.now() - began) * times, after(ms, work) { const timer = setTimeout(work, ms / times); return () => clearTimeout(timer); } })); };
