import { useId } from 'react';

/** Some choices in a row, of which one is on. They are radio buttons underneath, so the arrow keys work. */
export function Choice<T extends string | number>({ legend, note, value, options, onChange }: { legend: string; note?: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  const id = useId();
  return <fieldset className="choice" aria-describedby={note ? `${id}-note` : undefined}><legend>{legend}</legend>{note && <p id={`${id}-note`} className="quiet small-text">{note}</p>}<div className="segments">{options.map(([one, name]) => <label key={one} data-on={one === value || undefined}><input type="radio" name={id} checked={one === value} onChange={() => onChange(one)} />{name}</label>)}</div></fieldset>;
}
