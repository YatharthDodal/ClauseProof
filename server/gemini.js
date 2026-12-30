// The only file that touches the Gemini SDK and the key.
"use strict";
function createProvider(apiKey, options = {}) {
  const { GoogleGenAI } = require("@google/genai");
  const client = new GoogleGenAI({ ...options, apiKey });
  return {
    create: (params, { signal, timeoutMs }) => client.interactions.create(params, { signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]), retries: { strategy: "none" } })
  };
}
module.exports = { createProvider };
