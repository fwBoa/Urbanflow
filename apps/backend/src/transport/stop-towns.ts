/**
 * Commune de chaque arrêt. Les horaires ne la donnent pas, or il y a une
 * « Mairie » dans presque chaque ville de la région.
 */
export const STOP_TOWNS_URL =
  'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets/arrets-lignes/exports/csv?select=stop_id,nom_commune&delimiter=%3B';

/** Lit l'export « identifiant;commune », une ligne par arrêt et par ligne. */
export function parseStopTowns(csv: string): Map<string, string> {
  const towns = new Map<string, string>();
  for (const line of csv.split('\n').slice(1)) {
    const separator = line.indexOf(';');
    if (separator < 1) continue;
    const town = line
      .slice(separator + 1)
      .trim()
      .replace(/^"|"$/g, '');
    if (town) towns.set(line.slice(0, separator).trim(), town);
  }
  return towns;
}
