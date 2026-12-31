/**
 * « Gare de Lyon (Paris) » → « Gare de Lyon ». Navitia ajoute la commune à
 * chaque arrêt : elle allonge les libellés sans aider à se repérer.
 */
export function placeName(name?: string): string {
  return (name ?? "").replace(/\s*\([^()]*\)\s*$/, "").trim();
}

/** Distance à pied lisible, avec le temps au-delà de 100 m. */
export function walkLabel(meters: number): string {
  const rounded = Math.max(10, Math.round(meters / 10) * 10);
  const minutes = Math.max(1, Math.round((meters * 1.25) / 80));
  return `${rounded} m, ${minutes} min à pied`;
}
