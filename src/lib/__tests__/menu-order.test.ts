import { describe, it, expect } from "vitest";
import {
  buildMenuMessage,
  clampGrams,
  formatGrams,
  linePrice,
  parseBasket,
} from "@/lib/menu-order";

const words = { gram: "غ", kilo: "كيلو", halfKilo: "نص كيلو" };

describe("menu basket", () => {
  it("prices a weighed line from the per-kilo price", () => {
    expect(linePrice({ g: 350 }, { unitPrice: 16, perKg: 16 })).toBe(5.6);
    expect(linePrice({ g: 1250 }, { unitPrice: 9.5, perKg: 9.5 })).toBe(11.88);
  });

  it("prices a counted line by the piece", () => {
    expect(linePrice({ q: 3 }, { unitPrice: 1.67, perKg: null })).toBe(5.01);
  });

  it("names weights the way a butcher says them", () => {
    expect(formatGrams(100, words)).toBe("100 غ");
    expect(formatGrams(500, words)).toBe("نص كيلو");
    expect(formatGrams(1000, words)).toBe("1 كيلو");
    expect(formatGrams(1250, words)).toBe("1.25 كيلو");
  });

  it("keeps a weight inside sane bounds", () => {
    expect(clampGrams(10)).toBe(50);
    expect(clampGrams(99999)).toBe(20000);
    expect(clampGrams(Number.NaN)).toBe(50);
  });

  it("drops malformed stored lines", () => {
    expect(
      parseBasket(
        JSON.stringify({ a: { g: 350, n: "ناعمة" }, b: { q: 2 }, c: { q: -1 }, d: "x" }),
      ),
    ).toEqual({ a: { g: 350, n: "ناعمة" }, b: { q: 2, n: undefined } });
    expect(parseBasket("{not json")).toEqual({});
  });

  it("writes the WhatsApp message with notes, name and address", () => {
    const msg = buildMenuMessage({
      greeting: "مرحبا، بدّي اطلب من",
      storeName: "Let's meat",
      lines: [
        { name: "مفرومة", amount: "350 غ", price: "$5.60", note: " ناعمة " },
        { name: "عرايس لحمة", amount: "×3", price: "$5.01" },
      ],
      totalLabel: "المجموع",
      total: "$10.61",
      approxNote: "الوزن تقريبي",
      name: { label: "الاسم", value: "سامر" },
      address: { label: "العنوان", value: "  " },
    });
    expect(msg).toBe(
      "مرحبا، بدّي اطلب من Let's meat\n\n• مفرومة — 350 غ — $5.60\n   ↳ ناعمة\n• عرايس لحمة — ×3 — $5.01\n\nالمجموع: $10.61\nالوزن تقريبي\n\nالاسم: سامر",
    );
  });
});

import { countLabel, normalizeSearch, parseGramsInput } from "@/lib/menu-order";

describe("menu helpers", () => {
  it("matches Arabic the way people type it", () => {
    expect(normalizeSearch("كفتة")).toBe(normalizeSearch("كفته"));
    expect(normalizeSearch("إضافة")).toBe(normalizeSearch("اضافه"));
  });

  it("reads a typed weight in grams, kilos or Arabic digits", () => {
    expect(parseGramsInput("350")).toBe(350);
    expect(parseGramsInput("1.5")).toBe(1500);
    expect(parseGramsInput("٣٥٠")).toBe(350);
    expect(parseGramsInput("٠٫٥")).toBe(500);
    expect(parseGramsInput("99999")).toBe(20000);
    expect(parseGramsInput("")).toBeNull();
  });

  it("uses the Arabic plural for 3 to 10", () => {
    expect(countLabel(5, "{n} صنف", "{n} أصناف")).toBe("5 أصناف");
    expect(countLabel(17, "{n} صنف", "{n} أصناف")).toBe("17 صنف");
  });
});

describe("menu message delivery line", () => {
  it("says how the order is collected, before the address", () => {
    const msg = buildMenuMessage({
      greeting: "مرحبا، بدّي اطلب من",
      storeName: "Let's meat",
      lines: [{ name: "مفرومة", amount: "نص كيلو", price: "$8.00" }],
      totalLabel: "المجموع",
      total: "$8.00",
      name: { label: "الاسم", value: "سامر" },
      mode: { label: "الاستلام", value: "توصيل" },
      address: { label: "العنوان", value: "طرابلس، الضم والفرز" },
    });
    expect(msg.endsWith("الاسم: سامر\nالاستلام: توصيل\nالعنوان: طرابلس، الضم والفرز")).toBe(true);
  });
});
