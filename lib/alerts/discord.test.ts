import assert from "node:assert/strict";
import test from "node:test";
import { buildDiscordPayload, rumbleSearchUrl } from "./discord";
import { buildTelegramMessage } from "./telegram";

test("alert payloads include the score and a Rumble search link", () => {
  const niche = {
    keyword: "federal reserve rate cut",
    category: "Finance",
    cpmTier: "High",
    cpmMultiplier: 1.5,
    opportunityScore: 91,
    velocity: 84,
    saturation24h: 2,
    maxOutlierRatio: 44.2,
    reasoning: "A small channel is outrunning a large one.",
    titles: ["The rate cut nobody priced in"],
    thumbnailBrief: "Tight crop on a rate chart. Overlay reads Rate cut, face tense.",
  };
  const discord = buildDiscordPayload(niche);
  const embed = discord.embeds[0] as { title: string; url: string; fields: Array<{ name: string; value: string }> };
  assert.match(embed.title, /federal reserve rate cut/);
  assert.equal(embed.url, rumbleSearchUrl(niche.keyword));
  assert.equal(embed.fields.find((field) => field.name === "Opportunity")?.value, "91");
  const telegram = buildTelegramMessage(niche);
  assert.match(telegram, /Score 91/);
  assert.match(telegram, /rumble.com\/search/);
  assert.doesNotMatch(telegram, /<script/);
});
