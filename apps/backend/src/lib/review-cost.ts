import type { ReviewCost, ReviewUsage } from "@lmaa/shared";

/**
 * Nano-units per whole currency unit.
 *
 * @remarks
 * All review amounts are counted in nano-units of the rate card's currency and
 * held as `bigint`. Provider rates are fractions of a cent per token, and
 * binary floating point cannot represent them exactly, so a repeated
 * calculation would drift.
 */
export const NANO_PER_UNIT = 1_000_000_000n;

const TOKENS_PER_MILLION = 1_000_000n;

/**
 * Prices for one model, in nano-units of {@link ReviewRateCard.currency}.
 */
export interface ReviewRateCardPrices {
  /** Price of one million input tokens that were not served from the cache. */
  inputPerMillion: bigint;
  /** Price of one million tokens written to the default five-minute cache. */
  cacheWritePerMillion: bigint;
  /** Price of one million input tokens served from the provider's cache. */
  cacheReadPerMillion: bigint;
  /** Price of one million output tokens, which includes thinking tokens. */
  outputPerMillion: bigint;
  /** Price of a single provider-hosted web search. */
  perWebSearch: bigint;
}

/**
 * An effective-dated set of provider prices.
 *
 * @remarks
 * A price change creates a new version rather than editing this one, so a check
 * costed under an older version keeps the amount it was finalized with. The
 * conversion rate is pinned the same way and for the same reason: without it,
 * the euro figure of a check finished last month would drift with the exchange
 * rate every time somebody opened the page.
 */
export interface ReviewRateCard {
  version: string;
  /** Currency the provider bills in, which is what the stored amount counts. */
  currency: string;
  /** ISO 8601 date from which these prices and this conversion apply. */
  effectiveFrom: string;
  prices: Record<string, ReviewRateCardPrices>;
  /** Multiple of the input price for one-hour writes on cards that distinguish cache durations. */
  cacheWrite1hMultiplier?: bigint;
  /** Currency amounts are shown in. */
  displayCurrency: string;
  /** Nano-units of {@link ReviewRateCard.displayCurrency} for one whole unit of {@link ReviewRateCard.currency}. */
  displayRateNano: bigint;
}

/** One Anthropic-hosted web search, at 10 USD per thousand. */
const ANTHROPIC_PER_WEB_SEARCH_NANO = 10_000_000n;

/**
 * The rules that turn a model's input and output rates into a full price row.
 */
interface ReviewPriceDerivation {
  /**
   * Cost of a five-minute cache write as a percentage of the input rate.
   */
  cacheWritePercent: bigint;
  /** Cost of a cache read as a percentage of the input rate. */
  cacheReadPercent: bigint;
  /** Price of one provider-hosted web search, in nano-units. */
  perWebSearch: bigint;
}

/**
 * Builds one model's prices from its published input and output rates.
 *
 * @param inputPerMillionUsd - Price of one million input tokens, in USD.
 * @param outputPerMillionUsd - Price of one million output tokens, in USD.
 * @param derivation - The provider's rules for the rates it does not publish
 * per model.
 * @returns The four token rates and the search rate.
 *
 * @remarks
 * Deriving the cache rates means a new model needs its two published figures
 * and nothing else, and the two derived ones cannot be mistyped.
 */
function pricesFor(
  inputPerMillionUsd: number,
  outputPerMillionUsd: number,
  derivation: ReviewPriceDerivation,
): ReviewRateCardPrices {
  const input = BigInt(Math.round(inputPerMillionUsd * 1_000_000_000));
  return {
    inputPerMillion: input,
    cacheWritePerMillion: (input * derivation.cacheWritePercent) / 100n,
    cacheReadPerMillion: (input * derivation.cacheReadPercent) / 100n,
    outputPerMillion: BigInt(Math.round(outputPerMillionUsd * 1_000_000_000)),
    perWebSearch: derivation.perWebSearch,
  };
}

