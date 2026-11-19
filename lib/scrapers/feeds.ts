export type NewsFeed = {
  category: "Politics" | "Finance" | "Tech" | "Crypto" | "News";
  source: string;
  url: string;
};

export function googleTrendsUrl(geo: string, hours?: number): string {
  const params = new URLSearchParams({ geo });
  if (hours) params.set("hours", String(hours));
  return `https://trends.google.com/trending/rss?${params.toString()}`;
}

export const NEWS_FEEDS: NewsFeed[] = [
  {
    category: "Politics",
    source: "google-news-politics",
    url: "https://news.google.com/rss/headlines/section/topic/POLITICS?hl=en-US&gl=US&ceid=US:en",
  },
  {
    category: "Politics",
    source: "nyt-politics",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml",
  },
  {
    category: "Politics",
    source: "bbc-politics",
    url: "https://feeds.bbci.co.uk/news/politics/rss.xml",
  },
  {
    category: "Finance",
    source: "google-news-business",
    url: "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en",
  },
  {
    category: "Finance",
    source: "nyt-business",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Business.xml",
  },
  {
    category: "Finance",
    source: "bbc-business",
    url: "https://feeds.bbci.co.uk/news/business/rss.xml",
  },
  {
    category: "Tech",
    source: "google-news-tech",
    url: "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-US&gl=US&ceid=US:en",
  },
  {
    category: "Tech",
    source: "nyt-technology",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml",
  },
  {
    category: "Tech",
    source: "arstechnica",
    url: "https://feeds.arstechnica.com/arstechnica/index",
  },
  {
    category: "Crypto",
    source: "coindesk",
    url: "https://www.coindesk.com/arc/outboundfeeds/rss",
  },
  {
    category: "Crypto",
    source: "cointelegraph",
    url: "https://cointelegraph.com/rss",
  },
  {
    category: "Crypto",
    source: "google-news-crypto",
    url: "https://news.google.com/rss/search?q=crypto+OR+bitcoin+OR+ethereum&hl=en-US&gl=US&ceid=US:en",
  },
  {
    category: "News",
    source: "google-news-top",
    url: "https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en",
  },
  {
    category: "News",
    source: "google-news-viral",
    url: "https://news.google.com/rss/search?q=viral+OR+%22goes+viral%22+OR+trending&hl=en-US&gl=US&ceid=US:en",
  },
  {
    category: "News",
    source: "bbc-top",
    url: "https://feeds.bbci.co.uk/news/rss.xml",
  },
  {
    category: "Finance",
    source: "google-news-macro",
    url: "https://news.google.com/rss/search?q=federal+reserve+OR+inflation+OR+recession+OR+treasury&hl=en-US&gl=US&ceid=US:en",
  },
  {
    category: "Tech",
    source: "google-news-ai-drama",
    url: "https://news.google.com/rss/search?q=OpenAI+OR+Nvidia+OR+%22AI%22+lawsuit+OR+scandal&hl=en-US&gl=US&ceid=US:en",
  },
  {
    category: "News",
    source: "google-news-viral-us",
    url: "https://news.google.com/rss/search?q=%22goes+viral%22+OR+%22viral+video%22+when:1d&hl=en-US&gl=US&ceid=US:en",
  },
];

const WOEID: Record<string, number> = {
  US: 23424977,
  GB: 23424975,
  UK: 23424975,
  CA: 23424775,
  AU: 23424748,
  IN: 23424848,
  DE: 23424829,
};

export function woeidForGeo(geo: string): number {
  return WOEID[geo.toUpperCase()] ?? 1;
}
