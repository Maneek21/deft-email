/** Every limit of this folder in one place. What goes past a limit is cut or left out, and the mail says so. It never stops the whole mail. */
const MB = 1024 * 1024;

export const LIMITS = {
  /** Reading. */
  headerBytes: 1 * MB, headers: 2000, addresses: 5000,
  parts: 1000, depth: 24, files: 500,
  /** Bytes of text or HTML that are read from one mail. Longer mail is cut, and the original can be saved. */
  bodyBytes: 4 * MB,
  /** Time for one mail, looked at between steps. */
  readMs: 3000,
  /** One job in a thread of its own (apart.ts): then the thread is ended, whatever it does. The second one is for a head alone. */
  workMs: 10_000, workHeadMs: 2000,
  /** How many of these threads there are, and how many MB of memory each may use for what is not plain bytes. `--max-old-space-size` for the whole server wins over it. */
  workers: 2, workMemory: 512,
  /** Cleaning. */
  nodes: 120_000, nesting: 160, overNesting: 2000, styleBytes: 512 * 1024, pictures: 1000,
  snippet: 200,
  /** An invitation. */
  calendarBytes: 1 * MB, calendarLines: 50_000,
  /** winmail.dat. */
  tnefFiles: 200,

  /** So many letters of HTML an older mail may take in an answer, or in a mail that passes it on. Longer, and it stands there without the mail that is quoted in it. Longer than `quoteMost`, and only its first words do. */
  quoteWhole: 600_000, quoteMost: 1_500_000,

  /** Writing. `mail` is the size of the finished bytes: files grow by a third on the way. */
  file: 25 * MB, mail: 36 * MB, fileName: 200, subject: 2000, referencesBytes: 3000,

  /** Pictures from outside. */
  picture: 12 * MB, picturePixels: 60_000_000, pictureMs: 15_000, redirects: 5, atOnce: 24,
  pictureCacheBytes: 48 * MB, pictureCacheMs: 60 * 60 * 1000,
  /** One press to leave a list. */
  pressMs: 15_000,
} as const;
