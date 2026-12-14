import test from 'node:test';
import assert from 'node:assert/strict';
import { createSecurityService } from '../security-service.mjs';

test('rejects malformed and unsupported URLs', () => {
  const service = createSecurityService();
  assert.equal(service.check('not a URL').verdict, 'blocked');
  assert.equal(service.check('javascript:alert(1)').verdict, 'blocked');
  assert.equal(service.check('file:///etc/passwd').verdict, 'blocked');
});

test('blocks loopback and private destinations', () => {
  const service = createSecurityService();
  for (const url of [
    'http://localhost/',
    'http://printer.local/',
    'http://127.0.0.1/',
    'http://10.0.0.2/',
    'http://192.168.1.1/',
    'http://172.16.0.1/',
    'http://[::1]/'
  ]) assert.equal(service.check(url).verdict, 'blocked', url);
});

test('does not claim safety when threat feeds have not loaded', () => {
  const service = createSecurityService();
  const result = service.check('https://example.com/');
  assert.equal(result.verdict, 'unknown');
  assert.match(result.message, /could not be checked/i);
});

test('rejects URLs containing embedded credentials', () => {
  const service = createSecurityService();
  assert.equal(service.check('https://user:pass@example.com/').verdict, 'blocked');
});

test('matches loaded malware and phishing domains including subdomains', async () => {
  const fakeFetch = async url => ({
    ok: true,
    text: async () => url.includes('urlhaus')
      ? '# URLhaus hostfile\n127.0.0.1 malware.example\n'
      : 'https://phishing.example/login\n'
  });
  const service = createSecurityService({ fetchImpl: fakeFetch });
  await service.refresh();
  assert.equal(service.check('https://malware.example/payload').verdict, 'blocked');
  assert.equal(service.check('https://cdn.malware.example/payload').verdict, 'blocked');
  assert.equal(service.check('https://phishing.example/login').verdict, 'blocked');
  assert.equal(service.check('https://example.org/').verdict, 'not-listed');
});
