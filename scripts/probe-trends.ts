import "dotenv/config";
import { ingestTrends } from "../lib/scrapers/trends";

async function main() {
  const drafts = await ingestTrends({
    log: (level, message) => console.log(`[${level}] ${message}`),
  });
  console.log(JSON.stringify(drafts.slice(0, 15), null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
