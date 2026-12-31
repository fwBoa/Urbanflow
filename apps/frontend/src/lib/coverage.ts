/** Centre des cartes tant qu'on ne connaît pas la position. */
export const MAP_CENTER: [number, number] = [48.8566, 2.3522];

/** Rectangle autour de l'Île-de-France, le même que sur le serveur (`region.ts`). */
const BOUNDS = { south: 48.12, north: 49.25, west: 1.44, east: 3.57 };

/** Hors de la région, aucun horaire n'est connu. */
export function inRegion(lat: number, lon: number): boolean {
  return lat >= BOUNDS.south && lat <= BOUNDS.north && lon >= BOUNDS.west && lon <= BOUNDS.east;
}
