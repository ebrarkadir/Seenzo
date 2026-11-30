/**
 * READ-ONLY A/B: Vikings 10 over-generalization investigation (V4.6).
 * Live Trakt metadata + production scoring. No algorithm / user-data changes.
 */
const fs = require('fs');
const path = require('path');

function loadEnvLocal() {
  const file = path.join(__dirname, '..', '.env.local');
  if (!fs.existsSync(file)) throw new Error('missing .env.local');
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line) => {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match) return;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[match[1]]) process.env[match[1]] = value;
  });
}

loadEnvLocal();
const clientId = String(process.env.EXPO_PUBLIC_TRAKT_CLIENT_ID || '').trim();
if (!clientId || clientId === 'PASTE_YOUR_CLIENT_ID_HERE') {
  console.error('Trakt client id not configured');
  process.exit(1);
}

function loadModules(relativePaths, returned) {
  const code = relativePaths.map((relativePath) => {
    const file = path.join(__dirname, '..', relativePath);
    return fs.readFileSync(file, 'utf8')
      .replace(/^import .*$/gm, '')
      .replace(/^export \{[^}]+\};?\s*$/gm, '')
      .replace(/^export /gm, '');
  }).join('\n');
  return new Function(`${code}\nreturn { ${returned} };`)();
}

const api = loadModules(
  [
    'src/tracking/status.js',
    'src/tracking/itemSimilarity.js',
    'src/tracking/semanticRelevance.js',
    'src/tracking/preferenceProfile.js',
    'src/tracking/seenzoMatchScore.js',
    'src/services/trakt/normalize.js',
  ],
  [
    'PREFERENCE_ENGINE_VERSION',
    'buildPreferenceProfile',
    'scoreCandidateBreakdown',
    'buildMatchScoreFromTotal',
    'toAppShow',
    'mediaSubgenres',
    'relatedSeedLimitForProfile',
    'selectDiversifiedSeeds',
    'preferenceGenrePoolSlugs',
    'RELEVANCE_BROAD_GENRES',
    'RELEVANCE_INCIDENTAL_SUBGENRES',
    'interestKeyFromGenres',
  ].join(', ')
);

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function traktGet(apiPath, query = {}) {
  const params = Object.entries(query)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const url = `https://api.trakt.tv${apiPath}${params ? `?${params}` : ''}`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'trakt-api-version': '2',
        'trakt-api-key': clientId,
        'User-Agent': 'Seenzo/1.0.0-vikings-ab-investigate',
      },
    });
    if (response.status === 429) {
      const wait = Number(response.headers.get('Retry-After') || 2) * 1000;
      await sleep(Math.max(wait, 1500));
      continue;
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      throw new Error(`non-json ${response.status} ${apiPath}`);
    }
    if (!response.ok) throw new Error(`http ${response.status} ${apiPath}`);
    return data;
  }
  throw new Error(`rate-limited ${apiPath}`);
}

async function resolveShow(query, preferTraktId = null) {
  const results = await traktGet('/search/show', { query, extended: 'full', limit: 10 });
  const list = Array.isArray(results) ? results : [];
  let pick = null;
  if (preferTraktId) {
    pick = list.find((row) => String(row?.show?.ids?.trakt) === String(preferTraktId));
  }
  if (!pick) {
    const q = query.trim().toLowerCase();
    pick = list.find((row) => String(row?.show?.title || '').trim().toLowerCase() === q) || list[0];
  }
  const show = pick?.show;
  if (!show?.ids?.trakt) throw new Error(`resolve failed: ${query}`);
  await sleep(200);
  return traktGet(`/shows/${show.ids.trakt}`, { extended: 'full' });
}

function round(n, d = 4) {
  const v = Number(n);
  return Number.isFinite(v) ? Number(v.toFixed(d)) : null;
}

