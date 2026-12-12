/**
 * TC-010 / TC-011 Taste Compatibility UI contract checks.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'src') + path.sep;
const EXPECTED = 70;

const previousJs = Module._extensions['.js'];
Module._extensions['.js'] = function loadJs(module, filename) {
  if (filename.startsWith(srcDir)) {
    const source = fs.readFileSync(filename, 'utf8');
    const out = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
      fileName: filename,
    }).outputText;
    module._compile(out, filename);
    return;
  }
  return previousJs(module, filename);
};

let passed = 0;
function check(condition, label) {
  assert.ok(condition, label);
  passed += 1;
}

function stub(modulePath, exports) {
  require.cache[modulePath] = {
    id: modulePath,
    filename: modulePath,
    loaded: true,
    exports,
    children: [],
    paths: [],
  };
}

stub(path.join(root, 'src', 'services', 'supabase', 'client.js'), {
  getSupabase: () => null,
});

const session = require(path.join(root, 'src', 'tracking', 'compatibility', 'tasteCompatibilitySession.js'));
const settings = require(path.join(root, 'src', 'services', 'supabase', 'tasteCompatibilitySettings.js'));
const copy = require(path.join(root, 'src', 'components', 'compatibility', 'compatibilityCopy.js'));
const adapter = require(path.join(root, 'src', 'services', 'supabase', 'tasteCompatibility.js'));
const en = JSON.parse(fs.readFileSync(path.join(root, 'src', 'i18n', 'locales', 'en.json'), 'utf8'));

check(typeof session.setTasteCompatibilityCached === 'function', 'session_api');
check(session.TASTE_COMPATIBILITY_CACHE_TTL_MS === 60 * 1000, 'session_ttl_60s');
session.__resetTasteCompatibilitySessionForTests();
session.setTasteCompatibilityCached('actor-1', 'peer-1', {
  status: 'available',
  peerUserId: 'peer-1',
  overall: { status: 'available', score: 82, confidence: 'medium' },
});
check(session.getTasteCompatibilityCached('actor-1', 'peer-1')?.overall?.score === 82, 'cache_hit');
check(session.getTasteCompatibilityCached('actor-2', 'peer-1') == null, 'cache_actor_isolated');
session.invalidateTasteCompatibilityForActor('actor-1');
check(session.getTasteCompatibilityCached('actor-1', 'peer-1') == null, 'cache_invalidated_on_privacy');
session.setTasteCompatibilityActor('actor-1');
session.setTasteCompatibilityCached('actor-1', 'peer-1', { status: 'unavailable', peerUserId: 'peer-1' });
session.setTasteCompatibilityActor('actor-2');
check(session.getTasteCompatibilityCached('actor-1', 'peer-1') == null, 'cache_cleared_on_account_switch');

check(settings.normalizeTasteCompatibilityVisibility('Everyone') === 'everyone', 'visibility_normalize');
check(settings.normalizeTasteCompatibilityVisibility('nope') === 'nobody', 'visibility_default_nobody');
check(settings.TASTE_COMPATIBILITY_VISIBILITY.NOBODY === 'nobody', 'visibility_const');

check(copy.compatibilityScoreTone(90).foreground === '#6EE7A0', 'tone_high');
check(copy.compatibilityScoreTone(70).foreground === '#FACC65', 'tone_good');
check(copy.compatibilityScoreTone(50).foreground === '#FDBA74', 'tone_mid');
check(copy.compatibilityScoreTone(10).foreground === '#FCA5A5', 'tone_low');
check(copy.descriptorKeyForScore(null).includes('unavailable'), 'descriptor_null');
check(copy.categoryForSegment({ status: 'available', movies: { score: 1 } }, 'movies')?.score === 1, 'segment_movies');
check(copy.mapErrorToUiKey('rate_limited').includes('rateLimited'), 'error_map_429');
check(copy.mapErrorToUiKey('auth').includes('auth'), 'error_map_auth');

// Proportional ring geometry
const ring63 = copy.ringProgressMetrics(63, 100, 8);
check(ring63.hasScore === true, 'ring_63_has_score');
check(Math.abs(ring63.progress - 0.63) < 1e-9, 'ring_63_progress');
check(Math.abs(ring63.filledLength / ring63.circumference - 0.63) < 1e-9, 'ring_63_fill_ratio');
const ring0 = copy.ringProgressMetrics(0, 100, 8);
check(ring0.hasScore === true && ring0.progress === 0 && ring0.filledLength === 0, 'ring_zero_score');
const ring50 = copy.ringProgressMetrics(50, 212, 12);
check(Math.abs(ring50.progress - 0.5) < 1e-9, 'ring_50_progress');
const ring100 = copy.ringProgressMetrics(100, 100, 8);
check(ring100.progress === 1 && Math.abs(ring100.filledLength - ring100.circumference) < 1e-9, 'ring_100_full');
const ringMissing = copy.ringProgressMetrics(null, 100, 8);
check(ringMissing.hasScore === false && ringMissing.score === null && ringMissing.progress === 0, 'ring_missing_not_zero');
check(copy.categoryScoreOrNull({ status: 'insufficient_data', score: null }) === null, 'category_unavailable_null');
check(copy.isCategoryAvailable({ status: 'available', score: 66 }) === true, 'category_available_true');
check(copy.isCategoryAvailable({ status: 'insufficient_data', score: null }) === false, 'category_unavailable_false');

const available = adapter.normalizeTasteCompatibilityResponse({
  contract_version: 'tc009-1',
  engine_version: '1.0.1-offline',
  status: 'available',
  overall: { status: 'available', score: 82, confidence: 'medium' },
  movies: { status: 'available', score: 90, confidence: 'low' },
  shows: { status: 'insufficient_data', score: null, confidence: null },
  insights: {
    overall_partial: true,
    metadata_incomplete: false,
    rating_signal_insufficient: false,
    agreement_tone: 'aligned',
  },
});
check(available.status === 'available', 'dto_available');
check(available.shows.score === null, 'null_score_preserved');
check(available.insights.overallPartial === true, 'partial_flag');
check(!JSON.stringify(available).includes('trakt-movie'), 'no_media_id_in_dto');
check(!/"rating"\s*:/.test(JSON.stringify(available)), 'no_rating_field');

const unavailable = adapter.normalizeTasteCompatibilityResponse({ status: 'unavailable' });
check(unavailable.overall === null && unavailable.insights === null, 'unavailable_opaque');

const files = [
  'src/components/compatibility/CircularScore.js',
  'src/components/compatibility/TasteCompatibilityCard.js',
  'src/components/compatibility/TasteCompatibilityDetailView.js',
  'src/components/compatibility/TasteCompatibilityProfileSection.js',
  'src/app/compatibility/[username].js',
  'src/hooks/useTasteCompatibility.js',
  'src/services/supabase/tasteCompatibilitySettings.js',
];
for (const rel of files) {
  check(fs.existsSync(path.join(root, rel)), `file_${rel}`);
}

const layout = fs.readFileSync(path.join(root, 'src', 'app', '_layout.js'), 'utf8');
check(layout.includes('compatibility/[username]'), 'route_registered');

const publicProfile = fs.readFileSync(path.join(root, 'src', 'components', 'social', 'PublicProfileView.js'), 'utf8');
check(publicProfile.includes('TasteCompatibilityProfileSection'), 'profile_card_mounted');
check(!publicProfile.includes('fetchTasteCompatibility('), 'no_auto_fetch_in_public_profile');

const editProfile = fs.readFileSync(path.join(root, 'src', 'app', 'edit-profile.js'), 'utf8');
check(editProfile.includes('taste_compatibility') || editProfile.includes('TasteCompatibility'), 'settings_wired');
check(editProfile.includes('invalidateTasteCompatibilityForActor'), 'privacy_invalidates_cache');

check(en.compatibility?.settings?.options?.nobody === 'Nobody', 'i18n_nobody');
check(en.compatibility?.states?.unavailable, 'i18n_unavailable');
check(en.compatibility?.insights?.noTitles, 'i18n_no_titles');
check(Object.keys(en.compatibility.settings.options).join(',') === 'everyone,followers,nobody', 'i18n_options');

// Ensure own profile tab does not mount comparison card
const ownProfile = fs.readFileSync(path.join(root, 'src', 'app', '(tabs)', 'profile.js'), 'utf8');
check(!ownProfile.includes('TasteCompatibility'), 'own_profile_no_card');

const circularSrc = fs.readFileSync(path.join(root, 'src', 'components', 'compatibility', 'CircularScore.js'), 'utf8');
check(circularSrc.includes('react-native-svg'), 'ring_uses_svg');
check(circularSrc.includes('strokeDasharray'), 'ring_uses_dasharray');
check(circularSrc.includes('strokeLinecap="round"'), 'ring_rounded_caps');
check(!/backgroundColor:\s*hasScore/.test(circularSrc), 'ring_no_solid_fill_body');
check(/position:\s*'relative'/.test(circularSrc), 'ring_root_relative');
check(/styles\.svg/.test(circularSrc) && /position:\s*'absolute'/.test(circularSrc), 'ring_svg_absolute');
check(/styles\.overlay/.test(circularSrc), 'ring_overlay_named');
check(circularSrc.includes('pointerEvents="none"') || circularSrc.includes("pointerEvents: 'none'"), 'ring_overlay_pointer_none');
check(!circularSrc.includes('translateY'), 'ring_no_translate_hack');

const cardSrc = fs.readFileSync(path.join(root, 'src', 'components', 'compatibility', 'TasteCompatibilityCard.js'), 'utf8');
check(!cardSrc.includes('authorized rating'), 'card_no_technical_copy');
check(cardSrc.includes('film-outline') && cardSrc.includes('tv-outline'), 'card_category_icons');
check(cardSrc.includes('footerBtn'), 'card_full_width_footer');

const detailSrc = fs.readFileSync(path.join(root, 'src', 'components', 'compatibility', 'TasteCompatibilityDetailView.js'), 'utf8');
check(detailSrc.includes('HorizontalScoreBar') || detailSrc.includes('barFill'), 'detail_horizontal_bars');
check(detailSrc.includes('categoryAvailable'), 'detail_gates_insights_by_category');
check(detailSrc.includes('showTicks'), 'detail_hero_tick_ring');
check(detailSrc.includes('refresh-outline') && detailSrc.includes('onRefresh'), 'detail_refresh_control');
check(en.compatibility?.insights?.lowConfidence, 'i18n_low_confidence');
check(en.compatibility?.refreshAction, 'i18n_refresh_action');

const hookSrc = fs.readFileSync(path.join(root, 'src', 'hooks', 'useTasteCompatibility.js'), 'utf8');
check(hookSrc.includes('subscribeTasteCompatibilityCache'), 'hook_observes_invalidation');
check(hookSrc.includes('refresh'), 'hook_exposes_refresh');

Module._extensions['.js'] = previousJs;
console.log(`TC-010/011 taste-compatibility UI checks: ${passed}/${EXPECTED} passed`);
if (passed !== EXPECTED) {
  console.error(`Assertion count mismatch: expected ${EXPECTED}, got ${passed}`);
  process.exitCode = 1;
}
