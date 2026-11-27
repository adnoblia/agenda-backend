import { isClockTime, toClockTime, toMinutes } from './time.js';

describe('clock times', () => {
  it.each([
    ['00:00', 0],
    ['09:30', 570],
    ['23:59', 1439],
    ['24:00', 1440],
  ])('converts %s to %i minutes since midnight', (text, minutes) => {
    expect(toMinutes(text)).toBe(minutes);
  });

  it('round-trips through toClockTime', () => {
    expect(toClockTime(toMinutes('07:05'))).toBe('07:05');
    expect(toClockTime(1440)).toBe('24:00');
  });

  it.each(['9:00', '24:01', '12:60', '12-00', '', 'noon'])('rejects %s', (text) => {
    expect(isClockTime(text)).toBe(false);
    expect(() => toMinutes(text)).toThrow();
  });
});
