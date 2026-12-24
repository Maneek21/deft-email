/** Subjects: "Re" and "Fwd" once each, whatever language and number they came with. */
const ANSWER = /^\s*(?:re|aw|sv|vs|antw|odp|ynt|r|rif|res|отв|ответ|atb|bls|yan|पुनः|回复|答复|返信|回覆)\s*(?:\[\d{1,4}\]|\^\d{1,4}|\*\d{1,4}|\(\d{1,4}\))?\s*[:：]\s*/i;
const PASSED = /^\s*(?:fwd?|wg|tr|rv|enc|vb|pd|vl|i|doorst|továbbítás|ilt|转发|轉寄|転送)\s*(?:\[\d{1,4}\]|\(\d{1,4}\))?\s*[:：]\s*/i;

function take(subject: string): { answer: boolean; passed: boolean; rest: string } {
  let rest = subject.replace(/[\s\p{Cc}]+/gu, ' ').trim(), answer = false, passed = false;
  for (;;) {
    if (ANSWER.test(rest)) { answer = true; rest = rest.replace(ANSWER, ''); }
    else if (PASSED.test(rest)) { passed = true; rest = rest.replace(PASSED, ''); }
    else return { answer, passed, rest: rest.trim() };
  }
}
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
/** What two mails of one conversation have in common. */
export const bareSubject = (subject: string): string => take(subject).rest;
