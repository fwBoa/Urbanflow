import { latitude, limitParam, longitude } from './query-params';

describe('query-params', () => {
  it('lit les nombres valides', () => {
    expect(latitude('lat', '48.85')).toBe(48.85);
    expect(longitude('lon', '-2.3')).toBe(-2.3);
    expect(limitParam('20', 5)).toBe(20);
  });

  it('applique la valeur par défaut et le plafond', () => {
    expect(limitParam(undefined, 5)).toBe(5);
    expect(limitParam('5000', 5)).toBe(100);
  });

  it.each(['abc', '', ' ', '91', 'NaN', '-95'])('refuse « %s »', (value) => {
    expect(() => latitude('lat', value)).toThrow('"lat"');
  });

  it.each(['abc', '0', '-3'])('refuse la limite « %s »', (value) => {
    expect(() => limitParam(value, 5)).toThrow('"limit"');
  });
});
