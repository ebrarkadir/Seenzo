# B03 — Deferred Manual Test Checklist

Automated verification is recorded in the B03 regression report. Items below require a running Expo session (device or emulator) and are **not** covered by Node suites alone.

Use three-button **and** gesture Android navigation where noted. Do not treat static code review as pass.

---

## A. B01 — Android navigation & safe area

| # | Check | Mode | Pass? |
|---|--------|------|-------|
| A1 | Tab labels (TV/Movies/Discover/Social/Profile) sit above system nav; remain tappable | 3-button | |
| A2 | Same as A1 | Gesture | |
| A3 | Show detail: scroll to end — last controls (e.g. Show more) not under system nav | 3-button | |
| A4 | Movie detail: scroll to end — content clears system nav | 3-button | |
| A5 | Edit profile / Insights / Personal ratings / Public profile — bottom content reachable | 3-button | |
| A6 | Compatibility detail — readable footer; no huge empty gap | 3-button | |
| A7 | Sheets (rating, episode) — actions above system inset | Both | |
| A8 | Discussion composer + keyboard — send stays usable | Both | |
| A9 | Sign-in / sign-up scroll with keyboard | Both | |
| A10 | TV tab UndoBar sits above tab bar (not under system nav) | Both | |

---

## B. B02 — Drop Show eligibility

| # | Check | Pass? |
|---|--------|-------|
| B1 | Never tracked show — overflow has Add to watchlist; **no** Drop show | |
| B2 | Watchlist only (`plan`) — Remove from watchlist; **no** Drop show | |
| B3 | Title rating only, zero watched episodes — **no** Drop show | |
| B4 | Mark ≥1 episode watched — Drop show appears | |
| B5 | Drop → status dropped; Resume watching restores progress | |
| B6 | Unwatch all episodes → Drop show disappears | |
| B7 | Completed / caught-up show — Drop show still available | |
| B8 | Already dropped — Resume on overflow + primary button; no second Drop | |
| B9 | Remove from my shows still available when appropriate (unchanged) | |

---

## C. B08.02 — Lint-touched screens (smoke)

| # | Check | Pass? |
|---|--------|-------|
| C1 | Discover browse + search load; filter switch; Load more | |
| C2 | Discover friends rail loads when signed in | |
| C3 | Edit profile — taste visibility load/save; “Saved” appears after save | |
| C4 | Compatibility route by username — loading then detail | |
| C5 | TV / Movies For You ↔ My List toggle still works | |

---

## D. Watchlist For You

| # | Check | Pass? |
|---|--------|-------|
| D1 | Movies tab For You ranks To Watch list; My List order modes intact | |
| D2 | TV Watchlist For You ranks plan list; My List intact | |
| D3 | Watched / library titles do not appear as For You watchlist rows (candidates are watchlist-only) | |
| D4 | Cold start / insufficient ratings — empty or fallback messaging | |
| D5 | After rating / watch change, For You order updates on revisit | |
| D6 | Tap item → correct movie/show detail | |
| D7 | Account B does not see account A’s For You ranking | |

---

## E. Friends Recommendations — Load More & multi-friend

| # | Check | Pass? |
|---|--------|-------|
| E1 | Discover rail “From friends” loads Most Liked / For You modes | |
| E2 | See All — initial page; Load more / onEndReached increases items | |
| E3 | Termination when pool exhausted — no infinite spinner | |
| E4 | No duplicate IDs in rail or See All | |
| E5 | Multiple eligible friends contribute; blocked users excluded | |
| E6 | Privacy / non-eligible friends do not leak titles | |
| E7 | Switch account / logout — stale friends list cleared | |
| E8 | Error + retry path when RPC/network fails | |
| E9 | Concurrent filter/mode switches do not flash wrong media kind | |

---

## F. Cross-feature smoke (existing contracts)

| # | Check | Pass? |
|---|--------|-------|
| F1 | Episode mark / unmark / undo | |
| F2 | Movie watched + rating create/update/clear | |
| F3 | Follow / unfollow / follow request accept-reject | |
| F4 | Block / unblock | |
| F5 | Profile visibility + discovery toggles | |
| F6 | Taste Compatibility compare refresh after rating change | |

---

## Verification legend

- **Automated** — Node / `expo lint` only (see B03 report).
- **Runtime** — this checklist on device/emulator.
- Do not mark runtime rows from code inspection alone.
