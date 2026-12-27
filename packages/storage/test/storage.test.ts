import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LocalStorageDriver, S3CompatibleStorageDriver, createStorageDriver } from '../src';

describe('@isp/storage', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'isp-storage-test-'));

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('saves, reads, checks existence and deletes safely', async () => {
    const driver = createStorageDriver({ driver: 'local', localDir: dir });
    const key = 'tenant-1/file-abc';
    await driver.save(key, Buffer.from('hello world'));
    expect(await driver.exists(key)).toBe(true);
    expect((await driver.read(key)).toString('utf8')).toBe('hello world');
    await driver.delete(key);
    expect(await driver.exists(key)).toBe(false);
  });

  it('rejects path traversal and unsafe keys', async () => {
    const driver = new LocalStorageDriver(dir);
    await expect(driver.save('../escape', Buffer.from('x'))).rejects.toThrow(/Unsafe storage key/);
    await expect(driver.read('a//b')).rejects.toThrow(/Unsafe storage key/);
    await expect(driver.delete('/etc/passwd')).rejects.toThrow(/Unsafe storage key/);
  });

  it('exposes the S3-compatible stub matching StorageDriver contract', async () => {
    const s3 = new S3CompatibleStorageDriver({
      endpoint: 'https://s3.example.test',
      bucket: 'isp-files',
      region: 'auto',
    });
    await expect(s3.save('tenant-1/a', Buffer.from('x'))).rejects.toThrow(/not configured yet/);
    await expect(s3.read('../bad')).rejects.toThrow(/Unsafe storage key/);
  });
});
