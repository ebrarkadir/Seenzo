// Discover search only. Keep provider order within equal title relevance tiers.
export function normalizeSearchQuery(value) {
  const query = String(value ?? '').trim();
  return query.length >= 2 ? query : '';
}

function titleKey(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/ı/g, 'i').replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function withoutArticle(value) {
  return value.replace(/^(the|an|a)\s+/, '');
}

function titleTier(title, query) {
  if (!title || !query) return 0;
  if (title === query) return 6;
  const bareTitle = withoutArticle(title);
  const bareQuery = withoutArticle(query);
  if (bareQuery && bareTitle === bareQuery) return 5;
  if (title.startsWith(query) || (bareQuery && bareTitle.startsWith(bareQuery))) return 4;
  if (title.split(' ').some((word, index, words) => words.slice(index).join(' ').startsWith(query))) return 3;
  const tokens = query.split(' ');
  if (tokens.length > 1 && tokens.every((token) => title.split(' ').some((word) => word.startsWith(token)))) return 2;
  if (title.includes(query)) return 1;
  return 0;
}

export function rankSearchResults(items, query) {
  const key = titleKey(query);
  return (items || []).map((item, index) => ({ item, index, tier: titleTier(titleKey(item?.title), key) }))
    .sort((a, b) => b.tier - a.tier || a.index - b.index).map(({ item }) => item);
}

// One generation owns page 1 and subsequent pages; stale requests cannot unlock a new generation.
export function createBrowseRequestGate() {
  let generation = 0;
  let active = false;
  let nextPending = false;
  let lastPage = 0;
  return {
    begin() { generation += 1; active = true; nextPending = false; lastPage = 0; return generation; },
    isCurrent(id) { return active && id === generation; },
    cancel(id) { if (active && id === generation) { active = false; nextPending = false; } },
    completeFirst(id, page) { if (active && id === generation) lastPage = page; },
    tryNext(page) {
      if (!active || nextPending || lastPage < 1 || page !== lastPage + 1) return null;
      nextPending = true;
      return generation;
    },
    finishNext(id, loadedPage) {
      if (!active || id !== generation || !nextPending) return false;
      if (Number.isInteger(loadedPage) && loadedPage === lastPage + 1) lastPage = loadedPage;
      nextPending = false;
      return true;
    },
  };
}
