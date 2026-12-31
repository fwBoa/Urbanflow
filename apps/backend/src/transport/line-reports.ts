import type { RealtimeAlert } from './gtfs-rt.service';
import { detectLineMode } from './gtfs-rt.service';

/** Extraits utiles de la réponse Navitia `line_reports` et `journeys`. */
export interface NavitiaReportLine {
  id?: string;
  name?: string;
  code?: string;
  color?: string;
  commercial_mode?: { name?: string };
  links?: Array<{ type?: string; id?: string }>;
}

export interface NavitiaReportDisruption {
  id?: string;
  cause?: string;
  tags?: string[];
  severity?: { name?: string; effect?: string };
  messages?: Array<{ text?: string; channel?: { types?: string[] } }>;
  application_periods?: Array<{ begin?: string; end?: string }>;
  impacted_objects?: Array<{ pt_object?: { name?: string } }>;
}

export interface NavitiaLineReports {
  line_reports?: Array<{ line?: NavitiaReportLine }>;
  disruptions?: NavitiaReportDisruption[];
}

export interface ElevatorAlert {
  id: string;
  station: string;
  text: string;
}

const ELEVATOR_TAG = 'Ascenseur';
const MAX_PERIODS = 5;
const SUMMARY_LENGTH = 200;

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  eacute: 'é',
  egrave: 'è',
  agrave: 'à',
  ccedil: 'ç',
};

/** HTML de Navitia vers texte simple, en gardant les paragraphes. */
export function htmlToText(html: string | undefined): string {
  if (!html) return '';
  return html
    .replace(/<\s*(br|\/p|\/li|\/div)[^>]*>/gi, '\n')
    .replace(/<[^>]*[a-z/][^>]*>/gi, ' ')
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCodePoint(parseInt(code, 16)),
    )
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name] ?? match)
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, '')
    .replace(/\s*<-?>\s*/g, ' ↔ ')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function message(disruption: NavitiaReportDisruption, channel: string): string {
  const found = disruption.messages?.find((m) =>
    m.channel?.types?.includes(channel),
  );
  return htmlToText(found?.text);
}

