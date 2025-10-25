// app/routes/webhooks.orders-paid.ts
import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";
import crypto from "crypto";

/** Kanonik JSON (HMAC canonical imza için) */
function stableStringify(input: any) {
  const seen = new WeakSet();
  const norm = (v: any): any => {
    if (v && typeof v === "object") {
      if (seen.has(v)) return v;
      seen.add(v);
      if (Array.isArray(v)) return v.map(norm);
      const out: any = {};
      for (const k of Object.keys(v).sort()) out[k] = norm(v[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(norm(input));
}

/** 2 ondalık yuvarla */
const round2 = (n: number) => Math.round(Number(n || 0) * 100) / 100;

export const action = async ({ request }: ActionFunctionArgs) => {
  // 1) Shopify webhook doğrulaması
  const { topic, shop, payload } = await authenticate.webhook(request);
  const norm = String(topic || "").toUpperCase().replace(/\//g, "_");
  if (norm !== "ORDERS_PAID") return json({ ok: true, skipped: "wrong_topic", topic });

  // 2) Mağaza ayarları
  const settings = await prisma.caboSettings.findUnique({ where: { shopDomain: shop } });
  if (!settings?.webhookUrl || !settings?.keyId || !settings?.hmacSecret) {
    console.warn("[orders-paid] missing_cabo_settings for", shop);
    return json({ ok: true, skipped: "missing_cabo_settings" });
  }

  // 3) Token (caboRef) — önce Order.note_attributes, yoksa line_items.properties
  const noteAttrs: Array<{ name: string; value: string }> = (payload as any)?.note_attributes ?? [];
  let caboRef: string | null =
    noteAttrs.find((n) => (n?.name || "").toLowerCase() === "cabo_ref")?.value ??
    noteAttrs.find((n) => (n?.name || "").toLowerCase() === "cabo-ref")?.value ??
    null;

  if (!caboRef) {
    const lines: any[] = (payload as any)?.line_items ?? [];
    for (const li of lines) {
      const props: any[] = li?.properties ?? [];
      const hit = props.find((p) => {
        const k = (p?.name ?? p?.key ?? "").toLowerCase();
        return k === "cabo_ref" || k === "cabo-ref";
      });
      if (hit?.value) {
        caboRef = String(hit.value);
        break;
      }
    }
  }

  if (!caboRef) {
    console.log("[orders-paid] no_cabo_ref, order id:", (payload as any)?.id);
    return json({ ok: true, skipped: "no_cabo_ref" });
  }

  // 4) Settings’ten ürün mapping (Product GID -> {code, discount})
  const productMap: Record<string, { code?: string; discount?: string }> =
    ((settings as any).mapJson as any) || {};

  // 5) Shopify line_items -> Cabo items (productCode zorunlu; mapping > sku)
  const rawItems: any[] = (payload as any)?.line_items ?? [];
  const mapped = rawItems
    .map((li) => {
      const qty = Number(li?.quantity ?? 1);
      const unit = Number(li?.price ?? 0);
      const totalDiscount = Number(li?.total_discount ?? 0);
      const lineTotal = Math.max(0, round2(unit * qty - totalDiscount));

      const productId: number | undefined = li?.product_id ?? undefined;
      const productGid = productId ? `gid://shopify/Product/${productId}` : null;

      const mappedCode = productGid ? productMap[productGid!]?.code : undefined;
      const fallbackSku = li?.sku ? String(li.sku).trim() : undefined;
      const productCode = mappedCode || fallbackSku;

      return {
        key: productCode || null,
        productCode: productCode || undefined,
        productId,
        quantity: qty,
        lineTotal,
      };
    })
    .filter(
      (x) =>
        !!x.key &&
        !!x.productCode &&
        Number.isFinite(x.lineTotal) &&
        x.lineTotal >= 0 &&
        Number.isFinite(x.quantity) &&
        x.quantity > 0
    );

  // Aynı productCode’ları grupla
  const groupedMap = new Map<
    string,
    { productCode: string; productId?: number; quantity: number; lineTotal: number }
  >();
  for (const it of mapped) {
    const k = it.key as string;
    const prev = groupedMap.get(k);
    if (prev) {
      prev.quantity += it.quantity;
      prev.lineTotal = round2(prev.lineTotal + it.lineTotal);
      if (prev.productId !== it.productId) prev.productId ??= it.productId;
    } else {
      groupedMap.set(k, {
        productCode: it.productCode!,
        productId: it.productId,
        quantity: it.quantity,
        lineTotal: it.lineTotal,
      });
    }
  }

  const items = Array.from(groupedMap.values());
  if (!items.length) {
    console.warn("[orders-paid] no_items_mapped, order id:", (payload as any)?.id);
    return json({ ok: true, skipped: "no_items" });
  }

  // 6) Sipariş numarası
  const orderNumber = String(
    (payload as any)?.name ?? (payload as any)?.order_number ?? (payload as any)?.id ?? ""
  );

  // 7) Cabo “yeni şema” payload (tek POST içinde, çok kalem destekli)
  const outbound = {
    keyId: settings.keyId,
    caboRef,
    status: "confirmed",
    orderNumber,
    items,
  };

  // 8) HMAC imzası
  const ts = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify(outbound);
  const sig = crypto.createHmac("sha256", settings.hmacSecret).update(`${ts}.${raw}`).digest("hex");
  const sigCanon = crypto
    .createHmac("sha256", settings.hmacSecret)
    .update(`${ts}.${stableStringify(outbound)}`)
    .digest("hex");

  // 9) POST → Cabo (idempotency/debug header’ları)
  const reqId = crypto.randomBytes(8).toString("hex");

  try {
    console.log("[orders-paid] POST -> Cabo", {
      url: settings.webhookUrl,
      shop,
      orderNumber,
      items: items.length,
      caboRef,
      reqId,
    });

    const r = await fetch(settings.webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Cabo-Key-Id": settings.keyId,
        "X-Key-Id": settings.keyId,
        "X-Cabo-Timestamp": String(ts),
        "X-Timestamp": String(ts),
        "X-Cabo-Signature": sig,
        "X-Signature": sig,
        "X-Cabo-Signature-Canonical": sigCanon,
        "X-Shopify-Shop-Domain": shop,
        "X-Request-Id": reqId,
      },
      body: raw,
    });

    const text = await r.text().catch(() => "");
    if (!r.ok) {
      console.error("Cabo POST failed:", r.status, text);
      return new Response("Cabo POST failed", { status: 500 });
    }

    console.log("Cabo POST ok:", r.status, text || "(empty)");
    return json({ ok: true });
  } catch (e: any) {
    console.error("Cabo POST error:", e?.message || e);
    return new Response("Cabo POST error", { status: 500 });
  }
};