/** Anthropic charges a quarter more for a cache write than for fresh input. */
const ANTHROPIC_DERIVATION: ReviewPriceDerivation = {
  cacheWritePercent: 125n,
  cacheReadPercent: 10n,
  perWebSearch: ANTHROPIC_PER_WEB_SEARCH_NANO,
};

/**
 * Prices published by Anthropic, as of 2026-08-15.
 *
 * @remarks
 * Kept for amounts already recorded under this version.
 *
 * Sonnet 5 is listed at its regular rate rather than at the introductory one
 * that runs to 2026-08-31, so an amount is never lower than what was billed.
 *
 * Thinking tokens are already counted in the provider's output token figure, so
 * they are recorded for the audit trail and never priced a second time. Fetching
 * a page carries no fee of its own beyond the tokens its content occupies.
 */
const REVIEW_RATE_CARD_V1: ReviewRateCard = {
  version: "anthropic-2026-08-15",
  currency: "USD",
  effectiveFrom: "2026-08-15",
  // 1 USD was 0.865 EUR on 2026-08-15. Pinned rather than fetched, because a
  // live rate would silently restate what a finished check cost.
  displayCurrency: "EUR",
  displayRateNano: 865_000_000n,
  prices: {
    "claude-fable-5": pricesFor(10, 50, ANTHROPIC_DERIVATION),
    "claude-opus-5": pricesFor(5, 25, ANTHROPIC_DERIVATION),
    "claude-opus-4-8": pricesFor(5, 25, ANTHROPIC_DERIVATION),
    "claude-opus-4-7": pricesFor(5, 25, ANTHROPIC_DERIVATION),
    "claude-opus-4-6": pricesFor(5, 25, ANTHROPIC_DERIVATION),
    "claude-sonnet-5": pricesFor(3, 15, ANTHROPIC_DERIVATION),
    "claude-sonnet-4-6": pricesFor(3, 15, ANTHROPIC_DERIVATION),
    "claude-haiku-4-5": pricesFor(1, 5, ANTHROPIC_DERIVATION),
  },
};

/**
 * Anthropic's batch discount applies to token prices including both cache
 * durations. Web searches keep their per-call price. Opus 5.5 charges 5% of
 * its input rate for cache reads. See https://platform.claude.com/docs/en/about-claude/pricing
 */
const REVIEW_RATE_CARD_V2: ReviewRateCard = {
  ...REVIEW_RATE_CARD_V1,
  version: "anthropic-2026-12-18",
  effectiveFrom: "2026-12-18",
  cacheWrite1hMultiplier: 2n,
  prices: {
    ...REVIEW_RATE_CARD_V1.prices,
    "claude-opus-5-5": pricesFor(4, 20, { ...ANTHROPIC_DERIVATION, cacheReadPercent: 5n }),
  },
};

/** Current Sonnet rates for new checks. Earlier checks retain their original price card. */
const REVIEW_RATE_CARD_V3: ReviewRateCard = {
  ...REVIEW_RATE_CARD_V2,
  version: "anthropic-2026-12-18.2",
  prices: {
    ...REVIEW_RATE_CARD_V2.prices,
    "claude-sonnet-5": pricesFor(2, 10, ANTHROPIC_DERIVATION),
    "claude-sonnet-5-5": pricesFor(2, 10, { ...ANTHROPIC_DERIVATION, cacheReadPercent: 5n }),
  },
};

/**
 * Mistral charged no surcharge for a cache write, and 30 USD per thousand
 * searches.
 */
const MISTRAL_DERIVATION: ReviewPriceDerivation = {
  cacheWritePercent: 100n,
  cacheReadPercent: 10n,
  perWebSearch: 30_000_000n,
};

/**
 * Prices Mistral published on 2026-09-03, kept only to convert what was spent.
 *
 * @remarks
 * Mistral is no longer a provider a check can run on. Checks did run on it
 * whilst it was, and each of their amounts names this version as the one it was
 * produced under, so the card stays in {@link REVIEW_RATE_CARDS} and converts
 * them. It is absent from {@link CURRENT_REVIEW_RATE_CARDS}, so nothing new is
 * priced against it.
 *
 * The cache rates never applied in practice, because Mistral reported a prompt
 * token count and nothing that separated a cached token from a fresh one.
 */
