/** What a team adds to the page as soon as its windows are here: whose a thread is, with its keys. */
import { targets } from '../lib/actions.ts';
import { add, place } from '../lib/commands.ts';
import { inTeam, set } from '../lib/store.ts';
import { givable, take, takeable } from './give.ts';

const some = () => givable(targets()).length > 0, places = [place('mine', 'Given to me', ['g m']), place('nobody', 'Nobody has it', ['g n'])].map((one) => ({ ...one, ready: () => inTeam() }));
add('read', { id: 'give', name: 'Give to', keys: ['h'], group: 'Sort', run: () => set({ overlay: { kind: 'give', ids: givable(targets()) } }), ready: some }, { id: 'take', name: 'Take it', keys: ['shift+h'], group: 'Sort', run: () => take(targets()), ready: () => takeable(targets()).length > 0 });
add('go-starred', ...places);
/** Nobody hears of these who shares nothing. */
export const forTeams = (id: string): boolean => ['give', 'take', 'go-mine', 'go-nobody'].includes(id);
