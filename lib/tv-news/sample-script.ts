/** Short sample used by the CI render. About half a minute of speech plus the open and the outro. */
export const SAMPLE_30_SCRIPT = [
  "Good evening. The fight over what they want to call TrumpCare is now in Washington.",
  "A Senate memo says the subsidy rule changes who pays the bill.",
  'Senator Maria Alvarez said "read the bill before you rename it" on March 3, 2026.',
  "The county map shows 42 rural hospitals watching the vote.",
].join("\n\n");

const BEAT = (index: number) =>
  [
    `They want to call it TrumpCare, and tonight the argument is back in Washington with a new draft on the table ${index}.`,
    `Senator Maria Alvarez said "the bill changes who pays, and the nickname does not" on March ${Math.min(28, 3 + (index % 20))}, 2026.`,
    `The committee report puts the ten-year shift at ${14 + (index % 7)} million people and $${800 + index} billion.`,
    `A leaked memo from the Senate Finance Committee describes the subsidy formula in plain language.`,
    `In Texas the county map shows ${40 + (index % 9)} rural hospitals asking what happens if the vote lands this week.`,
  ].join(" ");

/** Long enough that bumper cards alone cannot carry the 40% b-roll rule. Figures stay inside the text. */
export function trumpCareAcceptanceScript(): string {
  const paragraphs = [
    "They want to call it TrumpCare. Here is what the paper actually says, and where it came from.",
  ];
  for (let index = 0; index < 16; index += 1) {
    paragraphs.push(BEAT(index));
  }
  paragraphs.push(
    "That is the record. The nickname is the marketing. The numbers are the ones printed in the report.",
  );
  return paragraphs.join("\n\n");
}