const MISTRAL_RATE_CARD_V1: ReviewRateCard = {
  version: "mistral-2026-09-03",
  currency: "USD",
  effectiveFrom: "2026-09-03",
  displayCurrency: "EUR",
  displayRateNano: 865_000_000n,
  prices: {
    "mistral-large-2512": pricesFor(0.5, 1.5, MISTRAL_DERIVATION),
    "mistral-large-latest": pricesFor(0.5, 1.5, MISTRAL_DERIVATION),
    "mistral-medium-2604": pricesFor(1.5, 7.5, MISTRAL_DERIVATION),
    "mistral-medium-latest": pricesFor(1.5, 7.5, MISTRAL_DERIVATION),
  },
};

/**
 * The cards new checks are costed against.
 *
 * @remarks
 * A card is versioned on its own, so a price change creates a new one and
 * leaves every finished amount alone.
 */
const CURRENT_REVIEW_RATE_CARDS: readonly ReviewRateCard[] = [REVIEW_RATE_CARD_V3];

/**
 * The card used where no model is in hand.
 *
 * @remarks
 * Only its currency and its conversion rate are read this way. Anything that
 * prices actual usage goes through {@link reviewRateCardFor} instead, because
 * that answer depends on the model.
 */
export const DEFAULT_REVIEW_RATE_CARD = REVIEW_RATE_CARD_V3;

/**
 * Finds the current card that prices a model.
 *
 * @param model - Model identifier as its provider names it.
 * @returns The card holding its prices, or `undefined` when none does.
 *
 * @remarks
 * A retired model is not found here, which is what keeps it out of the settings
 * and stops a check being costed at zero on it.
 */
function reviewRateCardFor(model: string): ReviewRateCard | undefined {
  return CURRENT_REVIEW_RATE_CARDS.find((card) => card.prices[model] !== undefined);
}

/**
 * Whether any current rate card can price a model.
 *
 * @param model - Model identifier as its provider names it.
 * @returns `true` when prices exist for it.
 *
 * @remarks
 * Asked before a model is offered as a setting, because a model without prices
 * is costed at zero and is then invisible to both the overview and the daily
 * ceiling.
 */
export function hasReviewPrices(model: string): boolean {
  return reviewRateCardFor(model) !== undefined;
}

/**
 * Every rate card that has ever priced a check, by version.
 *
 * @remarks
 * A finished amount names the version that produced it, and that version is
 * looked up here to convert it. Dropping an old card from this map would leave
 * the amounts it produced unconvertible, so entries are added and never
 * removed.
 */
const REVIEW_RATE_CARDS: Readonly<Record<string, ReviewRateCard>> = {
  [REVIEW_RATE_CARD_V1.version]: REVIEW_RATE_CARD_V1,
  [REVIEW_RATE_CARD_V2.version]: REVIEW_RATE_CARD_V2,
  [REVIEW_RATE_CARD_V3.version]: REVIEW_RATE_CARD_V3,
  [MISTRAL_RATE_CARD_V1.version]: MISTRAL_RATE_CARD_V1,
};

/**
 * Looks up the rate card an amount was produced under.
 *
 * @param version - Version the amount names.
 * @returns The card, or `undefined` when it is not known here.
 */
function findReviewRateCard(version: string): ReviewRateCard | undefined {
  return REVIEW_RATE_CARDS[version];
}

/**
 * An amount converted into the currency it is shown in.
 */
export interface ReviewDisplayAmount {
  /** Total in nano-units of {@link ReviewDisplayAmount.currency}. */
  totalNano: string;
  currency: string;
}

/**
 * Converts an amount into the currency it is shown in.
 *
 * @param cost - The amount, in the currency the provider billed.
 * @returns The converted amount, or the original when its rate card is unknown.
 *
 * @remarks
 * The conversion uses the rate pinned in the card the amount was produced
 * under, not today's rate, so what a check cost stays what it cost.
 */
