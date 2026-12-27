/**
 * Generates packages/api-client/src/generated.ts from openapi.json.
 * Run after `npm run openapi`.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

interface OpenApiSpec {
  openapi?: string;
  info?: { title?: string; version?: string };
  paths?: Record<string, Record<string, { summary?: string; tags?: string[] }>>;
}

const root = path.resolve(__dirname, '..');
const specPath = path.join(root, 'openapi.json');
const outPath = path.join(root, 'packages/api-client/src/generated.ts');

if (!fs.existsSync(specPath)) {
  console.error(`Missing ${specPath}. Run "npm run openapi" first.`);
  process.exit(1);
}

const spec = JSON.parse(fs.readFileSync(specPath, 'utf8')) as OpenApiSpec;
const ops: Array<{ method: string; path: string; summary: string; tag: string }> = [];

for (const [routePath, methods] of Object.entries(spec.paths ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
  for (const [method, meta] of Object.entries(methods).sort(([a], [b]) => a.localeCompare(b))) {
    const upper = method.toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(upper)) continue;
    ops.push({
      method: upper,
      path: routePath,
      summary: meta.summary ?? '',
      tag: meta.tags?.[0] ?? 'default',
    });
  }
}

const lines = [
  '/**',
  ' * Auto-generated from openapi.json by scripts/generate-api-client.ts.',
  ' * Do not edit manually.',
  ' */',
  `export const OPENAPI_VERSION = ${JSON.stringify(spec.info?.version ?? '0.1.0')};`,
  `export const API_TITLE = ${JSON.stringify(spec.info?.title ?? 'ISP Operations Platform API')};`,
  '',
  'export interface ApiOperationMeta {',
  '  readonly method: string;',
  '  readonly path: string;',
  '  readonly summary: string;',
  '  readonly tag: string;',
  '}',
  '',
  'export const API_OPERATIONS: readonly ApiOperationMeta[] = [',
  ...ops.map(
    (op) =>
      `  { method: ${JSON.stringify(op.method)}, path: ${JSON.stringify(op.path)}, summary: ${JSON.stringify(op.summary)}, tag: ${JSON.stringify(op.tag)} },`,
  ),
  '];',
  '',
];

fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
console.log(`Generated ${outPath} with ${ops.length} operations.`);
