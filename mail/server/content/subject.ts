/** Subjects: "Re" and "Fwd" once each, whatever language and number they came with. */
import { takeSubject as take } from '../../shared/subject.ts';

export { bareSubject } from '../../shared/subject.ts';
/** The subject for a new draft: what the answer or the forwarded mail is called. */
export function subjectFor(mode: 'new' | 'reply' | 'all' | 'forward', original: string): string {
  const { passed, rest } = take(original);
  if (mode === 'new') return original.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (mode === 'forward') return `Fwd: ${rest}`.trim();
  return `Re: ${passed ? 'Fwd: ' : ''}${rest}`.trim();
}
/** What a person typed stays as it is, except that a second "Re: Re:" goes. */
export function tidySubject(subject: string): string {
  const flat = subject.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  const { answer, passed, rest } = take(flat);
  const marks = flat.slice(0, flat.length - rest.length).split(/[:：]/).filter((one) => one.trim()).length;
  if (marks < 2) return flat;
  return `${answer ? 'Re: ' : ''}${passed ? 'Fwd: ' : ''}${rest}`.trim();
}
