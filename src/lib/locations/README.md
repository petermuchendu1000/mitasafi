# Canonical location catalogue

## Purpose

`catalogue.json` is the single editing source for the county, town, and neighbourhood hierarchy used by MitaSafi location catalogues. It gives every record a stable ID and preserves the hierarchy needed to distinguish identical neighbourhood names in different towns.

The names are curated property-market labels, not official boundary claims. A suggestion does not imply that a listing or provider exists there.

## Stable IDs

- County: `county:<slug>`, for example `county:kiambu`.
- Town: `town:<slug>`, for example `town:ruiru`.
- Area: `area:<town-slug>:<area-slug>`, for example `area:ruiru:githurai-45`.

IDs are persistent data, not values to regenerate from a changed display name. Do not reuse an ID for a different place. A display-name correction keeps the existing ID and adds the old spelling as an alias when needed.

Production database UUIDs must not be copied into this file. Legacy provider mappings use dashboard slugs only. Database UUID mapping and persistent canonical ID columns belong to the later data-migration step.

## Hierarchy and aliases

Each area belongs to one town, and each town belongs to one county. Parent links support coarse stored values without merging distinct places. For example, `area:juja:juja-town` has parent `town:juja`, and `area:ruiru:ruiru-town-centre` has parent `town:ruiru`.

Normalization handles case, spacing, punctuation, and slug differences. It does not perform fuzzy matching. `Upperhill` therefore resolves to `Upper Hill`, while an unrelated spelling does not.

Area aliases are town-scoped. `Githurai 45` resolves independently under Nairobi and Ruiru. A global lookup returns an `ambiguous` result with all candidates instead of guessing. County and town names can also be globally ambiguous, so callers can use `resolveCounty`, `resolveTown`, or `resolveArea` when the kind or town is known.

Explicit aliases are reserved for reviewed equivalents that normalization cannot prove. The initial catalogue includes provider `Tena` as an alias of Nairobi `Tena Estate`.

The resolver API is exported from `index.ts`:

- `getLocationById` and `getTownBySlug` for exact lookups.
- `resolveLocation`, `resolveCounty`, `resolveTown`, and `resolveArea` for normalized lookups.
- `resolveProviderSlug` for legacy dashboard mappings.
- `getParentTown` and `getCountyForLocation` for hierarchy traversal.
- `listAreasInTown` for canonical area membership.

### Resolution examples

| Call | Result |
| --- | --- |
| `resolveArea("nairobi", "Upperhill")` | Resolves `area:nairobi:upper-hill` through normalization. |
| `resolveArea("nairobi", "Tena")` | Resolves `area:nairobi:tena-estate` through the reviewed alias. |
| `resolveArea("nairobi", "Burubur")` | Returns `not_found`; fuzzy matching is deliberately not used. |
| `resolveLocation("Githurai 45")` | Returns `ambiguous` with the Nairobi and Ruiru candidates. |
| `resolveArea("ruiru", "Githurai 45")` | Resolves only `area:ruiru:githurai-45`. |
| `getParentTown("area:juja:juja-town")` | Returns `town:juja` for coarse parent-town fallback. |

Callers must supply a town slug when resolving an area whose name occurs in more than one town. They must also handle `not_found` and `ambiguous` explicitly rather than treating every input as a canonical ID.

## Generated compatibility adapters

The JSON file is not imported into browser bundles by the legacy catalogue adapters. The generator writes lightweight TypeScript literals from the JSON so existing imports and client payload shapes remain stable.

| Generated file | Existing contract preserved |
| --- | --- |
| `src/lib/site/places.ts` | `towns`, `counties`, `places`, `findPlace`, `townNames` |
| `src/lib/find-my-home/neighbourhoods.ts` | `NEIGHBOURHOODS_BY_TOWN`, `neighbourhoodSuggestions` |
| `src/lib/constants/areas.ts` | `NAIROBI_AREAS`, `NairobiArea`, `AREA_GROUPS` |
| `src/app/dashboard/landlord/listings/new/location-areas.ts` | Listing-wizard `NAIROBI_AREAS` groups |

`src/lib/constants/index.ts` and the listing-wizard `types.ts` re-export their generated adapters. `src/lib/site/marketplace.ts` remains unchanged because it already derives its values from the places and constants contracts.

After editing `catalogue.json`, run:

```bash
npm run locations:generate
npm run locations:check
node --test scripts/ci/generate-location-catalogue.test.mjs
```

The freshness check compares content independently of LF and CRLF line endings, so a Windows checkout does not require regeneration. Other content changes still fail the check. Generation writes LF; Git can convert working-tree line endings according to local configuration.

Commit the JSON and all regenerated files together. CI runs the freshness check, generator mutation tests, TypeScript, and Jest. Do not edit generated files directly.

## Legacy mappings

The `legacy` section records membership and ordering needed by existing contracts, plus slug-only provider mappings for the later backfill. It is compatibility metadata, not a second location hierarchy. Canonical geography always comes from `counties` and `towns`.

The initial mapping retains 13 provider or listing areas outside the Find My Home suggestion catalogue for review: Ruiru Bypass, Bomas, Gitanga, Hardy, Industrial Area, Madaraka, Ngong Road, Ngumo, Riara, Rongai, Satellite, Two Rivers, and Village Market. Retention does not assert that they are duplicates or official boundaries.

Six legacy provider rows have stored geography that conflicts with the canonical town hierarchy: Athi River, Kitengela, Mlolongo, Ngong, Ruiru, and Syokimau. Their canonical IDs point to the expected Machakos, Kajiado, or Kiambu towns. Correcting production rows is a later, separate migration step.

## Step 1 boundary

This step adds the catalogue, resolver, generated adapters, and verification only. It does not change property or provider matching, saved-alert criteria, lead storage, database rows, or deployment state. Those changes require subsequent reviewed steps.
