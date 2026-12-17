import { cairoDateString, cairoDayBounds } from './cairo-date';

describe('Cairo date helpers', () => {
  it('uses the Cairo calendar date when determining the day range', () => {
    const date = new Date('2026-12-17T22:30:00.000Z');

    expect(cairoDateString(date)).toBe('2026-12-18');
    expect(cairoDayBounds('2026-12-18')).toEqual({
      start: new Date('2026-12-17T22:00:00.000Z'),
      end: new Date('2026-12-18T22:00:00.000Z'),
    });
  });
});
