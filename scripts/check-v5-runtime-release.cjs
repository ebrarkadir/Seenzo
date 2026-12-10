// Exercise actual module imports and production routing, not concatenated source.
// Uses the project's existing TypeScript dev dependency only as a JS/JSX transpiler.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'src') + path.sep;
const previous = Module._extensions['.js'];
const transpile = (filename) => {
  const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename, reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const errors = (result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
  assert.equal(errors.length, 0, `${filename}: ${errors.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('; ')}`);
  return result.outputText;
};
Module._extensions['.js'] = (mod, filename) => filename.startsWith(src) ? mod._compile(transpile(filename), filename) : previous(mod, filename);
let checks = 0;
function check(value, name) { assert.ok(value, name); checks++; }
try {
  const runtime = require('../src/tracking/recommendEngineRuntime');
  const { buildPreferenceProfile } = require('../src/tracking/preferenceProfile');
  const { buildFriendsMostLikedRecommendations } = require('../src/tracking/friendsRecommendations');
  const mk = (id, genres, subgenres = []) => ({ id, title: id, genres, subgenres, overview: `${genres.join(' ')} ${subgenres.join(' ')} story` });
  const rated = [mk('trakt-movie-1',['crime','thriller'],['drugcrime']),mk('trakt-movie-2',['crime','drama'],['gangster']),mk('trakt-movie-3',['western','drama'],['spaghettiwestern']),mk('trakt-movie-4',['western'],['outlawwestern'])];
  const moviesState = Object.fromEntries(rated.map(m => [m.id,{watched:true,rating:10}]));
  const profile = buildPreferenceProfile({ movies: moviesState }, { mediaKind:'movie', resolveMovie: id => rated.find(m => m.id === id) });
  check(profile.ready, 'fixture profile ready');
  const candidates = Array.from({length:22},(_,i)=>mk(`trakt-movie-${100+i}`, i%3===0?['animation']:i%2===0?['western','drama']:['crime','thriller'], i%2===0?['outlawwestern']:['drugcrime']));
  const saved = mk('trakt-movie-99',['crime']);
  moviesState[saved.id]={saved:true};
  const pool=[...candidates,...rated,saved,candidates[0],{id:'trakt-movie-98',title:'No metadata'}];
  const translations=require('../src/i18n/locales/en.json');
  const t=(key,values={})=>{const value=key.split('.').reduce((o,k)=>o?.[k],translations);return typeof value==='string'?value.replace(/\{\{(\w+)\}\}/g,(_,k)=>String(values[k]??'')):key;};
  const opts={profile,mediaKind:'movie',moviesState,limit:Infinity,t};
  globalThis.__SEENZO_RECOMMEND_ENGINE='v4';
  for(const dev of [true,false]) {
    globalThis.__DEV__=dev;
    check(runtime.useRecommendEngine().label==='V5.0.2','latest fixed version');
    const full=runtime.buildDiscoverRecommendationsRuntime(pool,{...opts,engineMode:'v4',includeTail:true});
    check(full.engineVersion==='5.0.2' && full.engineLabel==='V5.0.2','actual latest builder output');
    check(full.items.length===22 && full.total===22,'full eligible matchable pool, no tracked duplicates or missing metadata');
    const rail=runtime.buildDiscoverRecommendationsRuntime(pool,{...opts,limit:8});
    check(rail.items.length<=8 && rail.total===22,'rail cap and See All total');
    const cold=runtime.buildDiscoverRecommendationsRuntime(pool,{...opts,profile:{ready:false},includeTail:true});
    check(!cold.ready && cold.items.length===0 && cold.engineVersion==='5.0.2','cold start');
    const watch=runtime.rankWatchlistForYouRuntime(candidates,{profile});
    const social=candidates.map((media,i)=>({id:media.id,media,friendCount:i%3+1,averageRating:8+i%2}));
    const friends=runtime.buildFriendsForYouRecommendationsRuntime(social,opts);
    check(watch.items.length===22 && friends.items.length===22,'actual personal surface wrappers');
    for(const row of full.items){
      const w=watch.items.find(x=>x.id===row.id), f=friends.items.find(x=>x.id===row.id);
      check(w && f && row.score===w.score && row.score===f.score && row.matchPercent===w.matchPercent && row.matchPercent===f.matchPercent,'cross-surface score/Match parity '+row.id);
      check(f.friendCount===social.find(x=>x.id===row.id).friendCount && Boolean(f.socialProof),'social proof retained');
      check(!String(row.reason||'').startsWith('discover.'),'no raw reason key');
    }
    for(const result of [watch,friends]) check(result.items.every((r,i,a)=>i===0 || a[i-1].score>=r.score),'personal relevance order');
    const most=buildFriendsMostLikedRecommendations(social,{limit:Infinity});
    check(most.items.length===22 && most.items.every(r=>!r.match?.available),'Most Liked stays social');
  }
  // Parse changed UI modules without requiring the unavailable native dependencies.
  const ui=['app/(tabs)/discover.js','app/(tabs)/profile.js','app/(tabs)/index.js','app/(tabs)/movies.js','app/_layout.js','app/discover/recommendations.js','app/dev/recommendation-test.js','app/dev/friends-recommendations.js','hooks/useFriendsRecommendations.js','dev/friendsRecommendationsDiagnostics.js','tracking/discoverDiagnostics.js'];
  for(const file of ui){const f=path.join(src,file);const ast=ts.createSourceFile(f,fs.readFileSync(f,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JSX);check(ast.parseDiagnostics.length===0,'syntax '+file);}
  console.log(`V5 release module checks: ${checks}/${checks} passed (actual JS imports; no Android runtime).`);
} finally { Module._extensions['.js']=previous; }
