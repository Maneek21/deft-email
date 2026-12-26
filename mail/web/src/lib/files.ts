/** Words and kinds for files. Nothing of it stands on the first screen. */
export const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`);
export type FileKind = 'image' | 'pdf' | 'sheet' | 'zip' | 'doc';
export const fileKind = (type: string, name = ''): FileKind => (/^image\//.test(type) ? 'image' : /pdf/.test(type) ? 'pdf' : /sheet|excel|csv/.test(type) ? 'sheet' : /zip|compressed|tar/.test(type) || /\.(zip|rar|7z|gz)$/i.test(name) ? 'zip' : 'doc');
