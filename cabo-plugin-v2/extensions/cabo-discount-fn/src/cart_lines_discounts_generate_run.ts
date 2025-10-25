import {
  DiscountClass,
  ProductDiscountSelectionStrategy,
  CartInput,
  CartLinesDiscountsGenerateRunResult,
  ProductDiscountCandidate,
} from "../generated/api";

type ProductMapEntry = { code?: string; discount?: string | number };
type ProductMap = Record<string, ProductMapEntry>;

export function cartLinesDiscountsGenerateRun(
  input: CartInput,
): CartLinesDiscountsGenerateRunResult {
  // Class kontrolü
  const hasProduct = input.discount.discountClasses.includes(DiscountClass.Product);
  if (!hasProduct) return { operations: [] };

  // DF gate: shop metafield function_active
  const fnActiveRaw = (input as any)?.shop?.functionActive?.value ?? "true";
  const fnActive = String(fnActiveRaw).toLowerCase() === "true";
  if (!fnActive) return { operations: [] };

  // cabo_ref: önce cart attribute, yoksa ilk satırdaki attribute/property
  const caboRefCart: string | undefined = (input as any)?.cart?.attribute?.value;
  let caboRefLine: string | undefined;
  for (const line of input.cart.lines) {
    const v = (line as any)?.attribute?.value;
    if (v) { caboRefLine = String(v); break; }
  }
  const caboRef = caboRefCart || caboRefLine;
  if (!caboRef) return { operations: [] };

  // shop metafield'ları
  const productMapJson = (input as any)?.shop?.productMap?.value ?? "{}";
  const useIdsRaw     = (input as any)?.shop?.useIds?.value ?? "true";
  const useProductIds = String(useIdsRaw).toLowerCase() === "true";

  let productMap: ProductMap = {};
  try {
    productMap = JSON.parse(productMapJson || "{}") as ProductMap;
  } catch {
    return { operations: [] };
  }

  const candidates: ProductDiscountCandidate[] = [];

  for (const line of input.cart.lines) {
    const merch: any = (line as any).merchandise;
    const productGid: string | undefined = merch?.product?.id;
    if (!productGid) continue;

    if (useProductIds) {
      const entry  = productMap[productGid];
      const pctRaw = entry?.discount;
      const pct    = pctRaw !== undefined ? Number(String(pctRaw).replace("%","").trim()) : 0;

      if (pct > 0) {
        candidates.push({
          message: `Affiliate ${pct}%`,
          targets: [{ cartLine: { id: line.id } }],
          value:   { percentage: { value: pct } },
        });
      }
    }
  }

  if (candidates.length === 0) return { operations: [] };
  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates,
          selectionStrategy: ProductDiscountSelectionStrategy.All,
        },
      },
    ],
  };
}
