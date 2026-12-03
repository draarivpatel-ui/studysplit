import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { launchBrowser } from '../scripts/browser-audit.mjs';

class FakeBrowserProcess extends EventEmitter {
  constructor() {
    super();
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.pid = 424242;
    this.exitCode = null;
    this.signalCode = null;
    this.kills = [];
  }

  kill(signal) {
    this.kills.push(signal);
    this.signalCode = signal;
    queueMicrotask(() => this.emit('exit', null, signal));
    return true;
  }
}

function tempProfile(t) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'studysplit-launch-test-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  return profile;
}

test('browser startup timeout terminates the child and removes the profile', async (t) => {
  const profile = tempProfile(t);
  const child = new FakeBrowserProcess();
  const spawn = (executable, args) => {
    assert.equal(executable, '/fake/chrome');
    assert.ok(args.includes(`--user-data-dir=${profile}`));
    return child;
  };

  await assert.rejects(
    launchBrowser({ executable: '/fake/chrome', profile, startupTimeoutMs: 20, spawn }),
    /no DevTools URL/
  );
  assert.deepEqual(child.kills, ['SIGTERM']);
  assert.equal(fs.existsSync(profile), false);
});

test('browser spawn failure removes the profile before rethrowing', async (t) => {
  const profile = tempProfile(t);
  const spawnError = new Error('spawn failed');
  const spawn = () => {
    throw spawnError;
  };

  await assert.rejects(
    launchBrowser({ executable: '/fake/chrome', profile, startupTimeoutMs: 20, spawn }),
    (error) => error === spawnError
  );
  assert.equal(fs.existsSync(profile), false);
});
