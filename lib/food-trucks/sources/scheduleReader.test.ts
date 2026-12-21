import { describe, expect, it, vi } from 'vitest';
import { checkStops, readSchedule, type ScheduleReply } from './scheduleReader';

const range = { today: '2026-12-20', until: '2027-02-18', signal: new AbortController().signal };
const stop = (over: Partial<ScheduleReply['stops'][number]> = {}) => ({
  date: '2026-12-23',
  weekday: 'WEDNESDAY',
  place: 'New Belgium',
  address: null,
  start: '12:00',
  end: '19:00',
  ...over,
});
const check = (...stops: ReturnType<typeof stop>[]) => checkStops('Paperhouse', stops, range);

describe('checkStops', () => {
  it('keeps a stop whose date holds up', () => {
    expect(check(stop())).toEqual([
      {
        date: '2026-12-23',
        start: '12:00',
        end: '19:00',
        placeName: 'New Belgium',
        address: undefined,
      },
    ]);
    expect(check(stop({ weekday: null }))).toHaveLength(1);
  });

  it('drops misread dates, dates out of range, repeats and private stops', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(check(stop({ weekday: 'Thursday' }))).toEqual([]);
    expect(check(stop({ date: '2027-02-30', weekday: null }))).toEqual([]);
    expect(check(stop({ date: '2026-12-19', weekday: null }))).toEqual([]);
    expect(check(stop({ date: '2027-02-19', weekday: null }))).toEqual([]);
    expect(check(stop({ place: 'Private event' }))).toEqual([]);
    expect(check(stop(), stop({ place: 'NEW BELGIUM' }))).toHaveLength(1);
  });

  it('keeps times only when they make sense', () => {
    expect(check(stop({ start: '12:00', end: '08:00' }))[0]).toMatchObject({
      start: null,
      end: null,
    });
    expect(check(stop({ start: '18:00', end: '01:00' }))[0]).toMatchObject({ end: '01:00' });
    expect(check(stop({ start: 'noon', end: '20:00' }))[0]).toMatchObject({
      start: null,
      end: '20:00',
    });
  });
});

describe('readSchedule', () => {
  const read = (reply: ScheduleReply | Error, text = 'Schedule: NEW-BELGIUM 12/23') =>
    readSchedule({ truckName: 'Paperhouse', text }, range, () =>
      reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
    );

  it('drops a place that is not written on the page', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stops = [stop(), stop({ place: 'New Belguim' })];
    await expect(read({ isSchedule: true, stops })).resolves.toMatchObject([
      { placeName: 'New Belgium' },
    ]);
  });

  it('finds a place the page spells another way, or shortens', async () => {
    const page =
      'Thursday @ DIATRIBE (4 - 8), Saturday @ Sideways Farm & Brewery, Sunday @ Joe’s & Co';
    const stops = ['Diatribe Brewing', 'Sideways Farm and Brewery', "Joe's and Co"].map((place) =>
      stop({ place })
    );
    const found = await read({ isSchedule: true, stops }, page);
    expect(found.map(({ placeName }) => placeName)).toEqual(stops.map(({ place }) => place));
  });

  it('names a place the same whether or not Claude copies the words in brackets', async () => {
    const page = 'HOME BASE (Across from Waynesville Tire)\nThursday 12/24/26';
    for (const place of ['Home Base', 'Home Base (Across from Waynesville Tire)']) {
      await expect(
        read({ isSchedule: true, stops: [stop({ place })] }, page)
      ).resolves.toMatchObject([{ placeName: 'Home Base (Across from Waynesville Tire)' }]);
    }
  });

  it('returns nothing for a schedule that is over, and throws when there is none', async () => {
    await expect(read({ isSchedule: true, stops: [] })).resolves.toEqual([]);
    await expect(read({ isSchedule: false, stops: [] })).rejects.toThrow(/no schedule/);
    await expect(read(new Error('model down'))).rejects.toThrow('model down');
    await expect(readSchedule({ truckName: 'Paperhouse' }, range)).rejects.toThrow(
      /nothing to read/
    );
  });
});