function buildState(seedApps, ratingsByKey) {
  const shows = {};
  const showRatings = {};
  Object.entries(ratingsByKey).forEach(([key, rating]) => {
    const app = seedApps[key];
    if (!app) return;
    shows[app.id] = { status: rating >= 7 ? 'watching' : 'dropped', rating };
    showRatings[app.id] = rating;
  });
  return { shows, showRatings };
}

function buildProfile(seedApps, catalogById, ratingsByKey) {
  const state = buildState(seedApps, ratingsByKey);
  return api.buildPreferenceProfile(state, {
    mediaKind: 'show',
    resolveShow: (id) => catalogById[id] || null,
  });
}

function scoreRow(media, profile, relatedNeighborIds) {
  const bd = api.scoreCandidateBreakdown(media, profile, {
    id: media.id,
    relatedNeighborIds,
    disableSemantic: true,
  });
  const match = api.buildMatchScoreFromTotal(bd.total, { profile, media });
  const pref = bd.preferenceParts || {};
  const sim = bd.similarityParts || {};
  const genres = media.genres || [];
  const broad = genres.filter((g) => {
    const k = String(g).toLowerCase().replace(/[^a-z0-9]+/g, '');
    return api.RELEVANCE_BROAD_GENRES.has(k);
  });
  const distinctive = genres.filter((g) => {
    const k = String(g).toLowerCase().replace(/[^a-z0-9]+/g, '');
    return k && !api.RELEVANCE_BROAD_GENRES.has(k);
  });
  return {
    title: media.title,
    id: media.id,
    year: media.year,
    genres,
    subgenres: media.subgenres || [],
    thematicSubgenres: api.mediaSubgenres(media),
    broadGenres: broad,
    distinctiveGenres: distinctive,
    scores: {
      preference: round(bd.preference),
      similarity: round(bd.similarity),
      total: round(bd.total),
      matchPercent: match.percent,
    },
    preferenceParts: {
      positiveBlend: round(pref.positiveBlend),
      pairContribution: round(pref.pairContribution),
      subgenreContribution: round(pref.subgenreContribution),
      negativeContribution: round(pref.negativeContribution),
      clusterContribution: round(pref.clusterContribution),
      coverageContribution: round(pref.coverageContribution),
      broadOnlyPenalty: round(pref.broadOnlyPenalty),
      bestSubgenre: pref.bestSubgenre || null,
      bestPairKey: pref.bestPairKey || null,
    },
    similarityParts: {
      delta: round(sim.delta),
      raw: round(sim.raw),
      capped: Boolean(sim.capped),
      bestSeedId: sim.bestSeedId || null,
      bestPositive: round(sim.bestPositive),
      bestNegative: round(sim.bestNegative),
      negativeContribution: round(sim.negativeContribution),
      related: round(sim.related),
      relatedContribution: round(sim.relatedContribution),
      genre: round(sim.parts?.genre),
      pair: round(sim.parts?.pair),
      subgenre: round(sim.parts?.subgenre),
      usedSubgenreBlend: Boolean(sim.parts?.usedSubgenreBlend),
    },
  };
}

