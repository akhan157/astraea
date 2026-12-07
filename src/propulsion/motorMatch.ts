/**
 * Match a motor named in an imported design file (OpenRocket `<motor>`,
 * RockSim `Motor`) to a motor in the catalog. Designations differ between
 * tools ("H128W" vs "AeroTech H128W-14A", "I205" vs "Cesaroni Pro29 3G
 * 145-I205"), so both sides are reduced to the motor code: impulse letter,
 * average thrust and propellant letters. A match must be unique; anything
 * ambiguous or missing returns null and the import says so.
 */
import type { MotorSpec } from './motorDatabase';

export interface MotorCode { letter: string; thrust: number; propellant: string }

/** The motor code inside a designation, or null when there is none. */
export function motorCode(designation: string): MotorCode | null {
  const text = designation.toUpperCase().replace(/\(.*?\)/g, ' ');
  // Last letter+number token wins ("Pro29 3G 145-I205" -> I205), delay suffix ignored.
  const matches = [...text.matchAll(/(?:^|[^A-Z0-9])([A-O])(\d{1,5})([A-Z]{0,3})(?=$|[^0-9])/g)];
  const m = matches.at(-1);
  if (!m) return null;
  return { letter: m[1], thrust: Number(m[2]), propellant: m[3] ?? '' };
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z]/g, '');

function sameMaker(a: string, b: string): boolean {
  const x = norm(a), y = norm(b);
  if (x.length === 0 || y.length === 0) return true;
  return x.startsWith(y.slice(0, 4)) || y.startsWith(x.slice(0, 4));
}

/** The unique catalog motor for a file's manufacturer + designation, or null. */
export function matchCatalogMotor(
  manufacturer: string,
  designation: string,
  catalog: Readonly<Record<string, MotorSpec>>,
): MotorSpec | null {
  const code = motorCode(designation);
  if (code === null) return null;
  const hits = Object.values(catalog).filter((m) => {
    const c = motorCode(m.designation);
    if (c === null || c.letter !== code.letter || c.thrust !== code.thrust) return false;
    if (code.propellant && c.propellant && code.propellant !== c.propellant) return false;
    return sameMaker(manufacturer, m.manufacturer);
  });
  return hits.length === 1 ? hits[0] : null;
}
