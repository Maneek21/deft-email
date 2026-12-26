/** What stands in front of a subject when a mail is answered or passed on, in whatever language and with whatever number. The server makes subjects with it, and the page sees with it whether an answer has another one than its thread. */
const ANSWER = /^\s*(?:re|aw|sv|vs|antw|odp|ynt|r|rif|res|отв|ответ|atb|bls|yan|पुनः|回复|答复|返信|回覆)\s*(?:\[\d{1,4}\]|\^\d{1,4}|\*\d{1,4}|\(\d{1,4}\))?\s*[:：]\s*/i;
const PASSED = /^\s*(?:fwd?|wg|tr|rv|enc|vb|pd|vl|i|doorst|továbbítás|ilt|转发|轉寄|転送)\s*(?:\[\d{1,4}\]|\(\d{1,4}\))?\s*[:：]\s*/i;

export function takeSubject(subject: string): { answer: boolean; passed: boolean; rest: string } {
  let rest = subject.replace(/[\s\p{Cc}]+/gu, ' ').trim(), answer = false, passed = false;
  for (;;) {
    if (ANSWER.test(rest)) { answer = true; rest = rest.replace(ANSWER, ''); }
    else if (PASSED.test(rest)) { passed = true; rest = rest.replace(PASSED, ''); }
    else return { answer, passed, rest: rest.trim() };
  }
}
/** What two mails of one conversation have in common. */
export const bareSubject = (subject: string): string => takeSubject(subject).rest;