/** « RER D : travaux… » → « Travaux… » : la pastille nomme déjà la ligne. */
function cleanTitle(title: string): string {
  const text = title
    .replace(
      /^(ligne|rer|m[ée]tro|tram(way)?|bus)\s*[A-Z]?\d{0,4}[a-z]?\s*[-:]\s*/i,
      '',
    )
    .trim();
  // « 23/11-30/12 », « du 07/12 au 31/12, dès 23h10 » : la période s'affiche à part.
  const undated = text
    .replace(
      /[\s,]*(du )?\d{1,2}(\/\d{2})?\s*(-|au|et)\s*\d{1,2}\/\d{2}.*$/i,
      '',
    )
    .replace(/\s+\d{1,2}\/\d{2}\.?$/, '')
    .trim();
  const value = undated || text || title;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function summarize(text: string): string {
  const flat = text.replace(/\n/g, ' ');
  if (flat.length <= SUMMARY_LENGTH) return flat;
  return `${flat.slice(0, SUMMARY_LENGTH).replace(/\s+\S*$/, '')}…`;
}

/**
 * Niveau réel d'une perturbation. Navitia classe « perturbée » aussi bien une
 * ligne coupée qu'un changement d'horaires pour les vacances : le titre et le
 * début du texte permettent de les distinguer.
 */
export function severityOf(
  disruption: NavitiaReportDisruption,
  title: string,
  body: string,
): RealtimeAlert['severity'] {
  if (
    disruption.cause === 'information' ||
    /adaptation de l.offre|offre de transport|nouvel an|all[ée]g[ée]|horaires (modifi|am[ée]nag)|modification des horaires/i.test(
      title,
    )
  ) {
    return 'info';
  }
  if (/m[ée]t[ée]o|temp[êe]te/i.test(title)) return 'warning';
  if (
    disruption.severity?.effect === 'NO_SERVICE' ||
    /interrompu|interruption/i.test(title) ||
    /^(le )?trafic (est )?interrompu/i.test(body)
  ) {
    return 'severe';
  }
  return 'warning';
}

const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

/**
 * Début réel annoncé par le titre. Navitia déclare « en cours » dès leur
 * publication des perturbations du lendemain : une tempête annoncée la veille
 * faisait passer toutes les lignes pour perturbées.
 */
export function announcedStart(title: string, now: string): string | null {
  const named = /\ble (\d{1,2})(?:er)? ([a-zéû]+)(?: (\d{4}))?/i.exec(title);
  const numeric = /\ble (\d{1,2})\/(\d{1,2})\b/i.exec(title);
  const month = named
    ? MONTHS.indexOf(named[2].toLowerCase()) + 1
    : Number(numeric?.[2] ?? 0);
  if (!month) return null;
  const day = Number(named?.[1] ?? numeric?.[1]);
  const [year, currentMonth] = [
    Number(now.slice(0, 4)),
    Number(now.slice(4, 6)),
  ];
  // « le 1er janvier » lu en décembre désigne l'année suivante.
  const targetYear =
    Number(named?.[3] ?? 0) || (month < currentMonth - 6 ? year + 1 : year);
  const hour = Number(/partir de (\d{1,2})\s*h/i.exec(title)?.[1] ?? 0);
  const pad = (value: number) => String(value).padStart(2, '0');
  const start = `${targetYear}${pad(month)}${pad(day)}T${pad(hour)}0000`;
  return start > now ? start : null;
}

/** « 20261225T030000 » → « 2026-12-25T03:00:00 » : ISO 8601, heure de Paris. */
function isoLocal(stamp: string): string {
  return stamp.replace(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/,
    '$1-$2-$3T$4:$5:$6',
  );
}

/** Lignes et disruptions rapprochées, prêtes pour l'affichage. */
export function toAlerts(
  links: Array<{ disruptionId: string; line: NavitiaReportLine }>,
  disruptions: NavitiaReportDisruption[],
  /** Heure de Paris au format Navitia, comparable en tant que texte. */
  now: string,
): RealtimeAlert[] {
  const byId = new Map(disruptions.map((d) => [d.id, d]));
  const linesOf = new Map<string, Map<string, NavitiaReportLine>>();
  for (const { disruptionId, line } of links) {
    const lines =
      linesOf.get(disruptionId) ?? new Map<string, NavitiaReportLine>();
    lines.set(line.id ?? line.code ?? '', line);
    linesOf.set(disruptionId, lines);
  }

  const alerts: RealtimeAlert[] = [];
  for (const [id, lines] of linesOf) {
    const disruption = byId.get(id);
    if (!disruption || disruption.tags?.includes(ELEVATOR_TAG)) continue;

    const periods = (disruption.application_periods ?? [])
      .map((p) => ({ start: p.begin ?? '', end: p.end ?? '' }))
      .filter((p) => !p.end || p.end >= now)
      .sort((a, b) => a.start.localeCompare(b.start));
    if ((disruption.application_periods?.length ?? 0) > 0 && !periods.length) {
      continue;
    }

    const body = message(disruption, 'web') || message(disruption, 'email');
    const rawTitle =
      message(disruption, 'title') ||
      htmlToText(disruption.messages?.[0]?.text).split('\n')[0] ||
      'Perturbation';
    const announced = announcedStart(rawTitle, now);
    if (announced) {
      // Une période déjà ouverte commence en fait à la date annoncée.
      for (const period of periods) {
        if (period.start < announced) period.start = announced;
      }
      if (periods.length === 0) periods.push({ start: announced, end: '' });
    }
    const affectedLines = [...lines.values()].map((line) => {
      const mode = (line.commercial_mode?.name ?? '').replace(/^Train /, '');
      const code = line.code ?? line.name ?? '';
      return {
        name: `${mode} ${code}`.trim(),
        mode: detectLineMode(`${mode} ${code}`),
        code,
        color: line.color,
        lineId: line.id,
      };
    });

    alerts.push({
      id,
      headerText: cleanTitle(rawTitle),
      descriptionText: body ? summarize(body) : undefined,
      fullText: body || undefined,
      severity: severityOf(disruption, rawTitle, body),
      active:
        periods.length === 0 || periods.some((p) => !p.start || p.start <= now),
      affectedRoutes: affectedLines.map((l) => l.name),
      affectedLines,
      lineId: affectedLines[0]?.lineId,
      activePeriod: periods.slice(0, MAX_PERIODS).map((p) => ({
        start: isoLocal(p.start),
        end: isoLocal(p.end),
      })),
      cause: disruption.cause || undefined,
      effect: disruption.severity?.effect,
    });
  }

  const rank = { severe: 0, warning: 1, info: 2, unknown: 3 };
  return alerts.sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      rank[a.severity] - rank[b.severity],
  );
}

export function alertsFromReports(
  data: NavitiaLineReports,
  now: string,
): RealtimeAlert[] {
  const links = (data.line_reports ?? []).flatMap(({ line }) =>
    (line?.links ?? [])
      .filter((link) => link.type === 'disruption' && link.id)
      .map((link) => ({
        disruptionId: link.id as string,
        line: line as NavitiaReportLine,
      })),
  );
  return toAlerts(links, data.disruptions ?? [], now);
}

/** Ascenseurs en panne, un par emplacement, triés par gare. */
export function elevatorsFromReports(
  data: NavitiaLineReports,
  now: string,
): ElevatorAlert[] {
  const seen = new Set<string>();
  const elevators: ElevatorAlert[] = [];
  for (const d of data.disruptions ?? []) {
    if (!d.tags?.includes(ELEVATOR_TAG)) continue;
    const ongoing = (d.application_periods ?? []).some(
      (p) => (p.begin ?? '') <= now && (!p.end || p.end >= now),
    );
    if (!ongoing) continue;
    const text = message(d, 'web') || message(d, 'title');
    // Le début du texte répète la gare en capitales, puis « Panne de… situé ».
    const place = /situ[ée]e?\s+(.+)$/is.exec(text)?.[1] ?? text;
    // « jusqu'au 2026-07-23 » dépassé : Navitia laisse des pannes réglées.
    const until = /jusqu.au (\d{4})-(\d{2})-(\d{2})/.exec(text);
    if (until && `${until[1]}${until[2]}${until[3]}` < now.slice(0, 8)) {
      continue;
    }
    const station = (d.impacted_objects?.[0]?.pt_object?.name ?? '').replace(
      /\s*\([^)]*\)$/,
      '',
    );
    const key = `${station}|${place}`;
    if (!station || seen.has(key)) continue;
    seen.add(key);
    elevators.push({ id: d.id ?? key, station, text: place });
  }
  return elevators.sort((a, b) => a.station.localeCompare(b.station, 'fr'));
}
