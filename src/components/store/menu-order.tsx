"use client";

// A store opened as a digital MENU that takes its orders on WhatsApp
// (stores.page_kind = 'menu'). What the customer meets, in order:
//
//   1. the sections, as 3D tiles of their own photos — the first screen
//      answers «what do you sell?» before anything else;
//   2. a rail of the sections that stays under the header while they scroll;
//   3. the items; a tap opens the item: a weighed item asks HOW MUCH (100 g,
//      350 g, half a kilo, or any weight), anything else asks how many, and
//      every item takes a note;
//   4. a basket that is sent to the shop's WhatsApp as one written message.
//
// The basket lives in lib/menu-order.ts and not in the store cart: see the
// note there for why a weight in grams cannot ride in that one.

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageCircle, Minus, Pencil, Plus, Search, ShoppingBasket, Trash2, X } from "lucide-react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { formatLbpPrice, formatUsd } from "@/lib/currency";
import { cartKey, notifyCartChange } from "@/lib/store-cart";
import type { CheckoutViewer } from "@/lib/checkout";
import { createClient } from "@/lib/supabase/client";
import { waLink } from "@/lib/whatsapp";
import {
  GRAM_STEP,
  MAX_QTY,
  NOTE_MAX,
  WEIGHT_PRESETS,
  basketKey,
  buildMenuMessage,
  clampGrams,
  clampQty,
  countLabel,
  formatGrams,
  linePrice,
  normalizeSearch,
  parseBasket,
  parseGramsInput,
  type MenuBasket,
  type MenuLine,
} from "@/lib/menu-order";
import s from "./menu-order.module.css";

export type MenuOrderItem = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  /** The price of one piece, or of one priced unit for a weighed item. */
  unitPrice: number;
  /** Set when the item is sold by weight: its price per kilo. */
  perKg: number | null;
  /** The price before the offer, in the same unit as the price shown (per
   *  kilo for a weighed item). Set only while the item is on offer. */
  wasPrice: number | null;
  sectionId: string | null;
  soldOut: boolean;
};

export type MenuOrderStrings = {
  pickTitle: string;
  pickHint: string;
  itemsCount: string;
  itemsFew: string;
  offers: string;
  clearAll: string;
  perKg: string;
  search: string;
  noResults: string;
  chooseWeight: string;
  otherWeight: string;
  gram: string;
  kilo: string;
  halfKilo: string;
  quantity: string;
  addToOrder: string;
  updateOrder: string;
  remove: string;
  edit: string;
  viewOrder: string;
  yourOrder: string;
  name: string;
  namePh: string;
  address: string;
  addressPh: string;
  howGet: string;
  howGetLabel: string;
  delivery: string;
  pickup: string;
  addressNeeded: string;
  phoneNote: string;
  savedAddress: string;
  send: string;
  sendShort: string;
  weightNote: string;
  sections: string;
  inOrder: string;
  decrease: string;
  increase: string;
  gramsInput: string;
  added: string;
  notePlaceholder: string;
  noteLabel: string;
  greeting: string;
  total: string;
  close: string;
  other: string;
  soldOut: string;
};

const UNSECTIONED = "__other";
const OFFERS = "__offers";
// A menu priced in lira (stores.prices_in_lbp) shows every amount — prices,
// lines, total and the WhatsApp message — in lira rounded to 1,000, the way
// the shop's own printed menu reads. Without a rate it stays in dollars.
function priceFormatters(lbpRate: number) {
  if (lbpRate > 0) {
    const lira = (n: number) => formatLbpPrice(n, lbpRate, "ar") || formatUsd(n, { cents: true });
    return { money: lira, shownPrice: lira };
  }
  return {
    money: (n: number) => formatUsd(n, { fixed: true }),
    shownPrice: (n: number) => formatUsd(n, { cents: true }),
  };
}
const WA_GREEN = "#15803d";

