/**
 * The Christmas season of the site's decoration, as a pure date rule.
 *
 * The season runs from the first Sunday of Advent until 6 January. Within it,
 * one Advent candle burns per Advent Sunday that has begun, and all of them
 * from the fourth Advent until the season ends.
 *
 * The rule reads the calendar in Berlin, because the server decides whether
 * the landing page makes room for the candles, and it has to come to the same
 * answer as the browser that draws them. A calendar day rather than a moment
 * is what the rule takes, so nothing here depends on the time zone of the
 * machine it runs on.
 */

/** Number of candles on the Advent wreath, and the count that burns from the fourth Advent on. */
export const ADVENT_CANDLE_COUNT = 4;

/** The time zone whose calendar decides the season. */
const SEASON_TIME_ZONE = "Europe/Berlin";

/** Month number of January, counted from `1`. */
const JANUARY = 1;

/** Month number of December, counted from `1`. */
const DECEMBER = 12;

/** Day of the month of Christmas Day in December. */
const CHRISTMAS_DAY = 25;

/** The last day of January that still belongs to the season, Epiphany. */
const LAST_SEASON_DAY_IN_JANUARY = 6;

/** Days between two Advent Sundays. */
const DAYS_PER_WEEK = 7;

/** `Date.getUTCDay()` value of a Sunday. */
const SUNDAY = 0;

/** Milliseconds in one day, to step through the calendar in whole days. */
const MS_PER_DAY = 86_400_000;

/**
 * One day of the calendar, without a time or a time zone.
 *
 * @property year - The full year, such as `2026`.
 * @property month - The month from `1` (January) to `12` (December).
 * @property day - The day of the month from `1` to `31`.
 */
export interface CalendarDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/**
 * Counts the days from 1 January 1970 to a calendar day.
 *
 * @param calendarDay - The day to count to.
 * @returns The number of whole days, which orders days the way the calendar does.
 */
function dayNumber({ year, month, day }: CalendarDay): number {
  return Date.UTC(year, month - 1, day) / MS_PER_DAY;
}

/**
 * Returns the fourth Sunday of Advent of a year: the last Sunday before
 * Christmas Day, which is 24 December when Christmas falls on a Monday.
 *
 * @param year - The full year, such as `2026`.
 * @returns That Sunday.
 */
export function fourthAdventSunday(year: number): CalendarDay {
  const weekday = new Date(Date.UTC(year, DECEMBER - 1, CHRISTMAS_DAY)).getUTCDay();
  const daysBack = weekday === SUNDAY ? DAYS_PER_WEEK : weekday;
  return { year, month: DECEMBER, day: CHRISTMAS_DAY - daysBack };
}

/**
 * Counts the Advent candles that burn on a day.
 *
 * Returns `0` outside the season, which is the signal that no decoration shows
 * at all. From the first Advent Sunday each begun Advent Sunday lights one
 * more candle, and from the fourth Advent until 6 January all
 * {@link ADVENT_CANDLE_COUNT} burn.
 *
 * @param calendarDay - The day to evaluate.
 * @returns `0` outside the season, otherwise `1` to {@link ADVENT_CANDLE_COUNT}.
 */
export function litAdventCandles(calendarDay: CalendarDay): number {
  if (calendarDay.month === JANUARY) {
    return calendarDay.day <= LAST_SEASON_DAY_IN_JANUARY ? ADVENT_CANDLE_COUNT : 0;
  }
  const today = dayNumber(calendarDay);
  const fourthAdvent = dayNumber(fourthAdventSunday(calendarDay.year));
  let lit = 0;
  for (let weeksBefore = ADVENT_CANDLE_COUNT - 1; weeksBefore >= 0; weeksBefore--) {
    if (today >= fourthAdvent - DAYS_PER_WEEK * weeksBefore) lit++;
  }
  return lit;
}

/**
 * Reads year, month and day of a moment in {@link SEASON_TIME_ZONE}, built
 * once, because a formatter is expensive to build and every page view asks.
 * The locale only decides how the numbers are written, which `formatToParts`
 * takes apart again.
 */
const BERLIN_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: SEASON_TIME_ZONE,
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

/**
 * The calendar day a moment falls on in Berlin.
 *
 * @param moment - Any moment, such as `new Date()`.
 * @returns The day in Berlin, which can differ from the day in UTC around midnight.
 */
export function berlinCalendarDay(moment: Date): CalendarDay {
  const parts = BERLIN_DATE_FORMAT.formatToParts(moment);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  return { year: part("year"), month: part("month"), day: part("day") };
}

/**
 * Counts the Advent candles that burn right now, on the calendar in Berlin.
 *
 * @param moment - The moment to evaluate. Default: now.
 * @returns `0` outside the season, otherwise `1` to {@link ADVENT_CANDLE_COUNT}.
 */
export function adventCandlesNow(moment: Date = new Date()): number {
  return litAdventCandles(berlinCalendarDay(moment));
}
