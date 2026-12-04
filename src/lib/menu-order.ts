// The WhatsApp menu's basket (page_kind 'menu', see components/store/menu-order).
//
// Why it is not the store cart (lib/store-cart.ts): that basket is
// productId -> integer count, because it ends in `place_customer_order`, whose
// order_items.quantity is an int. A menu that is SENT to the shop on WhatsApp
// never reaches that RPC, so it can carry what a butcher's customer actually
// asks for — 350 grams, a note — without bending the checkout's contract. The
// shop weighs and confirms the total on WhatsApp, which is why a weighed line's
// price is shown as approximate and nowhere else.

/** One basket line. Exactly one of `g` (grams, weighed items) or `q` (count). */
export type MenuLine = { g?: number; q?: number; n?: string };
export type MenuBasket = Record<string, MenuLine>;

export const MIN_GRAMS = 50;
export const MAX_GRAMS = 20000;
export const GRAM_STEP = 50;
export const MAX_QTY = 99;
export const NOTE_MAX = 200;

/** The weights offered as one tap, in grams. */
export const WEIGHT_PRESETS = [100, 250, 350, 500, 1000, 2000] as const;

export function basketKey(storeId: string): string {
  return `matjar-menu-${storeId}`;
}

export function clampGrams(g: number): number {
  if (!Number.isFinite(g)) return MIN_GRAMS;
  return Math.min(MAX_GRAMS, Math.max(MIN_GRAMS, Math.round(g)));
}

export function clampQty(q: number): number {
  if (!Number.isFinite(q)) return 1;
  return Math.min(MAX_QTY, Math.max(1, Math.floor(q)));
}

/** Read a stored basket, dropping anything malformed. */
export function parseBasket(raw: string | null | undefined): MenuBasket {
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const out: MenuBasket = {};
    for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
      if (!v || typeof v !== "object") continue;
      const l = v as Record<string, unknown>;
      const n = typeof l.n === "string" ? l.n.slice(0, NOTE_MAX) : undefined;
      if (typeof l.g === "number" && l.g > 0) out[id] = { g: clampGrams(l.g), n };
      else if (typeof l.q === "number" && l.q > 0) out[id] = { q: clampQty(l.q), n };
    }
    return out;
  } catch {
    return {};
  }
}

const cents = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/**
 * What a line costs. `perKg` is set for weighed items (the price per kilo);
 * otherwise `unitPrice` is the price of one piece.
 */
export function linePrice(
  line: MenuLine,
  item: { unitPrice: number; perKg: number | null },
): number {
  if (item.perKg != null && line.g) return cents((item.perKg * line.g) / 1000);
  return cents(item.unitPrice * (line.q ?? 1));
}

/**
 * «350 غ», «نص كيلو», «1.25 كيلو». Western digits, like every price beside it.
 */
export function formatGrams(
  g: number,
  words: { gram: string; kilo: string; halfKilo: string },
): string {
  if (g === 500) return words.halfKilo;
  if (g < 1000) return `${g} ${words.gram}`;
  const kg = Math.round((g / 1000) * 1000) / 1000;
  return `${kg.toLocaleString("en-US")} ${words.kilo}`;
}

/** The WhatsApp message: greeting, one line per item with its note, total, who and where. */
export function buildMenuMessage(opts: {
  greeting: string;
  storeName: string;
  lines: { name: string; amount: string; price: string; note?: string | null }[];
  totalLabel: string;
  total: string;
  approxNote?: string | null;
  name?: { label: string; value: string } | null;
  /** Delivery or pickup, as the customer chose it. */
  mode?: { label: string; value: string } | null;
  address?: { label: string; value: string } | null;
}): string {
  const out = [`${opts.greeting} ${opts.storeName}`, ""];
  for (const l of opts.lines) {
    out.push(`• ${l.name} — ${l.amount} — ${l.price}`);
    const note = l.note?.trim();
    if (note) out.push(`   ↳ ${note}`);
  }
  out.push("", `${opts.totalLabel}: ${opts.total}`);
  if (opts.approxNote) out.push(opts.approxNote);
  const who = opts.name?.value.trim();
  const where = opts.address?.value.trim();
  const how = opts.mode?.value.trim();
  if (who || where || how) out.push("");
  if (who) out.push(`${opts.name!.label}: ${who}`);
  if (how) out.push(`${opts.mode!.label}: ${how}`);
  if (where) out.push(`${opts.address!.label}: ${where}`);
  return out.join("\n");
}

/** Arabic as people type it: «كفته» finds «كفتة», «اضافة» finds «إضافة». */
export function normalizeSearch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "") // tashkeel + tatweel
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .trim();
}

/**
 * What the customer typed in the weight box, in grams. Arabic-Indic digits
 * and a decimal comma are read as numbers, and a small number is kilos — no
 * one orders 2 grams of meat, but «1.5» or «2» from someone thinking in kilos
 * is common. Null when nothing usable was typed.
 */
export function parseGramsInput(raw: string): number | null {
  const ascii = raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, ".")
    .replace(/[^\d.]/g, "");
  const v = Number(ascii);
  if (!ascii || !Number.isFinite(v) || v <= 0) return null;
  return clampGrams(v <= 20 ? v * 1000 : v);
}

/** «{n} صنف» vs «{n} أصناف»: Arabic counts 3–10 take the plural. */
export function countLabel(n: number, one: string, few: string): string {
  return (n >= 3 && n <= 10 ? few : one).replace("{n}", String(n));
}
