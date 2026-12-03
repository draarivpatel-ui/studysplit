#!/usr/bin/env node
/*
 * StudySplit headless browser audit.
 *
 * Drives real Chrome or Chromium over the DevTools protocol using only Node
 * built-ins. The audit serves this repository on an ephemeral localhost port,
 * uses a throwaway browser profile, and exercises the shipped UI with real
 * pointer input at desktop and 390x844 mobile viewports.
 *
 * Usage: node scripts/browser-audit.mjs [--out <dir>]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStaticServer } from './serve.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');

const outIdx = process.argv.indexOf('--out');
const OUT_TEMP = outIdx < 0;
const OUT_DIR = OUT_TEMP
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'studysplit-audit-out-'))
  : path.resolve(process.argv[outIdx + 1]);
fs.mkdirSync(OUT_DIR, { recursive: true });
process.on('exit', () => {
  if (OUT_TEMP) fs.rmSync(OUT_DIR, { recursive: true, force: true });
});

const VIEWPORTS = [
  { name: 'desktop-1440x900', width: 1440, height: 900, mobile: false, dsf: 1 },
  { name: 'mobile-390x844', width: 390, height: 844, mobile: true, dsf: 2 }
];

const results = [];
const failures = [];

function check(name, condition, detail = '') {
  results.push({ name, ok: !!condition, detail });
  if (!condition) failures.push(name + (detail ? ` (${detail})` : ''));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function executableCandidates() {
  return [
    process.env.CHROME_PATH,
    process.env.CHROMIUM_PATH,
    process.env.CHROME_BIN,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  ].filter(Boolean);
}

export function findBrowserExecutable(candidates = executableCandidates()) {
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
    }
  }
  throw new Error('Chrome or Chromium executable was not found');
}

class CdpConnection {
  constructor(webSocketUrl) {
    this.ws = new WebSocket(webSocketUrl);
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.eventLog = [];
    this.open = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', () => reject(new Error('CDP websocket connection failed')), { once: true });
    });
    this.ws.addEventListener('message', (event) => this.handleMessage(event));
    this.ws.addEventListener('close', () => {
      for (const pending of this.pending.values()) {
        pending.reject(new Error('CDP websocket closed'));
      }
      this.pending.clear();
    });
  }

  handleMessage(event) {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending.resolve(message.result ?? {});
      return;
    }
    if (!message.method) return;
    this.eventLog.push(message);
    if (this.eventLog.length > 500) this.eventLog.shift();
    for (const listener of [...(this.listeners.get(message.method) ?? [])]) {
      listener(message.params ?? {}, message);
    }
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(listener);
  }

  off(method, listener) {
    const list = this.listeners.get(method) ?? [];
    this.listeners.set(method, list.filter((item) => item !== listener));
  }

  waitForEvent(method, timeoutMs = 10000) {
    const startIndex = this.eventLog.length;
    const existing = this.eventLog.slice(startIndex).find((message) => message.method === method);
    if (existing) return Promise.resolve(existing.params ?? {});
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.off(method, listener);
        reject(new Error(`timeout waiting for ${method}`));
      }, timeoutMs);
      const listener = (params) => {
        clearTimeout(timer);
        this.off(method, listener);
        resolve(params);
      };
      this.on(method, listener);
    });
  }

  close() {
    try { this.ws.close(); } catch {
    }
  }
}

async function evaluate(cdp, expression, awaitPromise = false) {
  const response = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise
  });
  if (response.exceptionDetails) {
    const details = response.exceptionDetails;
    const description = details.exception?.description || details.exception?.value || details.text;
    throw new Error(`evaluation failed: ${description}`);
  }
  return response.result?.value;
}

async function waitForExpression(cdp, expression, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await evaluate(cdp, expression);
    if (lastValue) return lastValue;
    await delay(80);
  }
  throw new Error(`timeout waiting for ${label}; last value ${JSON.stringify(lastValue)}`);
}

async function realClick(cdp, selector) {
  const point = await evaluate(cdp, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(x, y);
    return {
      x,
      y,
      hit: hit ? (hit === el || el.contains(hit) || hit.contains(el)) : false,
      hitTag: hit ? hit.tagName : 'none',
      width: rect.width,
      height: rect.height
    };
  })()`);
  if (!point) throw new Error(`no element for ${selector}`);
  if (!point.hit) throw new Error(`hit test failed for ${selector}; hit ${point.hitTag}`);
  const base = { x: point.x, y: point.y, button: 'left', clickCount: 1 };
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...base });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base });
}

async function startServer() {
  const server = createStaticServer(REPO);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    server,
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function probeStatus(port, requestPath) {
  return new Promise((resolve) => {
    const request = http.get({ host: '127.0.0.1', port, path: requestPath }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', () => resolve(0));
    request.setTimeout(3000, () => {
      request.destroy();
      resolve(0);
    });
  });
}

export async function launchBrowser(options = {}) {
  const executable = options.executable ?? findBrowserExecutable();
  const profile = options.profile ?? fs.mkdtempSync(path.join(os.tmpdir(), 'studysplit-chrome-'));
  const startupTimeoutMs = options.startupTimeoutMs ?? 20000;
  const spawnBrowser = options.spawn ?? spawn;
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-default-apps',
    '--disable-dev-shm-usage',
    '--mute-audio',
    '--hide-scrollbars',
    'about:blank'
  ];
  let child = null;
  try {
    child = spawnBrowser(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.resume();
    const browserWebSocketUrl = await new Promise((resolve, reject) => {
      let stderr = '';
      const finish = (callback, value) => {
        clearTimeout(timer);
        child.stderr.off('data', onData);
        child.off('error', onError);
        child.off('exit', onExit);
        callback(value);
      };
      const succeed = (url) => finish(resolve, url);
      const fail = (error) => finish(reject, error);
      const timer = setTimeout(() => fail(new Error(`no DevTools URL within ${startupTimeoutMs / 1000} seconds`)), startupTimeoutMs);
      const onData = (chunk) => {
        stderr += chunk.toString();
        const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
        if (match) succeed(match[1]);
      };
      const onError = (error) => fail(error);
      const onExit = (code, signal) => fail(new Error(`browser exited before DevTools was ready, code ${code}, signal ${signal}`));
      child.stderr.on('data', onData);
      child.once('error', onError);
      child.once('exit', onExit);
    });
    return { child, profile, browserWebSocketUrl, executable };
  } catch (error) {
    await stopBrowser({ child, profile });
    throw error;
  }
}

async function createPageTarget(browserWebSocketUrl, url) {
  const parsed = new URL(browserWebSocketUrl);
  const endpoint = `http://${parsed.host}/json/new?${encodeURIComponent(url)}`;
  let response = await fetch(endpoint, { method: 'PUT' });
  if (!response.ok) response = await fetch(endpoint);
  if (!response.ok) throw new Error(`could not create browser target: HTTP ${response.status}`);
  return response.json();
}

async function removeBrowserProfile(profile) {
  let lastError = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      fs.rmSync(profile, { recursive: true, force: true });
      return;
    } catch (error) {
      lastError = error;
      if (!['ENOTEMPTY', 'EBUSY', 'EPERM', 'EACCES'].includes(error.code) || attempt === 7) break;
      await delay(100 * (attempt + 1));
    }
  }
  throw lastError;
}

function waitForChildExit(child, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      resolve(false);
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    child.once('exit', onExit);
  });
}

function childIsRunning(child) {
  return child && child.pid !== undefined && child.exitCode === null && child.signalCode === null;
}

export async function stopBrowser(browser) {
  if (!browser) return;
  const child = browser.child;
  if (childIsRunning(child)) {
    const terminated = waitForChildExit(child, 1500);
    child.kill('SIGTERM');
    const exited = await terminated;
    if (!exited && childIsRunning(child)) {
      const killed = waitForChildExit(child, 1500);
      child.kill('SIGKILL');
      await killed;
    }
  }
  await removeBrowserProfile(browser.profile);
}

async function capture(cdp, viewport, name) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const file = path.join(OUT_DIR, `studysplit-${viewport.name}-${name}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  return file;
}

function telemetryFor(cdp) {
  return {
    consoleErrors: cdp.consoleErrors,
    pageErrors: cdp.pageErrors,
    externalRequests: cdp.externalRequests,
    failedRequests: cdp.failedRequests
  };
}

async function auditViewport(browserWs, serverPort, viewport) {
  const tag = `[${viewport.name}]`;
  const target = await createPageTarget(browserWs, 'about:blank');
  const cdp = new CdpConnection(target.webSocketDebuggerUrl);
  await cdp.open;
  cdp.consoleErrors = [];
  cdp.pageErrors = [];
  cdp.externalRequests = [];
  cdp.failedRequests = [];
  const allowed = `http://127.0.0.1:${serverPort}/`;

  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error' || params.type === 'assert') {
      cdp.consoleErrors.push((params.args ?? []).map((arg) => (
        arg.value !== undefined ? String(arg.value) : arg.description || '?'
      )).join(' '));
    }
  });
  cdp.on('Runtime.exceptionThrown', (params) => {
    const details = params.exceptionDetails ?? {};
    cdp.pageErrors.push(details.exception?.description || details.exception?.value || details.text || 'page exception');
  });
  cdp.on('Network.requestWillBeSent', (params) => {
    const url = params.request?.url || '';
    if (/^https?:/.test(url) && !url.startsWith(allowed)) cdp.externalRequests.push(url);
  });
  cdp.on('Network.loadingFailed', (params) => {
    if (!params.canceled) cdp.failedRequests.push(params.errorText || 'loading failed');
  });
  cdp.on('Log.entryAdded', (params) => {
    if (params.entry?.level === 'error') cdp.consoleErrors.push(params.entry.text || 'browser log error');
  });
  cdp.on('Network.responseReceived', (params) => {
    const status = params.response?.status ?? 0;
    const url = params.response?.url || '';
    if (status >= 400 && url.startsWith(allowed)) cdp.failedRequests.push(`HTTP ${status}: ${url}`);
  });

  try {
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.dsf,
      mobile: viewport.mobile
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: viewport.mobile });

    const loaded = cdp.waitForEvent('Page.loadEventFired', 15000);
    await cdp.send('Page.navigate', { url: `${allowed}?demo=1` });
    await loaded;
    await waitForExpression(cdp, 'Boolean(window.__studysplit && window.__studysplit.state.runHybrid)', 10000, 'app initialization');
    await delay(300);

    const boot = await evaluate(cdp, `(() => ({
      title: document.title,
      mode: document.getElementById('mode-pill').textContent,
      emptyShown: !document.getElementById('empty-state').hidden,
      splitEnabled: !document.getElementById('split-button').disabled,
      exportDisabled: document.getElementById('export-json').disabled,
      printDisabled: document.getElementById('print-deck').disabled,
      panels: document.querySelectorAll('.panel').length,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      bodyScrollW: document.body.scrollWidth
    }))()`);
    check(`${tag} app boots in demo mode with three panels`, boot.title === 'StudySplit' && boot.mode === 'demo mode' && boot.panels === 3, JSON.stringify(boot));
    check(`${tag} empty deck and disabled export controls boot correctly`, boot.emptyShown && boot.splitEnabled && boot.exportDisabled && boot.printDisabled, JSON.stringify(boot));
    check(`${tag} no horizontal overflow on load`, boot.scrollW <= boot.innerW && boot.bodyScrollW <= boot.innerW, `${boot.scrollW}/${boot.bodyScrollW} vs ${boot.innerW}`);
    await capture(cdp, viewport, 'boot');

    await realClick(cdp, '#load-sample');
    await delay(250);
    const sample = await evaluate(cdp, `(() => ({
      notes: document.getElementById('notes-input').value,
      note: document.getElementById('input-note').textContent,
      active: document.activeElement && document.activeElement.id
    }))()`);
    check(`${tag} real click loads the sample notes`, sample.notes.includes('Photosynthesis is the process') && sample.notes.length > 500, `length=${sample.notes.length}`);
    check(`${tag} sample load announces itself and keeps focus in the editor`, sample.note.includes('Sample photosynthesis notes loaded') && sample.active === 'notes-input', `${sample.note}; active=${sample.active}`);

    await evaluate(cdp, `(() => {
      const select = document.getElementById('route-force');
      select.value = 'on-device';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await realClick(cdp, '#split-button');
    await waitForExpression(cdp, `document.querySelectorAll('#card-grid .flashcard').length >= 9 && document.getElementById('split-button').disabled === false`, 10000, 'on-device deck render');
    await delay(250);
    const onDevice = await evaluate(cdp, `(() => ({
      cards: document.querySelectorAll('#card-grid .flashcard').length,
      stats: document.getElementById('deck-stats').textContent,
      leg: document.getElementById('last-leg').textContent,
      reason: document.getElementById('last-reason').textContent,
      privacyShown: !document.getElementById('privacy-badge').hidden,
      laneActive: document.getElementById('lane-on-device').classList.contains('active-local'),
      history: document.querySelectorAll('#run-history li').length,
      exportEnabled: !document.getElementById('export-json').disabled,
      printEnabled: !document.getElementById('print-deck').disabled,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth
    }))()`);
    check(`${tag} sample splits into nine cards through the on-device leg`, onDevice.cards === 9 && onDevice.leg === 'on-device' && onDevice.reason.includes('forced the on-device path'), JSON.stringify(onDevice));
    check(`${tag} duplicate collapse and route history render`, onDevice.stats.includes('1 duplicate collapsed') && onDevice.history === 1, onDevice.stats);
    check(`${tag} local privacy state renders for the on-device run`, onDevice.privacyShown && onDevice.laneActive, `privacy=${onDevice.privacyShown} lane=${onDevice.laneActive}`);
    check(`${tag} export and print controls enable after a deck render`, onDevice.exportEnabled && onDevice.printEnabled, `export=${onDevice.exportEnabled} print=${onDevice.printEnabled}`);
    check(`${tag} no horizontal overflow after the sample deck renders`, onDevice.scrollW <= onDevice.innerW, `${onDevice.scrollW} vs ${onDevice.innerW}`);
    await capture(cdp, viewport, 'on-device-deck');

    await evaluate(cdp, `(() => {
      window.__exportProbe = { objectUrls: 0, downloads: [], printCalls: 0 };
      const originalCreateObjectURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => {
        window.__exportProbe.objectUrls += 1;
        return originalCreateObjectURL(blob);
      };
      const originalClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function patchedClick() {
        if (this.download) window.__exportProbe.downloads.push(this.download);
        return originalClick.call(this);
      };
      window.print = () => {
        window.__exportProbe.printCalls += 1;
      };
      return true;
    })()`);
    await realClick(cdp, '#export-json');
    await delay(350);
    await realClick(cdp, '#print-deck');
    await delay(350);
    const exportState = await evaluate(cdp, `(() => ({
      objectUrls: window.__exportProbe.objectUrls,
      downloads: window.__exportProbe.downloads,
      printCalls: window.__exportProbe.printCalls,
      printCards: document.querySelectorAll('#print-area .print-card').length
    }))()`);
    check(`${tag} export control builds a JSON deck download`, exportState.objectUrls >= 1 && exportState.downloads.includes('studysplit-deck.json'), JSON.stringify(exportState));
    check(`${tag} print control populates the print sheet and invokes print`, exportState.printCalls === 1 && exportState.printCards === 9, JSON.stringify(exportState));

    await realClick(cdp, '#clear-button');
    await delay(250);
    const cleared = await evaluate(cdp, `(() => ({
      notes: document.getElementById('notes-input').value,
      cards: document.querySelectorAll('#card-grid .flashcard').length,
      emptyShown: !document.getElementById('empty-state').hidden,
      exportDisabled: document.getElementById('export-json').disabled,
      printDisabled: document.getElementById('print-deck').disabled,
      stats: document.getElementById('deck-stats').textContent
    }))()`);
    check(`${tag} clear control empties the editor and deck`, cleared.notes === '' && cleared.cards === 0 && cleared.emptyShown && cleared.exportDisabled && cleared.printDisabled && cleared.stats === 'No cards yet', JSON.stringify(cleared));

    await realClick(cdp, '#load-sample');
    await evaluate(cdp, `(() => {
      const select = document.getElementById('route-force');
      select.value = 'cloud';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await realClick(cdp, '#split-button');
    await waitForExpression(cdp, `document.querySelectorAll('#card-grid .flashcard').length >= 9 && document.getElementById('last-leg').textContent === 'cloud'`, 10000, 'cloud deck render');
    await delay(250);
    const cloud = await evaluate(cdp, `(() => ({
      cards: document.querySelectorAll('#card-grid .flashcard').length,
      leg: document.getElementById('last-leg').textContent,
      reason: document.getElementById('last-reason').textContent,
      privacyHidden: document.getElementById('privacy-badge').hidden,
      laneActive: document.getElementById('lane-cloud').classList.contains('active-cloud'),
      history: document.querySelectorAll('#run-history li').length
    }))()`);
    check(`${tag} cloud fallback route renders a second deck`, cloud.cards === 9 && cloud.leg === 'cloud' && cloud.reason.includes('forced the cloud fallback path') && cloud.history === 2, JSON.stringify(cloud));
    check(`${tag} cloud route activates the cloud lane without the local privacy badge`, cloud.privacyHidden && cloud.laneActive, `hidden=${cloud.privacyHidden} lane=${cloud.laneActive}`);
    await capture(cdp, viewport, 'cloud-deck');

    const longToken = 'longtoken' + 'x'.repeat(220);
    await evaluate(cdp, `(() => {
      window.__xssFired = false;
      const longToken = ${JSON.stringify(longToken)};
      const notes = longToken + ' is a long unbroken token that must remain readable.\\n' +
        '<img src=x onerror="window.__xssFired=true"> is literal text that must not execute. ' +
        '<script>window.__xssFired=true<' + '/script> must stay text.';
      const textarea = document.getElementById('notes-input');
      textarea.value = notes;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      const select = document.getElementById('route-force');
      select.value = 'on-device';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    await realClick(cdp, '#split-button');
    await waitForExpression(cdp, `document.querySelectorAll('#card-grid .flashcard').length >= 2 && document.getElementById('split-button').disabled === false`, 10000, 'long-token deck render');
    await delay(350);
    const edge = await evaluate(cdp, `(() => ({
      fired: window.__xssFired,
      scripts: document.querySelectorAll('#card-grid script').length,
      imgs: document.querySelectorAll('#card-grid img').length,
      text: document.getElementById('card-grid').textContent,
      scrollW: document.documentElement.scrollWidth,
      bodyScrollW: document.body.scrollWidth,
      innerW: window.innerWidth,
      gridClientW: document.getElementById('card-grid').clientWidth,
      gridScrollW: document.getElementById('card-grid').scrollWidth,
      overflowingCards: Array.from(document.querySelectorAll('.flashcard')).filter((card) => card.scrollWidth > card.clientWidth + 1).length,
      overflowingText: Array.from(document.querySelectorAll('.flashcard h3, .flashcard p')).filter((el) => el.scrollWidth > el.clientWidth + 1).length
    }))()`);
    check(`${tag} pasted markup never executes or becomes elements`, edge.fired === false && edge.scripts === 0 && edge.imgs === 0, `fired=${edge.fired} scripts=${edge.scripts} imgs=${edge.imgs}`);
    check(`${tag} pasted markup remains visible as literal text`, edge.text.includes('onerror') || edge.text.includes('<img'), edge.text.slice(0, 100));
    check(`${tag} long unbroken card text cannot overflow horizontally`, edge.scrollW <= edge.innerW && edge.bodyScrollW <= edge.innerW && edge.gridScrollW <= edge.gridClientW + 1 && edge.overflowingCards === 0 && edge.overflowingText === 0, JSON.stringify({
      scrollW: edge.scrollW,
      bodyScrollW: edge.bodyScrollW,
      innerW: edge.innerW,
      gridClientW: edge.gridClientW,
      gridScrollW: edge.gridScrollW,
      overflowingCards: edge.overflowingCards,
      overflowingText: edge.overflowingText
    }));
    await capture(cdp, viewport, 'edge-deck');

    const telemetry = telemetryFor(cdp);
    check(`${tag} zero console errors`, telemetry.consoleErrors.length === 0, telemetry.consoleErrors.slice(0, 3).join(' | '));
    check(`${tag} zero page exceptions`, telemetry.pageErrors.length === 0, telemetry.pageErrors.slice(0, 3).join(' | '));
    check(`${tag} zero external network requests`, telemetry.externalRequests.length === 0, telemetry.externalRequests.slice(0, 3).join(' | '));
    check(`${tag} zero failed local requests`, telemetry.failedRequests.length === 0, telemetry.failedRequests.slice(0, 3).join(' | '));
  } finally {
    cdp.close();
  }
}

async function main() {
  let serverInfo = null;
  let browser = null;
  const cleanupErrors = [];
  try {
    serverInfo = await startServer();
    check('static server refuses encoded path traversal', await probeStatus(serverInfo.port, '/%2e%2e/%2e%2e/etc/passwd') === 404);
    check('static server refuses malformed percent encoding', await probeStatus(serverInfo.port, '/%ZZ') === 404);
    browser = await launchBrowser();
    for (const viewport of VIEWPORTS) {
      await auditViewport(browser.browserWebSocketUrl, serverInfo.port, viewport);
    }
  } catch (error) {
    check('browser audit completed without a harness crash', false, error instanceof Error ? error.message : String(error));
  } finally {
    try {
      await stopBrowser(browser);
    } catch (error) {
      cleanupErrors.push(`browser cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (serverInfo) {
      try {
        await serverInfo.close();
      } catch (error) {
        cleanupErrors.push(`server cleanup failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  for (const detail of cleanupErrors) {
    check('browser audit cleanup completed', false, detail);
  }
  const pass = results.filter((result) => result.ok).length;
  console.log('\n=== StudySplit browser audit ===');
  for (const result of results) {
    console.log(`${result.ok ? 'ok   ' : 'FAIL '}${result.name}${result.detail ? `  (${result.detail})` : ''}`);
  }
  console.log(`\n${pass} of ${results.length} checks passed.`);
  if (failures.length) {
    console.log('failures:');
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exitCode = 1;
  }
  if (OUT_TEMP) fs.rmSync(OUT_DIR, { recursive: true, force: true });
}

const invokedAs = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (import.meta.url === invokedAs) {
  main().catch((error) => {
    console.error('audit crashed:', error);
    process.exitCode = 2;
  });
}