export function MenuOrder({
  storeId,
  storeName,
  whatsapp,
  sections,
  items,
  t,
  delivery = true,
  pickup = true,
  account,
  lbpRate = 0,
}: {
  storeId: string;
  storeName: string;
  whatsapp: string;
  sections: { id: string; name: string }[];
  items: MenuOrderItem[];
  t: MenuOrderStrings;
  /** What the store offers (stores.accepts_delivery / accepts_pickup). */
  delivery?: boolean;
  pickup?: boolean;
  /** The signed-in customer's saved addresses, to fill the form for them. */
  account?: CheckoutViewer;
  /** USD→LBP rate when the store prices in lira; 0 shows dollars. */
  lbpRate?: number;
}) {
  const { money, shownPrice } = useMemo(() => priceFormatters(lbpRate), [lbpRate]);
  const rootRef = useRef<HTMLDivElement>(null);
  const words = useMemo(
    () => ({ gram: t.gram, kilo: t.kilo, halfKilo: t.halfKilo }),
    [t.gram, t.kilo, t.halfKilo],
  );
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  // The name the SHOP reads: «كفتة» is on the menu three times (veal, lamb,
  // sandwich), so a repeated name carries its section in the message.
  const messageName = useMemo(() => {
    const seen = new Map<string, number>();
    for (const i of items) seen.set(i.name, (seen.get(i.name) ?? 0) + 1);
    const secName = new Map(sections.map((x) => [x.id, x.name]));
    return (i: MenuOrderItem) => {
      const sec = i.sectionId ? secName.get(i.sectionId) : undefined;
      return (seen.get(i.name) ?? 0) > 1 && sec ? `${i.name} (${sec})` : i.name;
    };
  }, [items, sections]);

  const sectionName = useMemo(() => new Map(sections.map((x) => [x.id, x.name])), [sections]);

  // Sections in the merchant's order, each with its items; empty ones dropped.
  const groups = useMemo(() => {
    const out = sections
      .map((sec) => ({ id: sec.id, name: sec.name, items: items.filter((i) => i.sectionId === sec.id) }))
      .filter((g) => g.items.length > 0);
    const known = new Set(sections.map((x) => x.id));
    const rest = items.filter((i) => !i.sectionId || !known.has(i.sectionId));
    if (rest.length) out.push({ id: UNSECTIONED, name: t.other, items: rest });
    // The offers lead the menu. An item on offer stays in its own section too:
    // the customer browsing «لحم غنم» should not find a hole where it was.
    const offers = items.filter((i) => i.wasPrice != null && !i.soldOut);
    if (offers.length) out.unshift({ id: OFFERS, name: t.offers, items: offers });
    return out;
  }, [sections, items, t.other, t.offers]);

  // ---------- basket (persisted; written from the event, never an effect) ----------
  const key = basketKey(storeId);
  const [basket, setBasket] = useState<MenuBasket>({});
  type Mode = "delivery" | "pickup";
  const onlyMode: Mode | null = delivery && !pickup ? "delivery" : pickup && !delivery ? "pickup" : null;
  const [who, setWho] = useState<{ name: string; address: string; mode: Mode }>({
    name: "",
    address: "",
    mode: delivery ? "delivery" : "pickup",
  });
  const mode: Mode = onlyMode ?? who.mode;
  const addressRef = useRef<HTMLInputElement>(null);
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      const raw = parseBasket(localStorage.getItem(key));
      // An item the shop has since removed cannot stay in the basket.
      setBasket(Object.fromEntries(Object.entries(raw).filter(([id]) => byId.has(id))));
      const w = JSON.parse(localStorage.getItem(`${key}-who`) ?? "{}");
      const saved = w && typeof w === "object" ? w : {};
      // What they typed here before wins; a signed-in customer's default
      // address from their Matjar account fills an empty box.
      setWho((cur) => ({
        name: typeof saved.name === "string" ? saved.name.slice(0, 80) : cur.name,
        address:
          typeof saved.address === "string" && saved.address.trim()
            ? saved.address.slice(0, 200)
            : account?.defaultAddress?.slice(0, 200) || cur.address,
        mode: saved.mode === "pickup" || saved.mode === "delivery" ? saved.mode : cur.mode,
      }));
      // A menu page has no store cart: whatever an older visit left in it
      // (and its notes) cannot be seen or emptied here, and would hide the
      // page's own bars forever — let it go.
      localStorage.removeItem(cartKey(storeId));
      localStorage.removeItem(`matjar-notes-${storeId}`);
    } catch {
      /* ignore corrupt storage */
    }
  }, [key, byId, storeId, account?.defaultAddress]);

  // The name on their Matjar account, for a signed-in customer who has not
  // typed one here. Read in the browser: the page itself is cached for all.
  useEffect(() => {
    if (!account?.loggedIn) return;
    let gone = false;
    (async () => {
      try {
        const sb = createClient();
        const { data: u } = await sb.auth.getUser();
        if (!u.user || gone) return;
        const { data } = await sb.from("profiles").select("full_name").eq("id", u.user.id).maybeSingle();
        const full = (data?.full_name as string | null)?.trim();
        if (full && !gone) setWho((cur) => (cur.name.trim() ? cur : { ...cur, name: full.slice(0, 80) }));
      } catch {
        /* the form still works without it */
      }
    })();
    return () => {
      gone = true;
    };
  }, [account?.loggedIn]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Tell the store page's sticky «اطلب الآن» the basket changed, so the two
  // bars never stack (store-sticky-cta reads this basket too).
  useEffect(() => {
    notifyCartChange(storeId);
  }, [basket, storeId]);

  // The sheets render in a portal on <body>, outside the storefront wrapper
  // that carries the store's colour — copy it onto them.
  const [themeVars, setThemeVars] = useState<React.CSSProperties | undefined>();
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const cs = getComputedStyle(root);
    const v: Record<string, string> = {};
    for (const k of ["--primary", "--primary-hover", "--primary-foreground", "--primary-soft"]) {
      const x = cs.getPropertyValue(k).trim();
      if (x) v[k] = x;
    }
    setThemeVars(v as React.CSSProperties);
  }, []);

  // Computed from the basket on screen and written in the same event — no
  // side effects inside a state updater (StrictMode runs those twice).
  function writeBasket(change: (b: MenuBasket) => MenuBasket) {
    const next = change(basket);
    setBasket(next);
    try {
      if (Object.keys(next).length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
  function writeWho(next: typeof who) {
    setWho(next);
    try {
      localStorage.setItem(`${key}-who`, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }

  const lines = Object.entries(basket)
    .map(([id, line]) => ({ id, line, item: byId.get(id) }))
    // An item that has run out since it was added cannot be ordered: it is
    // left out of the total and the message (and the basket shows it no more).
    .filter((x): x is { id: string; line: MenuLine; item: MenuOrderItem } => !!x.item && !x.item.soldOut);
  const total = lines.reduce((sum, x) => sum + linePrice(x.line, x.item), 0);
  const hasWeighed = lines.some((x) => x.item.perKg != null);

  const amountLabel = useCallback(
    (line: MenuLine, item: MenuOrderItem) =>
      item.perKg != null && line.g ? formatGrams(line.g, words) : `×${line.q ?? 1}`,
    [words],
  );

  // A delivery needs somewhere to deliver to: until it is typed, «send» shows
  // the address box instead of opening WhatsApp.
  const needAddress = mode === "delivery" && !who.address.trim();
  const askAddress = () => {
    setBasketOpen(true);
    window.setTimeout(() => addressRef.current?.focus(), 350);
  };

  const waUrl = lines.length
    ? waLink(
        whatsapp,
        buildMenuMessage({
          greeting: t.greeting,
          storeName,
          lines: lines.map((x) => ({
            name: messageName(x.item),
            amount: amountLabel(x.line, x.item),
            price: money(linePrice(x.line, x.item)),
            note: x.line.n ?? null,
          })),
          totalLabel: t.total,
          total: money(total),
          approxNote: hasWeighed ? t.weightNote : null,
          name: { label: t.name, value: who.name },
          mode: { label: t.howGetLabel, value: mode === "delivery" ? t.delivery : t.pickup },
          address: { label: t.address, value: mode === "delivery" ? who.address : "" },
        }),
      )
    : null;

  // ---------- layout: the rail sticks under the site header, whatever its height ----------
  const railRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The site's own sticky header — not the store card's or this menu's.
    const header =
      document.querySelector<HTMLElement>("[data-site-header]") ??
      Array.from(document.querySelectorAll<HTMLElement>("header")).find(
        (h) => getComputedStyle(h).position === "sticky" || getComputedStyle(h).position === "fixed",
      ) ??
      null;
    const root = rootRef.current;
    if (!header || !root) return;
    const set = () => root.style.setProperty("--menu-top", `${header.getBoundingClientRect().height}px`);
    set();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(set) : null;
    ro?.observe(header);
    return () => ro?.disconnect();
  }, []);

  // ---------- which section is on screen (scroll position, not an observer:
  // IntersectionObserver never fires in some embedded webviews) ----------
  const [active, setActive] = useState<string | null>(null);
  const shownRef = useRef<{ id: string }[]>([]);
  useEffect(() => {
    let raf = 0;
    const measure = () => {
      raf = 0;
      const railBottom = railRef.current?.getBoundingClientRect().bottom ?? 0;
      let current: string | null = null;
      for (const g of shownRef.current) {
        const el = document.getElementById(`menu-sec-${g.id}`);
        if (el && el.getBoundingClientRect().top - railBottom <= 24) current = g.id;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // Keep the active chip in view inside the rail — horizontally only, so the
  // page itself never jumps.
  useEffect(() => {
    const rail = railRef.current;
    if (!rail || !active) return;
    const chip = rail.querySelector<HTMLElement>(`[data-chip="${active}"]`);
    const strip = chip?.parentElement;
    if (!chip || !strip) return;
    const c = chip.getBoundingClientRect();
    const r = strip.getBoundingClientRect();
    if (c.left < r.left || c.right > r.right) {
      strip.scrollBy({ left: c.left - r.left - (r.width - c.width) / 2, behavior: "smooth" });
    }
  }, [active]);

  // On a phone the keyboard rises over the bottom sheet: bring the field up.
  const keepInView = (e: React.FocusEvent<HTMLElement>) => {
    const el = e.currentTarget;
    window.setTimeout(() => el.scrollIntoView({ block: "center", behavior: "smooth" }), 300);
  };

  const reduceMotion = () =>
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function goTo(id: string) {
    const el = document.getElementById(`menu-sec-${id}`);
    if (!el) return;
    const railH = railRef.current?.getBoundingClientRect().height ?? 0;
    const top = parseFloat(rootRef.current?.style.getPropertyValue("--menu-top") || "0");
    const y = el.getBoundingClientRect().top + window.scrollY - top - railH - 8;
    window.scrollTo({ top: y, behavior: reduceMotion() ? "auto" : "smooth" });
  }

  // ---------- search ----------
  const [query, setQuery] = useState("");
  const q = normalizeSearch(query);
  const shown = useMemo(
    () =>
      q
        ? groups
            .map((g) => ({
              ...g,
              items: g.items.filter((i) =>
                normalizeSearch(`${i.name} ${i.description ?? ""}`).includes(q),
              ),
            }))
            .filter((g) => g.items.length)
        : groups,
    [q, groups],
  );
  useEffect(() => {
    shownRef.current = shown;
    window.dispatchEvent(new Event("scroll"));
  }, [shown]);

  // ---------- the item sheet ----------
  const [openId, setOpenId] = useState<string | null>(null);
  const [grams, setGrams] = useState(500);
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const [gramsText, setGramsText] = useState("500");
  const openItem = openId ? byId.get(openId) ?? null : null;

  function open(item: MenuOrderItem) {
    if (item.soldOut) return;
    const cur = basket[item.id];
    const g = cur?.g ?? 500;
    setGrams(g);
    setGramsText(String(g));
    setQty(cur?.q ?? 1);
    setNote(cur?.n ?? "");
    setOpenId(item.id);
  }
  const closeItem = useCallback(() => setOpenId(null), []);

  function pickGrams(g: number) {
    const v = clampGrams(g);
    setGrams(v);
    setGramsText(String(v));
  }

  // The photo flies from the card into the basket — a short 3D arc. Purely
  // decorative: skipped under reduced motion and when anything is missing.
  const basketIconRef = useRef<HTMLSpanElement>(null);
  const [bumpKey, setBumpKey] = useState(0);
  function fly(id: string) {
    const from = document.querySelector<HTMLElement>(`[data-photo="${id}"]`);
    const item = byId.get(id);
    // No photo to fly, or motion turned off: the basket still answers.
    if (reduceMotion() || !from || !item?.imageUrl) {
      setBumpKey((k) => k + 1);
      return;
    }
    requestAnimationFrame(() => {
      const to = basketIconRef.current;
      if (!to) return;
      const a = from.getBoundingClientRect();
      const b = to.getBoundingClientRect();
      if (!a.width || !b.width) return;
      const img = document.createElement("img");
      img.src = (from.querySelector("img") as HTMLImageElement | null)?.currentSrc || item.imageUrl!;
      img.alt = "";
      Object.assign(img.style, {
        position: "fixed",
        left: `${a.left}px`,
        top: `${a.top}px`,
        width: `${a.width}px`,
        height: `${a.height}px`,
        objectFit: "cover",
        borderRadius: "14px",
        zIndex: "80",
        pointerEvents: "none",
        boxShadow: "0 16px 30px -12px rgba(0,0,0,.5)",
      } satisfies Partial<CSSStyleDeclaration>);
      document.body.appendChild(img);
      const dx = b.left + b.width / 2 - (a.left + a.width / 2);
      const dy = b.top + b.height / 2 - (a.top + a.height / 2);
      const anim = img.animate(
        [
          { transform: "perspective(600px) translate(0,0) scale(1) rotateY(0)", opacity: 1 },
          { transform: `perspective(600px) translate(${dx * 0.5}px, ${dy * 0.5 - 120}px) scale(.6) rotateY(180deg)`, opacity: 1, offset: 0.55 },
          { transform: `perspective(600px) translate(${dx}px, ${dy}px) scale(.12) rotateY(360deg)`, opacity: 0.2 },
        ],
        { duration: 720, easing: "cubic-bezier(.3,.7,.4,1)" },
      );
      anim.onfinish = () => {
        img.remove();
        setBumpKey((k) => k + 1);
      };
      anim.oncancel = () => img.remove();
    });
  }

  function commit() {
    if (!openItem) return;
    const id = openItem.id;
    const wasIn = !!basket[id];
    const cleanNote = note.trim().slice(0, NOTE_MAX) || undefined;
    const line: MenuLine =
      openItem.perKg != null ? { g: clampGrams(grams), n: cleanNote } : { q: clampQty(qty), n: cleanNote };
    writeBasket((b) => ({ ...b, [id]: line }));
    setOpenId(null);
    setAnnounce(`${t.added}: ${openItem.name}`);
    if (!wasIn) fly(id);
    else setBumpKey((k) => k + 1);
  }
  function removeLine(id: string) {
    writeBasket((b) => {
      const next = { ...b };
      delete next[id];
      return next;
    });
  }
  function clearAll() {
    writeBasket(() => ({}));
    setBasketOpen(false);
  }
  const [announce, setAnnounce] = useState("");

  const [basketOpen, setBasketOpen] = useState(false);
  const closeBasket = useCallback(() => setBasketOpen(false), []);
  // Emptying the basket from inside the sheet closes it (see the sheet's
  // open prop): an empty sheet with a dead «send» button is a dead end.

  const draftPrice = openItem
    ? linePrice(openItem.perKg != null ? { g: clampGrams(grams) } : { q: clampQty(qty) }, openItem)
    : 0;

  // Desktop pointer tilt on the cards; touch keeps the press effect from CSS.
  function tilt(e: React.PointerEvent<HTMLElement>) {
    if (e.pointerType !== "mouse") return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--ry", `${(x * 10).toFixed(2)}deg`);
    el.style.setProperty("--rx", `${(-y * 8).toFixed(2)}deg`);
  }
  function untilt(e: React.PointerEvent<HTMLElement>) {
    e.currentTarget.style.removeProperty("--rx");
    e.currentTarget.style.removeProperty("--ry");
  }

  return (
    <div ref={rootRef} className="pb-28 lg:pb-24">
      {/* 1. The sections, first. */}
      <header className="mb-5 text-center">
        <h2 className={`${s.title} text-3xl sm:text-4xl`}>{t.pickTitle}</h2>
        <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">{t.pickHint}</p>
      </header>
      <nav aria-label={t.sections} className={`${s.gateway} grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5`}>
        {groups.map((g, gi) => {
          const photos = g.items.filter((i) => i.imageUrl).slice(0, 3);
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => goTo(g.id)}
              className={`${s.tile} ${g.id === OFFERS ? s.tileOffer : ""}`}
              style={{ ["--i" as string]: gi }}
            >
              <span className={s.stack} aria-hidden="true">
                {photos.map((p, pi) => (
                  <span key={p.id} className={`${s.layer} ${[s.layer1, s.layer2, s.layer3][pi + (3 - photos.length)]}`}>
                    <Image src={p.imageUrl!} alt="" width={160} height={120} sizes="120px" />
                  </span>
                ))}
              </span>
              <span className="block truncate text-base font-extrabold">{g.name}</span>
              <span className={`${s.count} mt-1 inline-flex w-fit rounded-full px-2 py-0.5 text-xs font-bold`}>
                {countLabel(g.items.length, t.itemsCount, t.itemsFew)}
              </span>
            </button>
          );
        })}
      </nav>

      {/* 2. The rail + search, stuck under the header. */}
      <div
        ref={railRef}
        className={`${s.rail} -mx-[var(--m-page-x)] mt-6 border-b border-border/70 bg-background/90 px-[var(--m-page-x)] pb-2 pt-2 backdrop-blur-md lg:mx-0 lg:rounded-2xl lg:border lg:px-3`}
      >
        <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
          {groups.map((g) => (
            <button
              key={g.id}
              type="button"
              data-chip={g.id}
              onClick={() => goTo(g.id)}
              aria-current={active === g.id ? "true" : undefined}
              className={`${s.chip} ${active === g.id ? s.chipActive : g.id === OFFERS ? s.chipOffer : "bg-surface-muted text-foreground"} min-h-10 shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-bold`}
            >
              {g.name}
            </button>
          ))}
        </div>
        <label className="relative mt-2 block">
          <span className="sr-only">{t.search}</span>
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.search}
            className="h-10 w-full rounded-xl border border-border bg-surface ps-9 pe-9 text-sm focus:border-primary focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t.close}
              className="absolute end-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </label>
      </div>

      {/* 3. The items. */}
      {shown.length === 0 && (
        <p className="py-12 text-center text-sm text-muted-foreground">{t.noResults}</p>
      )}
      {shown.map((g) => (
        <section key={g.id} id={`menu-sec-${g.id}`} aria-labelledby={`menu-h-${g.id}`} className="mt-8">
          <div className={`${s.sectionHead} mb-3 flex items-end justify-between gap-3`}>
            <h3 id={`menu-h-${g.id}`} className={`${s.sectionTitle} text-2xl font-black`}>
              {g.name}
            </h3>
            <span className="pb-1 text-xs font-bold text-muted-foreground">
              {countLabel(g.items.length, t.itemsCount, t.itemsFew)}
            </span>
          </div>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map((item) => {
              const line = basket[item.id];
              return (
                <li key={item.id} className={s.card}>
                  <button
                    type="button"
                    onClick={() => open(item)}
                    onPointerMove={tilt}
                    onPointerLeave={untilt}
                    disabled={item.soldOut}
                    className={`${s.cardInner} ${line ? s.inOrder : ""} flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-3 text-start disabled:opacity-55`}
                  >
                    <span data-photo={item.id} className={`${s.photo} relative h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-surface-muted`}>
                      {item.wasPrice != null && (
                        <span className={`${s.offerBadge} absolute start-1 top-1 z-10 rounded-full px-1.5 py-0.5 text-[11px] font-black tabular-nums`}>
                          −{Math.round((1 - (item.perKg ?? item.unitPrice) / item.wasPrice) * 100)}%
                        </span>
                      )}
                      {item.imageUrl ? (
                        <Image src={item.imageUrl} alt="" fill sizes="80px" className="object-cover" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-2xl font-black text-primary/40">
                          {item.name.slice(0, 1)}
                        </span>
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span dir="auto" className="block font-extrabold leading-snug">{item.name}</span>
                      {/* In the offers an item is away from its own section — say which one. */}
                      {g.id === OFFERS && item.sectionId && sectionName.get(item.sectionId) && (
                        <span className="block text-xs font-bold text-muted-foreground">{sectionName.get(item.sectionId)}</span>
                      )}
                      {item.description && (
                        <span dir="auto" className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {item.description}
                        </span>
                      )}
                      <span className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-sm">
                        <bdi className="font-extrabold text-primary tabular-nums">
                          {shownPrice(item.perKg ?? item.unitPrice)}
                        </bdi>
                        {item.wasPrice != null && (
                          <del className="text-xs text-muted-foreground tabular-nums">{shownPrice(item.wasPrice)}</del>
                        )}
                        {item.perKg != null && (
                          <span className="text-xs text-muted-foreground">/ {t.perKg}</span>
                        )}
                        {item.soldOut && <span className="text-xs font-bold text-muted-foreground">· {t.soldOut}</span>}
                      </span>
                      {line && (
                        <span className="mt-1.5 inline-flex max-w-full items-center gap-1 truncate rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">
                          <bdi>{amountLabel(line, item)}</bdi>
                          <span aria-hidden="true">·</span>
                          <bdi className="tabular-nums">{money(linePrice(line, item))}</bdi>
                        </span>
                      )}
                    </span>
                    {!item.soldOut && (
                      <span
                        aria-hidden="true"
                        className={`${s.plus} flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground`}
                      >
                        {line ? <Pencil className="h-4 w-4" /> : <Plus className="h-5 w-5" />}
                        <span className="sr-only">{line ? t.edit : t.addToOrder}</span>
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      {/* 4. The basket bar. */}
      {lines.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(var(--m-tabbar-h)+env(safe-area-inset-bottom)+var(--m-sticky-gap))] z-40 px-[var(--m-page-x)] lg:bottom-5">
          <div className={`${s.bar} mx-auto flex max-w-3xl items-center gap-3 rounded-2xl border border-border bg-surface/95 p-3 shadow-2xl backdrop-blur-md`}>
            <button
              type="button"
              onClick={() => setBasketOpen(true)}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-start"
            >
              <span
                ref={basketIconRef}
                key={bumpKey}
                className={`${s.basket3d} ${bumpKey ? s.bump : ""} relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary`}
              >
                <ShoppingBasket className="h-6 w-6" />
                <span className="absolute -end-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-black text-primary-foreground tabular-nums">
                  {lines.length}
                </span>
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs text-muted-foreground">{t.viewOrder}</span>
                <bdi className="block text-lg font-black tabular-nums">{money(total)}</bdi>
              </span>
            </button>
            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (needAddress) {
                    e.preventDefault();
                    askAddress();
                  }
                }}
                style={{ background: WA_GREEN, boxShadow: `0 8px 18px -10px ${WA_GREEN}` }}
                className="flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-extrabold text-white transition-transform active:scale-95"
              >
                <MessageCircle className="h-4 w-4" />
                {t.sendShort}
              </a>
            )}
          </div>
        </div>
      )}

      <p className="sr-only" role="status" aria-live="polite">{announce}</p>

      {/* The item sheet. */}
      <BottomSheet
        desktop
        open={!!openItem}
        onClose={closeItem}
        title={openItem?.name ?? ""}
        closeLabel={t.close}
        footer={
          openItem && (
            <div className="flex flex-col gap-2" style={themeVars}>
              <button
                type="button"
                onClick={commit}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary font-extrabold text-primary-foreground"
              >
                {basket[openItem.id] ? t.updateOrder : t.addToOrder}
                <span aria-hidden="true">·</span>
                <bdi className="tabular-nums">{money(draftPrice)}</bdi>
              </button>
              {basket[openItem.id] && (
                <button
                  type="button"
                  onClick={() => {
                    removeLine(openItem.id);
                    setOpenId(null);
                  }}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold text-muted-foreground"
                >
                  <Trash2 className="h-4 w-4" />
                  {t.remove}
                </button>
              )}
            </div>
          )
        }
      >
        {openItem && (
          <div className="space-y-5" style={themeVars}>
            <div className={`${s.hero} flex items-center gap-4`}>
              <span className={`${s.heroImg} relative h-28 w-28 shrink-0 overflow-hidden rounded-2xl bg-surface-muted`}>
                {openItem.imageUrl && (
                  <Image src={openItem.imageUrl} alt="" fill sizes="112px" className="object-cover" />
                )}
              </span>
              <div className="min-w-0">
                {openItem.description && (
                  <p dir="auto" className="text-sm text-muted-foreground">{openItem.description}</p>
                )}
                <p className="mt-1 text-lg">
                  <bdi className="font-black text-primary tabular-nums">
                    {shownPrice(openItem.perKg ?? openItem.unitPrice)}
                  </bdi>
                  {openItem.wasPrice != null && (
                    <del className="ms-2 text-sm text-muted-foreground tabular-nums">{shownPrice(openItem.wasPrice)}</del>
                  )}
                  {openItem.perKg != null && <span className="text-sm text-muted-foreground"> / {t.perKg}</span>}
                </p>
              </div>
            </div>

            {openItem.perKg != null ? (
              <fieldset>
                <legend className="mb-2 text-sm font-extrabold">{t.chooseWeight}</legend>
                <div className="grid grid-cols-3 gap-2">
                  {WEIGHT_PRESETS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      aria-pressed={grams === g}
                      onClick={() => pickGrams(g)}
                      className={`${s.preset} ${grams === g ? s.presetOn : "border-border bg-surface"} min-h-11 rounded-xl border text-sm font-extrabold`}
                    >
                      {formatGrams(g, words)}
                    </button>
                  ))}
                </div>
                <p className="mb-2 mt-4 text-sm font-bold text-muted-foreground">{t.otherWeight}</p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={t.decrease}
                    disabled={grams <= GRAM_STEP}
                    onClick={() => pickGrams(Math.ceil(grams / GRAM_STEP) * GRAM_STEP - GRAM_STEP)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border disabled:opacity-40"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <label className="relative flex-1">
                    <span className="sr-only">{t.gramsInput}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={gramsText}
                      onChange={(e) => {
                        setGramsText(e.target.value);
                        const v = parseGramsInput(e.target.value);
                        if (v != null) setGrams(v);
                      }}
                      onFocus={(e) => e.currentTarget.select()}
                      onBlur={() => setGramsText(String(grams))}
                      dir="ltr"
                      className="h-11 w-full rounded-xl border border-border bg-surface pe-10 ps-3 text-center text-base font-extrabold tabular-nums focus:border-primary focus:outline-none"
                    />
                    <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                      {t.gram}
                    </span>
                  </label>
                  <button
                    type="button"
                    aria-label={t.increase}
                    onClick={() => pickGrams(Math.floor(grams / GRAM_STEP) * GRAM_STEP + GRAM_STEP)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                {!(WEIGHT_PRESETS as readonly number[]).includes(grams) && (
                  <p className="mt-2 text-center text-sm font-bold text-primary" aria-live="polite">
                    {formatGrams(grams, words)}
                  </p>
                )}
              </fieldset>
            ) : (
              <div>
                <p className="mb-2 text-sm font-extrabold">{t.quantity}</p>
                <div className="flex items-center justify-center gap-4">
                  <button
                    type="button"
                    aria-label={t.decrease}
                    disabled={qty <= 1}
                    onClick={() => setQty((v) => clampQty(v - 1))}
                    className="flex h-12 w-12 items-center justify-center rounded-xl border border-border disabled:opacity-40"
                  >
                    <Minus className="h-5 w-5" />
                  </button>
                  <span className="min-w-10 text-center text-2xl font-black tabular-nums" aria-live="polite">
                    {qty}
                  </span>
                  <button
                    type="button"
                    aria-label={t.increase}
                    disabled={qty >= MAX_QTY}
                    onClick={() => setQty((v) => clampQty(v + 1))}
                    className="flex h-12 w-12 items-center justify-center rounded-xl border border-border disabled:opacity-40"
                  >
                    <Plus className="h-5 w-5" />
                  </button>
                </div>
              </div>
            )}

            <label className="block">
              <span className="mb-2 block text-sm font-extrabold">{t.noteLabel}</span>
              <textarea
                value={note}
                maxLength={NOTE_MAX}
                rows={2}
                dir="auto"
                onChange={(e) => setNote(e.target.value)}
                onFocus={keepInView}
                placeholder={t.notePlaceholder}
                className="w-full resize-none rounded-xl border border-border bg-surface p-3 text-sm focus:border-primary focus:outline-none"
              />
            </label>
          </div>
        )}
      </BottomSheet>

      {/* The basket sheet. */}
      <BottomSheet
        desktop
        open={basketOpen && lines.length > 0}
        onClose={closeBasket}
        title={t.yourOrder}
        closeLabel={t.close}
        footer={
          waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={needAddress || undefined}
              onClick={(e) => {
                if (needAddress) {
                  e.preventDefault();
                  addressRef.current?.focus();
                }
              }}
              style={{ background: WA_GREEN, opacity: needAddress ? 0.55 : 1 }}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl font-extrabold text-white"
            >
              <MessageCircle className="h-5 w-5" />
              {t.send}
              <span aria-hidden="true">·</span>
              <bdi className="tabular-nums">{money(total)}</bdi>
            </a>
          )
        }
      >
        <div style={themeVars}>
        <ul className="divide-y divide-border">
          {lines.map(({ id, line, item }) => (
            <li key={id} className="flex items-center gap-3 py-3">
              <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-surface-muted">
                {item.imageUrl && <Image src={item.imageUrl} alt="" fill sizes="56px" className="object-cover" />}
              </span>
              <span className="min-w-0 flex-1">
                <span dir="auto" className="block truncate font-bold">{messageName(item)}</span>
                <span className="block text-sm text-muted-foreground">
                  <bdi>{amountLabel(line, item)}</bdi> · <bdi className="tabular-nums">{money(linePrice(line, item))}</bdi>
                </span>
                {line.n && (
                  <span dir="auto" className="block truncate text-xs text-primary">↳ {line.n}</span>
                )}
              </span>
              <button
                type="button"
                aria-label={`${t.edit} — ${item.name}`}
                onClick={() => {
                  setBasketOpen(false);
                  open(item);
                }}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-border"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={`${t.remove} — ${item.name}`}
                onClick={() => removeLine(id)}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-border text-muted-foreground"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-lg font-black">
          <span>{t.total}</span>
          <bdi className="tabular-nums">{money(total)}</bdi>
        </div>
        {hasWeighed && <p className="mt-2 text-xs text-muted-foreground">{t.weightNote}</p>}
        <button
          type="button"
          onClick={clearAll}
          className="mt-2 inline-flex min-h-10 items-center gap-1.5 text-sm font-bold text-muted-foreground underline-offset-4 hover:underline"
        >
          <Trash2 className="h-4 w-4" />
          {t.clearAll}
        </button>
        <div className="mt-4 space-y-3">
          {!onlyMode && (
            <fieldset>
              <legend className="mb-2 text-sm font-bold">{t.howGet}</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["delivery", "pickup"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => writeWho({ ...who, mode: m })}
                    className={`${s.preset} ${mode === m ? s.presetOn : "border-border bg-surface"} min-h-11 rounded-xl border text-sm font-extrabold`}
                  >
                    {m === "delivery" ? t.delivery : t.pickup}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
          <label className="block">
            <span className="mb-1 block text-sm font-bold">{t.name}</span>
            <input
              value={who.name}
              maxLength={80}
              autoComplete="name"
              onChange={(e) => writeWho({ ...who, name: e.target.value })}
              onFocus={keepInView}
              placeholder={t.namePh}
              className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-primary focus:outline-none"
            />
          </label>
          {mode === "delivery" && (
          <label className="block">
            <span className="mb-1 block text-sm font-bold">
              {t.address} <span className="text-primary" aria-hidden="true">*</span>
            </span>
            <input
              ref={addressRef}
              required
              aria-invalid={needAddress || undefined}
              aria-describedby={needAddress ? "menu-address-need" : undefined}
              value={who.address}
              maxLength={200}
              autoComplete="street-address"
              onChange={(e) => writeWho({ ...who, address: e.target.value })}
              onFocus={keepInView}
              placeholder={t.addressPh}
              className="h-11 w-full rounded-xl border border-border bg-surface px-3 text-sm focus:border-primary focus:outline-none"
            />
            {needAddress && (
              <span id="menu-address-need" className="mt-1 block text-xs font-bold text-primary">
                {t.addressNeeded}
              </span>
            )}
          </label>
          )}
          {mode === "delivery" && (account?.savedAddresses.length ?? 0) > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-bold text-muted-foreground">{t.savedAddress}</p>
              <div className="flex flex-wrap gap-1.5">
                {account!.savedAddresses.map((a) => (
                  <button
                    key={a.value}
                    type="button"
                    aria-pressed={who.address === a.value}
                    onClick={() => writeWho({ ...who, address: a.value.slice(0, 200) })}
                    className={`${who.address === a.value ? s.chipActive : "bg-surface-muted"} max-w-full truncate rounded-full px-3 py-1.5 text-xs font-bold`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t.phoneNote}</p>
        </div>
        </div>
      </BottomSheet>
    </div>
  );
}
