/**
 * Profile → My TV Shows archive filtering.
 * Plan to Watch must never appear; All = watching|caughtUp|completed|dropped only.
 */
const fs = require('fs');
const path = require('path');

function loadModule(relativePath, returned) {
  const file = path.join(__dirname, '..', relativePath);
  const code = fs.readFileSync(file, 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export \{[^}]+\};?\s*$/gm, '')
    .replace(/^export /gm, '');
  return new Function(`${code}\nreturn { ${returned} };`)();
}

const api = loadModule('src/tracking/status.js', [
  'deriveShowStatus',
  'belongsInMyTvArchive',
  'isMyTvArchiveStatus',
  'countMyTvArchiveShows',
  'MY_TV_ARCHIVE_STATUSES',
  'dateKey',
].join(', '));

const checks = [];
function expect(name, actual, expected = true) {
  checks.push({
    name,
    pass: JSON.stringify(actual) === JSON.stringify(expected),
    actual,
    expected,
  });
}

const TODAY = api.dateKey();

function showWithEps(id, count, { ended = false } = {}) {
  const episodes = [];
  for (let i = 1; i <= count; i += 1) {
    episodes.push({
      id: `${id}-e${i}`,
      season: 1,
      number: i,
      airDate: '2020-01-01',
    });
  }
  return {
    id,
    title: id,
    releaseStatus: ended ? 'ended' : 'returning series',
    seasons: [{ season: 1, episodes }],
  };
}

function entry(intent, watchedEpisodeIds = []) {
  return { intent, watchedEpisodeIds, rating: null };
}

function ids(show, count) {
  return show.seasons[0].episodes.slice(0, count).map((episode) => episode.id);
}

function archiveItems(showsMap, filter = 'all') {
  return Object.entries(showsMap)
    .map(([id, row]) => ({
      id,
      show: row.show,
      entry: row.entry,
      status: api.deriveShowStatus(row.show, row.entry, TODAY),
    }))
    .filter((item) => api.belongsInMyTvArchive(item.show, item.entry, TODAY))
    .filter((item) => filter === 'all' || item.status === filter)
    .map((item) => item.id)
    .sort();
}

const planShow = showWithEps('plan-empty', 6);
const watchingShow = showWithEps('watching', 6);
const caughtUpShow = showWithEps('caught', 4);
const completedShow = showWithEps('done', 4, { ended: true });
const droppedShow = showWithEps('dropped', 6);
const missingShow = { id: 'missing-meta', title: 'Missing', seasons: [] };

const catalog = {
  'plan-empty': {
    show: planShow,
    entry: entry('plan', []),
  },
  'plan-stale-progress': {
    show: planShow,
    entry: entry('plan', ids(planShow, 2)),
  },
  watching: {
    show: watchingShow,
    entry: entry('watching', ids(watchingShow, 2)),
  },
  caught: {
    show: caughtUpShow,
    entry: entry('watching', ids(caughtUpShow, 4)),
  },
  done: {
    show: completedShow,
    entry: entry('watching', ids(completedShow, 4)),
  },
  dropped: {
    show: droppedShow,
    entry: entry('dropped', ids(droppedShow, 1)),
  },
  'watching-no-eps': {
    show: missingShow,
    entry: entry('watching', []),
  },
  'null-entry': {
    show: watchingShow,
    entry: null,
  },
};

expect('plan empty status', api.deriveShowStatus(planShow, catalog['plan-empty'].entry, TODAY), 'plan');
expect('plan empty excluded', api.belongsInMyTvArchive(planShow, catalog['plan-empty'].entry, TODAY), false);
expect(
  'plan with stale watched eps still plan / excluded',
  api.belongsInMyTvArchive(planShow, catalog['plan-stale-progress'].entry, TODAY),
  false
);
expect('watching included', api.belongsInMyTvArchive(watchingShow, catalog.watching.entry, TODAY), true);
expect('caught up included', api.belongsInMyTvArchive(caughtUpShow, catalog.caught.entry, TODAY), true);
expect('completed included', api.belongsInMyTvArchive(completedShow, catalog.done.entry, TODAY), true);
expect('dropped included', api.belongsInMyTvArchive(droppedShow, catalog.dropped.entry, TODAY), true);
expect(
  'watching with missing episode metadata still included',
  api.belongsInMyTvArchive(missingShow, catalog['watching-no-eps'].entry, TODAY),
  true
);
expect('null entry excluded', api.belongsInMyTvArchive(watchingShow, null, TODAY), false);
expect('untracked undefined excluded', api.belongsInMyTvArchive(watchingShow, undefined, TODAY), false);

// Plan → Watching transition
const afterStart = entry('watching', ids(watchingShow, 1));
expect('plan to watching includes', api.belongsInMyTvArchive(watchingShow, afterStart, TODAY), true);

