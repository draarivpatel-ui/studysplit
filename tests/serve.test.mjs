import test from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { resolveRequestPath } from '../scripts/serve.mjs';

const root = resolve('/tmp', 'studysplit-root');

test('static server resolves ordinary files inside the repository root', () => {
  assert.equal(resolveRequestPath(root, '/styles.css'), join(root, 'styles.css'));
  assert.equal(resolveRequestPath(root, '/'), join(root, 'index.html'));
  assert.equal(resolveRequestPath(root, '/assets/fonts/font.woff2'), join(root, 'assets', 'fonts', 'font.woff2'));
  assert.equal(resolveRequestPath(root, '/ok%20file.txt'), join(root, 'ok file.txt'));
});

test('static server rejects traversal even when the sibling has a matching prefix', () => {
  assert.equal(resolveRequestPath(root, '/../secret.txt'), null);
  assert.equal(resolveRequestPath(root, '/../studysplit-root-evil/secret.txt'), null);
  assert.equal(resolveRequestPath(root, '/assets/../../secret.txt'), null);
  assert.equal(resolveRequestPath(root, '/%2e%2e/secret.txt'), null);
  assert.equal(resolveRequestPath(root, '/%2e%2e%2fsecret.txt'), null);
});

test('static server fails closed on malformed escapes, null bytes, and backslashes', () => {
  assert.equal(resolveRequestPath(root, '/%'), null);
  assert.equal(resolveRequestPath(root, '/%ff'), null);
  assert.equal(resolveRequestPath(root, '/file%00.txt'), null);
  assert.equal(resolveRequestPath(root, '/..\\secret.txt'), null);
});
