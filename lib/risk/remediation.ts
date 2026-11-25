// Default "how to fix" tips per category. Checks may pass a more specific tip.
import type { RiskCategory, Severity } from "@/lib/risk/types";

const TIPS: Record<RiskCategory, string> = {
  copyright_music:
    "Remove or replace the track with royalty-free / licensed music (YouTube Audio Library, Pixabay Music, Epidemic with a license). Muting the matched range also works.",
  copyright_broadcast:
    "Keep third-party broadcast clips short, add your own commentary over them, and cite the source on screen. Cut long unedited stretches; transformative use is what fair use protects.",
  copyright_stock:
    "Watermarked stock footage means it was not licensed. Buy the clip or swap in a free source (Pexels, Pixabay) without a watermark.",
  copyright_reference:
    "This range matches a clip you registered as copyrighted reference material. Cut it, shorten it heavily, or get a license.",
  licensing_conflict:
    "This video (or something very close) is already on another platform. Don't choose Rumble's Exclusive license for it, or remove the other copy before applying.",
  violence_incitement:
    "Remove calls to harm people or property. Rephrase as reporting or opinion and avoid telling viewers to take violent action.",
  illegal_acts:
    "Cut instructions or encouragement for illegal activity. Reporting on it in a news context is fine; how-to content is not.",
  graphic_gore:
    "Blur or cut graphic injury footage, add a content warning, and keep descriptions non-graphic.",
  doxxing_pii:
    "Blur or bleep the personal details (phone, address, email, ID numbers). Never show a private person's contact or home details.",
  defamation:
    "Stick to verifiable facts with sources, label opinions as opinions, and avoid naming private individuals in accusations.",
  nudity_sexual:
    "Blur or cut the frame(s). Rumble bans sexually explicit content, and the thumbnail must be safe too.",
  profanity:
    "Bleep or trim strong profanity, especially in the first 60 seconds, which advertisers weigh most.",
  spam_solicitation:
    "Remove giveaway, 'DM me', crypto or get-rich wording. Keep the description focused on the video.",
  external_links:
    "Keep only links you own or trust. Expand shortened links and remove affiliate or unknown domains.",
  ad_restricted_keywords:
    "Soften sensitive words in the title and first lines of the description; advertisers filter on them. Keep the topic, change the wording.",
};

export function remediationFor(category: RiskCategory, _severity?: Severity): string {
  return TIPS[category];
}
