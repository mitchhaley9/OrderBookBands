import { boardFor, explainFetchError } from "../../server/board.js";

export async function handler(event) {
  try {
    const data = await boardFor(event.queryStringParameters?.event || "");
    return {
      statusCode: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
      body: JSON.stringify(data),
    };
  } catch (error) {
    return {
      statusCode: 502,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
      body: JSON.stringify({ error: explainFetchError(error) }),
    };
  }
}
