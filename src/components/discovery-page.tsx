import Link from "next/link";
import { Package, SearchX } from "lucide-react";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { CategoryKey } from "@/lib/catalog";
import { dictSlice } from "@/lib/dict-slice";
import {
  clearedQuery,
  discoveryHref,
  groupOptions,
  isDefaultQuery,
  parseDiscoveryQuery,
  regionOptions,
  resolveFilters,
  sectorOptions,
  withQuery,
  type DiscoveryQuery,
} from "@/lib/discovery";
import {
  getDiscoveryCoverage,
  getDiscoveryResults,
} from "@/lib/data/discovery";
import { getUsdLbpRate } from "@/lib/data/settings";
import { searchOfferings } from "@/lib/data/search";
import { ProductMiniCard } from "@/components/product-mini-card";
import { KindHeading } from "@/components/search/kind-heading";
import { Container } from "@/components/ui/container";
import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { DiscoveryFilters } from "@/components/discovery-filters";
import { ExploreClient } from "@/components/explore-client";
import { SectorShortcuts } from "@/components/search/sector-shortcuts";
import { CountText } from "@/components/ui/count-text";

export type RawSearchParams = Record<string, string | string[] | undefined>;

/** The query a page will actually run: the URL, with a category page's sector
 *  forced so `?sector=` cannot be used to browse a different sector from inside
 *  one, and so the canonical URL of /category/food is never /category/food with
 *  a contradicting parameter. */
export function resolveQuery(
  sp: RawSearchParams,
  pinned?: CategoryKey,
): DiscoveryQuery {
  const q = parseDiscoveryQuery(sp);
  return pinned ? { ...q, sector: pinned, group: null } : q;
}

/**
 * The body shared by /explore and /category/[slug].
 *
 * Both pages ask the same question — "which stores, given these constraints" —
 * and the only difference is whether the sector is chosen by the buyer or fixed
 * by the route. Keeping one server component means the URL contract, the
 * emptiness rules and the pagination behave identically on both, rather than
 * drifting the way two copies of a filter bar always do.
 */
