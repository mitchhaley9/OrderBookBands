import { explainFetchError } from "../../server/board.js";
import { loadEoyBuckets } from "../../server/eoy.js";

export async function handler(event) {
  try {
    const asset = event.queryStringParameters?.asset || "bitcoin";
    return {
      statusCode: 200,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: JSON.stringify(await loadEoyBuckets(asset)),
    };
  } catch (error) {
    return {
      statusCode: 502,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: JSON.stringify({ error: explainFetchError(error) }),
    };
  }
}
