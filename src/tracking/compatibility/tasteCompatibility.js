/** Taste Compatibility 1.0.1-offline. Pure offline calculation; not an authorization boundary. */
import { buildMediaFeatures } from '../v5/mediaFeatures';
export const TASTE_COMPATIBILITY_VERSION = '1.0.1-offline';
const GROUPS = [['genres', .45], ['pairs', .20], ['subgenres', .25], ['themeTokens', .10]];
const BROAD = new Set(['drama', 'action', 'comedy']);
const clamp = x => Math.max(0, Math.min(100, x));
const round = x => Math.round(clamp(x));
const cmp = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const signal = r => r >= 7 || r <= 4 ? (r - 5.5) / 4.5 : 0;
function normalize(rows, kind) {
  const byId = new Map();
  for (const row of rows) {
    if (row?.mediaKind !== kind || row.rating == null) continue;
    if (!Number.isInteger(row.rating) || row.rating < 1 || row.rating > 10) throw new Error('invalid_rating');
    if (typeof row.id !== 'string' || !row.id.trim()) throw new Error('invalid_id');
    const features = buildMediaFeatures(row.media || {}, {id: row.id, mediaKind: kind});
    const groups = Object.fromEntries(GROUPS.map(([key]) => [key, [...new Set(features[key] || [])].sort(cmp)]));
    const next = {id: row.id, rating: row.rating, groups};
    const old = byId.get(row.id);
    if (old && JSON.stringify(old) !== JSON.stringify(next)) throw new Error('conflicting_duplicate');
    byId.set(row.id, next);
  }
  return [...byId.values()].sort((a,b)=>cmp(a.id,b.id));
}
function vector(rows, group) {
  const values = new Map(); let total = 0, covered = 0, ratedSignal = 0;
  for (const row of rows) {
    const s = signal(row.rating); if (!s) continue;
    ratedSignal++;
    const tokens = row.groups[group]; if (!tokens.length) continue;
    covered++; total += Math.abs(s);
    for (const token of tokens) {
      // Generic-only overlap is weak. Do not renormalize this attenuation away.
      const broad = group === 'genres' ? BROAD.has(token) : group === 'pairs' ? token.split('|').every(x=>BROAD.has(x)) : false;
      const weight = broad ? .30 : 1;
      values.set(token,(values.get(token)||0) + s * weight / tokens.length);
    }
  }
  if (total) for (const [k,v] of values) values.set(k,v/total);
  return {values, covered, coverage: ratedSignal ? covered/ratedSignal : 0};
}
function alignment(a,b) {
  let weight = 0, total = 0, agreement = 0, conflict = 0;
  const groups = {};
  for (const [group,w] of GROUPS) {
    const x=vector(a,group), y=vector(b,group);
    if (x.covered<3 || y.covered<3 || Math.min(x.coverage,y.coverage)<.30) continue;
    let positive=0, negative=0, opposite=0;
    const keys=[...new Set([...x.values.keys(),...y.values.keys()])].sort(cmp);
    for(const k of keys) {
      const l=x.values.get(k)||0, r=y.values.get(k)||0;
      const mass=Math.min(Math.abs(l),Math.abs(r));
      if(l*r<0) opposite+=mass; else if(l>0&&r>0) positive+=mass; else if(l<0&&r<0) negative+=mass;
    }
    const same=positive+negative;
    const score=50+50*(same-opposite);
    const effective=w*Math.min(x.coverage,y.coverage);
    weight+=effective; total+=effective*score; agreement+=effective*same; conflict+=effective*opposite;
    groups[group]={score:round(score), coverage: Math.round(100*Math.min(x.coverage,y.coverage))};
  }
  if (!weight) return null;
  // Coarse catalog tags alone cannot establish near-perfect taste alignment.
  // Richer subgenres/themes or actual shared ratings can lift this ceiling.
  const ceiling = groups.subgenres || groups.themeTokens ? 100 : groups.pairs ? 90 : 82;
  return {score:Math.min(ceiling,clamp(total/weight)), agreement:agreement/weight, conflict:conflict/weight,groups};
}
function commonEvidence(a,b) {
  const map=new Map(b.map(x=>[x.id,x])); let count=0, evidenceCount=0, liked=0, disliked=0, disagreed=0, sum=0;
  for (const x of a) {
    const y=map.get(x.id); if(!y) continue;
    count++;
    if (!signal(x.rating) && !signal(y.rating)) continue; // neutral-neutral is not directional agreement
    evidenceCount++; const d=Math.abs(x.rating-y.rating);
    const opposite=signal(x.rating)*signal(y.rating)<0;
    if(x.rating>=7&&y.rating>=7) liked++;
    if(x.rating<=4&&y.rating<=4) disliked++;
    if(opposite) disagreed++;
    let s=100*(1-Math.max(0,d-1)/8);
    if(d===1) s=97;
    if(Boolean(signal(x.rating))!==Boolean(signal(y.rating))) s=Math.min(s,85);
    if(opposite) s=Math.min(s,35 * (9-d) / 6);
    sum+=s;
  }
  return {count, evidenceCount, liked, disliked, disagreed, score:evidenceCount?clamp(sum/evidenceCount):null};
}
function category(a,b) {
  const n=Math.min(a.length,b.length);
  const metadata=rows=>{const meaningful=rows.filter(r=>signal(r.rating));return meaningful.length?meaningful.filter(r=>r.groups.genres.length).length/meaningful.length:0;};
  const coverage=Math.min(metadata(a),metadata(b));
  const meaningful=rows=>rows.filter(r=>signal(r.rating)!==0).length;
  const informative=Math.min(meaningful(a),meaningful(b));
  const common=commonEvidence(a,b);
  const counts={ratings:[Math.min(a.length,b.length),Math.max(a.length,b.length)],common:common.count,informativeCommon:common.evidenceCount,bothLiked:common.liked,bothDisliked:common.disliked,disagreements:common.disagreed};
  const insufficient=reason=>({status:'insufficient_data',score:null,confidence:null,reason,counts});
  if(n<5 || informative<3) return insufficient('insufficient_rating_signal');
  const profile=coverage>=.60?alignment(a,b):null;
  const direct=common.evidenceCount>=3?common.score:null;
  if(!profile && (direct===null||common.evidenceCount<5)) return insufficient('insufficient_metadata_or_overlap');
  // Conflict is a diagnostic inside signed alignment, not a second penalty.
  // Shared ratings are corroborating, not statistically independent.
  // Direct opinions dominate when the common evidence represents both histories.
  // A tiny intersection in a large history cannot dominate the general taste vector.
  const sharedCoverage=Math.min(1,common.evidenceCount/Math.max(1,meaningful(a),meaningful(b)));
  const directWeight=profile&&direct!==null
    ? Math.min(1,(direct < profile.score ? .30+.70*sharedCoverage : sharedCoverage)*Math.min(1,common.evidenceCount/5))
    : profile?0:1;
  let score=profile ? profile.score*(1-directWeight)+(direct??0)*directWeight : direct;
  // No positive evidence on either side must not be presented as exceptional shared taste.
  if(a.filter(x=>x.rating>=7).length<2 || b.filter(x=>x.rating>=7).length<2) score=Math.min(score,65);
  // Reserve perfect compatibility for substantial, completely shared exact evidence.
  const exactFull = common.evidenceCount === meaningful(a) && common.evidenceCount === meaningful(b) && common.score === 100;
  if (!common.evidenceCount) score=Math.min(score,92);
  else if (informative<15) score=Math.min(score,95);
  else if (!exactFull) score=Math.min(score,98);
  let confidence='low';
  if(n>=15 && informative>=10 && ((profile&&coverage>=.75)||common.evidenceCount>=10)) confidence='medium';
  if(n>=30 && informative>=20 && profile && coverage>=.85 && (common.evidenceCount>=10 || Object.keys(profile.groups).length>=3)) confidence='high';
  if(!profile && confidence==='high') confidence='medium';
  return {status:'available',score:round(score),confidence,counts,coverage:Math.round(coverage*100),components:{profile:profile?round(profile.score):null,sharedRatings:direct===null?null:round(direct),conflict:profile?Math.round(profile.conflict*100):null,agreement:profile?Math.round(profile.agreement*100):null,sharedWeight:Math.round(directWeight*100),groups:profile?.groups||{}}};
}
export function calculateTasteCompatibility(left,right) {
  if(!Array.isArray(left)||!Array.isArray(right)) throw new Error('invalid_input');
  const movies=category(normalize(left,'movie'),normalize(right,'movie'));
  const shows=category(normalize(left,'show'),normalize(right,'show'));
  const available=[movies,shows].filter(x=>x.status==='available');
  const rank={low:0,medium:1,high:2};
  const overall=available.length?{status:'available',score:round(available.reduce((s,x)=>s+x.score,0)/available.length),confidence:available.reduce((c,x)=>rank[x.confidence]<rank[c]?x.confidence:c,available[0].confidence),partial:available.length!==2}:{status:'insufficient_data',score:null,confidence:null,partial:false};
  return {version:TASTE_COMPATIBILITY_VERSION,overall,movies,shows};
}
