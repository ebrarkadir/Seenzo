# TC-012 — Manual A/B Taste Compatibility Test Plan

Use two synthetic accounts on a development build. Do not use production user dumps.

---

## Prep

1. Accounts **A** and **B** with usernames, avatars, and ≥5 informative movie/show ratings each.
2. Confirm Edge Function `taste-compatibility` is deployed.
3. Confirm TC-007 / TC-008 / request-budget migrations are applied remotely.

---

## Privacy

| # | Steps | Expected |
|---|-------|----------|
| P1 | A → Edit Profile → Taste Compatibility defaults | **Nobody** selected |
| P2 | A sets **Everyone**, leave and reopen | Persisted Everyone; “Preference saved” |
| P3 | A sets **Followers**, then **Nobody** | Persisted; no opt-in by default after Nobody |
| P4 | After visibility change, reopen a prior B comparison | Prior in-memory result cleared; Compare required again |
| P5 | Airplane mode save | Error copy; previous selection restored |

---

## Compare flow (A viewing B)

| # | Steps | Expected |
|---|-------|----------|
| C1 | Open B while both Everyone (or valid followers) | Card shows ready state — **no auto request** |
| C2 | Tap **Compare tastes** | Loading → available card with score ring (not 0 if missing) |
| C3 | Tap **View Compatibility** | Detail opens; **no second network call** if cache warm |
| C4 | Switch Overall / Movies / TV Shows | Tabs update locally; no new Edge request |
| C5 | Partial data (only movies eligible) | Partial banner; show score `—` |
| C6 | Insufficient ratings | Opaque insufficient copy; retry allowed |
| C7 | B sets Nobody, A finalizes/recompares | Opaque **unavailable** (no block/privacy reason) |
| C8 | A opens own profile tab | **No** Compatibility card |
| C9 | Rapid switch B → C during request | No B result painted on C |
| C10 | Sign out / switch account | Results cleared |

---

## Errors

| # | Steps | Expected |
|---|-------|----------|
| E1 | Trigger 429 (many compares) | Rate-limit copy + Retry |
| E2 | Offline compare | Temporary/network failure copy + Retry |
| E3 | Expired session | Auth error guidance |

---

## Privacy / disclosure

| # | Check |
|---|-------|
| D1 | No peer media IDs, title lists, or raw ratings on card/detail |
| D2 | Info sheet explains confidence, metadata, non-probability |
| D3 | Privacy footer present on detail |

---

## Pass criteria

All rows above pass on iOS and Android development clients before TC-012 sign-off.