(async () => {
  console.log('engine', api.PREFERENCE_ENGINE_VERSION);

  const seedSpecs = [
    { key: 'got', query: 'Game of Thrones', preferId: '1390' },
    { key: 'vikings', query: 'Vikings', preferId: null },
    { key: 'hotd', query: 'House of the Dragon', preferId: null },
    { key: 'rop', query: 'The Lord of the Rings: The Rings of Power', preferId: null },
    { key: 'vq', query: 'VisionQuest', preferId: null },
    { key: 'bb', query: 'Breaking Bad', preferId: '1388' },
    { key: 'mob', query: 'MobLand', preferId: null },
    { key: 'sp', query: 'South Park', preferId: null },
  ];

  const candidateSpecs = [
    { key: 'merlin', query: 'Merlin' },
    { key: 'frieren', query: "Frieren: Beyond Journey's End" },
    { key: 'paris', query: 'Paris Has Fallen' },
    { key: 'jade', query: 'The Pursuit of Jade' },
    { key: 'lastkingdom', query: 'The Last Kingdom' },
    { key: 'valhalla', query: 'Vikings: Valhalla' },
    { key: 'fauda', query: 'Fauda' },
    { key: 'kingdom2012', query: 'Kingdom' },
    { key: 'knight', query: 'A Knight of the Seven Kingdoms' },
  ];

  // Extra candidates for alternate-profile sanity (same pool stress)
  const extraCandidates = [
    { key: 'fallout', query: 'Fallout' },
    { key: 'witcher', query: 'The Witcher' },
    { key: 'wire', query: 'The Wire' },
    { key: 'saul', query: 'Better Call Saul' },
  ];

  const seedApps = {};
  for (const spec of seedSpecs) {
    const raw = await resolveShow(spec.query, spec.preferId);
    seedApps[spec.key] = api.toAppShow(raw, [], true);
    console.log('seed', spec.key, seedApps[spec.key].title, seedApps[spec.key].genres, seedApps[spec.key].subgenres);
    await sleep(220);
  }

  // Disambiguate Kingdom (2012 Korean zombie) vs others
  {
    const results = await traktGet('/search/show', { query: 'Kingdom', extended: 'full', limit: 15 });
    const list = Array.isArray(results) ? results : [];
    const pick = list.find((row) => Number(row?.show?.year) === 2019)
      || list.find((row) => /zombie|joseon|korea/i.test(String(row?.show?.overview || '')))
      || list.find((row) => Number(row?.show?.year) === 2012)
      || list[0];
    if (!pick?.show?.ids?.trakt) throw new Error('Kingdom resolve failed');
    await sleep(200);
    const full = await traktGet(`/shows/${pick.show.ids.trakt}`, { extended: 'full' });
    // stash under temporary; overwritten in candidate loop if needed
    seedApps._kingdomHint = api.toAppShow(full, [], true);
    console.log('kingdom-pick', seedApps._kingdomHint.title, seedApps._kingdomHint.year, seedApps._kingdomHint.genres);
  }

  // Pursuit of Jade / Paris Has Fallen may need careful search
  const candApps = {};
  for (const spec of candidateSpecs) {
    if (spec.key === 'kingdom2012' && seedApps._kingdomHint) {
      candApps[spec.key] = seedApps._kingdomHint;
      continue;
    }
    if (spec.key === 'jade') {
      const results = await traktGet('/search/show', { query: 'Pursuit of Jade', extended: 'full', limit: 10 });
      const list = Array.isArray(results) ? results : [];
      const pick = list.find((row) => /jade/i.test(String(row?.show?.title || ''))) || list[0];
      if (!pick?.show?.ids?.trakt) throw new Error('jade resolve failed');
      await sleep(200);
      candApps[spec.key] = api.toAppShow(await traktGet(`/shows/${pick.show.ids.trakt}`, { extended: 'full' }), [], true);
      console.log('cand', spec.key, candApps[spec.key].title, candApps[spec.key].year, candApps[spec.key].genres);
      await sleep(220);
      continue;
    }
    if (spec.key === 'paris') {
      const results = await traktGet('/search/show', { query: 'Paris Has Fallen', extended: 'full', limit: 10 });
      const list = Array.isArray(results) ? results : [];
      const pick = list.find((row) => /paris has fallen/i.test(String(row?.show?.title || ''))) || list[0];
      if (!pick?.show?.ids?.trakt) throw new Error('paris resolve failed');
      await sleep(200);
      candApps[spec.key] = api.toAppShow(await traktGet(`/shows/${pick.show.ids.trakt}`, { extended: 'full' }), [], true);
      console.log('cand', spec.key, candApps[spec.key].title, candApps[spec.key].year, candApps[spec.key].genres);
      await sleep(220);
      continue;
    }
    const raw = await resolveShow(spec.query);
    candApps[spec.key] = api.toAppShow(raw, [], true);
    console.log('cand', spec.key, candApps[spec.key].title, candApps[spec.key].year, candApps[spec.key].genres, candApps[spec.key].subgenres);
    await sleep(220);
  }

  for (const spec of extraCandidates) {
    const raw = await resolveShow(spec.query);
    candApps[spec.key] = api.toAppShow(raw, [], true);
    await sleep(220);
  }

  const catalogById = {};
  [...Object.values(seedApps), ...Object.values(candApps)].forEach((m) => {
    if (m?.id) catalogById[m.id] = m;
  });

  const ratingsA = {
    got: 10, hotd: 9, rop: 7, vq: 3, bb: 2, mob: 2, sp: 2,
  };
  const ratingsB = {
    ...ratingsA, vikings: 10,
  };

  const profileA = buildProfile(seedApps, catalogById, ratingsA);
  const profileB = buildProfile(seedApps, catalogById, ratingsB);

  // Related neighbors for diversified seeds (approx Discover related retrieval)
  async function relatedIdsForProfile(profile, label) {
    const rows = (profile.topRatedSeeds || []).map((seed) => ({
      id: seed.id,
      traktId: seed.traktId,
      rating: seed.rating,
      genres: seed.genres || catalogById[seed.id]?.genres || [],
      interestKey: seed.interestKey,
    }));
    const limit = api.relatedSeedLimitForProfile(profile);
    const picked = api.selectDiversifiedSeeds(rows, { limit });
    const neighborIds = new Set();
    const bySeed = {};
    for (const seed of picked) {
      if (!seed.traktId) continue;
      await sleep(250);
      const page = await traktGet(`/shows/${seed.traktId}/related`, { extended: 'full', limit: 10, page: 1 });
      const items = (Array.isArray(page) ? page : []).map((row) => api.toAppShow(row?.show || row, [], false));
      bySeed[seed.id] = items.map((item) => ({
        id: item.id,
        title: item.title,
        genres: item.genres,
      }));
      items.forEach((item) => {
        if (item?.id) {
          neighborIds.add(item.id);
          if (!catalogById[item.id]) catalogById[item.id] = item;
        }
      });
    }
    console.log('relatedSeeds', label, picked.map((s) => ({ id: s.id, title: catalogById[s.id]?.title, traktId: s.traktId })));
    return { neighborIds, bySeed, picked, limit };
  }

  const relatedA = await relatedIdsForProfile(profileA, 'A');
  const relatedB = await relatedIdsForProfile(profileB, 'B');

  const focusKeys = candidateSpecs.map((c) => c.key);
  const compare = focusKeys.map((key) => {
    const media = candApps[key];
    const rowA = scoreRow(media, profileA, relatedA.neighborIds);
    const rowB = scoreRow(media, profileB, relatedB.neighborIds);
    const inRelatedA = relatedA.neighborIds.has(media.id);
    const inRelatedB = relatedB.neighborIds.has(media.id);
    const relatedVia = [];
    Object.entries(relatedB.bySeed).forEach(([seedId, items]) => {
      if (items.some((i) => i.id === media.id)) {
        relatedVia.push(catalogById[seedId]?.title || seedId);
      }
    });
    return {
      key,
      title: media.title,
      year: media.year,
      genres: media.genres,
      subgenres: media.subgenres,
      retrieval: {
        inRelatedA,
        inRelatedB,
        relatedViaB: relatedVia,
        newlyRetrievedViaRelated: !inRelatedA && inRelatedB,
      },
      A: rowA,
      B: rowB,
      delta: {
        preference: round((rowB.scores.preference || 0) - (rowA.scores.preference || 0)),
        similarity: round((rowB.scores.similarity || 0) - (rowA.scores.similarity || 0)),
        total: round((rowB.scores.total || 0) - (rowA.scores.total || 0)),
        match: (rowB.scores.matchPercent || 0) - (rowA.scores.matchPercent || 0),
      },
    };
  });

  compare.sort((a, b) => (b.B.scores.total || 0) - (a.B.scores.total || 0));
  const rankA = [...compare].sort((a, b) => (b.A.scores.total || 0) - (a.A.scores.total || 0));
  const rankB = [...compare];

  // Alternate synthetic profiles on same focus pool (no live user data)
  const altProfiles = {
    fantasyOnly: { got: 10, hotd: 9, rop: 8 },
    historicalOnly: { vikings: 10, lastkingdom_as_seed: null },
    crimeLover: { bb: 10, mob: 9, saul_as_seed: null },
    mixedFantasyCrime: { got: 10, hotd: 9, bb: 2, mob: 2, sp: 2 },
  };

  // For historicalOnly use Last Kingdom as second seed if resolved
  const altResults = {};
  {
    const histState = {
      [seedApps.vikings.id]: { status: 'watching', rating: 10 },
      [candApps.lastkingdom.id]: { status: 'watching', rating: 9 },
    };
    const histRatings = {
      [seedApps.vikings.id]: 10,
      [candApps.lastkingdom.id]: 9,
    };
    const histProfile = api.buildPreferenceProfile(
      { shows: histState, showRatings: histRatings },
      { mediaKind: 'show', resolveShow: (id) => catalogById[id] || null }
    );
    altResults.historicalOnly = focusKeys.map((key) => {
      const media = candApps[key];
      return {
        title: media.title,
        ...scoreRow(media, histProfile, null).scores,
      };
    }).sort((a, b) => b.total - a.total);

    const fantasyProfile = buildProfile(seedApps, catalogById, altProfiles.fantasyOnly);
    altResults.fantasyOnly = focusKeys.map((key) => {
      const media = candApps[key];
      return { title: media.title, ...scoreRow(media, fantasyProfile, null).scores };
    }).sort((a, b) => b.total - a.total);

    const crimeState = {
      [seedApps.bb.id]: { status: 'watching', rating: 10 },
      [seedApps.mob.id]: { status: 'watching', rating: 9 },
    };
    const crimeProfile = api.buildPreferenceProfile(
      { shows: crimeState, showRatings: { [seedApps.bb.id]: 10, [seedApps.mob.id]: 9 } },
      { mediaKind: 'show', resolveShow: (id) => catalogById[id] || null }
    );
    altResults.crimeLover = focusKeys.map((key) => {
      const media = candApps[key];
      return { title: media.title, ...scoreRow(media, crimeProfile, null).scores };
    }).sort((a, b) => b.total - a.total);

    const mixed = buildProfile(seedApps, catalogById, altProfiles.mixedFantasyCrime);
    altResults.mixedFantasyCrimeNeg = focusKeys.map((key) => {
      const media = candApps[key];
      return { title: media.title, ...scoreRow(media, mixed, null).scores };
    }).sort((a, b) => b.total - a.total);
  }

  // Benchmark coverage check (static): does 40-scenario set include fantasy+historical → modern action leak?
  const scenariosPath = path.join(__dirname, 'stress', 'scenarios.js');
  const scenariosSrc = fs.readFileSync(scenariosPath, 'utf8');
  const benchmarkCoverage = {
    hasHistoricalPeriodLabel: /Historical \/ Period Drama/.test(scenariosSrc),
    hasFantasySeeds: /Game of Thrones|got|fantasy/i.test(scenariosSrc),
    hasModernActionThrillerAsAntiForFantasyHistorical: /Paris Has Fallen|Fauda|Has Fallen|action thriller leak|over.?gener/i.test(scenariosSrc),
    mentionsVikings: /Vikings/i.test(scenariosSrc),
    note: 'Static string scan of scenarios.js — not a runtime PASS claim.',
  };

  const report = {
    engine: api.PREFERENCE_ENGINE_VERSION,
    seeds: Object.fromEntries(Object.entries(seedApps).filter(([k]) => !k.startsWith('_')).map(([k, m]) => [k, {
      title: m.title,
      year: m.year,
      id: m.id,
      genres: m.genres,
      subgenres: m.subgenres,
      interestKey: api.interestKeyFromGenres(m.genres),
    }])),
    profileA: {
      ready: profileA.ready,
      topPositiveGenres: profileA.topPositiveGenres,
      genreAffinity: profileA.genreAffinity,
      pairAffinity: profileA.pairAffinity,
      subgenreAffinity: profileA.subgenreAffinity,
      clusters: (profileA.interestClusters || []).map((c) => ({
        key: c.key, distinctive: c.distinctive, genres: c.genres, seedIds: c.seedIds, strength: c.strength,
      })),
      relatedLimit: api.relatedSeedLimitForProfile(profileA),
      genrePool: api.preferenceGenrePoolSlugs(profileA),
      diversifiedRelatedSeeds: relatedA.picked.map((s) => catalogById[s.id]?.title || s.id),
    },
    profileB: {
      ready: profileB.ready,
      topPositiveGenres: profileB.topPositiveGenres,
      genreAffinity: profileB.genreAffinity,
      pairAffinity: profileB.pairAffinity,
      subgenreAffinity: profileB.subgenreAffinity,
      clusters: (profileB.interestClusters || []).map((c) => ({
        key: c.key, distinctive: c.distinctive, genres: c.genres, seedIds: c.seedIds, strength: c.strength,
      })),
      relatedLimit: api.relatedSeedLimitForProfile(profileB),
      genrePool: api.preferenceGenrePoolSlugs(profileB),
      diversifiedRelatedSeeds: relatedB.picked.map((s) => catalogById[s.id]?.title || s.id),
    },
    relatedNeighborsBSample: Object.fromEntries(
      Object.entries(relatedB.bySeed).map(([seedId, items]) => [
        catalogById[seedId]?.title || seedId,
        items.slice(0, 10),
      ])
    ),
    rankA: rankA.map((r, i) => ({
      rank: i + 1,
      title: r.title,
      total: r.A.scores.total,
      match: r.A.scores.matchPercent,
      pref: r.A.scores.preference,
      sim: r.A.scores.similarity,
      related: r.retrieval.inRelatedA,
    })),
    rankB: rankB.map((r, i) => ({
      rank: i + 1,
      title: r.title,
      total: r.B.scores.total,
      match: r.B.scores.matchPercent,
      pref: r.B.scores.preference,
      sim: r.B.scores.similarity,
      related: r.retrieval.inRelatedB,
      relatedVia: r.retrieval.relatedViaB,
      deltaTotal: r.delta.total,
    })),
    compare,
    altResults,
    benchmarkCoverage,
  };

  const outPath = path.join(__dirname, 'stress', 'vikings-overgeneralization-v46.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

  console.log(JSON.stringify({
    outPath,
    clustersA: report.profileA.clusters,
    clustersB: report.profileB.clusters,
    genreAffinityA: report.profileA.genreAffinity,
    genreAffinityB: report.profileB.genreAffinity,
    subgenreAffinityB: report.profileB.subgenreAffinity,
    relatedSeedsB: report.profileB.diversifiedRelatedSeeds,
    rankA: report.rankA,
    rankB: report.rankB,
    focusDeltas: compare.map((r) => ({
      title: r.title,
      dTotal: r.delta.total,
      dPref: r.delta.preference,
      dSim: r.delta.similarity,
      dMatch: r.delta.match,
      relatedNew: r.retrieval.newlyRetrievedViaRelated,
      relatedVia: r.retrieval.relatedViaB,
      Bmatch: r.B.scores.matchPercent,
      BbestSeed: r.B.similarityParts.bestSeedId,
      BnegSim: r.B.similarityParts.negativeContribution,
      BnegPref: r.B.preferenceParts.negativeContribution,
      Brelated: r.B.similarityParts.relatedContribution,
    })),
    altTop3: Object.fromEntries(
      Object.entries(altResults).map(([k, rows]) => [k, rows.slice(0, 5)])
    ),
    benchmarkCoverage,
  }, null, 2));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
