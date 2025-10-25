// app/routes/proxy.verify.ts
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import crypto from "crypto";
import prisma from "../db.server";

const CABO_BASE = process.env.CABO_BASE_URL?.replace(/\/+$/, "") 
  || "https://cabo-platform-production.up.railway.app";

function hmacHex(secret: string, base: string) {
  return crypto.createHmac("sha256", secret).update(base).digest("hex");
}

export async function loader({ request }: LoaderFunctionArgs) {
  // sadece POST
  return new Response("Not Found", { status: 404 });
}

export async function action({ request }: ActionFunctionArgs) {
  try {
    // App Proxy Shopify bu paramı otomatik ekler
    const url = new URL(request.url);
    const shopDomain =
      url.searchParams.get("shop") ||
      request.headers.get("x-shopify-shop-domain") ||
      ""; // boş gelirse hata vereceğiz

    const body = await request.json().catch(() => ({}));
    const token = typeof body?.token === "string" ? body.token : null;
    const lid =
      typeof body?.lid === "number" ||
      (typeof body?.lid === "string" && /^\d+$/.test(body.lid))
        ? String(body.lid)
        : "";
    const productUrl =
      typeof body?.productUrl === "string" ? body.productUrl : null;

    if (!shopDomain || !token || !productUrl) {
      return json({ ok: false, error: "bad_params" }, { status: 400 });
    }

    // Mağazanın secret'ını al
    const settings = await prisma.caboSettings.findUnique({
      where: { shopDomain },
      select: { keyId: true, hmacSecret: true },
    });

    if (!settings?.keyId || !settings?.hmacSecret) {
      return json({ ok: false, error: "merchant_not_registered" }, { status: 403 });
    }

    const ts = Date.now(); // ms
    const canonical =
      `keyId=${settings.keyId}` +
      `&shopDomain=${shopDomain}` +
      `&productUrl=${productUrl}` +
      `&token=${token}` +
      `&lid=${lid}` +
      `&ts=${ts}`;
    const sig = hmacHex(settings.hmacSecret, canonical);

    // S2S → Cabo
    const r = await fetch(`${CABO_BASE}/api/shopify_verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        keyId: settings.keyId,
        shopDomain,
        productUrl,
        token,
        lid: lid || undefined,
        ts,
        sig,
      }),
    });

    const text = await r.text();
    let payload: any = {};
    try { payload = text ? JSON.parse(text) : {}; } catch { payload = { raw: text }; }

    // Aynen öne yansıt
    return json(payload, { status: r.status });
  } catch (e: any) {
    console.error("[proxy.verify] error:", e?.message || e);
    return json({ ok: false, error: "server_error" }, { status: 500 });
  }
}
