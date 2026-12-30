import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { SubstrateCasStore, sha512Hex } from '../zer0q-substrate/index.mts';
import { resolveWeightShard } from './cas-weight-mirror.mts';

function withTempCas(fn: (cas: SubstrateCasStore) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'aos-cas-mirror-'));
  const cas = new SubstrateCasStore(dir);
  return fn(cas).finally(() => rmSync(dir, { recursive: true, force: true }));
}

test('resolveWeightShard returns local-cas hit without calling fetch', async () => {
  await withTempCas(async (cas) => {
    const data = new TextEncoder().encode('verified-shard-bytes');
    const put = cas.put(data);
    let fetchCalls = 0;

    const result = await resolveWeightShard(
      cas,
      { sha512: put.sha512, bytes: data.byteLength, urls: ['https://mirror.invalid/shard.b8p'] },
      {
        fetchImpl: async () => {
          fetchCalls++;
          throw new Error('should not fetch on cache hit');
        },
      },
    );

    assert.equal(fetchCalls, 0);
    assert.equal(result.source, 'local-cas');
    assert.equal(result.sha512, put.sha512);
    assert.equal(result.bytes, data.byteLength);
  });
});

test('resolveWeightShard fails over across 404, length mismatch, and corrupt SHA-512 to healthy mirror', async () => {
  await withTempCas(async (cas) => {
    const good = new TextEncoder().encode('good-weight-shard-content');
    const expectedSha = sha512Hex(good);
    const corrupt = new TextEncoder().encode('badX-weight-shard-content');
    assert.equal(corrupt.byteLength, good.byteLength);

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('404')) return new Response('missing', { status: 404 });
      if (url.includes('short')) return new Response('short', { status: 200 });
      if (url.includes('corrupt')) return new Response(corrupt, { status: 200 });
      return new Response(good, { status: 200 });
    };

    const result = await resolveWeightShard(
      cas,
      {
        sha512: expectedSha,
        bytes: good.byteLength,
        urls: [
          'https://m1.example/404.b8p',
          'https://m2.example/short.b8p',
          'https://m3.example/corrupt.b8p',
          'https://m4.example/good.b8p',
        ],
      },
      { fetchImpl: mockFetch },
    );

    assert.equal(result.source, 'mirror');
    assert.equal(result.mirrorUrl, 'https://m4.example/good.b8p');
    assert.equal(result.attempts.length, 4);
    assert.equal(result.attempts[0].reason, 'http-404');
    assert.ok(result.attempts[1].reason?.startsWith('byte-length-mismatch'));
    assert.equal(result.attempts[2].reason, 'sha512-mismatch');
    assert.equal(result.attempts[3].ok, true);
    assert.equal(existsSync(result.path), true);
  });
});

test('resolveWeightShard fails closed when every mirror fails or mismatches', async () => {
  await withTempCas(async (cas) => {
    const good = new TextEncoder().encode('never-delivered');
    const expectedSha = sha512Hex(good);

    await assert.rejects(
      () =>
        resolveWeightShard(
          cas,
          { sha512: expectedSha, bytes: good.byteLength, urls: ['https://m1.example/bad.b8p'] },
          { fetchImpl: async () => new Response('nope', { status: 503 }) },
        ),
      /All weight mirrors failed/,
    );
    assert.equal(existsSync(cas.blobPath(expectedSha, false)), false);
  });
});