// Watching → Plan transition
const backToPlan = entry('plan', []);
expect('watching to plan excludes', api.belongsInMyTvArchive(watchingShow, backToPlan, TODAY), false);

const allIds = archiveItems(catalog, 'all');
expect('all excludes plan ids', allIds.includes('plan-empty'), false);
expect('all excludes stale plan', allIds.includes('plan-stale-progress'), false);
expect('all excludes null entry', allIds.includes('null-entry'), false);
expect('all includes watching', allIds.includes('watching'), true);
expect('all includes caught', allIds.includes('caught'), true);
expect('all includes done', allIds.includes('done'), true);
expect('all includes dropped', allIds.includes('dropped'), true);
expect('all includes watching-no-eps', allIds.includes('watching-no-eps'), true);

expect('all statuses only archive set', allIds.every((id) => {
  const row = catalog[id];
  return api.isMyTvArchiveStatus(api.deriveShowStatus(row.show, row.entry, TODAY));
}), true);

expect('watching filter', archiveItems(catalog, 'watching').sort(), ['watching', 'watching-no-eps'].sort());
expect('caughtUp filter', archiveItems(catalog, 'caughtUp'), ['caught']);
expect('completed filter', archiveItems(catalog, 'completed'), ['done']);
expect('dropped filter', archiveItems(catalog, 'dropped'), ['dropped']);

expect('MY_TV_ARCHIVE_STATUSES', api.MY_TV_ARCHIVE_STATUSES, [
  'watching',
  'caughtUp',
  'completed',
  'dropped',
]);
expect('plan is not archive status', api.isMyTvArchiveStatus('plan'), false);

// Profile count must match archive eligibility (8 active/past + 9 plan → 8).
const countShows = {};
const resolveCountShow = (id) => countShows[id]?.show || null;
for (let i = 1; i <= 8; i += 1) {
  const id = `active-${i}`;
  const show = showWithEps(id, 4, { ended: i === 8 });
  const intent = i === 7 ? 'dropped' : 'watching';
  const watched = i === 6 ? ids(show, 4) : ids(show, Math.min(i, 3));
  countShows[id] = { show, entry: entry(intent, watched) };
}
for (let i = 1; i <= 9; i += 1) {
  const id = `plan-${i}`;
  const show = showWithEps(id, 4);
  countShows[id] = { show, entry: entry('plan', []) };
}
const showsState = Object.fromEntries(
  Object.entries(countShows).map(([id, row]) => [id, row.entry])
);
expect('8 active + 9 plan → count 8', api.countMyTvArchiveShows(showsState, resolveCountShow, TODAY), 8);

const countAfterStart = { ...showsState, 'plan-1': entry('watching', ids(countShows['plan-1'].show, 1)) };
expect('plan → watching → count 9', api.countMyTvArchiveShows(countAfterStart, resolveCountShow, TODAY), 9);

const countAfterRevert = { ...countAfterStart, 'plan-1': entry('plan', []) };
expect('watching → plan → count 8', api.countMyTvArchiveShows(countAfterRevert, resolveCountShow, TODAY), 8);

const withDupKey = { ...showsState };
expect(
  'duplicate map keys still unique (object keys)',
  api.countMyTvArchiveShows(withDupKey, resolveCountShow, TODAY),
  8
);
expect(
  'unresolved media not counted',
  api.countMyTvArchiveShows({ ghost: entry('watching', ['x']) }, () => null, TODAY),
  0
);
expect('empty tracking count 0', api.countMyTvArchiveShows({}, resolveCountShow, TODAY), 0);

const screen = fs.readFileSync(path.join(__dirname, '..', 'src/app/archive/shows.js'), 'utf8');
expect('archive screen uses belongsInMyTvArchive', screen.includes('belongsInMyTvArchive'), true);
expect('archive screen still derives status', screen.includes('deriveShowStatus'), true);
expect('archive all filter chips unchanged', screen.includes("FILTERS = ['all', 'watching', 'caughtUp', 'completed', 'dropped']"), true);

const profileScreen = fs.readFileSync(path.join(__dirname, '..', 'src/app/(tabs)/profile.js'), 'utf8');
expect('profile uses countMyTvArchiveShows', profileScreen.includes('countMyTvArchiveShows'), true);
expect('profile no longer counts all show keys', !profileScreen.includes('Object.keys(shows).length'), true);

const failed = checks.filter((item) => !item.pass);
if (failed.length) {
  failed.forEach((item) => {
    console.error(`FAIL ${item.name}: expected ${JSON.stringify(item.expected)} got ${JSON.stringify(item.actual)}`);
  });
  process.exit(1);
}

console.log(`Archive shows checks passed (${checks.length})`);
