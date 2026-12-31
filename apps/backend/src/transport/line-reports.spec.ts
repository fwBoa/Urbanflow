import {
  alertsFromReports,
  elevatorsFromReports,
  htmlToText,
  type NavitiaReportDisruption,
} from './line-reports';

const NOW = '20261231T120000';

const disruption = (
  over: Partial<NavitiaReportDisruption> & { title?: string; web?: string },
): NavitiaReportDisruption => {
  const { title = 'Trafic ralenti', web = '', ...rest } = over;
  return {
    id: 'd1',
    cause: 'perturbation',
    severity: { name: 'perturbée', effect: 'SIGNIFICANT_DELAYS' },
    messages: [
      { text: web, channel: { types: ['web'] } },
      { text: title, channel: { types: ['title'] } },
    ],
    application_periods: [{ begin: '20261231T080000', end: '20261231T200000' }],
    ...rest,
  };
};

const report = (d: NavitiaReportDisruption, codes = ['A']) =>
  alertsFromReports(
    {
      line_reports: codes.map((code) => ({
        line: {
          id: `line:IDFM:${code}`,
          code,
          commercial_mode: { name: 'RER' },
          links: [{ type: 'disruption', id: d.id }],
        },
      })),
      disruptions: [d],
    },
    NOW,
  );

describe('alertsFromReports', () => {
  it('rattache une perturbation à toutes ses lignes', () => {
    const [alert, ...others] = report(disruption({}), ['A', 'B']);
    expect(others).toHaveLength(0);
    expect(alert.affectedRoutes).toEqual(['RER A', 'RER B']);
    expect(alert.active).toBe(true);
  });

  it.each([
    ['RER B: Interruption Antony <> Le Guichet', '', 'severe'],
    ['Accident', '<p>Trafic interrompu entre Antony et Massy</p>', 'severe'],
    ['Alerte météo - Tempête Eric interruption le 1er janvier', '', 'warning'],
    ["RER A- Adaptation de l'offre de transport", '', 'info'],
    ['Nouvel An 2027 : offre de transport toute la nuit', '', 'info'],
  ])('évalue « %s »', (title, web, expected) => {
    expect(report(disruption({ title, web }))[0].severity).toBe(expected);
  });

  it('retire du titre la ligne, déjà affichée en pastille', () => {
    const title = 'RER B: Interruption Antony <> Le Guichet';
    expect(report(disruption({ title }))[0].headerText).toBe(
      'Interruption Antony ↔ Le Guichet',
    );
  });

  it.each([
    [
      'RER D : Creil <> Paris Nord du 07/12au 31/12, dès 23h10.',
      'Creil ↔ Paris Nord',
    ],
    [
      'Ligne J : Issou <-> Mantes-la-Jolie 23/11-30/12',
      'Issou ↔ Mantes-la-Jolie',
    ],
    ['Ligne R : Paris Lyon <-> Montereau 30/12', 'Paris Lyon ↔ Montereau'],
    [
      'Étoile non desservie le 31/12 partir de 14h',
      'Étoile non desservie le 31/12 partir de 14h',
    ],
  ])('allège « %s »', (title, expected) => {
    expect(report(disruption({ title }))[0].headerText).toBe(expected);
  });

  it('écarte le passé et signale ce qui est à venir', () => {
    const past = [{ begin: '20261230T080000', end: '20261231T110000' }];
    expect(report(disruption({ application_periods: past }))).toHaveLength(0);

    const tonight = [{ begin: '20261231T224500', end: '20270101T030000' }];
    expect(report(disruption({ application_periods: tonight }))[0].active).toBe(
      false,
    );
  });

  it.each([
    ['Alerte météo - Tempête Eric le 1er janvier', false],
    ['Étoile non desservie le 31/12 partir de 14h', false],
    ['Étoile non desservie le 31/12 partir de 10h', true],
    ['Trafic perturbé le 31 décembre', true],
  ])('situe « %s » dans le temps', (title, active) => {
    const [alert] = report(
      disruption({
        title,
        application_periods: [
          { begin: '20261230T080000', end: '20270102T030000' },
        ],
      }),
    );
    expect(alert.active).toBe(active);
  });

  it('laisse les ascenseurs de côté', () => {
    expect(report(disruption({ tags: ['Ascenseur'] }))).toHaveLength(0);
  });
});

describe('elevatorsFromReports', () => {
  const elevator = (web: string) =>
    elevatorsFromReports(
      {
        disruptions: [
          disruption({
            tags: ['Ascenseur'],
            web,
            impacted_objects: [{ pt_object: { name: 'Auber (Paris)' } }],
          }),
        ],
      },
      NOW,
    );

  it("donne la gare et l'emplacement", () => {
    expect(
      elevator("Auber Panne de l'ascenseur situé Mezzanine <> Quai 1"),
    ).toMatchObject([{ station: 'Auber', text: 'Mezzanine ↔ Quai 1' }]);
  });

  it('écarte une panne dont la date de fin est dépassée', () => {
    expect(
      elevator("Panne ascenseur jusqu'au 2026-07-23 situé Quai 1"),
    ).toHaveLength(0);
  });
});

it('htmlToText garde les paragraphes et décode les entités', () => {
  expect(htmlToText('<p>Temp&#234;te&nbsp;<b>Eric</b></p><br>Vendredi')).toBe(
    'Tempête Eric\nVendredi',
  );
});
