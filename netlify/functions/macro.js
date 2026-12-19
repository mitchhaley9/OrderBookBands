import { explainFetchError } from "../../server/board.js";
import { loadMacroDivergence } from "../../server/macro.js";

export async function handler() {
  try {
    return {
      statusCode: 200,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: JSON.stringify(await loadMacroDivergence()),
    };
  } catch (error) {
    return {
      statusCode: 502,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: JSON.stringify({ error: explainFetchError(error) }),
    };
  }
}
