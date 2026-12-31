const DAY_MS = 86_400_000;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** « Aujourd'hui », « Hier », « lundi » dans la semaine, puis la date. */
export function dayLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  // Arrondi : un jour de changement d'heure ne dure pas 24 heures.
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS);
  if (days <= 0) return "Aujourd'hui";
  if (days === 1) return "Hier";
  const label =
    days < 7
      ? date.toLocaleDateString("fr-FR", { weekday: "long" })
      : date.toLocaleDateString("fr-FR", {
          day: "numeric",
          month: "long",
          year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
        });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Regroupe une liste déjà triée sous ses jours, sans en changer l'ordre. */
export function groupByDay<T>(items: T[], dateOf: (item: T) => string): { day: string; items: T[] }[] {
  const groups: { day: string; items: T[] }[] = [];
  for (const item of items) {
    const day = dayLabel(dateOf(item));
    const last = groups.at(-1);
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}
