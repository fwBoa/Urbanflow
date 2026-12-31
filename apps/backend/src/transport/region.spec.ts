import { inRegion } from './region';
import { parseStopTowns } from './stop-towns';

describe('Zone couverte', () => {
  it.each([
    ['Châtelet', 48.8584, 2.347],
    ['Bessancourt', 49.0353, 2.2103],
    ['Provins', 48.5594, 3.299],
    ['Rambouillet', 48.6436, 1.8306],
    ['Malesherbes, terminus du RER D', 48.2956, 2.4],
  ])('comprend %s', (_, lat, lon) => expect(inRegion(lat, lon)).toBe(true));

  it.each([
    ['Lyon', 45.764, 4.8357],
    ['Orléans', 47.9029, 1.909],
    ['Reims', 49.2583, 4.0317],
  ])('ne comprend pas %s', (_, lat, lon) =>
    expect(inRegion(lat, lon)).toBe(false),
  );
});

describe('Communes des arrêts', () => {
  it('lit une commune par arrêt et ignore les lignes vides', () => {
    const towns = parseStopTowns(
      '\ufeffstop_id;nom_commune\r\nIDFM:5318;Bessancourt\r\nIDFM:5318;Bessancourt\r\nIDFM:1;\r\nIDFM:2;"L\'Haÿ-les-Roses"\r\n\r\n',
    );
    expect([...towns]).toEqual([
      ['IDFM:5318', 'Bessancourt'],
      ['IDFM:2', "L'Haÿ-les-Roses"],
    ]);
  });
});
