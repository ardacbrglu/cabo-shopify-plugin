// app/routes/proxy.ping.ts
import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const shopDomain =
    url.searchParams.get("shop") ||
    request.headers.get("x-shopify-shop-domain") ||
    null;

  return json({
    ok: true,
    shopDomain,
    note: "If you see this JSON via https://<shop>.myshopify.com/apps/cabo/ping then App Proxy is configured.",
  });
}
