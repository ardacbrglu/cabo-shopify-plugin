import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { Form, useLoaderData, useSearchParams } from "@remix-run/react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Banner,
  Button,
  Checkbox,
  FormLayout,
  Layout,
  LegacyCard,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";

import prisma from "../db.server";
import { authenticate } from "../shopify.server";

type Product = { id: string; title: string };

type LoaderData = {
  shopDomain: string;
  products: Product[];
  initial: {
    keyId: string;
    hmacSecret: string;
    webhookUrl: string;
    useProductIds: boolean;
    functionActive: boolean;
    mapJsonText: string;
  };
};

type FieldErrors = Partial<{
  keyId: string;
  hmacSecret: string;
  webhookUrl: string;
  mapJsonText: string;
}>;

type ProductMappings = {
  [productGid: string]: { code?: string; discount?: string };
};

function externalBaseUrlFromRequest(request: Request) {
  const xfHost = request.headers.get("x-forwarded-host");
  const xfProto = request.headers.get("x-forwarded-proto") || "https";
  if (xfHost) return `${xfProto}://${xfHost}`;
  if (process.env.SHOPIFY_APP_URL) return process.env.SHOPIFY_APP_URL.replace(/\/+$/, "");
  return new URL(request.url).origin;
}

async function ensureOrdersPaidWebhook(admin: any, request: Request) {
  const callbackUrl = `${externalBaseUrlFromRequest(request)}/webhooks/orders-paid`;
  try {
    const GET = `#graphql
      query Webhooks {
        webhookSubscriptions(first: 20, topics: [ORDERS_PAID]) {
          edges { node { id callbackUrl } }
        }
      }`;
    const res = await admin.graphql(GET);
    const js = await res.json();
    const existing = js?.data?.webhookSubscriptions?.edges?.[0]?.node;

    if (existing?.callbackUrl === callbackUrl) return;

    if (existing?.id) {
      const UPD = `#graphql
        mutation UpdateWebhook($id: ID!, $callbackUrl: URL!) {
          webhookSubscriptionUpdate(
            id: $id,
            webhookSubscription: { callbackUrl: $callbackUrl }
          ) {
            webhookSubscription { id callbackUrl }
            userErrors { field message }
          }
        }`;
      const r = await admin.graphql(UPD, { variables: { id: existing.id, callbackUrl } });
      const j = await r.json();
      const err = j?.data?.webhookSubscriptionUpdate?.userErrors?.[0];
      if (err) console.warn("webhookSubscriptionUpdate error:", err);
      return;
    }

    const CRT = `#graphql
      mutation SetWebhook($callbackUrl: URL!) {
        webhookSubscriptionCreate(
          topic: ORDERS_PAID,
          webhookSubscription: { callbackUrl: $callbackUrl, format: JSON }
        ) {
          webhookSubscription { id callbackUrl }
          userErrors { field message }
        }
      }`;
    const r2 = await admin.graphql(CRT, { variables: { callbackUrl } });
    const j2 = await r2.json();
    const err2 = j2?.data?.webhookSubscriptionCreate?.userErrors?.[0];
    if (err2) console.warn("webhookSubscriptionCreate error:", err2);
  } catch (e: any) {
    console.warn("ensureOrdersPaidWebhook failed (non-fatal):", e?.message || e);
  }
}

