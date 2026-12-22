# Canonical location catalogue

`catalogue.json` is the shared source for towns, counties, neighbourhoods, aliases, and stable location IDs. Consumers must derive their options and matching rules from this catalogue instead of maintaining independent location lists.

## Identity

- `canonical_key` is the human-readable natural key, for example `town/juja` or `neighbourhood/nairobi/buruburu`.
- `id` is the stable UUID stored on listings, provider coverage, leads, and alerts.
- The 94 IDs in `legacy_dashboard_ids` are existing provider-dashboard records and must never be replaced.
- Every other ID is UUIDv5, using the URL namespace and `https://mitasafi.com/locations/{canonical_key}` as the name.
- `slug` remains globally unique because the existing database constraint requires it. Legacy dashboard and local-search slugs are preserved even when they differ from the canonical name.

## Hierarchy

- County records have no `town_id`.
- Town records point to themselves through `town_key` and `town_id`.
- Neighbourhood records point to their parent town.
- A town search matches records with that `town_id`.
- A specific neighbourhood search matches the neighbourhood ID and the broad parent-town ID. This keeps a town-level listing or provider discoverable from a more specific estate search without returning every other estate in the town.

Names, aliases, slugs, legacy wizard IDs, and UUIDs resolve case-insensitively after Unicode punctuation normalization. Resolution must be scoped by town when a name occurs in more than one town. Arbitrary typed text remains valid, but it has no canonical ID until it is mapped.

## Derived views

- `town_keys` preserves the town order used by local search and listing entry.
- `local_county_keys` preserves the four current county landing pages.
- `standalone_places` preserves standalone names and URL slugs, including `Lang’ata` and `upper-hill`.
- `nairobi_area_keys` and `area_groups` preserve the shared constants and their ordering through canonical keys rather than duplicate runtime name lists.
- `find_my_home_order` reproduces each town's curated suggestions.
- `places_order` reproduces the smaller static local-search area list.
- `wizard_groups`, `wizard_group`, `wizard_order`, and `wizard_id` reproduce the listing wizard without a parallel catalogue.
- `provider_enabled` and `marketplace_enabled` identify the compact default option sets. They do not make other canonical records invalid, and searchable inputs may resolve the full catalogue.

## Matching and legacy fallback

`resolver.ts` resolves canonical IDs, natural keys, names, slugs, aliases, and legacy wizard IDs. `postgrest.ts` turns a resolved match into the contents of a PostgREST `or(...)` group.

- A specific neighbourhood match gives its own `location_id` precedence over its parent `town_id`, preventing sibling estates from matching one another.
- Town and county matches accept either canonical ID column.
- Legacy area and city text is consulted only when both canonical ID columns are null. Display text can never override a conflicting backfilled ID.
- Broad legacy fallback includes every scoped display name and alias, including Find My Home-only names. Canonical UUIDs are not duplicated into text regexes.
- The full catalogue is server-side. Browser consumers import only the generated JSON views in `views/`.
- `criteria.ts` resolves broad place context and any number of selected areas. `parseLocationAreaValues` is the shared comma-separated URL/API parser.
- `src/lib/listings/location.ts` applies town context to property area searches and preserves substring matching for unknown typed text. Multiple areas are one OR group. Its temporary pre-migration filter uses `legacyLocationMatchFilter`; it must switch to `locationMatchFilter` in the same release that adds the canonical ID columns.
- `src/lib/services/location.ts` applies the same rules to provider coverage. Selected areas are alternatives in one embedded `provider_service_areas` OR group; place context disambiguates them without re-adding every sibling estate. Unknown typed coverage retains exact-area matching, now case-insensitive. Its temporary pre-migration filter must switch to `locationMatchFilter` with the schema release.
- Property and service cross-links preserve both place and all selected areas. Local-search inventory supplies canonical place keys instead of independent area lists.

## Verification

Run `npm run test:locations` with Node 22. This command:

1. Validates unique identities, deterministic UUIDs, existing ID preservation, hierarchy, geography, alias collisions, contiguous display orders, and the accepted regression cases.
2. Checks that every generated view is current with `generate-views.mjs --check`.
3. Runs the resolver, shared-criteria, and PostgREST regression tests, including Buruburu casing, Tena, Upper Hill, ambiguous Lavington, incorrect legacy Nairobi city values, Juja Town, Ruiru Town Centre, sibling exclusion, multi-area OR groups, unknown text, ID precedence, null-only text fallback, and the Nairobi request-size budget. Jest query-builder suites additionally cover the listing and provider consumers.

The initial reconciliation also proved exact derivation of the legacy towns, places, Find My Home suggestions, shared Nairobi constants, area groups, and listing-wizard groups. It mapped all 61 provider-coverage rows and all 26 listing rows. Expected corrections are limited to Athi River, Kitengela, Mlolongo, Ngong, Ruiru, and Syokimau geography, plus the display names `Upper Hill` and `Tena Estate`.

The adapters in `src/lib/site/places.ts`, `src/lib/site/marketplace.ts`, `src/lib/find-my-home/neighbourhoods.ts`, `src/lib/constants/index.ts`, and the landlord listing types consume these views. Marketplace options intentionally expand from the legacy 52-value subset to all 142 provider-enabled canonical locations so existing coverage is selectable.
