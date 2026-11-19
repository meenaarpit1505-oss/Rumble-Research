import { titleCase } from "@/lib/utils";

export type TitleVariant = {
  title: string;
  thumbnailBrief: string;
};

export type VariantPair = {
  a: TitleVariant;
  b: TitleVariant;
};

export function localVariants(keyword: string, patternNotes: string): VariantPair {
  const topic = titleCase(keyword);
  const note = patternNotes.trim() || "Tight crop, high contrast, three to five words of overlay.";
  return {
    a: {
      title: `${topic}: what the headlines leave out`.slice(0, 90),
      thumbnailBrief: `Variant A. Close crop, subject on the left, one chart or document on the right. Overlay the first two words of "${topic}" in cream type. ${note}`,
    },
    b: {
      title: `The ${topic} shift that landed overnight`.slice(0, 90),
      thumbnailBrief: `Variant B. Wider desk frame, cooler palette, a single number in the corner. Overlay "Overnight" in heavy type. ${note}`,
    },
  };
}

export function patternBrief(records: Array<{ framing: string; palette: string; textStyle: string }>): string {
  if (records.length === 0) {
    return "No homepage patterns are stored yet. Use a tight crop, a high-contrast palette, and a short overlay.";
  }
  const latest = records[0];
  return `Homepage pattern: ${latest.framing} Palette ${latest.palette}. Type: ${latest.textStyle}.`;
}
