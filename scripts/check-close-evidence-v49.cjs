/** Seenzo V4.9 guarded close-ranking corroboration, offline only. */
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const code = ['status.js', 'itemSimilarity.js', 'semanticRelevance.js', 'preferenceProfile.js']
  .map((name) => fs.readFileSync(path.join(root, 'src/tracking', name), 'utf8')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '')).join('\n');
const api = new Function(`${code}\nreturn {
  corroboratedSubgenreEvidence, prepareCandidateIndex, PREFERENCE_CORROBORATED_SUBGENRE_BOOST,
  scoreCandidateBreakdown, buildPreferenceProfile, rankCandidatesDetailed,
  WATCHLIST_SORT_FOR_YOU
};`)();
let n = 0;
function check(label, ok) {
  n++;
  if (!ok) throw new Error(`FAIL ${label}`);
}
const seed = (id, genres = ['fantasy'], subs = ['epic', 'dark-fantasy']) => ({
  id, genreSet: new Set(genres), subgenreSet: new Set(subs.map((sub) => sub.replace(/[^a-z0-9]/g, ''))), weight: 1,
});
const item = { id: 'target', title: 'Target', genres: ['fantasy'],
  subgenres: ['epic', 'dark-fantasy', 'quest'] };
const idx = api.prepareCandidateIndex(item);
const profile = { similarityIndex: { positive: [seed('a'), seed('b'), seed('c')], negative: [] } };
const evidence = api.corroboratedSubgenreEvidence(idx, profile, item.id);
check('3 positive independent seeds', Math.abs(evidence - 2 / 3) < 1e-12);
check('bonus bounded', api.PREFERENCE_CORROBORATED_SUBGENRE_BOOST === 0.08);
check('only 1 positive => zero', api.corroboratedSubgenreEvidence(idx,
  { similarityIndex: { positive: [seed('a')], negative: [] } }) === 0);
check('genre overlap required', api.corroboratedSubgenreEvidence(idx,
  { similarityIndex: { positive: [seed('a', ['crime']), seed('b', ['crime'])], negative: [] } }) === 0);
check('broad-only overlap not enough', api.corroboratedSubgenreEvidence(
  api.prepareCandidateIndex({ genres: ['drama'], subgenres: item.subgenres }),
  { similarityIndex: { positive: [seed('a', ['drama']), seed('b', ['drama'])], negative: [] } }
) === 0);
check('candidate without subgenres => zero', api.corroboratedSubgenreEvidence(
  api.prepareCandidateIndex({ genres: ['fantasy'] }), profile) === 0);
check('one shared tag => zero', api.corroboratedSubgenreEvidence(
  api.prepareCandidateIndex({ genres: ['fantasy'], subgenres: ['epic'] }), profile) === 0);
check('negative corroboration veto', api.corroboratedSubgenreEvidence(idx,
  { similarityIndex: { positive: [seed('a'), seed('b')], negative: [seed('n')] } }) === 0);
check('same seed id excluded', api.corroboratedSubgenreEvidence(idx,
  { similarityIndex: { positive: [seed('target'), seed('a')], negative: [] } }, 'target') === 0);
const lookup = {
  a: { id: 'a', title: 'A', genres: ['fantasy'], subgenres: ['epic', 'dark-fantasy'] },
  b: { id: 'b', title: 'B', genres: ['fantasy'], subgenres: ['epic', 'dark-fantasy'] },
  c: { id: 'c', title: 'C', genres: ['fantasy'], subgenres: ['epic', 'dark-fantasy'] },
};
const realProfile = api.buildPreferenceProfile({ shows: {
  a: { intent: 'watching', rating: 10 },
  b: { intent: 'watching', rating: 9 },
  c: { intent: 'watching', rating: 8 },
} }, { mediaKind: 'show', resolveShow: (id) => lookup[id] });
check('profile ready', realProfile.ready);
const result = api.scoreCandidateBreakdown(item, realProfile, { id: item.id });
check('actual score boost >0', result.nearTieEvidence > 0);
check('score decomposition preserved', Math.abs(result.total
  - (result.preference + result.similarity + result.semantic)) < 1e-10);
check('bonus <= max', result.nearTieEvidence <= 0.08 + 1e-12);
const without = api.scoreCandidateBreakdown({ genres: ['fantasy'], id: 'missing' }, realProfile);
check('missing subgenres do not earn bonus', without.nearTieEvidence === 0);
const ranked = api.rankCandidatesDetailed([item, { ...item, id: 'less', subgenres: ['quest'] }], {
  profile: realProfile, mode: api.WATCHLIST_SORT_FOR_YOU,
  getId: (m) => m.id, getTitle: (m) => m.title, getMedia: (m) => m,
});
check('rank score equals reported total', ranked.every((row) => row.score === row.breakdown.total));
console.log(`Close evidence ${n}/${n} PASS`);