export function toReviewDisplayAmount(cost: ReviewCost): ReviewDisplayAmount {
  const rateCard = findReviewRateCard(cost.rateCardVersion);
  if (!rateCard) return { totalNano: cost.totalNano, currency: cost.currency };

  const converted = (BigInt(cost.totalNano) * rateCard.displayRateNano) / NANO_PER_UNIT;
  return { totalNano: converted.toString(), currency: rateCard.displayCurrency };
}

function priceTokens(tokens: number | undefined, perMillion: bigint): bigint {
  if (tokens === undefined || tokens <= 0) return 0n;
  return (BigInt(Math.round(tokens)) * perMillion) / TOKENS_PER_MILLION;
}

/**
 * How a run was submitted, which decides what the provider charges for it.
 *
 * @remarks
 * The batch discount halves token charges. Web searches cost the same in both modes.
 */
export type ReviewBilling = "standard" | "batch";

/**
 * Prices one attempt's usage against a rate card.
 *
 * @param usage - Token counts and tool calls the provider reported.
 * @param model - Model the attempt ran on, used to select the prices.
 * @param rateCard - Rate card to price against; defaults to the current card
 * of whichever provider publishes the model.
 * @param billing - How the request was submitted.
 * @returns The amount, the rate card that produced it, and whether it is complete.
 *
 * @remarks
 * A dimension the provider did not report is listed in
 * {@link ReviewCost.missingDimensions} and leaves the amount marked incomplete.
 * Treating a missing figure as zero would produce an amount that looks final
 * and is too low, which is the one outcome worth preventing here.
 *
 * An unknown model has no prices at all. The result is then zero and
 * incomplete, never an amount derived from a different model's rates.
 */
export function calculateReviewCost(
  usage: ReviewUsage,
  model: string,
  rateCard: ReviewRateCard = reviewRateCardFor(model) ?? DEFAULT_REVIEW_RATE_CARD,
  billing: ReviewBilling = "standard",
): ReviewCost {
  const prices = rateCard.prices[model];
  if (!prices) {
    return {
      totalNano: "0",
      currency: rateCard.currency,
      rateCardVersion: rateCard.version,
      complete: false,
      missingDimensions: [`rateCard:${model}`],
    };
  }

  const missingDimensions: string[] = [];
  if (usage.inputTokens === undefined) missingDimensions.push("inputTokens");
  if (usage.outputTokens === undefined) missingDimensions.push("outputTokens");

  // Before the API's duration breakdown was recorded, review batches requested
  // a one-hour cache and standard requests used the default five minutes.
  const writes = usage.cacheWriteTokens ?? 0;
  const hourlyWrites = rateCard.cacheWrite1hMultiplier
    ? (usage.cacheWrite1hTokens ?? (billing === "batch" ? writes : 0))
    : 0;
  const tokens =
    priceTokens(usage.inputTokens, prices.inputPerMillion) +
    priceTokens(writes - hourlyWrites, prices.cacheWritePerMillion) +
    priceTokens(hourlyWrites, prices.inputPerMillion * (rateCard.cacheWrite1hMultiplier ?? 0n)) +
    priceTokens(usage.cachedInputTokens, prices.cacheReadPerMillion) +
    priceTokens(usage.outputTokens, prices.outputPerMillion);
  const searches = BigInt(Math.max(0, Math.round(usage.webSearchCalls ?? 0))) * prices.perWebSearch;

  return {
    totalNano: ((billing === "batch" ? tokens / 2n : tokens) + searches).toString(),
    currency: rateCard.currency,
    rateCardVersion: rateCard.version,
    complete: missingDimensions.length === 0,
    missingDimensions,
  };
}

