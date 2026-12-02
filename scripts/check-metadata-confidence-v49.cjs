/**
 * Verify genre-neutral metadata uncertainty of V4.9 recommendation scoring.
 * Run: node scripts/check-metadata-confidence-v49.cjs
 * In-memory synthetic ratings; no Trakt network, users, or Supabase.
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
  buildPreferenceProfile, scoreCandidateBreakdown,
  scoreCandidatePreferenceBreakdown, rankCandidatesDetailed,
};`)();
let count = 0;
function check(label, condition) {
  if (!condition) throw new Error(`FAIL ${label}`);
  count += 1;
}
function makeProfile(rows, kind = 'movie') {
  const media = {};
  const movies = {};
  const shows = {};
  for (const [id, genres, subgenres, rating = 10] of rows) {
    media[id] = { id, title: id, genres, subgenres };
    movies[id] = { watched: true, saved: true, rating };
    shows[id] = { intent: rating < 5 ? 'dropped' : 'watching', watchedEpisodeIds: [], rating };
  }
  return api.buildPreferenceProfile(kind === 'movie' ? { movies } : { shows }, {
    mediaKind: kind, resolveMovie: id => media[id], resolveShow: id => media[id],
  });
}
const detailed = makeProfile([
  ['a',['comedy'],['sitcom','workplace-comedy']],
  ['b',['comedy'],['sitcom','workplace-comedy']],
  ['c',['comedy'],['sitcom','mockumentary']],
  ['d',['comedy'],['sitcom','workplace-comedy']],
]);
const rich = {id:'rich',title:'Verified Workplace',genres:['comedy'],subgenres:['sitcom','workplace-comedy']};
const unknown = {id:'unknown',title:'Unknown Workplace',genres:['comedy'],subgenres:[]};
const r = api.scoreCandidateBreakdown(rich,detailed,{id:rich.id});
const u = api.scoreCandidateBreakdown(unknown,detailed,{id:unknown.id});
check('ready', detailed.ready);
check('well-tagged title keeps zero uncertainty',r.metadataUncertainty===0);
check('unknown subgenre has positive bounded uncertainty',u.metadataUncertainty>0 && u.metadataUncertainty<Math.max(0,u.preference)+Math.max(0,u.similarity));
check('verified thematic match outranks missing metadata candidate',r.total>u.total);
check('total preserves explicit decomposition', Math.abs(u.total-(u.preference+u.similarity+u.semantic))<1e-9);
check('raw preference evidence remains available',u.preference < api.scoreCandidatePreferenceBreakdown(unknown,detailed,{id:unknown.id}).score);
const noDetails = makeProfile([
  ['a',['comedy'],[]],['b',['comedy'],[]],
  ['c',['comedy'],[]],['d',['comedy'],[]],
]);
check('missing metadata is not punished when user seeds also lack metadata', api.scoreCandidateBreakdown(unknown,noDetails,{id:unknown.id}).metadataUncertainty===0);
const halfDetails = makeProfile([
  ['a',['comedy'],['sitcom']],['b',['comedy'],[]],
  ['c',['comedy'],['sitcom']],['d',['comedy'],[]],
]);
const h = api.scoreCandidateBreakdown(unknown,halfDetails,{id:unknown.id});
check('uncertainty scales with fraction of informative seeds',h.metadataUncertainty>0 && h.metadataUncertainty<u.metadataUncertainty);
const sorted = api.rankCandidatesDetailed([unknown,rich],{
  profile:detailed,mode:'forYou',getId:i=>i.id,getTitle:i=>i.title,getMedia:i=>i,
});
check('For You uses confidence-aware total',sorted[0].id==='rich');
check('score equals breakdown.total',sorted.every(row=>Math.abs(row.score-row.breakdown.total)<1e-9));
const manual = api.rankCandidatesDetailed([unknown,rich],{
  profile:detailed,mode:'title',getId:i=>i.id,getTitle:i=>i.title,getMedia:i=>i,
});
check('manual sorting unaffected',manual[0].id==='unknown' && manual.every(row=>row.score==null));
const showProfile = makeProfile([
  ['a',['crime'],['detective']],['b',['crime'],['police-procedural']],
  ['c',['crime'],['detective']],['d',['crime'],['detective']],
],'show');
const show = api.scoreCandidateBreakdown({id:'s',title:'New Show',genres:['crime'],subgenres:[]},showProfile,{id:'s'});
check('same rule applies to TV',show.metadataUncertainty>0);
console.log(`Metadata-confidence checks ${count}/${count} passed`);
