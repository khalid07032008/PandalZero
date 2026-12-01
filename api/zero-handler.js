const { Readable } = require("node:stream");
const { createCheckout } = require("../zero-payments.cjs");

const operations = new Set(["config", "rate", "chains", "tokens", "balance", "quote", "verify"]);
let checkout;

module.exports = async function handler(request, response) {
  const url = new URL(request.url, "https://pandalzero.xyz");
  const action = request.query?.operation ?? url.searchParams.get("operation") ?? url.pathname.split("/").pop();
  if (typeof action !== "string" || !operations.has(action)) {
    return response.status(404).json({ error: "Unknown checkout endpoint." });
  }
  const connectionString = process.env.POSTGRES_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    response.setHeader("Cache-Control", "no-store");
    return response.status(503).json({ error: "The payment ledger is not configured." });
  }
  checkout ??= createCheckout({ connectionString });
  url.pathname = "/api/zero/" + action;
  let input = request;
  if (request.method === "POST" && request.body !== undefined) {
    const bytes = Buffer.isBuffer(request.body) ? request.body :
      Buffer.from(typeof request.body === "string" ? request.body : JSON.stringify(request.body));
    input = Object.assign(Readable.from([bytes]), { method: request.method, headers: request.headers });
  }
  return checkout.handle(input, response, url);
};