async function ensureShopMetafieldDefinitions(admin: any) {
  const GET = `#graphql
    query GetDefs {
      metafieldDefinitions(first: 50, ownerType: SHOP, namespace: "cabo_discounts") {
        nodes { id key }
      }
    }`;
  const res = await admin.graphql(GET);
  const jsonData = await res.json();
  const nodes: Array<{ id: string; key: string }> =
    jsonData?.data?.metafieldDefinitions?.nodes ?? [];
  const have = new Set(nodes.map(n => n.key));

  const CREATE = `#graphql
    mutation CreateDef($def: MetafieldDefinitionInput!) {
      metafieldDefinitionCreate(definition: $def) {
        createdDefinition { id key }
        userErrors { field message }
      }
    }`;

  const need: Array<{ownerType: string; namespace: string; key: string; name: string; type: string}> = [];
  if (!have.has("product_map_json")) {
    need.push({ ownerType: "SHOP", namespace: "cabo_discounts", key: "product_map_json", name: "Cabo Product Map (JSON)", type: "json" });
  }
  if (!have.has("use_product_ids")) {
    need.push({ ownerType: "SHOP", namespace: "cabo_discounts", key: "use_product_ids", name: "Cabo Use Product IDs", type: "boolean" });
  }
  if (!have.has("function_active")) {
    need.push({ ownerType: "SHOP", namespace: "cabo_discounts", key: "function_active", name: "Cabo Function Active", type: "boolean" });
  }

  for (const def of need) {
    try {
      const r = await admin.graphql(CREATE, { variables: { def } });
      const j = await r.json();
      const errs = j?.data?.metafieldDefinitionCreate?.userErrors;
      if (errs?.length) console.warn("metafieldDefinitionCreate:", def.key, errs);
    } catch (e: any) {
      console.warn("metafieldDefinitionCreate failed:", def.key, e?.message || e);
    }
  }
}

/* ---------------- LOADER ---------------- */
export async function loader({ request }: LoaderFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  const shopDomain = session.shop ?? "";
  if (!shopDomain) return redirect("/");

  const productsResponse = await admin.graphql(`#graphql
    query GetProducts { products(first: 250) { edges { node { id title } } } }`);
  const productsData = await productsResponse.json();
  const products: Product[] =
    productsData?.data?.products?.edges?.map((e: any) => ({
      id: e.node.id as string,
      title: e.node.title as string,
    })) ?? [];

  // function_active mevcut değeri
  const mfRes = await admin.graphql(`#graphql
    query MF { shop { fa: metafield(namespace:"cabo_discounts", key:"function_active"){ value } } }`);
  const mfJson = await mfRes.json();
  const fnActive = String(mfJson?.data?.shop?.fa?.value ?? "true").toLowerCase() === "true";

  const existing = await prisma.caboSettings.findUnique({ where: { shopDomain } });

  const data: LoaderData = {
    shopDomain,
    products,
    initial: {
      keyId: existing?.keyId ?? "",
      hmacSecret: existing?.hmacSecret ?? "",
      webhookUrl: existing?.webhookUrl ?? "",
      useProductIds: existing?.useProductIds ?? false,
      functionActive: fnActive,
      mapJsonText: existing?.mapJson ? JSON.stringify(existing.mapJson) : "{}",
    },
  };

  return json(data);
}

