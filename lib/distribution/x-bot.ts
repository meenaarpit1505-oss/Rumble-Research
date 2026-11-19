export type ViralPost = {
  id: string;
  text: string;
  url: string;
};

export type XReplyDraft = {
  label: string;
  text: string;
  intentUrl: string;
};

export type XPackage = {
  threadHook: string;
  replies: XReplyDraft[];
  rumbleUrl: string;
};

export function xIntentUrl(text: string): string {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text.slice(0, 270))}`;
}

export function buildXPackage(input: { keyword: string; rumbleUrl: string; posts: ViralPost[] }): XPackage {
  const topic = input.keyword.trim();
  const context = input.posts[0]?.text?.replace(/\s+/g, " ").slice(0, 140);
  const threadHook = context
    ? `The posts about ${topic} are circling one clip. The useful version is the disagreement underneath it.`
    : `${topic} is moving faster than the explainers. Here is the part worth filming today.`;
  const followUp = `Full commentary, with the sources named: ${input.rumbleUrl}`;
  const replies = [
    context
      ? `That post assumes the headline is the story. On ${topic}, the headline is the trailer.`
      : `Most replies on ${topic} are reacting to the thumbnail, not the reporting.`,
    followUp,
    `If you only have a minute: what changed in the incentives, not who yelled loudest.`,
    `I would not clip the wire copy. I would clip the sentence where two sources disagree.`,
    context
      ? `Replying under that post: the missing context is why ${topic} pays attention this week.`
      : `The draft replies stay on ${topic}. Nothing here is posted automatically.`,
  ].slice(0, 5);
  return {
    threadHook,
    rumbleUrl: input.rumbleUrl,
    replies: replies.map((text, index) => ({
      label: index === 1 ? "Follow-up with the Rumble link" : `Reply ${index + 1}`,
      text,
      intentUrl: xIntentUrl(text),
    })),
  };
}

export async function fetchViralPosts(keyword: string, token: string): Promise<ViralPost[]> {
  if (!token) return [];
  const query = new URLSearchParams({
    query: `${keyword} -is:retweet lang:en`,
    max_results: "10",
    "tweet.fields": "text,public_metrics",
  });
  const endpoints = [
    `https://api.x.com/2/tweets/search/recent?${query.toString()}`,
    `https://api.twitter.com/2/tweets/search/recent?${query.toString()}`,
  ];
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) continue;
      const payload = (await response.json()) as { data?: Array<{ id?: string; text?: string }> };
      return (payload.data ?? [])
        .filter((post) => post.id && post.text)
        .map((post) => ({
          id: post.id as string,
          text: post.text as string,
          url: `https://x.com/i/web/status/${post.id}`,
        }));
    } catch {
      continue;
    }
  }
  return [];
}
