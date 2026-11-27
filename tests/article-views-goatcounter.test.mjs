import test from 'node:test';
import assert from 'node:assert/strict';
import { articleKey, counterUrl, GOAT_ENDPOINT, GOAT_SCRIPT, publicCount } from '../src/analytics/config.ts';

test('use the supplied public endpoint and the official HTTPS tracker', () => {
  assert.equal(GOAT_ENDPOINT, 'https://elaina-agi.goatcounter.com/count');
  assert.equal(GOAT_SCRIPT, 'https://gc.zgo.at/count.js');
});
test('article URLs converge on the stored GoatCounter key; non-posts are ignored', () => {
  for (const path of ['/posts/a/', '/posts/a', '/posts/a/?campaign=test#intro', '/posts/a#section']) {
    assert.equal(articleKey(path), '/posts/a');
  }
  assert.equal(articleKey('/posts/notes/rust/'), '/posts/notes/rust');
  for (const path of ['/', '/posts/', '/posts', '/archive/', '/projects/']) assert.equal(articleKey(path), null);
});
test('counter JSON path encodes the full stored path as a single component', () => {
  assert.equal(counterUrl(GOAT_ENDPOINT, '/posts/miancoach'), 'https://elaina-agi.goatcounter.com/counter/%2Fposts%2Fmiancoach.json');
  assert.equal(decodeURIComponent(new URL(counterUrl(GOAT_ENDPOINT, '/posts/测试')).pathname.slice('/counter/'.length, -5)), '/posts/测试');
});
test('public count accepts a real zero, integer strings and grouped thousands', () => {
  for (const [raw, n] of [['0', 0], ['17', 17], ['1,234', 1234], ['1,234,567', 1234567]]) assert.equal(publicCount(raw), n);
});
test('invalid, missing or unsafe values never become a fake zero', () => {
  for (const raw of [null, undefined, {}, '', '   ', '1,2', '123abc', '-3', '1.23', '9007199254740992']) assert.equal(publicCount(raw), null);
});
