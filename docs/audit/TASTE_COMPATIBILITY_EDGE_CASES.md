# Taste Compatibility V1 — Edge Cases & UI Reuse

**Checkpoint:** `b9ff754`  
**Date:** 2026-12-10  
**Read-only.**

---

## 1. Edge-case analysis

| Case | Current infrastructure behavior (Verified) | Compatibility handling (Assumption) |
|------|--------------------------------------------|-------------------------------------|
| **Identical tastes** | Two equal TasteModels / same seeds → relevance to same candidates similar | Score should saturate high; still show confidence from sample size |
| **Opposite tastes** | Pos/neg seeds invert; `scoreRelevance` conflict paths | Need explicit disagreement / negative-overlap term — **not** in frozen V5 U↔U API |
| **No common rated titles** | Friends RPC may still return disjoint liked sets | Allow genre/interest overlap without co-rated titles; mark “no shared titles” |
| **Sparse history** | `ready:false` if &lt;3 rated-with-genres (`constants.js` L59, `tasteModel.js` ~L299) | Show insufficient-data empty state; don’t fake high scores |
| **Movie-only / show-only** | TasteModel is **per mediaKind** (`mediaKind` on model) | Compute separate movie & show compatibility or one combined with clear split UI |
| **Episode-only ratings** | Episodes own-only; activity publish limited | Treat as weak/absent for cross-user unless published; don’t require episode join for V1 |
| **Different rating habits** | `seedWeight` uses distance from 5.5 + confidence; TV confidence from progress | Consider habit normalization later; V1 may use rank-correlation on co-rated ids if available |
| **Hundreds of ratings** | Local profile build OK; Trakt hydrate costly; Friends RPC paginates liked pool | Cap seed/feature sample; server-side aggregate preferred |
| **Few ratings** | Cold-start / history confidence paths in V4→V5 | Low confidence badge; disable Match-like certainty |
| **Private profile** | Card may be limited; ratings still only via share+follow | Compatibility CTA hidden unless relation+share allow |
| **Blocked users** | RPCs return empty / profile hidden | No Compatibility entry |
| **Guest / demo** | `demoMode` local catalog; no cloud friend RPCs meaningfully | Disable or demo-only synthetic — never mix demo ids into cloud RPC |
| **Missing Trakt metadata** | Features `avail.G` false; readiness/sim degrade | Skip titles without genres; reduce confidence |
| **Rating changes** | Triggers update activity when share ON; liked RPC reads **current** media_entries | Invalidate compatibility cache on own rating change; friend side eventual |
| **Account switching** | Tracking envelopes per account (`accountStore`) | Clear any pairwise cache keyed by user ids |

---

## 2. UI integration map (Verified reusable pieces)

| Need | Reuse | Path |
|------|-------|------|
| Profile chrome | `ProfileHeader`, `PublicProfileView` | `src/components/profile/ProfileHeader.js`, `src/components/social/PublicProfileView.js` |
| Public route | `/user/[username]` | `src/app/user/[username].js` |
| Score color bands | `matchBadgeTone` + `MatchFitLabel` | `src/components/media/matchBadgeTone.js`, `MatchFitLabel.js` — **reuse tones for a Compatibility index UI**, not Discover Match semantics |
| Section header + info | `RecommendationScreenHeader` pattern | `src/components/discover/RecommendationScreenHeader.js` |
| Mode switch (Movie/Show) | `SegmentedControl` | `src/components/ui/SegmentedControl.js` |
| Charts / stats layout | Insights sections | `src/components/insights/*`, `src/app/insights.js` |
| Avatars | ProfileHeader + FriendsRatingsSection avatar rows | |
| Theme | `src/theme/index.js` | colors/spacing/typography |
| Empty / gated copy | Social unavailable / sign-in empties | i18n `discover.friendsRec.*`, social strings |

**Avoid:** Reusing Discover Match % copy (“Fit”) for people-compatibility without new i18n — users must not confuse title-Fit with person-compatibility (**Assumption**).

### Suggested future surfaces (not implemented)

1. Compact card on public/own profile when gates pass.  
2. Detail route e.g. `/user/[username]/compatibility` (Assumption) with SegmentedControl movie/show, confidence, overlap summary.

---

## 3. Watch Together — shared substrate only

**Assumption:** Compatibility outputs that help later Watch Together without designing that algorithm now:

- Shared liked title id set (when share+follow)  
- Overlapping interest families / genres  
- Dual mediaKind readiness flags  
- Confidence / sparsity  

Do **not** define Watch Together ranking, session UX, or voting here.

---

## 4. Open product questions (blockers for design, not code)

1. Is Compatibility visible to **non-followers** on public profiles? (Today’s stack says **no** without new consent.)  
2. Is likes-only (≥7) enough for V1, or is full 1–10 vector required?  
3. Single score vs movie/show split scores?  
4. May UI list **shared title names**, or only aggregates?

---

## 5. Summary

Infrastructure supports a **followers + share-gated** Compatibility feature using existing social RPC patterns and frozen V5 **feature/taste builders** on allowed data. It does **not** support silent full-history taste reads of arbitrary users. Metadata requires Trakt/`mediaLibrary` hydration with strict budgets. UI can lean on profile + Match tone + insights components with new copy.
