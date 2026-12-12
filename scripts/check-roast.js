// Sends a sample league to Claude and prints the roasts. Writes nothing to the database.
// Usage: node --env-file=.env scripts/check-roast.js [mild|medium|spicy]
import { callClaude } from "../src/roast.js";
const level = process.argv[2] || "medium";
const prompt = `League: Test League
Tone: ${level}

Newly finished games:
- Cure Bowl: Navy 10, Georgia 31. Winner: Georgia. Line was UGA -7.5.

Standings (out of 47 games):
- user_id 1, Zac: rank 1, 47 pts, 1-0, max possible 1128
    Cure Bowl: picked Georgia at 47 confidence, RIGHT
- user_id 2, Uncle Ray: rank 2, 0 pts, 0-1, max possible 1081
    Cure Bowl: picked Navy at 46 confidence, WRONG

Write a recap for the group and one roast for each user_id listed in the standings.`;
const t = Date.now();
const res = await callClaude(prompt);
console.log(JSON.stringify(res?.parsed_output, null, 2));
console.log(`model ${res?.model}, ${Date.now() - t} ms, in ${res?.usage?.input_tokens} out ${res?.usage?.output_tokens}`);
