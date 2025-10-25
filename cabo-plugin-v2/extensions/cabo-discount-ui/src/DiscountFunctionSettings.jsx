import { render } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";

/**
 * Cabo Discount – Function Settings (Admin)
 * - NO external fetch
 * - Ensures a DISCOUNT-level metafield definition exists
 * - Saves a tiny JSON to the discount instance for visibility
 * - Real discount logic uses SHOP-level metafields written from App → Settings:
 *   namespace: "cabo_discounts"
 *   keys: "product_map_json" (json), "use_product_ids" (boolean)
 */

const NAMESPACE = "cabo_discounts";
const KEY = "function_configuration";

export default async () => {
  const existing = await getMetafieldDefinition();
  if (!existing) {
    await createMetafieldDefinition();
  }
  render(<App />, document.body);
};

function App() {
  const { data, applyMetafieldChange } = shopify;

  const initialConfig = useMemo(() => {
    const raw =
      data?.metafields?.find(
        (m) => m?.namespace === NAMESPACE && m?.key === KEY
      )?.value ?? "{}";
    return safeParse(raw, {
      version: 1,
      useShopMappings: true,
      requireRef: true,
      savedAt: null,
    });
  }, [data?.metafields]);

  const [cfg, setCfg] = useState(initialConfig);

  async function onSubmit() {
    const payload = {
      ...cfg,
      version: 1,
      useShopMappings: true, // Function reads SHOP metafields
      requireRef: true,      // Expect cabo_ref attribute from theme embed
      savedAt: new Date().toISOString(),
    };

    await applyMetafieldChange({
      type: "updateMetafield",
      namespace: NAMESPACE,
      key: KEY,
      valueType: "json",
      value: JSON.stringify(payload),
    });

    setCfg(payload);
  }

  function onReset() {
    setCfg(initialConfig);
  }

  return (
    <s-function-settings
      onSubmit={(evt) => evt.waitUntil(onSubmit())}
      onReset={onReset}
    >
      <s-heading>Cabo Discount Settings</s-heading>

      <s-section>
        <s-stack gap="base">
          <s-text>
            This discount is powered by <strong>Cabo</strong>. It uses the
            shop-level mappings saved in <em>App → Settings</em>:
            <br />
            <code>cabo_discounts.product_map_json</code> (JSON map) and{" "}
            <code>cabo_discounts.use_product_ids</code> (boolean).
          </s-text>

          <s-divider />

          <s-box>
            <s-text>
              • Ref tracker embed sets <code>cabo_ref</code> on the cart when a
              shopper arrives with your <code>token</code>. <br />
              • The discount function reads the SHOP metafields and applies
              per-product percentages automatically.
            </s-text>
          </s-box>

          <s-box>
            <s-text tone="neutral">
              Nothing to configure here — click <strong>Save</strong> to bind
              this discount to Cabo. Edit product codes/discounts in
              <em> App → Settings</em>.
            </s-text>
          </s-box>

          {cfg?.savedAt ? (
            <s-text tone="neutral">
              Last saved: {new Date(cfg.savedAt).toLocaleString()}
            </s-text>
          ) : null}
        </s-stack>
      </s-section>
    </s-function-settings>
  );
}

/* -------------------- Helpers -------------------- */

function safeParse(value, fallback) {
  try {
    const parsed = JSON.parse(value ?? "");
    return typeof parsed === "object" && parsed !== null ? parsed : fallback;
  } catch {
    return fallback;
  }
}

async function getMetafieldDefinition() {
  const query = `#graphql
    query GetMetafieldDefinition {
      metafieldDefinitions(
        first: 1,
        ownerType: DISCOUNT,
        namespace: "${NAMESPACE}",
        key: "${KEY}"
      ) {
        nodes { id }
      }
    }
  `;
  /** @type {any} */ const res = await shopify.query(query);
  return res?.data?.metafieldDefinitions?.nodes?.[0] ?? null;
}

async function createMetafieldDefinition() {
  const definition = {
    access: { admin: "MERCHANT_READ_WRITE" },
    key: KEY,
    name: "Cabo Discount Configuration",
    namespace: NAMESPACE,
    ownerType: "DISCOUNT",
    type: "json",
  };

  const mutation = `#graphql
    mutation CreateMetafieldDefinition($definition: MetafieldDefinitionInput!) {
      metafieldDefinitionCreate(definition: $definition) {
        createdDefinition { id }
        userErrors { field message }
      }
    }
  `;

  /** @type {any} */ const result = await shopify.query(mutation, {
    variables: { definition },
  });

  const err = result?.data?.metafieldDefinitionCreate?.userErrors?.[0];
  if (err) {
    // Non-fatal (e.g., already exists)
    console.warn("metafieldDefinitionCreate error:", err);
  }
}
