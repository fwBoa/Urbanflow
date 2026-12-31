/**
 * Zone couverte par le calcul d'itinéraire, vue de l'interface.
 *
 * Le serveur applique la même limite (`transport.controller.ts`). Pour ouvrir
 * l'application à toute l'Île-de-France, il faudra aussi y lever cette limite
 * et le filtre « Paris » de la recherche d'adresses (`prim.service.ts`).
 */
export const COVERAGE_CENTER: [number, number] = [48.8566, 2.3522];
export const COVERAGE_KM = 10;

export function kmFromCenter(lat: number, lon: number): number {
  const rad = Math.PI / 180;
  const [centerLat, centerLon] = COVERAGE_CENTER;
  const a =
    Math.sin(((lat - centerLat) * rad) / 2) ** 2 +
    Math.cos(centerLat * rad) *
      Math.cos(lat * rad) *
      Math.sin(((lon - centerLon) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}
