/**
 * Dev-only: generate MiniLM embeddings for semantic evaluation fixtures.
 * Does NOT run inside the Expo app. Requires @huggingface/transformers (devDependency).
 */
const fs = require('fs');
const path = require('path');
const { ALL, PROVENANCE } = require('./fixtures');

const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
const MODEL_VERSION = 'minilm-l6-v2-v1';
const OUT = path.join(__dirname, 'vectors.minilm.json');

async function main() {
  let pipeline;
  try {
    ({ pipeline } = require('@huggingface/transformers'));
  } catch (error) {
    console.error('BLOCKER: @huggingface/transformers not available:', error.message);
    process.exit(2);
  }

  console.log('Loading model', MODEL_ID);
  const extractor = await pipeline('feature-extraction', MODEL_ID, {
    dtype: 'fp32',
  });

  const entries = [];
  const ids = Object.keys(ALL).sort();
  for (let i = 0; i < ids.length; i += 1) {
    const item = ALL[ids[i]];
    const text = `${item.title}. ${item.overview}`;
    const output = await extractor(text, { pooling: 'mean', normalize: true });
    const vector = Array.from(output.data);
    entries.push({
      id: item.id,
      mediaKind: item.mediaKind,
      title: item.title,
      dim: vector.length,
      vector,
    });
    console.log(`[${i + 1}/${ids.length}] ${item.id} dim=${vector.length}`);
  }

  const payload = {
    modelId: MODEL_ID,
    modelVersion: MODEL_VERSION,
    generatedAt: new Date().toISOString(),
    provenance: PROVENANCE,
    count: entries.length,
    entries,
  };
  fs.writeFileSync(OUT, JSON.stringify(payload));
  console.log('Wrote', OUT, 'bytes', fs.statSync(OUT).size);
}

main().catch((error) => {
  console.error('EMBED_FAIL', error);
  process.exit(1);
});
