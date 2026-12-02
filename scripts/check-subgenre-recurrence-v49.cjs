/**
 * V4.9 genre-neutral recurring subgenre credit.
 * Run: node scripts/check-subgenre-recurrence-v49.cjs
 * No network, Git, Supabase, or user state.
 */
const fs = require('fs');
const path = require('path');
const source = [
  'src/tracking/status.js',
  'src/tracking/itemSimilarity.js',
  'src/tracking/semanticRelevance.js',
  'src/tracking/preferenceProfile.js',
].map((file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '')).join('\n');
const {buildPreferenceProfile, scoreCandidateBreakdown, rankCandidatesDetailed, WATCHLIST_SORT_FOR_YOU, WATCHLIST_SORT_TITLE} =
  new Function(`${source}\nreturn {buildPreferenceProfile, scoreCandidateBreakdown, rankCandidatesDetailed, WATCHLIST_SORT_FOR_YOU, WATCHLIST_SORT_TITLE}`)();
let checked = 0;
function check(label, result) {
  if (!result) throw new Error(`FAIL: ${label}`);
  checked += 1;
}
function makeProfile(rows) {
  const media = {}, movies = {};
  rows.forEach(([id,rating,genres,subgenres]) => {
    media[id] = {id, title:id, genres, subgenres};
    movies[id] = {watched:rating>=7,saved:true,rating};
  });
  return buildPreferenceProfile({movies}, {mediaKind:'movie',resolveMovie:id=>media[id]});
}
const positives = [
  ['a',10,['comedy'],['sitcom','workplace-comedy','satire']],
  ['b',9,['comedy'],['sitcom','workplace-comedy','mockumentary']],
  ['c',9,['comedy'],['sitcom','workplace-comedy','parody']],
  ['d',9,['comedy'],['sitcom','dark-comedy']],
];
const profile = makeProfile(positives);
const pair={id:'pair',title:'Pair',genres:['comedy'],subgenres:['sitcom','workplace-comedy']};
const one={id:'one',title:'One',genres:['comedy'],subgenres:['sitcom']};
const oneOff={id:'oneoff',title:'OneOff',genres:['comedy'],subgenres:['sitcom','parody']};
const off={id:'off',title:'Off',genres:['romance'],subgenres:['sitcom','workplace-comedy']};
const score=(candidate,p=profile)=>scoreCandidateBreakdown(candidate,p,{id:candidate.id});
const ss=score(pair),s1=score(one),sOneOff=score(oneOff),sOff=score(off);
check('profile ready',profile.ready);
check('recurring second trait earns a bounded extra contribution',ss.preferenceParts.subgenreRecurrenceBonus>0);
check('one matching trait earns no repeat bonus',s1.preferenceParts.subgenreRecurrenceBonus===0);
check('one-off second trait earns no repeat bonus',sOneOff.preferenceParts.subgenreRecurrenceBonus===0);
check('best supported combination has stronger preference',ss.preferenceParts.subgenreContribution>s1.preferenceParts.subgenreContribution);
check('bonus cannot outweigh entire preference',ss.preferenceParts.subgenreRecurrenceBonus<0.06);
check('no bonus for missing metadata',score({id:'missing',genres:['comedy'],subgenres:[]}).preferenceParts.subgenreRecurrenceBonus===0);
check('unrelated genre cannot exploit subgenre recurrence',sOff.preferenceParts.subgenreRecurrenceBonus===0);
const disliked=makeProfile([...positives,['bad',2,['comedy'],['sitcom','workplace-comedy']]]);
check('disliked exact pair vetoes positive recurrence bonus',score(pair,disliked).preferenceParts.subgenreRecurrenceBonus===0);
const ranked=rankCandidatesDetailed([one,pair],{profile,mode:WATCHLIST_SORT_FOR_YOU,getId:m=>m.id,getTitle:m=>m.title,getMedia:m=>m});
check('For You prefers two supported subgenres',ranked[0].id==='pair');
check('score decomposition consistent',Math.abs(ss.total-ss.preference-ss.similarity-ss.semantic)<1e-10);
const manual=rankCandidatesDetailed([pair,one],{profile,mode:WATCHLIST_SORT_TITLE,getId:m=>m.id,getTitle:m=>m.title,getMedia:m=>m});
check('non-For-You sorting unchanged',manual[0].id==='one' && manual.every(r=>r.score===null));
check('no original scores mutated',pair.score===undefined && one.score===undefined);
console.log(`Subgenre recurrence ${checked}/${checked} PASS`);