/* ---------------- ACTION ---------------- */
export async function action({ request }: ActionFunctionArgs) {
  const { admin, session } = await authenticate.admin(request);
  const shopDomain = session.shop ?? "";
  if (!shopDomain) return redirect("/");

  const form = await request.formData();
  const keyId = String(form.get("keyId") ?? "").trim();
  const hmacSecret = String(form.get("hmacSecret") ?? "").trim();
  const webhookUrl = String(form.get("webhookUrl") ?? "").trim();

  const rawUse = String(form.get("useProductIds") ?? "");
  const useProductIds = ["on", "true", "1"].includes(rawUse.toLowerCase());

  const rawFn = String(form.get("functionActive") ?? "true");
  const functionActive = ["on", "true", "1"].includes(rawFn.toLowerCase());

  const mapJsonText = String(form.get("mapJsonText") ?? "").trim();

  const fieldErrors: FieldErrors = {};
  if (!keyId) fieldErrors.keyId = "Required";
  if (!hmacSecret) fieldErrors.hmacSecret = "Required";
  if (!webhookUrl || !/^https?:\/\//i.test(webhookUrl))
    fieldErrors.webhookUrl = "Valid URL required";

  let mapJson: unknown = {};
  if (mapJsonText) {
    try {
      const parsed = JSON.parse(mapJsonText);
      if (typeof parsed !== "object" || parsed === null) {
        fieldErrors.mapJsonText = "JSON object required";
      } else {
        mapJson = parsed;
      }
    } catch {
      fieldErrors.mapJsonText = "Invalid JSON";
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    const url = new URL(request.url);
    url.searchParams.set("error", "1");
    return redirect(url.toString());
  }

  // 1) DB
  await prisma.caboSettings.upsert({
    where: { shopDomain },
    update: { keyId, hmacSecret, webhookUrl, useProductIds, mapJson: mapJson as any },
    create: { shopDomain, keyId, hmacSecret, webhookUrl, useProductIds, mapJson: mapJson as any },
  });

  // 2) Metafield definition → values
  await ensureShopMetafieldDefinitions(admin);

  const idsRes = await admin.graphql(`#graphql
    query IDs { currentAppInstallation { id } shop { id } }`);
  const idsJson = await idsRes.json();
  const appOwnerId: string | undefined = idsJson?.data?.currentAppInstallation?.id;
  const shopOwnerId: string | undefined = idsJson?.data?.shop?.id;

  const common = [
    { namespace: "cabo_discounts", key: "product_map_json", type: "json",    value: mapJsonText || "{}" },
    { namespace: "cabo_discounts", key: "use_product_ids",  type: "boolean", value: useProductIds ? "true" : "false" },
    { namespace: "cabo_discounts", key: "function_active",  type: "boolean", value: functionActive ? "true" : "false" }
  ];
  const metafields: any[] = [];
  if (appOwnerId) for (const m of common) metafields.push({ ...m, ownerId: appOwnerId });
  if (shopOwnerId) for (const m of common) metafields.push({ ...m, ownerId: shopOwnerId });

  if (metafields.length > 0) {
    const setRes = await admin.graphql(
      `#graphql
       mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) {
         metafieldsSet(metafields: $metafields) {
           metafields { id namespace key }
           userErrors { field message }
         }
       }`,
      { variables: { metafields } }
    );
    const setJson = await setRes.json();
    const errs = setJson?.data?.metafieldsSet?.userErrors ?? [];
    if (errs.length) console.error("metafieldsSet errors:", errs);
  } else {
    console.error("No ownerId for metafieldsSet.");
  }

  // 3) Webhook (non-blocking)
  await ensureOrdersPaidWebhook(admin, request);

  return redirect("/app/settings?saved=1");
}

/* ---------------- COMPONENT ---------------- */
export default function CaboSettingsPage() {
  const { shopDomain, products, initial } = useLoaderData<LoaderData>();
  const [searchParams] = useSearchParams();
  const saved = searchParams.get("saved") === "1";
  const hasError = searchParams.get("error") === "1";

  const initialMappings = useMemo(() => {
    try { return JSON.parse(initial.mapJsonText) as ProductMappings; } catch { return {}; }
  }, [initial.mapJsonText]);

  const [keyId, setKeyId] = useState(initial.keyId);
  const [hmacSecret, setHmacSecret] = useState(initial.hmacSecret);
  const [webhookUrl, setWebhookUrl] = useState(initial.webhookUrl);
  const [useProductIds, setUseProductIds] = useState(initial.useProductIds);
  const [functionActive, setFunctionActive] = useState(initial.functionActive);
  const [productMappings, setProductMappings] = useState<ProductMappings>(initialMappings);

  useEffect(() => {
    setKeyId(initial.keyId);
    setHmacSecret(initial.hmacSecret);
    setWebhookUrl(initial.webhookUrl);
    setUseProductIds(initial.useProductIds);
    setFunctionActive(initial.functionActive);
    try { setProductMappings(JSON.parse(initial.mapJsonText)); } catch { setProductMappings({}); }
  }, [initial.keyId, initial.hmacSecret, initial.webhookUrl, initial.useProductIds, initial.functionActive, initial.mapJsonText]);

  const onChangeKeyId = useCallback((v: string) => setKeyId(v), []);
  const onChangeHmac = useCallback((v: string) => setHmacSecret(v), []);
  const onChangeWebhook = useCallback((v: string) => setWebhookUrl(v), []);
  const onChangeUseProductIds = useCallback((v: boolean) => setUseProductIds(v), []);
  const onChangeFunctionActive = useCallback((v: boolean) => setFunctionActive(v), []);

  const handleMappingChange = useCallback(
    (productId: string, field: "code" | "discount", value: string) => {
      setProductMappings((prev) => ({ ...prev, [productId]: { ...prev[productId], [field]: value } }));
    }, []
  );

  const mapJsonText = useMemo(() => JSON.stringify(productMappings), [productMappings]);

  return (
    <Page title="Cabo Settings">
      <Layout>
        <Layout.Section>
          <Form method="post">
            <LegacyCard>
              <div style={{ padding: 16 }}>
                <Text as="h2" variant="headingMd">Store</Text>
                <Text as="p" tone="subdued">{shopDomain}</Text>
              </div>

              {saved && (
                <LegacyCard.Section>
                  <Banner tone="success" title="Saved">Settings were saved successfully.</Banner>
                </LegacyCard.Section>
              )}
              {hasError && (
                <LegacyCard.Section>
                  <Banner tone="critical" title="Error">Please check required fields.</Banner>
                </LegacyCard.Section>
              )}

              <LegacyCard.Section>
                <FormLayout>
                  <TextField label="CABO_KEY_ID" name="keyId" value={keyId} onChange={onChangeKeyId} autoComplete="off" />
                  <TextField label="CABO_HMAC_SECRET" name="hmacSecret" value={hmacSecret} onChange={onChangeHmac} autoComplete="off" type="password" />
                  <TextField label="CABO_WEBHOOK_URL" name="webhookUrl" value={webhookUrl} onChange={onChangeWebhook} autoComplete="off" placeholder="https://cabo.../api/purchase_callback" />
                  <Checkbox label="REQUIRE_PRODUCT_CODE (CABO_USE_PRODUCT_IDS)" checked={useProductIds} onChange={onChangeUseProductIds} />
                  <Checkbox label="Enable Cabo Discounts (function_active)" checked={functionActive} onChange={onChangeFunctionActive} />
                </FormLayout>
              </LegacyCard.Section>
            </LegacyCard>

            <LegacyCard title="CABO Product Mappings">
              {products.map((p) => (
                <LegacyCard.Section key={p.id} title={p.title}>
                  <FormLayout>
                    <FormLayout.Group>
                      <TextField
                        label="Cabo Product Code"
                        value={(productMappings as any)[p.id]?.code ?? ""}
                        onChange={(val) => handleMappingChange(p.id, "code", val)}
                        autoComplete="off"
                        placeholder="CABO_CODE_123"
                      />
                      <TextField
                        label="Discount (%)"
                        type="text"
                        value={(productMappings as any)[p.id]?.discount ?? ""}
                        onChange={(val) => handleMappingChange(p.id, "discount", val)}
                        autoComplete="off"
                        placeholder="10"
                      />
                    </FormLayout.Group>
                  </FormLayout>
                </LegacyCard.Section>
              ))}
            </LegacyCard>

            <input type="hidden" name="useProductIds" value={useProductIds ? "true" : "false"} />
            <input type="hidden" name="functionActive" value={functionActive ? "true" : "false"} />
            <input type="hidden" name="mapJsonText" value={mapJsonText} />

            <div style={{ padding: "16px", float: "right" }}>
              <Button submit variant="primary">Save Settings</Button>
            </div>
          </Form>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