export async function DiscoveryPage({
  lang,
  dict,
  base,
  query,
  pinned,
  header,
}: {
  lang: Locale;
  dict: Dictionary;
  /** Locale-prefixed path, e.g. `/ar/explore`. */
  base: string;
  query: DiscoveryQuery;
  pinned?: CategoryKey;
  /** Rendered above the filters — each route's own title block. */
  header?: React.ReactNode;
}) {
  const [coverage, result, lbpRate, offerings] = await Promise.all([
    getDiscoveryCoverage(),
    getDiscoveryResults(query),
    getUsdLbpRate(),
    // The field above says «متجر أو منتج». The store query cannot see a
    // product, so the words are also put to the product search — otherwise a
    // dish typed by name ends on "0 stores" while the dish is on sale.
    query.q ? searchOfferings(query.q) : Promise.resolve([]),
  ]);
  // The full results page for the same words, keeping the chosen region.
  const fullSearchHref = (() => {
    const sp = new URLSearchParams({ q: query.q });
    if (query.region) sp.set("region", query.region);
    return `/${lang}/search?${sp.toString()}`;
  })();

  const filters = resolveFilters(pinned ? [pinned] : null, coverage);
  const facets = {
    groups: groupOptions(coverage),
    sectors: sectorOptions(coverage),
    regions: regionOptions(coverage),
  };

  // A pinned sector lives in the path, so it is stripped from every link this
  // page builds — one page, one address.
  const linkQuery: DiscoveryQuery = pinned ? { ...query, sector: null } : query;
  const sectorIsEmpty = pinned != null && (coverage.bySector[pinned] ?? 0) === 0;
  // Browse belongs on the arrival screen only. The moment a buyer has typed or
  // narrowed something, the answer is the page, and a grid of doors above it
  // pushes that answer off the phone.
  const showBrowse = pinned == null && isDefaultQuery(query);
  const pageHref = (p: number) =>
    discoveryHref(base, withQuery(linkQuery, { page: p }));

  return (
    <Container className="py-6 sm:py-8">
      {header}

      <DiscoveryFilters
        lang={lang}
        dict={dictSlice(dict, [
          "discovery",
          "catalog",
          "groups",
          "sort",
          "explore",
          "common",
          "sectorCards",
        ])}
        base={base}
        query={query}
        filters={filters}
        facets={facets}
        pinned={pinned}
        total={result.total}
      />

      {/* Browse, on the screen where there is nothing to narrow yet.
          Phones only: the sector facet row above is `hidden lg:flex`, so at
          desktop width these tiles would be a second copy of a control the
          buyer can already see, while on a phone the sectors exist nowhere
          except inside the filter sheet. A category page is excluded — you are
          already inside a sector, and the doors out of it are the sibling links
          in its own header. */}
      {showBrowse && (
        <SectorShortcuts
          className="mt-6 lg:hidden"
          title={dict.categories.title}
          titleId="sec-browse"
          options={facets.sectors}
          names={dict.catalog}
          countLabel={dict.discovery.storesCount}
          href={(key) => discoveryHref(base, withQuery(linkQuery, { sector: key }))}
        />
      )}

      <section aria-labelledby="sec-results" className="mt-6">
        <h2 id="sec-results" className="text-sm text-muted-foreground">
          {/* Two numbers, not one sum: the stores that are on Matjar, and the
              public-directory addresses nobody here runs. «2,108 متجر» told
              the buyer two thousand shops were trading on the platform. */}
          <CountText forms={dict.explore.results} n={result.total - result.directory} />
          {result.directory > 0 && (
            <>
              {" · "}
              <CountText forms={dict.discovery.directoryCount} n={result.directory} />
            </>
          )}
        </h2>

        <div className="mt-4">
          {result.stores.length > 0 ? (
            <ExploreClient
              lang={lang}
              dict={dictSlice(dict, [
                "explore",
                "catalog",
                "featured",
                "discovery",
                "trust",
                "offering",
                "sectorCards",
              ])}
              stores={result.stores}
              lbpRate={lbpRate}
              term={query.q}
            />
          ) : offerings.length > 0 ? (
            // No shop by that name, but the words matched something on sale:
            // say so in one line instead of the dead-end empty state.
            <p className="rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">
              {dict.discovery.noStoresButOfferings}
            </p>
          ) : (
            <EmptyState
              icon={SearchX}
              title={query.q ? dict.discovery.emptySearchTitle : dict.discovery.emptyTitle}
              description={query.q ? dict.discovery.emptySearchBody : dict.discovery.emptyBody}
              // On a sector with no merchant at all, "clear the filters" would
              // reload the same empty page. The only honest way out is the rest
              // of the marketplace. A typed search goes to the full results
              // page, which also searches listings and takes a "tell us what
              // you were looking for" note.
              action={
                sectorIsEmpty
                  ? { href: `/${lang}/explore`, label: dict.explore.title }
                  : query.q
                    ? { href: fullSearchHref, label: dict.discovery.searchEverywhere }
                    : {
                        href: discoveryHref(base, {
                          ...clearedQuery(linkQuery),
                          q: "",
                        }),
                        label: dict.discovery.clearAll,
                      }
              }
            />
          )}
        </div>

        {offerings.length > 0 && (
          <section aria-labelledby="sec-offerings" className="mt-8">
            <KindHeading
              id="sec-offerings"
              icon={Package}
              label={dict.discovery.offeringsHeading}
              desktopLabel={dict.discovery.offeringsHeading}
              count={offerings.length}
            />
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {offerings.map((p) => (
                <ProductMiniCard
                  key={p.id}
                  lang={lang}
                  id={p.id}
                  name={p.name}
                  nameEn={p.nameEn}
                  price={p.price}
                  discountPrice={p.discountPrice}
                  imageUrl={p.imageUrl}
                  storeName={p.storeName}
                  lbpRate={lbpRate}
                  offering={{
                    itemKind: p.itemKind,
                    category: p.category,
                    durationMinutes: p.durationMinutes,
                  }}
                  copy={dict.offering}
                />
              ))}
            </div>
            <Link
              href={fullSearchHref}
              className="mt-4 inline-flex min-h-11 items-center text-sm font-bold text-primary hover:underline"
            >
              {dict.discovery.searchEverywhere}
            </Link>
          </section>
        )}

        {result.pageCount > 1 && (
          <nav
            aria-label={dict.sort.label}
            className="mt-8 flex items-center justify-center gap-3"
          >
            {result.page > 1 ? (
              <ButtonLink href={pageHref(result.page - 1)} variant="secondary">
                {dict.discovery.prevPage}
              </ButtonLink>
            ) : (
              <span />
            )}
            <span className="text-sm text-muted-foreground tabular-nums">
              {result.page} / {result.pageCount}
            </span>
            {result.page < result.pageCount && (
              <ButtonLink href={pageHref(result.page + 1)}>
                {dict.discovery.nextPage}
              </ButtonLink>
            )}
          </nav>
        )}
      </section>
    </Container>
  );
}
