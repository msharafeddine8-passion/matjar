import { describe, it, expect } from "vitest";
import { waLink, buildOrderMessage } from "@/lib/whatsapp";

describe("waLink", () => {
  it("strips non-digits from the phone and encodes the text", () => {
    const link = waLink("+961 70 123 456", "hi there");
    expect(link).toBe("https://wa.me/96170123456?text=hi%20there");
  });

  // The case the original test missed, and the reason every WhatsApp button
  // on the platform was opening a dead page for locally-stored numbers.
  it("adds the country code to a local number", () => {
    expect(waLink("03709064", "hi")).toBe("https://wa.me/9613709064?text=hi");
    expect(waLink("81457806", "hi")).toBe("https://wa.me/96181457806?text=hi");
  });
});

describe("buildOrderMessage", () => {
  it("composes greeting, line items, and total", () => {
    const msg = buildOrderMessage({
      greeting: "Order from",
      storeName: "Nazih Home",
      lines: [
        { name: "Chair", qty: 2, lineTotal: "$40" },
        { name: "Lamp", qty: 1, lineTotal: "$15" },
      ],
      totalLabel: "Total",
      total: "$55",
    });
    expect(msg).toContain("Order from Nazih Home");
    expect(msg).toContain("• Chair ×2 — $40");
    expect(msg).toContain("• Lamp ×1 — $15");
    expect(msg).toContain("Total: $55");
  });

  it("appends the address when provided", () => {
    const msg = buildOrderMessage({
      greeting: "Order from",
      storeName: "S",
      lines: [],
      totalLabel: "Total",
      total: "$0",
      address: "Hamra, Beirut",
    });
    expect(msg).toContain("Hamra, Beirut");
  });

  it("omits the address line when absent", () => {
    const msg = buildOrderMessage({
      greeting: "Order from",
      storeName: "S",
      lines: [],
      totalLabel: "Total",
      total: "$0",
    });
    expect(msg.endsWith("Total: $0")).toBe(true);
  });
});

describe("buildOrderMessage line notes", () => {
  it("prints a line's note under it and skips blank notes", () => {
    const msg = buildOrderMessage({
      greeting: "مرحبا، بدّي اطلب من",
      storeName: "Let's meat",
      lines: [
        { name: "مفرومة", qty: 2, lineTotal: "$32.00", note: "  ناعمة بلا دهن " },
        { name: "كفتة", qty: 1, lineTotal: "$15.00", note: "   " },
      ],
      totalLabel: "المجموع",
      total: "$47.00",
    });
    expect(msg).toContain("• مفرومة ×2 — $32.00\n   ↳ ناعمة بلا دهن\n• كفتة");
    expect(msg.match(/↳/g)?.length).toBe(1);
  });
});
