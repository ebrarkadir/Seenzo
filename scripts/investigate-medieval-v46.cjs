/**
 * READ-ONLY V4.6 medieval/historical relevance investigation.
 * Live Trakt metadata + production scoring. Does not mutate user data or algorithm.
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
    'RELEVANCE_INCIDENTAL_SUBGENRES',
    'RELEVANCE_SUBGENRE_BLEND',
  ].join(', ')
);

async function traktGet(apiPath, query = {}) {
  const params = Object.entries(query)
    .filter(([, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const url = `https://api.trakt.tv${apiPath}${params ? `?${params}` : ''}`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': clientId,
      'User-Agent': 'Seenzo/1.0.0-medieval-investigate',
    },
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`non-json ${response.status} ${apiPath}`);
  }
  if (!response.ok) {
    throw new Error(`http ${response.status} ${apiPath}`);
  }
  return data;
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function resolveShow(query, preferTraktId = null) {
  const results = await traktGet('/search/show', { query, extended: 'full', limit: 8 });
  const list = Array.isArray(results) ? results : [];
  let pick = null;
  if (preferTraktId) {
    pick = list.find((row) => String(row?.show?.ids?.trakt) === String(preferTraktId));
  }
  if (!pick) {
    // Prefer exact title match (case-insensitive)
    const q = query.trim().toLowerCase();
    pick = list.find((row) => String(row?.show?.title || '').trim().toLowerCase() === q) || list[0];
  }
  const show = pick?.show;
  if (!show?.ids?.trakt) {
    throw new Error(`resolve failed: ${query}`);
  }
  // Search may omit subgenres; fetch full summary
  const full = await traktGet(`/shows/${show.ids.trakt}`, { extended: 'full' });
  return full;
}

function round(n, d = 4) {
  const v = Number(n);
  return Number.isFinite(v) ? Number(v.toFixed(d)) : null;
}

function summarizeOverlap(seedMediaList, candidate) {
  const seedGenreUnion = new Set();
  const seedSubUnion = new Set();
  seedMediaList.forEach((m) => {
    (m.genres || []).forEach((g) => seedGenreUnion.add(String(g).toLowerCase().replace(/[^a-z0-9]+/g, '')));
    api.mediaSubgenres(m).forEach((s) => seedSubUnion.add(s));
  });
  const candGenres = (candidate.genres || []).map((g) => String(g).toLowerCase().replace(/[^a-z0-9]+/g, ''));
  const candSubs = api.mediaSubgenres(candidate);
  return {
    sharedGenres: candGenres.filter((g) => seedGenreUnion.has(g)),
    sharedSubgenres: candSubs.filter((s) => seedSubUnion.has(s)),
    candidateOnlyGenres: candGenres.filter((g) => !seedGenreUnion.has(g)),
    candidateOnlySubgenres: candSubs.filter((s) => !seedSubUnion.has(s)),
    seedOnlySubgenresSample: [...seedSubUnion].filter((s) => !candSubs.includes(s)).slice(0, 12),
  };
}

(async () => {
  console.log('engine', api.PREFERENCE_ENGINE_VERSION);

  const seedSpecs = [
    { key: 'got', query: 'Game of Thrones', rating: 10, preferId: '1390' },
    { key: 'hotd', query: 'House of the Dragon', rating: 9, preferId: '185385' },
    { key: 'rop', query: 'The Lord of the Rings: The Rings of Power', rating: 7, preferId: '158735' },
  ];

  const candidateSpecs = [
    { key: 'vikings', query: 'Vikings' },
    { key: 'lastkingdom', query: 'The Last Kingdom' },
    { key: 'knight', query: 'A Knight of the Seven Kingdoms' },
    { key: 'winterking', query: 'The Winter King' },
    { key: 'fallout', query: 'Fallout' },
    { key: 'starfleet', query: 'Star Trek: Starfleet Academy' },
    { key: 'frieren', query: "Frieren: Beyond Journey's End" },
  ];

  const seedRaw = {};
  for (const spec of seedSpecs) {
    // eslint-disable-next-line no-await-in-loop
    seedRaw[spec.key] = await resolveShow(spec.query, spec.preferId);
    // eslint-disable-next-line no-await-in-loop
    await sleep(250);
  }

  const candRaw = {};
  for (const spec of candidateSpecs) {
    // eslint-disable-next-line no-await-in-loop
    candRaw[spec.key] = await resolveShow(spec.query);
    // eslint-disable-next-line no-await-in-loop
    await sleep(250);
  }

  const seedApps = {};
  const showsState = {};
  const showRatings = {};
  seedSpecs.forEach((spec) => {
    const app = api.toAppShow(seedRaw[spec.key], [], true);
    seedApps[spec.key] = app;
    showsState[app.id] = { status: 'watching', rating: spec.rating };
    showRatings[app.id] = spec.rating;
  });

  const catalog = { ...seedApps };
  candidateSpecs.forEach((spec) => {
    catalog[spec.key] = api.toAppShow(candRaw[spec.key], [], true);
  });

  const profile = api.buildPreferenceProfile(
    { shows: showsState, showRatings },
    {
      mediaKind: 'show',
      resolveShow: (id) => {
        const hit = Object.values(catalog).find((m) => m.id === id);
        return hit || null;
      },
    }
  );

  const seedMediaList = seedSpecs.map((s) => seedApps[s.key]);

  const rows = candidateSpecs.map((spec) => {
    const media = catalog[spec.key];
    const bd = api.scoreCandidateBreakdown(media, profile, { id: media.id, disableSemantic: true });
    const match = api.buildMatchScoreFromTotal(bd.total, { profile, media });
    const pref = bd.preferenceParts || {};
    const sim = bd.similarityParts || {};
    const overlap = summarizeOverlap(seedMediaList, media);
    return {
      key: spec.key,
      title: media.title,
      year: media.year,
      traktId: media.traktId || media.id,
      genres: media.genres || [],
      subgenres: media.subgenres || [],
      thematicSubgenres: api.mediaSubgenres(media),
      missingSubgenres: !(media.subgenres && media.subgenres.length),
      overviewSnippet: String(media.overview || '').slice(0, 180),
      overlap,
      scores: {
        preference: round(bd.preference),
        similarity: round(bd.similarity),
        semantic: round(bd.semantic),
        total: round(bd.total),
        matchPercent: match.percent,
        matchAvailable: match.available,
      },
      preferenceParts: {
        genreContribution: round(pref.genreContribution),
        pairContribution: round(pref.pairContribution),
        subgenreContribution: round(pref.subgenreContribution),
        negativeContribution: round(pref.negativeContribution),
        subgenresUsed: pref.subgenres || [],
      },
      similarityParts: {
        delta: round(sim.delta),
        raw: round(sim.raw),
        capped: Boolean(sim.capped),
        bestSeedId: sim.bestSeedId || null,
        genre: round(sim.parts?.genre),
        pair: round(sim.parts?.pair),
        subgenre: round(sim.parts?.subgenre),
        usedSubgenreBlend: Boolean(sim.parts?.usedSubgenreBlend),
        negativeContribution: round(sim.negativeContribution),
      },
    };
  });

  rows.sort((a, b) => (b.scores.total || 0) - (a.scores.total || 0));

  const report = {
    engine: api.PREFERENCE_ENGINE_VERSION,
    profileReady: profile.ready,
    confidence: profile.confidence,
    topPositiveGenres: profile.topPositiveGenres,
    genreAffinity: profile.genreAffinity,
    subgenreAffinity: profile.subgenreAffinity,
    subgenreCounts: profile.subgenreCounts,
    interestClusters: (profile.interestClusters || []).map((c) => ({
      key: c.key,
      distinctive: c.distinctive,
      genres: c.genres,
      seedIds: c.seedIds,
      strength: c.strength,
    })),
    seeds: seedSpecs.map((spec) => {
      const m = seedApps[spec.key];
      return {
        key: spec.key,
        rating: spec.rating,
        title: m.title,
        genres: m.genres,
        subgenres: m.subgenres,
        thematicSubgenres: api.mediaSubgenres(m),
        overviewSnippet: String(m.overview || '').slice(0, 160),
      };
    }),
    ranked: rows,
    incidentalSubgenresFiltered: [...api.RELEVANCE_INCIDENTAL_SUBGENRES],
    subgenreBlendWeights: api.RELEVANCE_SUBGENRE_BLEND,
  };

  const outPath = path.join(__dirname, 'stress', 'medieval-v46-investigation.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    outPath,
    ranked: rows.map((r) => ({
      title: r.title,
      total: r.scores.total,
      match: r.scores.matchPercent,
      pref: r.scores.preference,
      sim: r.scores.similarity,
      subBlend: r.similarityParts.usedSubgenreBlend,
      subSim: r.similarityParts.subgenre,
      subPref: r.preferenceParts.subgenreContribution,
      genres: r.genres,
      subgenres: r.subgenres,
      sharedSubs: r.overlap.sharedSubgenres,
    })),
    seedSubs: report.seeds.map((s) => ({ title: s.title, genres: s.genres, subgenres: s.subgenres })),
    subgenreAffinity: report.subgenreAffinity,
  }, null, 2));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
