/** Zone couverte : l'Île-de-France, comme les horaires d'Île-de-France Mobilités. */
export const REGION_DEPARTMENTS = [
  '75',
  '77',
  '78',
  '91',
  '92',
  '93',
  '94',
  '95',
];

/** Rectangle qui contient la région, quelques communes voisines comprises. */
const BOUNDS = { south: 48.12, north: 49.25, west: 1.44, east: 3.57 };

export function inRegion(lat: number, lon: number): boolean {
  return (
    lat >= BOUNDS.south &&
    lat <= BOUNDS.north &&
    lon >= BOUNDS.west &&
    lon <= BOUNDS.east
  );
}
