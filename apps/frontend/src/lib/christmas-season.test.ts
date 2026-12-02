import { describe, expect, it } from "vitest";

import {
  ADVENT_CANDLE_COUNT,
  berlinCalendarDay,
  fourthAdventSunday,
  litAdventCandles,
} from "./christmas-season";

describe("fourthAdventSunday", () => {
  it("is the Sunday before Christmas", () => {
    expect(fourthAdventSunday(2026)).toEqual({ year: 2026, month: 12, day: 20 });
  });

  it("is December 24 when Christmas falls on a Monday", () => {
    expect(fourthAdventSunday(2023)).toEqual({ year: 2023, month: 12, day: 24 });
  });

  it("is December 18 when Christmas falls on a Sunday", () => {
    expect(fourthAdventSunday(2022)).toEqual({ year: 2022, month: 12, day: 18 });
  });
});

describe("litAdventCandles", () => {
  it("lights nothing on the Saturday before the first Advent", () => {
    expect(litAdventCandles({ year: 2026, month: 11, day: 28 })).toBe(0);
  });

  it("lights one candle from the first Advent", () => {
    expect(litAdventCandles({ year: 2026, month: 11, day: 29 })).toBe(1);
    expect(litAdventCandles({ year: 2026, month: 12, day: 5 })).toBe(1);
  });

  it("lights one more candle on each Advent Sunday", () => {
    expect(litAdventCandles({ year: 2026, month: 12, day: 6 })).toBe(2);
    expect(litAdventCandles({ year: 2026, month: 12, day: 13 })).toBe(3);
    expect(litAdventCandles({ year: 2026, month: 12, day: 20 })).toBe(ADVENT_CANDLE_COUNT);
  });

  it("finds the first Advent in the last days of November and the first of December", () => {
    expect(litAdventCandles({ year: 2023, month: 12, day: 2 })).toBe(0);
    expect(litAdventCandles({ year: 2023, month: 12, day: 3 })).toBe(1);
    expect(litAdventCandles({ year: 2022, month: 11, day: 27 })).toBe(1);
  });

  it("keeps all candles lit over Christmas and New Year until January 6", () => {
    expect(litAdventCandles({ year: 2026, month: 12, day: 25 })).toBe(ADVENT_CANDLE_COUNT);
    expect(litAdventCandles({ year: 2026, month: 12, day: 31 })).toBe(ADVENT_CANDLE_COUNT);
    expect(litAdventCandles({ year: 2027, month: 1, day: 6 })).toBe(ADVENT_CANDLE_COUNT);
  });

  it("ends the season on January 7", () => {
    expect(litAdventCandles({ year: 2027, month: 1, day: 7 })).toBe(0);
  });

  it("is outside the season in summer", () => {
    expect(litAdventCandles({ year: 2026, month: 7, day: 15 })).toBe(0);
  });
});

describe("berlinCalendarDay", () => {
  it("reads the day in Berlin, not in UTC", () => {
    // 23:30 UTC on the Saturday is already the first Advent in Berlin (UTC+1).
    expect(berlinCalendarDay(new Date("2026-11-28T23:30:00Z"))).toEqual({
      year: 2026,
      month: 11,
      day: 29,
    });
  });

  it("stays on the same day before midnight in Berlin", () => {
    expect(berlinCalendarDay(new Date("2026-11-28T22:30:00Z"))).toEqual({
      year: 2026,
      month: 11,
      day: 28,
    });
  });
});
