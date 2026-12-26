import test from 'node:test';
import assert from 'node:assert/strict';
import { check, create, tooLong, GRACE } from '../js/lock.js';

const cred = (id, flags) => ({ rawId: new Uint8Array(id).buffer, response: { authenticatorData: Uint8Array.from({ length: 37 }, (_, i) => (i === 32 ? flags : 0)).buffer } });
let answer;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { credentials: { get: async () => answer(), create: async () => answer() } } });

test('only the right passkey with a checked person opens the lock', async () => {
  answer = () => cred([1, 2, 3], 5); await check('AQID');
  answer = () => cred([1, 2, 3], 1); await assert.rejects(check('AQID'), /did not work/); // a tap, but nobody checked
  answer = () => cred([9, 9, 9], 5); await assert.rejects(check('AQID'), /did not work/);
  answer = () => null; await assert.rejects(check('AQID'), /did not work/);
  answer = () => { throw new DOMException('no', 'NotAllowedError'); }; await assert.rejects(check('AQID'), /Try again/);
});
test('the same user number is used again', async () => {
  answer = () => cred([1, 2, 3], 5);
  const a = await create(''); assert.equal(a.key, 'AQID'); assert.equal(atob(a.user).length, 16);
  assert.equal((await create(a.user)).user, a.user);
});
test('a short time away needs no Face ID, a long one or a changed clock does', () => {
  assert.equal(tooLong(1000, 1000 + GRACE - 1), false);
  assert.equal(tooLong(1000, 1000 + GRACE), true);
  assert.equal(tooLong(5000, 1000), true);
});
