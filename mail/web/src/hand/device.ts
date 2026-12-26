/** What kind of device and browser this is, for its name in the settings and for the words that say how to install Email here. */
type System = 'iOS' | 'Android' | 'Windows' | 'Mac' | 'Linux' | 'ChromeOS' | null;
type Agent = { agent: string; /** An iPad says that it is a Mac, and has no mouse. */ fingers: number };
const now = (): Agent => ({ agent: navigator.userAgent, fingers: navigator.maxTouchPoints });

export const system = ({ agent, fingers }: Agent = now()): System => (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && fingers > 1) ? 'iOS' : /Android/.test(agent) ? 'Android' : /CrOS/.test(agent) ? 'ChromeOS' : /Windows/.test(agent) ? 'Windows' : /Macintosh/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : null);
export const browser = ({ agent }: Pick<Agent, 'agent'> = now()): string | null => (/Edg/.test(agent) ? 'Edge' : /OPR|Opera/.test(agent) ? 'Opera' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /Chrome|CriOS|Chromium/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : null);
/** Chrome on Windows, Safari on iPhone. */
export function deviceName(it: Agent = now()): string {
  const on = system(it), name = on === 'iOS' ? (/iPhone|iPod/.test(it.agent) ? 'iPhone' : 'iPad') : on;
  return [browser(it) ?? 'A browser', name].filter(Boolean).join(' on ');
}
/** Whether Email has a window of its own already. */
export const onHome = (): boolean => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** How Email is installed on this very device, in the words its browser uses. */
export function howTo(it: Agent = now()): string {
  const on = system(it), by = browser(it);
  if (on === 'iOS') return 'Press the Share button of your browser, then “Add to Home Screen”.';
  if (on === 'Android') return 'Open the menu of your browser, then press “Add to Home screen” or “Install”.';
  if (by === 'Safari') return 'In the menu bar at the top choose File, then “Add to Dock”.';
  if (by === 'Edge') return 'Open the menu of Edge, choose Apps, then “Install Email”.';
  if (by === 'Chrome') return 'Press the screen with an arrow at the end of the address. Or open the menu of Chrome, choose “Cast, save and share”, then “Install Email”.';
  if (by === 'Firefox') return 'Firefox does not offer this on every computer. Chrome, Edge and Safari do.';
  return 'Look in the menu of your browser for “Install”.';
}
