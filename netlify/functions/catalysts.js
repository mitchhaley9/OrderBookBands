import { explainFetchError } from "../../server/board.js";
import { loadCatalystOptions } from "../../server/catalysts.js";

export async function handler() {
  try {
    return {
      statusCode: 200,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: JSON.stringify(await loadCatalystOptions()),
    };
  } catch (error) {
    return {
      statusCode: 502,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
      body: JSON.stringify({ error: explainFetchError(error) }),
    };
  }
}
