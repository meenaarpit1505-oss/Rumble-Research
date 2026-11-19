export const CPM_CATEGORIES = [
  "Finance",
  "News",
  "Politics",
  "Tech",
  "Crypto",
  "Gaming",
  "Memes",
  "Sports",
  "Health",
  "Lifestyle",
  "Other",
] as const;

export type CpmCategory = (typeof CPM_CATEGORIES)[number];
export type CpmTier = "High" | "Medium" | "Low";

export type Classification = {
  category: CpmCategory;
  cpmTier: CpmTier;
  cpmMultiplier: number;
  reasoning: string;
  source: "model" | "keywords";
};

type Rule = { category: CpmCategory; pattern: RegExp };

const RULES: Rule[] = [
  {
    category: "Gaming",
    pattern:
      /\b(gameplay|gaming|minecraft|fortnite|roblox|valorant|twitch|xbox|playstation|nintendo|esports|speedrun)\b/i,
  },
  {
    category: "Memes",
    pattern: /\b(memes?|funny|prank|tiktok|shitpost|viral challenge)\b/i,
  },
  {
    category: "Crypto",
    pattern: /\b(bitcoin|btc|ethereum|eth|crypto|solana|xrp|stablecoin|blockchain|defi|altcoin)\b/i,
  },
  {
    category: "Tech",
    pattern:
      /\b(apple|google|microsoft|nvidia|openai|chatgpt|anthropic|artificial intelligence|\bai\b|chip|semiconductor|iphone|android|tesla|startup|software|cybersecurity)\b/i,
  },
  {
    category: "Politics",
    pattern:
      /\b(election|congress|senate|house of representatives|white house|trump|biden|harris|democrat|republican|scotus|supreme court|governor|impeach|ballot|midterms?|campaign|legislation)\b/i,
  },
  {
    category: "Finance",
    pattern:
      /\b(stocks?|nasdaq|s&p|dow jones|federal reserve|interest rates?|rate cut|rate hike|inflation|cpi|earnings|wall street|mortgage|bonds?|yields?|recession|gdp|tariffs?|ipo|hedge fund|oil prices?|gold prices?|etf|bank run)\b/i,
  },
  {
    category: "News",
    pattern:
      /\b(breaking|war|israel|gaza|ukraine|hurricane|earthquake|wildfire|shooting|plane crash|killed|dies|arrested|indicted|hostage)\b/i,
  },
  {
    category: "Sports",
    pattern:
      /\b(nfl|nba|mlb|nhl|ufc|fifa|premier league|touchdown|playoffs?|world series|super bowl|world cup|score)\b/i,
  },
  {
    category: "Health",
    pattern: /\b(fda|vaccine|ozempic|cancer|covid|medicare|weight loss|outbreak|diabetes)\b/i,
  },
  {
    category: "Lifestyle",
    pattern: /\b(recipe|wedding|fashion|travel|celebrity|relationship|parenting)\b/i,
  },
];

const HINTS: Record<string, CpmCategory> = {
  finance: "Finance",
  business: "Finance",
  politics: "Politics",
  news: "News",
  tech: "Tech",
  technology: "Tech",
  crypto: "Crypto",
  gaming: "Gaming",
  memes: "Memes",
  sports: "Sports",
  health: "Health",
  lifestyle: "Lifestyle",
};

export function multiplierForTier(tier: CpmTier): number {
  if (tier === "High") return 1.5;
  if (tier === "Low") return 0.6;
  return 1;
}

export function tierFromCategory(category: string): CpmTier {
  const normalized = category.trim().toLowerCase();
  if (["finance", "news", "politics", "tech", "technology", "business"].includes(normalized)) return "High";
  if (["gaming", "memes", "meme"].includes(normalized)) return "Low";
  return "Medium";
}

export function normalizeCategory(value: string | null | undefined): CpmCategory {
  if (!value) return "Other";
  const hit = CPM_CATEGORIES.find((category) => category.toLowerCase() === value.trim().toLowerCase());
  return hit ?? "Other";
}

export function classifyKeyword(keyword: string, categoryHint?: string | null): Classification {
  const hint = categoryHint ? HINTS[categoryHint.trim().toLowerCase()] : undefined;
  const rule = RULES.find((candidate) => candidate.pattern.test(keyword));
  const category = rule?.category ?? hint ?? "Other";
  const cpmTier = tierFromCategory(category);
  const cpmMultiplier = multiplierForTier(cpmTier);
  const why = rule
    ? `The keyword matches the ${category.toLowerCase()} lexicon.`
    : hint
      ? `No keyword rule matched, so the ${hint.toLowerCase()} feed category was used.`
      : "No keyword rule or feed category matched, so this stays in Other.";
  return {
    category,
    cpmTier,
    cpmMultiplier,
    source: "keywords",
    reasoning: `${why} Local CPM tier is ${cpmTier} (${cpmMultiplier.toFixed(1)}x). Finance, news, politics, and tech pay the high multiplier. Gaming and memes pay the low one.`,
  };
}
