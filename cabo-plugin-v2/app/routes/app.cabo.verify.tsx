import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import prisma from "../db.server";
import crypto from "node:crypto";

const CABO_BASE =
  process.env.CABO_BASE_URL || "https://cabo-platform-production.up.railway.app";

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") return json({ error: "Method Not Allowed" }, { status: 405 });

  const shopDomain = (request.headers.get("x-shopify-shop-domain") || "").toLowerCase();
  if (!shopDomain) return json({ error: "missing_shop" }, { status: 400 });

  let body: any = {};
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, { status: 400 }); }

  const token = typeof body?.token === "string" ? body.token : "";
  const productUrl = typeof body?.productUrl === "string" ? body.productUrl : "";
  const lid = body?.lid != null && String(body.lid).trim() !== "" ? String(body.lid) : "";
  if (!token || !productUrl) return json({ error: "invalid_params" }, { status: 400 });

  const settings = await prisma.caboSettings.findFirst({
    where: { shopDomain },
    select: { keyId: true, hmacSecret: true },
  });
  if (!settings?.keyId || !settings?.hmacSecret) {
    return json({ error: "merchant_not_registered" }, { status: 403 });
  }

  const ts = Date.now();
  const canonical =
    `keyId=${settings.keyId}` +
    `&shopDomain=${shopDomain}` +
    `&productUrl=${productUrl}` +
    `&token=${token}` +
    `&lid=${lid}` +
    `&ts=${ts}`;
  const sig = crypto.createHmac("sha256", settings.hmacSecret).update(canonical).digest("hex");

  let upstream;
  try {
    upstream = await fetch(`${CABO_BASE}/api/shopify_verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shopDomain,
        productUrl,
        token,
        lid: lid ? Number(lid) : undefined,
        keyId: settings.keyId,
        ts,
        sig,
      }),
    });
  } catch (e) {
    console.error("[app-proxy] proxy->cabo error", e);
    return json({ error: "upstream_unreachable" }, { status: 502 });
  }

  const data = await upstream.json().catch(() => ({}));
  return json(data, { status: upstream.status });
};

export const loader = async () => json({ error: "Method Not Allowed" }, { status: 405 });
