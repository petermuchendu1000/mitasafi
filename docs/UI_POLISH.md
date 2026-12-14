# MitaSafi interface review

## What people noticed

- People on Reddit and Bluesky pointed to the same full-width gradients, icon tiles, rounded cards and generic headlines appearing across unrelated sites. Several described inconsistent keyboard navigation and low-contrast controls beneath the visual polish. These are observations from public discussions. [Reddit design discussion](https://www.reddit.com/r/UI_Design/comments/1tvb91q/ai_fatigue_from_seeing_same_designs/) · [Bluesky discussion](https://bsky.app/profile/dev.to.web.brid.gy/post/3mveuowtygol2)
- Hacker News commenters also singled out glow effects and repeated groups of three cards. These conventions also appear in established human-designed templates. The review treats them as visual and usability cues. [Hacker News discussion](https://news.ycombinator.com/item?id=49290499) · [Discussion of repeated card layouts](https://news.ycombinator.com/item?id=49754785)
- The mobile review uses WCAG 2.2 reflow and visible focus as practical checks. The route-specific browser fixtures also measure important touch controls and verify keyboard access. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

## What changed in MitaSafi

| Surface                            | Design decision                                                                                                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared interface                   | Use one locally hosted Plus Jakarta Sans variable face, readable action colors, simple borders and visible keyboard focus. Show a confirmation as a labelled dialog and keep a notification available while it has focus. |
| Public front door                  | Start with rental and service search. Let local photography, neighbourhoods, and the next step carry the homepage. Keep core marketplace destinations visible on phones.                                                  |
| Rental and service journeys        | Keep result controls together, show applied filters and useful empty states, and give detail actions room on narrow screens. Put provider records and actual coverage ahead of promotional claims.                        |
| Provider and landlord recruitment  | Explain the workflows visitors can use and link to the matching signup destinations. Remove unsupported promotional numbers and testimonials from the rebuilt pages.                                                      |
| Sign-in, support and reading pages | Use clear task labels, labelled forms and a readable article measure. Give missing and interrupted pages a visible way back to the marketplace.                                                                           |
| Signed-in workspaces               | Put resident tasks, service bookings, property operations, and provider jobs first. Preserve existing destinations through reusable workspaces and keyboard-operable mobile navigation.                                   |
| Administration                     | Keep real counts aligned in one queue panel and make user search available next to the page heading. Exact verification links, account controls and navigation remain accessible.                                         |

## Verification scope

The application route inventory has 165 page modules. The interface pass covers shared components plus the principal public, discovery, account, role and administration journeys. The actual Next.js route sweep passed 22 URLs at 320, 390, 768, and 1440 CSS pixels. Separate Chromium fixtures covered the admin overview and the four signed-in role homes, including Android-sized viewports and keyboard navigation. The sweeps use synthetic data. Production data, remote payments and published content require their own release verification.
