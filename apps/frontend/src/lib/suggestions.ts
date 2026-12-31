import type { GeocodeResult, PrimStop } from "@/services/api";

export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** 0 : nom exact ; 1 : commence par ; 2 : contient ; 3 : autre rapprochement. */
function closeness(name: string, query: string): number {
  const [n, q] = [searchKey(name), searchKey(query)];
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  return ` ${n}`.includes(` ${q}`) ? 2 : 3;
}

/**
 * Arrêts triés par ressemblance, puis par importance. Le serveur les renvoie
 * sans ordre : « La Défense » proposait d'abord Nanterre-La-Folie.
 */
export function rankStops(stops: PrimStop[], query: string): PrimStop[] {
  const seen = new Set<string>();
  return stops
    .map((stop) => ({
      stop,
      rank: closeness(stop.arrname, query),
      lines: stop.arrlines?.length ?? 0,
    }))
    .sort((a, b) => a.rank - b.rank || b.lines - a.lines)
    .map(({ stop }) => stop)
    .filter((stop) => {
      const key = searchKey(stop.arrname);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Adresses et lieux, sans les arrêts déjà proposés au-dessus. */
export function distinctAddresses(addresses: GeocodeResult[], stops: PrimStop[]): GeocodeResult[] {
  const names = new Set(stops.map((s) => searchKey(s.arrname)));
  return addresses.filter((a) => {
    const key = searchKey(a.label);
    if (names.has(key)) return false;
    names.add(key);
    return true;
  });
}
