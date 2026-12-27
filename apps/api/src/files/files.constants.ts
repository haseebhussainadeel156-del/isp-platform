export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/** Phase 1 allow-list: documents and images only. No executables, archives or scripts. */
export const ALLOWED_UPLOAD_TYPES: ReadonlySet<string> = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'text/plain',
  'text/csv',
]);

export const ALLOWED_UPLOAD_EXTENSIONS: ReadonlySet<string> = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.txt',
  '.csv',
]);
