// Server-side half of the WhatsApp menu: the store view's products and the
// dictionary, reduced to exactly what components/store/menu-order.tsx draws.
// Kept out of the client file so the page ships these few fields and strings,
// not the whole product rows and dictionary.

import type { Dictionary } from "@/i18n/get-dictionary";
import type { StoreView } from "@/lib/data/store-view";
import { compareAtPrice, effectivePrice } from "@/lib/pricing";
import { pricePerBase, unitPricingOf } from "@/lib/unit-pricing";
import type { MenuOrderItem, MenuOrderStrings } from "@/components/store/menu-order";

export function menuOrderItems(
  products: StoreView["products"],
  now: number = Date.now(),
): MenuOrderItem[] {
  return products
    .filter((p): p is typeof p & { id: string } => !!p.id && !p.hasVariants)
    .map((p) => {
      const unitPrice = effectivePrice(p, now);
      const was = compareAtPrice(p, now);
      const u = unitPricingOf(p);
      const weighed = !!u && u.soldBy === "weight";
      return {
        id: p.id,
        name: p.name,
        description: p.description?.trim() || null,
        imageUrl: p.imageUrl ?? null,
        unitPrice,
        // Only weight is offered as a weight picker; a litre is sold by count.
        perKg: weighed ? pricePerBase(unitPrice, u) : null,
        // An offer is any item the merchant gave a discount or a running flash
        // price in its edit page — nothing else to switch on. Shown in the
        // same unit as the price beside it (per kilo for a weighed item).
        wasPrice: was != null && was > unitPrice ? (weighed ? pricePerBase(was, u) : was) : null,
        sectionId: p.sectionId ?? null,
        soldOut: p.stock != null && p.stock <= 0,
      };
    });
}

export function menuOrderStrings(dict: Dictionary): MenuOrderStrings {
  const st = dict.store;
  return {
    pickTitle: st.menuPickTitle,
    pickHint: st.menuPickHint,
    itemsCount: st.menuItemsCount,
    itemsFew: st.menuItemsFew,
    offers: st.menuOffers,
    clearAll: st.menuClearAll,
    perKg: st.menuPerKg,
    search: st.menuSearch,
    noResults: st.menuNoResults,
    chooseWeight: st.menuChooseWeight,
    otherWeight: st.menuOtherWeight,
    gram: st.menuGram,
    kilo: st.menuKilo,
    halfKilo: st.menuHalfKilo,
    quantity: st.menuQuantity,
    addToOrder: st.menuAddToOrder,
    updateOrder: st.menuUpdateOrder,
    remove: st.menuRemove,
    edit: st.menuEdit,
    viewOrder: st.menuViewOrder,
    yourOrder: st.menuYourOrder,
    name: st.menuName,
    namePh: st.menuNamePh,
    address: st.menuAddress,
    addressPh: st.menuAddressPh,
    howGet: st.menuHowGet,
    howGetLabel: st.menuHowGetLabel,
    delivery: st.menuDelivery,
    pickup: st.menuPickup,
    addressNeeded: st.menuAddressNeeded,
    phoneNote: st.menuPhoneNote,
    savedAddress: st.menuSavedAddress,
    send: st.menuSend,
    sendShort: st.menuSendShort,
    weightNote: st.menuWeightNote,
    sections: st.menuSections,
    inOrder: st.menuInOrder,
    decrease: st.menuDecrease,
    increase: st.menuIncrease,
    gramsInput: st.menuGramsInput,
    added: st.menuAdded,
    notePlaceholder: st.lineNotePlaceholder,
    noteLabel: st.lineNoteLabel,
    greeting: st.waGreeting,
    total: st.total,
    close: dict.common.close,
    other: st.otherSection,
    soldOut: st.soldOut,
  };
}
