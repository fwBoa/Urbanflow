import type { GeocodeResult, PrimStop } from "@/services/api";

export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Arrêts dans l'ordre du serveur. Un même nom ne revient que dans une autre commune. */
export function distinctStops(stops: PrimStop[]): PrimStop[] {
  const seen = new Set<string>();
  return stops.filter((stop) => {
    const key = searchKey(`${stop.arrname} ${stop.arrtown ?? ""}`);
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