/**
 * Adds up the token counts of several attempts.
 *
 * @param usages - Usage of every attempt belonging to one check.
 * @returns One usage record covering all of them.
 *
 * @remarks
 * A dimension stays absent in the sum when no attempt reported it, so the
 * aggregate cost is marked incomplete for the same reason the attempt was.
 */
export function sumReviewUsage(usages: readonly ReviewUsage[]): ReviewUsage {
  const keys = [
    "inputTokens",
    "cacheWriteTokens",
    "cacheWrite1hTokens",
    "cachedInputTokens",
    "outputTokens",
    "reasoningTokens",
    "webSearchCalls",
    "toolCalls",
  ] as const;

  const total: ReviewUsage = {};
  for (const key of keys) {
    const values = usages.map((usage) => usage[key]).filter((value) => value !== undefined);
    if (values.length > 0) {
      total[key] = values.reduce((sum, value) => sum + value, 0);
    }
  }
  return total;
}

/**
 * Adds up the amounts of several attempts.
 *
 * @param costs - Cost of every attempt belonging to one check.
 * @returns The summed amount, incomplete when any part of it was.
 *
 * @remarks
 * Amounts from different currencies or rate card versions are not comparable,
 * so a mismatch marks the total incomplete and names what differed instead of
 * quietly adding two figures that do not belong together.
 */
export function sumReviewCosts(costs: readonly ReviewCost[]): ReviewCost {
  if (costs.length === 0) {
    return {
      totalNano: "0",
      currency: DEFAULT_REVIEW_RATE_CARD.currency,
      rateCardVersion: DEFAULT_REVIEW_RATE_CARD.version,
      complete: true,
      missingDimensions: [],
    };
  }

  const first = costs[0];
  const missingDimensions = new Set<string>();
  let total = 0n;

  for (const cost of costs) {
    total += BigInt(cost.totalNano);
    for (const dimension of cost.missingDimensions) missingDimensions.add(dimension);
    if (cost.currency !== first.currency) missingDimensions.add(`currency:${cost.currency}`);
    if (cost.rateCardVersion !== first.rateCardVersion) {
      missingDimensions.add(`rateCard:${cost.rateCardVersion}`);
    }
  }

  return {
    totalNano: total.toString(),
    currency: first.currency,
    rateCardVersion: first.rateCardVersion,
    complete: missingDimensions.size === 0,
    missingDimensions: Array.from(missingDimensions),
  };
}

/**
 * Renders an amount for a human reader.
 *
 * @param cost - Amount to render.
 * @returns The amount in the display currency, marked when it is incomplete.
 *
 * @remarks
 * An incomplete amount is never rendered as a plain figure. It says so, because
 * a reader who sees `0,42 EUR` has no way of telling that a billable dimension
 * was missing from it.
 */
export function formatReviewCost(cost: ReviewCost): string {
  const display = toReviewDisplayAmount(cost);
  const units = Number(BigInt(display.totalNano)) / Number(NANO_PER_UNIT);
  const rendered = `${units.toLocaleString("de-DE", {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  })} ${display.currency}`;
  return cost.complete ? rendered : `${rendered} (unvollständig)`;
}

/**
 * Converts a ceiling given in whole display-currency units into the billed
 * currency, in nano-units.
 *
 * @param units - Ceiling as configured, for example `2` for two euros.
 * @param rateCard - Card whose rate converts it; defaults to the current one.
 * @returns The ceiling in nano-units of the billed currency.
 *
 * @remarks
 * A ceiling is entered in the currency the operator thinks in and compared
 * against amounts in the currency the provider bills, so it is converted once,
 * here. A ceiling looks forward, so it is converted at a current rate rather
 * than at whichever one an old amount was pinned to. Which current card that
 * comes from does not matter, because they agree on the currency and the rate.
 */
export function costLimitToNano(
  units: number,
  rateCard: ReviewRateCard = DEFAULT_REVIEW_RATE_CARD,
): bigint {
  const displayNano = BigInt(Math.round(units * Number(NANO_PER_UNIT)));
  return (displayNano * NANO_PER_UNIT) / rateCard.displayRateNano;
}
