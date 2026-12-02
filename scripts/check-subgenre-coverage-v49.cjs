/**
 * Regression checks for a genre-neutral, evidence-gated subgenre coverage
 * residual that retains reliable similarity detail beyond the hard core cap.
 * No network, Trakt tokens, user accounts, or Supabase data.
 * Run: node scripts/check-subgenre-coverage-v49.cjs
 */
const fs = require('fs');
const path = require('path');
const source = [
  'src/tracking/status.js',
  'src/tracking/itemSimilarity.js',
  'src/tracking/semanticRelevance.js',
  'src/tracking/preferenceProfile.js',
].map((relative) => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '')).join('\n');
const api = new Function(`${source}\nreturn {
  buildPreferenceProfile, scoreCandidateBreakdown, rankCandidatesDetailed,
  WATCHLIST_SORT_FOR_YOU, WATCHLIST_SORT_TITLE,
};`)();
function makeProfile(rows) {
  const media = {}, movies = {};
  for (const [id, rating, genres, subgenres] of rows) {
    media[id] = { id, title: id, genres, subgenres };
    movies[id] = { watched: rating >= 7, saved: true, rating };
  }
  return api.buildPreferenceProfile({ movies }, {
    mediaKind: 'movie', resolveMovie: id => media[id],
  });
}
let checks = 0;
function check(name, condition) {
  if (!condition) throw new Error(`FAIL ${name}`);
  checks += 1;
}
const seeds = [
  ['s1',10,['comedy'],['sitcom','workplace-comedy','satire']],
  ['s2',10,['comedy'],['sitcom','workplace-comedy','mockumentary']],
  ['s3',9,['comedy'],['sitcom','workplace-comedy','parody']],
  ['s4',9,['comedy'],['sitcom','mockumentary','satire']],
];
const profile = makeProfile(seeds);
const supported = {id:'supported',title:'Supported',genres:['comedy'],subgenres:['sitcom','workplace-comedy','mockumentary']};
const oneTag = {id:'one',title:'One Tag',genres:['comedy'],subgenres:['sitcom']};
const noTags = {id:'none',title:'No Tags',genres:['comedy'],subgenres:[]};
const unrelated = {id:'unrelated',title:'Unrelated',genres:['drama','romance'],subgenres:['sitcom','workplace-comedy','mockumentary']};
const score = m => api.scoreCandidateBreakdown(m,profile,{id:m.id});
const s=score(supported), one=score(oneTag), missing=score(noTags), off=score(unrelated);
check('profile is ready',profile.ready);
check('primary genre is inferred from evidence',profile.primaryRelevantGenres.includes('comedy'));
check('strong corroboration survives the core cap',s.similarityParts.coverageResidual>0);
check('cap remains an explicit bound on the original similarity channel',s.similarityParts.cap===0.45);
check('residual explains extra similarity',Math.abs(s.similarityParts.delta-(Math.min(0.45,s.similarityParts.raw)+s.similarityParts.coverageResidual))<1e-10);
check('only one shared fine-grained tag is insufficient',one.similarityParts.coverageResidual===0);
check('missing subgenres do not fabricate evidence',missing.similarityParts.coverageResidual===0);
check('unrelated genre does not gain a subgenre-only residual',off.similarityParts.coverageResidual===0);
check('well-supported candidate beats weak evidence',s.total>one.total);
check('total decomposition is consistent',Math.abs(s.total-(s.preference+s.similarity+s.semantic))<1e-10);
const withNegative=makeProfile([...seeds,['bad',2,['comedy'],['sitcom','workplace-comedy','mockumentary']]]);
const disliked=api.scoreCandidateBreakdown(supported,withNegative,{id:supported.id});
check('a matching dislike suppresses positive residual',disliked.similarityParts.coverageResidual===0);
const rows=api.rankCandidatesDetailed([oneTag,supported],{
  profile,mode:api.WATCHLIST_SORT_FOR_YOU,
  getId:m=>m.id,getTitle:m=>m.title,getMedia:m=>m,
});
check('For You sorts on residual-aware scores',rows[0].id==='supported');
const manual=api.rankCandidatesDetailed([supported,oneTag],{
  profile,mode:api.WATCHLIST_SORT_TITLE,
  getId:m=>m.id,getTitle:m=>m.title,getMedia:m=>m,
});
check('manual sort unchanged',manual[0].id==='one' && manual.every(r=>r.score===null));
console.log(`Subgenre coverage ${checks}/${checks} PASS`);
