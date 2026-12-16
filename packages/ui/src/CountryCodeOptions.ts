import { EUROPEAN_COUNTRY_CODES, countryName } from "@lmaa/shared";

export interface CountryCodeOption {
  code: string;
  flag: string;
  name: string;
}

export function createDefaultCountryCodeOptions(
  locale: "de" | "en" = "de",
): ReadonlyArray<CountryCodeOption> {
  return EUROPEAN_COUNTRY_CODES.map((code) => ({
    code,
    flag: countryFlag(code),
    name: countryName(code, locale),
  })).sort((left, right) => left.name.localeCompare(right.name, locale));
}

function countryFlag(countryCode: string): string {
  if (!countryCode || countryCode.length !== 2) return "🌐";
  const offset = 127397;
  return String.fromCodePoint(
    countryCode.toUpperCase().charCodeAt(0) + offset,
    countryCode.toUpperCase().charCodeAt(1) + offset,
  );
}
