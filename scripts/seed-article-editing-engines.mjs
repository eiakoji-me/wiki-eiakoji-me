// Seeds or updates the Editing Engines Case Study article in Sanity.
//
//   npm run seed:article:editing-engines -- --dataset <name> --dry-run
//   SANITY_WRITE_TOKEN=... npm run seed:article:editing-engines -- --dataset <name> --write
import { readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { parseArgs } from 'node:util';
import { createClient } from '@sanity/client';

const usage = 'usage: seed-article-editing-engines.mjs --dataset <name> (--dry-run | --write)';

const { values } = parseArgs({
  options: {
    dataset: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    write: { type: 'boolean', default: false },
  },
});

if (!values.dataset || values['dry-run'] === values.write) {
  console.error(usage);
  process.exit(2);
}

const resolveToken = async () => {
  if (process.env.SANITY_WRITE_TOKEN) {
    return process.env.SANITY_WRITE_TOKEN;
  }
  try {
    const configPath = path.join(os.homedir(), '.config', 'sanity', 'config.json');
    const raw = await readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed.authToken) return parsed.authToken;
  } catch {
    // ignore
  }
  return null;
};

const token = await resolveToken();
if (values.write && !token) {
  console.error('--write requires SANITY_WRITE_TOKEN in the environment or active Sanity CLI login in ~/.config/sanity/config.json');
  process.exit(2);
}

const client = createClient({
  projectId: process.env.PUBLIC_SANITY_PROJECT_ID || '7rp2puan',
  dataset: values.dataset,
  apiVersion: '2026-10-01',
  useCdn: false,
  token,
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const articlePath = path.join(__dirname, 'data', 'article-case-study-editing-engines.json');
const articleDoc = JSON.parse(await readFile(articlePath, 'utf8'));

console.log(`Dataset ${client.config().projectId}/${values.dataset} (${values.write ? 'write' : 'dry run'})`);
console.log(`Target document: ${articleDoc._id} ("${articleDoc.title}")`);

const existing = await client.getDocument(articleDoc._id);
if (existing) {
  console.log(`Document ${articleDoc._id} already exists in ${values.dataset} (revision: ${existing._rev}).`);
} else {
  console.log(`Document ${articleDoc._id} does not exist yet in ${values.dataset}.`);
}

if (values.write) {
  const diagramsDir = path.join(__dirname, '..', 'documentation', 'diagrams', 'editing-engines-case-study');
  const uploadDiagram = async (filename) => {
    console.log(`Uploading ${filename} to Sanity...`);
    const filePath = path.join(diagramsDir, filename);
    const asset = await client.assets.upload('image', createReadStream(filePath), {
      filename,
    });
    console.log(`Uploaded ${filename}: ${asset._id}`);
    return asset._id;
  };

  const f01AssetId = await uploadDiagram('F01-data-structures-to-architecture.png');
  const f02AssetId = await uploadDiagram('F02-rendered-vs-structured-model.png');
  const f03AssetId = await uploadDiagram('F03-tree-and-node-index.png');
  const f04AssetId = await uploadDiagram('F04-editing-tree-transformation.png');
  const f05AssetId = await uploadDiagram('F05-editing-models-across-applications.png');
  const f06AssetId = await uploadDiagram('F06-local-mutation-to-distributed-state.png');

  articleDoc.featuredImage = {
    _type: 'imageWithAlt',
    asset: {
      _type: 'reference',
      _ref: f06AssetId,
    },
    alt: 'End-to-end distributed collaborative editing engine architecture showing clients, edge entry, per-document room coordinators, distributed cache, operation logs, and snapshots.',
    caption: 'End-to-end architecture of a collaborative editing engine from local structured mutations to distributed state reconciliation and operation logs.',
  };

  if (articleDoc.seo) {
    articleDoc.seo.image = {
      _type: 'image',
      asset: {
        _type: 'reference',
        _ref: f06AssetId,
      },
    };
  }

  const inlineAssets = {
    'img-f01': f01AssetId,
    'img-f02': f02AssetId,
    'img-f03': f03AssetId,
    'img-f04': f04AssetId,
    'img-f05': f05AssetId,
    'img-f06': f06AssetId,
  };

  for (const block of articleDoc.body) {
    if (block._type === 'imageWithAlt' && inlineAssets[block._key]) {
      block.asset = {
        _type: 'reference',
        _ref: inlineAssets[block._key],
      };
    }
  }

  const result = await client.createOrReplace(articleDoc);
  console.log(`Created or replaced document ${result._id} in Sanity (new rev: ${result._rev}).`);
} else {
  console.log('Dry run complete. No changes made.');
}
