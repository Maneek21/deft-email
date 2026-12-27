/** What this browser keeps of a person, and what it does when there is no room. */
import { expect, test } from 'vitest';
import { Keeper, NOTES } from './session.ts';

/** A place that takes so many letters under one name. */
function place(room: { is: number }): Storage {
  const all = new Map<string, string>();
  return { getItem: (key: string) => all.get(key) ?? null, setItem: (key: string, text: string) => { if (text.length > room.is) throw new Error('full'); all.set(key, text); }, removeItem: (key: string) => { all.delete(key); } } as unknown as Storage;
}

test('a note that there is no room for lies in its tab, and the older ones stay for good', () => {
  const room = { is: 1000 }, storage = place(room), tab = place({ is: 1000 }), one = new Keeper(storage, tab);
  one.keepNotes('ines', { proof: 'He always pays late.' });
  expect(one.notesHere()).toBe(false);
  room.is = 10;
  one.keepNotes('ines', { proof: 'He always pays late.', ravi: 'Ask him.' });
  // This tab has all of it, and the browser asks before it is closed. Another one has what was there before.
  expect([one.notes('ines'), one.notesHere()]).toEqual([{ proof: 'He always pays late.', ravi: 'Ask him.' }, true]);
  expect(new Keeper(storage, tab).notes('ines')).toEqual({ proof: 'He always pays late.', ravi: 'Ask him.' });
  expect(new Keeper(storage, place(room)).notes('ines')).toEqual({ proof: 'He always pays late.' });
  // There is room again.
  room.is = 1000;
  one.keepNotes('ines', { ravi: 'Ask him.' });
  expect([one.notesHere(), new Keeper(storage).notes('ines')]).toEqual([false, { ravi: 'Ask him.' }]);
  // Whoever signs out by hand leaves nothing.
  room.is = 10;
  one.keepNotes('ines', { ravi: 'Ask him, and her.' });
  one.keepNotes('ines', {});
  expect([one.notesHere(), one.notes('ines'), storage.getItem(NOTES), tab.getItem(NOTES)]).toEqual([false, {}, null, null]);
});

test('without any place a note counts until the page is closed, and the browser asks before', () => {
  const one = new Keeper(null);
  expect(one.notesHere()).toBe(false);
  one.keepNotes('ines', { proof: 'He always pays late.' });
  expect([one.notes('ines'), one.notesHere()]).toEqual([{ proof: 'He always pays late.' }, true]);
  one.keepNotes('ines', {});
  expect(one.notesHere()).toBe(false);
});
