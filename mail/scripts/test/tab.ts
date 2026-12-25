/** A tab of a browser with one of the two pages of the start, as enter.js does it. */
export class Tab {
  readonly #base: string; readonly #ticket: string; pass = '';
  constructor(link: string) { const { origin, pathname } = new URL(link), [, which, ticket = ''] = pathname.split('/'); this.#base = `${origin}/${which}`; this.#ticket = ticket; }
  async enter(): Promise<this> { this.pass = (await this.ask('in', { ticket: this.#ticket })).pass as string; return this; }
  async ask(what: string, given: object = {}): Promise<Record<string, unknown>> {
    const answer = await fetch(`${this.#base}/${what}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Email-Page': this.pass }, body: JSON.stringify(given) }), said = await answer.json() as Record<string, unknown>;
    if (!answer.ok) throw new Error(String(said.wrong));
    return said;
  }
}
