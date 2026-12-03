import { aiConfigured, generateImage } from '../server/gemini.js';
import { HttpError, checkOrigin, clientIp, json, rateLimiter, readJson, withErrors } from '../server/http.js';
import { buildPortraitPrompt, buildSelfiePrompt, resolveAgent } from '../server/prompts.js';
import { chargeImage, entitlement } from '../server/billing.js';

const limit = rateLimiter({ limit: 6, windowMs: 60_000 });

export const POST = withErrors(async (request) => {
  checkOrigin(request);
  if (!limit(clientIp(request))) throw new HttpError(429, 'Image limit reached, try again in a minute');
  if (!aiConfigured()) throw new HttpError(503, 'AI is not configured on this deployment');
  const body = await readJson(request);
  // Validate the request before spending quota.
  const prompt =
    body.kind === 'portrait'
      ? buildPortraitPrompt(body.fields)
      : buildSelfiePrompt(resolveAgent(body.agent), body.scene);
  // Each generated image counts toward the plan's daily allowance.
  const charge = await chargeImage(await entitlement(request));
  let img;
  try {
    img = await generateImage(prompt);
  } catch (err) {
    // Don't charge credits for a photo that never arrived.
    await charge?.refund?.().catch(() => {});
    throw err;
  }
  return json({ dataUrl: `data:${img.mimeType};base64,${img.data}` });
});
