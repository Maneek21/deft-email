/** The line between a browser and the server, as a test wants it: slow, cut, or with a broken proxy in it. It stands where people open Email, and the server behind it can be another one after an update. */
import { cpSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage } from 'node:http';
import { join } from 'node:path';

export type Line = Awaited<ReturnType<typeof line>>;
export async function line(port: number, to: () => number) {
  /** `cut`: nobody is there. `slow`: milliseconds before the answer to what fits. `says`: a status, or a text, in place of the server. */
  const how = { cut: false, slow: null as { what: RegExp; ms: number } | null, says: null as { what: RegExp; status: number; text?: string; type?: string } | null };
  const asked: { path: string; headers: IncomingMessage['headers'] }[] = [];
  const server = createServer((ask, say) => {
    const path = ask.url!;
    asked.push({ path, headers: ask.headers });
    const go = () => {
      if (how.says?.what.test(path)) { say.writeHead(how.says.status, { 'Content-Type': how.says.type ?? 'text/html' }).end(how.says.text ?? ''); return; }
      const on = request({ host: '127.0.0.1', port: to(), path, method: ask.method, headers: ask.headers }, (answer) => { say.writeHead(answer.statusCode!, answer.headers); answer.pipe(say); });
      on.on('error', () => say.destroy());
      say.on('close', () => on.destroy());
      ask.pipe(on);
    };
    if (how.slow?.what.test(path)) setTimeout(go, how.slow.ms); else go();
  });
  const listen = () => new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  await listen();
  return {
    how, asked,
    /** Whoever asks finds nobody, as when the computer of the server is off. */
    async cut() { server.closeAllConnections(); await new Promise((done) => server.close(done)); },
    mend: listen,
    async stop() { server.closeAllConnections(); if (server.listening) await new Promise((done) => server.close(done)); },
  };
}

/** The page of the next version, in place of the one in this folder: every file has another name and the page another title. */
export function update(folder: string, title: string): void {
  const old = `${folder}.old`;
  renameSync(folder, old);
  cpSync(old, folder, { recursive: true });
  rmSync(old, { recursive: true });
  const names = readdirSync(join(folder, 'assets')), fresh = new Map(names.map((name) => [name, name.replace(/(...)(\.\w+)$/, (_, end: string, kind: string) => `${[...end].reverse().join('')}${title.at(-1)}${kind}`)]));
  const mark = /name="page-mark" content="(\w+)"/.exec(readFileSync(join(folder, 'index.html'), 'utf8'))![1]!, next = mark.slice(1) + mark[0]!;
  for (const [from, to] of fresh) renameSync(join(folder, 'assets', from), join(folder, 'assets', to));
  for (const file of [...[...fresh.values()].filter((name) => /\.(js|css)$/.test(name)).map((name) => join('assets', name)), 'index.html', 'worker.js']) {
    let text = readFileSync(join(folder, file), 'utf8');
    for (const [from, to] of fresh) text = text.replaceAll(from, to);
    writeFileSync(join(folder, file), text.replaceAll(mark, next).replace(/<title>.*<\/title>/, `<title>${title}</title>`));
  }
}
