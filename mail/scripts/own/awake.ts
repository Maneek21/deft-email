/**
 * Notices that this computer slept, that its clock was set, or that it is in another network. Then every open line to a mail server is dead,
 * and nobody says so: a dead line only keeps quiet. So the lines are opened anew, instead of being waited for.
 */
import { networkInterfaces } from 'node:os';

const SECOND = 1000;
export type World = { now(): number; /** The addresses this computer has. */ net(): string };
const real: World = {
  now: () => Date.now(),
  net: () => Object.values(networkInterfaces()).flatMap((all) => all ?? []).filter((one) => !one.internal).map((one) => one.address).sort().join(' '),
};
/** Looks every few seconds. A look that comes much too late, or before the last one, was no ordinary one. What comes back ends it. */
export function watch(renew: () => void, world: World = real, every = 5 * SECOND, late = 15 * SECOND): () => void {
  let last = world.now(), net = world.net();
  const look = () => {
    const now = world.now(), here = world.net(), jumped = Math.abs(now - last - every) > late, moved = here !== net && here !== '';
    last = now;
    if (here !== '') net = here;
    if (jumped || moved) renew();
  };
  const timer = setInterval(look, every);
  return () => clearInterval(timer);
}
