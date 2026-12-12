const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const ts=require('typescript');
const src=path.resolve(__dirname,'../src')+path.sep;
const prev=Module._extensions['.js'];
Module._extensions['.js']=(mod,file)=>file.startsWith(src)?mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file):prev(mod,file);
const {calculateTasteCompatibility:calc}=require('../src/tracking/compatibility/tasteCompatibility');
Module._extensions['.js']=prev;
const make=(prefix,n,genres,rating=9,kind='movie',subgenres=[])=>Array.from({length:n},(_,i)=>({id:`${prefix}-${i}`,mediaKind:kind,rating:typeof rating==='function'?rating(i):rating,media:{genres,subgenres}}));
const mix=(prefix,n,kind='movie')=>[...make(prefix+'c',n,['crime','thriller'],9,kind,['gangster']),...make(prefix+'f',n,['fantasy'],9,kind,['magic']),...make(prefix+'a',n,['animation'],2,kind)];
const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/taste-compatibility-catalog.json'),'utf8'));
const catalogs=Object.fromEntries(Object.entries(catalog).map(([k,v])=>[k,new Map(v.map(x=>[x.title,x]))]));
function rows(kind,titles,rating=9){return titles.map((title,i)=>{const media=catalogs[kind].get(title);assert.ok(media,`missing ${title}`);return {id:media.id,mediaKind:kind,rating:Array.isArray(rating)?rating[i]:rating,media};});}
const crime1=rows('show',['Breaking Bad','Better Call Saul','MobLand','Narcos','The Sopranos']);
const crime2=rows('show',['The Wire','Sons of Anarchy','Animal Kingdom','Queen of the South','Ozark']);
const history1=rows('show',['Vikings','The Last Kingdom','Black Sails','Rome','Marco Polo']);
const history2=rows('show',['Vikings: Valhalla','Knightfall','Barbarians','The Pillars of the Earth','The Chosen']);
const fantasy=rows('show',['Game of Thrones','House of the Dragon','Merlin','The Witcher','The Wheel of Time']);
const anime=rows('show',['Fool Night','Gachiakuta','Daemons of the Shadow Realm',"Frieren: Beyond Journey's End",'Witch Hat Atelier']);
const comedy=rows('show',['Friends','The Big Bang Theory','Ted Lasso','Abbott Elementary','Scrubs']);
const tarantino=rows('movie',['Django Unchained','Reservoir Dogs','The Hateful Eight','Death Proof','El Camino: A Breaking Bad Movie']);
const romance=rows('movie',['Focker In-Law','The Drama','Wicker','In a Holidaze','Holiday Ever After: A Disney World Wish Come True']);
const flip=x=>x.map(r=>({...r,rating:11-r.rating}));
const cases=[['crime_same',crime1,crime1],['crime_disjoint',crime1,crime2],['crime_opposite',crime1,flip(crime1)],['crime_disjoint_opposite',crime1,flip(crime2)],['history_disjoint',history1,history2],['historical_fantasy',history1,fantasy],['fantasy_anime',fantasy,anime],['fantasy_anime_conflict',[...fantasy,...flip(anime)],[...anime,...flip(fantasy)]],['crime_comedy',crime1,comedy],['tarantino_romance',tarantino,romance],['mixed_same',[...crime1,...history1],[...crime2,...history2]],['mixed_conflict',[...crime1,...history1],[...flip(crime2),...history2]],['rating_offset',crime1,crime1.map(r=>({...r,rating:8}))],['one_common_conflict',crime1,[...crime2.slice(0,4),{...crime1[0],rating:1}]],['partial_overlap',[...crime1,...history1],[...crime1,...comedy]],['movie_show_split',[...tarantino,...crime1],[...tarantino,...flip(crime1)]]];
const bounds=[[95,95],[70,89],[0,20],[0,35],[70,89],[55,75],[55,75],[0,25],[45,60],[45,60],[70,89],[35,60],[90,95],[45,75],[75,88],[45,60]];
let passed=0;
for(const [i,[name,a,b]] of cases.entries()){const r=calc(a,b);assert.deepEqual(r,calc(b,a));assert.ok(r.overall.score>=bounds[i][0]&&r.overall.score<=bounds[i][1],name+": "+r.overall.score);passed++;console.log(JSON.stringify({name,overall:r.overall, movies:r.movies.status==='available'?r.movies:null,shows:r.shows.status==='available'?r.shows:null}));}

// Additional boundary checks using actual catalog rows.
const more=[
 ['five_titles_not_perfect',()=>assert.equal(calc(crime1,crime1).shows.score,95)],
 ['same_rating_offset_not_perfect',()=>assert.equal(calc([...crime1,...history1,...fantasy],[...crime1,...history1,...fantasy].map(r=>({...r,rating:8}))).shows.score,97)],
 ['large_asymmetry_low_confidence',()=>assert.equal(calc([...crime1,...crime2,...history1,...history2,...fantasy,...anime,...comedy],crime1).shows.confidence,'low')],
 ['four_titles_unavailable',()=>assert.equal(calc(crime1,crime2.slice(0,4)).shows.score,null)],
 ['substantial_exact_agreement',()=>assert.equal(calc([...crime1,...history1,...fantasy],[...crime1,...history1,...fantasy]).shows.score,100)],
 ['partial_category_not_full',()=>assert.equal(calc(crime1,crime2).overall.partial,true)]
];
for(const [name,fn] of more){fn();passed++;console.log(name+': OK');}
console.log(`Catalog calibration checks: ${passed}/${cases.length+more.length} passed`);
