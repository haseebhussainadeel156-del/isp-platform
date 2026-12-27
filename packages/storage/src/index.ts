import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface StorageDriver {
  save(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9/_.-]*$/;

export function assertSafeStorageKey(key: string): void {
  if (!SAFE_KEY.test(key) || key.includes('..') || key.includes('//')) {
    throw new Error(`Unsafe storage key: ${key}`);
  }
}

/**
 * Local filesystem driver for development, single-VM installs and
 * self-hosted deployments. The interface mirrors an object store; an
 * S3-compatible driver (R2/S3/Wasabi) implements the same contract via env.
 */
export class LocalStorageDriver implements StorageDriver {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafe(key: string): string {
    assertSafeStorageKey(key);
    const full = path.resolve(this.baseDir, key);
    if (!full.startsWith(this.baseDir + path.sep)) {
      throw new Error('Storage key escapes the base directory');
    }
    return full;
  }

  async save(key: string, data: Buffer): Promise<void> {
    const full = this.resolveSafe(key);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    const tmp = `${full}.${crypto.randomUUID()}.tmp`;
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, full);
  }

  async read(key: string): Promise<Buffer> {
    return fs.promises.readFile(this.resolveSafe(key));
  }

  async delete(key: string): Promise<void> {
    await fs.promises.rm(this.resolveSafe(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await fs.promises.access(this.resolveSafe(key));
      return true;
    } catch {
      return false;
    }
  }
}

export interface S3StorageConfig {
  endpoint: string;
  bucket: string;
  region: string;
}

/**
 * S3-compatible adapter interface stub (same StorageDriver contract).
 * Full AWS SDK/R2 implementation is deferred until SaaS object storage is provisioned.
 */
export class S3CompatibleStorageDriver implements StorageDriver {
  constructor(readonly config: S3StorageConfig) {}

  async save(key: string, _data: Buffer): Promise<void> {
    assertSafeStorageKey(key);
    throw new Error(`S3 storage driver not configured yet (bucket: ${this.config.bucket})`);
  }

  async read(key: string): Promise<Buffer> {
    assertSafeStorageKey(key);
    throw new Error(`S3 storage driver not configured yet (bucket: ${this.config.bucket})`);
  }

  async delete(key: string): Promise<void> {
    assertSafeStorageKey(key);
    throw new Error(`S3 storage driver not configured yet (bucket: ${this.config.bucket})`);
  }

  async exists(key: string): Promise<boolean> {
    assertSafeStorageKey(key);
    throw new Error(`S3 storage driver not configured yet (bucket: ${this.config.bucket})`);
  }
}

export function createStorageDriver(options: {
  driver: 'local' | 's3';
  localDir: string;
  s3?: S3StorageConfig;
}): StorageDriver {
  if (options.driver === 's3') {
    if (!options.s3) throw new Error('S3 configuration is required when driver is "s3"');
    return new S3CompatibleStorageDriver(options.s3);
  }
  return new LocalStorageDriver(options.localDir);
}
