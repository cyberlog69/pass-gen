// Node.js test runner for CI and local CLI testing.
// The DOM mock below is intentionally small but keeps one element per ID so
// the generator's PIN/passphrase/bulk paths can be exercised end-to-end.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { webcrypto } = require('crypto');

global.window = global;
global.crypto = webcrypto;
if (!global.TextEncoder) global.TextEncoder = require('util').TextEncoder;

// ── Minimal DOM ────────────────────────────────────────────────
const elements = new Map();

function makeElement(id = '') {
  const listeners = new Map();
  const classes = new Set();
  const el = {
    id,
    tagName: 'DIV',
    style: {},
    value: '',
    textContent: '',
    hidden: false,
    className: '',
    children: [],
    parentNode: null,
    firstChild: null,
    attrs: Object.create(null),
    classList: {
      contains: (name) => classes.has(name),
      add: (name) => { classes.add(name); },
      remove: (name) => { classes.delete(name); },
      toggle: (name, force) => {
        const active = force === undefined ? !classes.has(name) : !!force;
        if (active) classes.add(name); else classes.delete(name);
        return active;
      }
    },
    setAttribute(name, value) { this.attrs[name] = String(value); },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
    removeAttribute(name) { delete this.attrs[name]; },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    },
    dispatchEvent(event) {
      const list = listeners.get(event.type) || [];
      list.forEach((fn) => fn.call(this, event));
      return true;
    },
    click() {
      this.dispatchEvent({ type: 'click', target: this, preventDefault() {} });
    },
    appendChild(child) {
      this.children.push(child);
      child.parentNode = this;
      this.firstChild = this.children[0] || null;
      return child;
    },
    append(...children) {
      children.forEach((child) => this.appendChild(child));
    },
    removeChild(child) {
      const index = this.children.indexOf(child);
      if (index >= 0) this.children.splice(index, 1);
      child.parentNode = null;
      this.firstChild = this.children[0] || null;
      return child;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    focus() {},
    select() {},
    set innerHTML(_value) {
      this.children = [];
      this.firstChild = null;
    },
    get innerHTML() { return ''; }
  };
  return el;
}

function getElement(id) {
  if (!elements.has(id)) elements.set(id, makeElement(id));
  return elements.get(id);
}

const body = makeElement('body');
const track = makeElement('strength-track');
const documentElement = makeElement('html');

global.document = {
  body,
  documentElement,
  activeElement: body,
  getElementById: getElement,
  querySelector: (selector) => (selector === '.strength-track' ? track : null),
  querySelectorAll: () => [],
  createElement: (tag) => makeElement(tag),
  createElementNS: (_ns, tag) => makeElement(tag),
  addEventListener: () => {},
  removeEventListener: () => {}
};

// Initial values that mirror the real markup.
['tog-upper', 'tog-lower', 'tog-nums', 'tog-sym', 'tog-capitalize', 'tabPassword']
  .forEach((id) => getElement(id).classList.add('active'));
getElement('passwordOptions').hidden = false;
getElement('passphraseOptions').hidden = true;
getElement('pinOptions').hidden = true;
getElement('lengthBox').value = '16';
getElement('lengthSlider').value = '16';
getElement('customSymbolsInput').value = '!@#$%^&*()-_=+[]{}|;:,.<>?';
getElement('selectSeparator').value = 'hyphen';
getElement('bulkCount').value = '10';

const store = new Map();
global.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: (key) => { store.delete(key); },
  clear: () => { store.clear(); }
};

global.navigator = {
  clipboard: {
    writeText: async () => {},
    readText: async () => ''
  },
  userActivation: { isActive: false }
};

global.confirm = () => true;
global.prompt = () => null;
global.alert = () => {};

// ── Load the application ───────────────────────────────────────
require('../js/words.js');
require('../js/qrcode.js');
require('../js/vault.js');
require('../js/leaks.js');
global.__PASSGEN_TEST__ = true;
require('../js/app.js');

const PassGen = global.PassGen;
const QRCode = global.QRCode;
const VaultCrypto = global.VaultCrypto;
const LeakedPasswordChecker = global.LeakedPasswordChecker;

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') await result;
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

function hex(bytes) {
  return Buffer.from(bytes).toString('hex');
}

async function makeLegacyBundle(items, passcode) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passcode),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(items))
  );
  return { version: 1, salt: hex(salt), iv: hex(iv), ciphertext: hex(ciphertext) };
}

const QR_FIXTURE = [
  '111111100010001111111',
  '100000100001001000001',
  '101110101011001011101',
  '101110100101001011101',
  '101110100101001011101',
  '100000100111001000001',
  '111111101010101111111',
  '000000001011100000000',
  '111011111010111000100',
  '111001001000110010011',
  '110010110110110111111',
  '000110000100000010010',
  '111100100010110011011',
  '000000001000100011000',
  '111111101110110111011',
  '100000101101000000010',
  '101110101001100011001',
  '101110100001101110000',
  '101110101111110110101',
  '100000101101100100010',
  '111111101110110011111'
].join('');

async function main() {
  console.log('Running PassGen Automated CI Test Suite...\n');

  // The app generates an initial password during initialization.
  await new Promise((resolve) => setTimeout(resolve, 50));

  await runTest('EFF wordlist loaded with 7,776 unique words', () => {
    assert(Array.isArray(global.EFF_WORDS), 'EFF_WORDS should be an array');
    assert.strictEqual(global.EFF_WORDS.length, 7776, `Expected 7,776 words, got ${global.EFF_WORDS.length}`);
    assert.strictEqual(new Set(global.EFF_WORDS).size, 7776, 'EFF_WORDS must not contain duplicates');
    assert(Object.isFrozen(global.EFF_WORDS), 'EFF_WORDS should be frozen');
  });

  await runTest('secureRandom produces numbers within bounds [0, max)', () => {
    for (let max = 1; max <= 50; max++) {
      for (let i = 0; i < 20; i++) {
        const val = PassGen.secureRandom(max);
        assert(val >= 0 && val < max, `val ${val} out of bounds for max ${max}`);
      }
    }
  });

  await runTest('PIN generator produces exact length and digits only', () => {
    for (const len of [4, 6, 8, 12, 16]) {
      const pin = PassGen.generatePIN(len);
      assert.strictEqual(pin.length, len, `PIN length should be ${len}`);
      assert(/^\d+$/.test(pin), `PIN "${pin}" should contain digits only`);
    }
  });

  await runTest('Standard password includes required character sets', () => {
    const activeSets = [PassGen.CHARS.upper, PassGen.CHARS.lower, PassGen.CHARS.nums, PassGen.CHARS.symbols];
    const pwd = PassGen.generateStandardPassword(20, activeSets);
    assert.strictEqual(pwd.length, 20);
    assert(/[A-Z]/.test(pwd), 'Should contain uppercase');
    assert(/[a-z]/.test(pwd), 'Should contain lowercase');
    assert(/[0-9]/.test(pwd), 'Should contain digits');
  });

  await runTest('Passphrase generation respects word count and separators', () => {
    const phrase = PassGen.generatePassphrase(5, '.', true, false);
    const words = phrase.split('.');
    assert.strictEqual(words.length, 5, 'Should have 5 words');
    for (const word of words) {
      assert(/^[A-Z][a-z]+$/.test(word), `Word "${word}" should be capitalized`);
    }
  });

  await runTest('Custom symbols parameter overrides default symbols', () => {
    const toggleStubs = [
      { classList: { contains: (c) => c === 'active' } },
      { classList: { contains: () => false } },
      { classList: { contains: () => false } },
      { classList: { contains: (c) => c === 'active' } }
    ];
    const charsets = PassGen.getActiveCharsets(toggleStubs, false, '#@$');
    assert.strictEqual(charsets.length, 2);
    assert.strictEqual(charsets[1], '#@$', 'Symbols set should match custom symbols');
  });

  await runTest('Relative time formatter produces human readable strings', () => {
    const now = Date.now();
    assert.strictEqual(PassGen.getRelativeTime(now), 'Just now');
    assert.strictEqual(PassGen.getRelativeTime(now - 45000), '45s ago');
    assert.strictEqual(PassGen.getRelativeTime(now - 120000), '2m ago');
    assert.strictEqual(PassGen.getRelativeTime(now - 7200000), '2h ago');
  });

  await runTest('Crack-time formatter never returns scientific notation', () => {
    assert.strictEqual(PassGen.estimateCrackTime(0), 'Instant');
    assert(/minute/.test(PassGen.estimateCrackTime(43)));
    assert.strictEqual(PassGen.estimateCrackTime(826), 'Effectively uncrackable');
  });

  await runTest('Strength guidance uses real passphrase entropy', () => {
    const gShort = PassGen.getStrengthGuidance('password', 25, { len: 6, hasSymbols: false });
    assert.strictEqual(gShort.status, 'alert');

    const gPin = PassGen.getStrengthGuidance('pin', 20, { len: 6 });
    assert.strictEqual(gPin.status, 'warn');

    const gFourWords = PassGen.getStrengthGuidance('passphrase', 52, { wordCount: 4 });
    assert.strictEqual(gFourWords.status, 'warn');

    const gSixWords = PassGen.getStrengthGuidance('passphrase', 78, { wordCount: 6 });
    assert.strictEqual(gSixWords.status, 'good');
  });

  await runTest('QR Code generator matches a known-good byte-mode matrix', () => {
    const matrix = QRCode.generateQRCodeMatrix('TestPassword123!');
    const actual = matrix.matrix.map((row) => Array.from(row).join('')).join('');
    assert.strictEqual(actual, QR_FIXTURE);
  });

  await runTest('QR Code generator supports versions 1 through 10 and rejects oversize data', () => {
    const versionOf = (length) => (QRCode.generateQRCodeMatrix('x'.repeat(length)).size - 17) / 4;
    assert.strictEqual(versionOf(16), 1);
    assert.strictEqual(versionOf(128), 6);
    assert.strictEqual(versionOf(154), 7);
    assert.strictEqual(versionOf(230), 9);
    assert.strictEqual(versionOf(271), 10);
    assert.throws(() => QRCode.generateQRCodeMatrix('x'.repeat(272)), /too long/);
  });

  await runTest('VaultCrypto uses the hardened KDF iteration count', async () => {
    assert(VaultCrypto.KDF_ITERATIONS >= 600000, 'KDF iterations should be at least 600,000');
    const bundle = await VaultCrypto.encryptVault([], 'test-passcode-123');
    assert.strictEqual(bundle.iterations, VaultCrypto.KDF_ITERATIONS);
  });

  await runTest('VaultCrypto produces deterministic SHA-256 hashes for deduplication', async () => {
    const pepper = VaultCrypto.getOrCreateDevicePepper();
    assert(pepper && pepper.length === 64, 'Pepper should be 64 hex characters (256-bit)');
    const h1 = await VaultCrypto.hashPassword(pepper, 'secret_pass_1');
    const h2 = await VaultCrypto.hashPassword(pepper, 'secret_pass_1');
    const h3 = await VaultCrypto.hashPassword(pepper, 'secret_pass_2');
    assert.strictEqual(h1, h2, 'Identical passwords should hash identically');
    assert.notStrictEqual(h1, h3, 'Different passwords should have different hashes');
  });

  await runTest('VaultCrypto generates CSPRNG in-memory pepper when localStorage fails', () => {
    const originalGetItem = global.localStorage.getItem;
    global.localStorage.getItem = () => { throw new Error('SecurityError: Access Denied'); };
    try {
      const p1 = VaultCrypto.getOrCreateDevicePepper();
      const p2 = VaultCrypto.getOrCreateDevicePepper();
      assert(p1 && p1.length === 64, 'Fallback pepper should be 64 hex characters');
      assert.strictEqual(p1, p2, 'In-memory fallback pepper should persist across calls');
      assert.notStrictEqual(p1, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'Should never use a static pepper');
    } finally {
      global.localStorage.getItem = originalGetItem;
    }
  });

  await runTest('VaultCrypto encrypts and decrypts items via AES-256-GCM', async () => {
    const items = [{ id: '1', title: 'Work WiFi', password: 'wificode99', createdAt: 1000 }];
    const passcode = 'MySecureMasterPasscode123!';
    const bundle = await VaultCrypto.encryptVault(items, passcode);
    assert(bundle.salt && bundle.iv && bundle.ciphertext, 'Bundle should contain salt, iv, and ciphertext');

    const decrypted = await VaultCrypto.decryptVault(bundle, passcode);
    assert.strictEqual(decrypted.length, 1);
    assert.strictEqual(decrypted[0].password, 'wificode99');
  });

  await runTest('VaultCrypto decrypts legacy 100k-iteration vaults', async () => {
    const items = [{ id: 'legacy', title: 'Old Vault', password: 'legacy-secret', createdAt: 1 }];
    const passcode = 'LegacyPasscode123!';
    const bundle = await makeLegacyBundle(items, passcode);
    const decrypted = await VaultCrypto.decryptVault(bundle, passcode);
    assert.strictEqual(decrypted[0].password, 'legacy-secret');
  });

  await runTest('VaultCrypto rejects incorrect master passcode', async () => {
    const items = [{ id: '1', title: 'Bank', password: '1234', createdAt: 1000 }];
    const bundle = await VaultCrypto.encryptVault(items, 'correct_passcode');
    let threw = false;
    try {
      await VaultCrypto.decryptVault(bundle, 'wrong_passcode');
    } catch (_) {
      threw = true;
    }
    assert.strictEqual(threw, true, 'Decrypting with wrong passcode must throw');
  });

  await runTest('VaultCrypto exports and imports vault backup JSON', async () => {
    const items = [
      { id: 'item-1', title: 'Email', password: 'email_password_123', createdAt: 12345 },
      { id: 'item-2', title: 'Server Root', password: 'root_pass_999!', createdAt: 67890 }
    ];
    const passcode = 'ExportMasterPasscode#456';
    const backupJson = await VaultCrypto.exportVaultBackup(items, passcode);
    assert(backupJson.includes('passgen-vault-backup'), 'Backup must contain format tag');
    assert(backupJson.includes('"iterations": 600000'), 'Backup must record KDF iterations');

    const restored = await VaultCrypto.importVaultBackup(backupJson, passcode);
    assert.strictEqual(restored.length, 2);
    assert.strictEqual(restored[0].title, 'Email');
    assert.strictEqual(restored[1].password, 'root_pass_999!');

    let threw = false;
    try {
      await VaultCrypto.importVaultBackup(backupJson, 'incorrect_pass');
    } catch (_) {
      threw = true;
    }
    assert.strictEqual(threw, true, 'Importing backup with wrong passcode must fail');
  });

  await runTest('VaultCrypto imports Base64 encrypted bundle (Cross-platform bundle format)', async () => {
    const items = [{ id: 'backup-item-1', title: 'Backup Card', password: 'card_pin_7788', createdAt: 55555 }];
    const passcode = 'CrossPlatformPass#1';
    const bundle = await VaultCrypto.encryptVault(items, passcode);
    const androidFormatBackup = JSON.stringify({
      format: 'passgen-vault-backup',
      version: 1,
      salt: Buffer.from(bundle.salt, 'hex').toString('base64'),
      iv: Buffer.from(bundle.iv, 'hex').toString('base64'),
      ciphertext: Buffer.from(bundle.ciphertext, 'hex').toString('base64')
    });

    const decrypted = await VaultCrypto.importVaultBackup(androidFormatBackup, passcode);
    assert.strictEqual(decrypted.length, 1);
    assert.strictEqual(decrypted[0].password, 'card_pin_7788');
  });

  await runTest('LeakedPasswordChecker flags real common passwords', () => {
    for (const password of [
      'password', '12345678', 'admin123', 'aaaaaa', 'qwerty1234',
      'password123', 'qwerty123', 'admin1234', 'letmein1', 'monkey123'
    ]) {
      assert(LeakedPasswordChecker.checkLeakedPassword(password).isLeaked, `${password} should be flagged`);
    }

    assert(!LeakedPasswordChecker.checkLeakedPassword('W!8pZ#92qL@vM').isLeaked);
    assert(!LeakedPasswordChecker.checkLeakedPassword('correct-horse-battery-staple').isLeaked);
  });

  await runTest('Breach database does not contain the whole 4-digit PIN space', () => {
    assert(LeakedPasswordChecker.COMMON_LEAK_COUNT >= 10000);
    assert.strictEqual(LeakedPasswordChecker.isExcluded('9217'), false, '9217 should not be a hard-rejected PIN');
    assert.strictEqual(LeakedPasswordChecker.isExcluded('1234'), true, 'Sequential PINs remain trivial patterns');
  });

  await runTest('PassGen.generate exclusion loop guarantees no leaked passwords', async () => {
    PassGen.setMode('password', true);
    getElement('lengthBox').value = '16';
    for (let i = 0; i < 20; i++) {
      await PassGen.generate();
      const output = getElement('passwordText').textContent;
      assert(output && output.length === 16, 'Generated password should not be empty');
      assert.strictEqual(LeakedPasswordChecker.isExcluded(output), false, `Generated output was in leak database: ${output}`);
    }
  });

  await runTest('Generated password hashes are never persisted to localStorage', async () => {
    await PassGen.generate();
    assert.strictEqual(localStorage.getItem('passgen_hashes'), null);
  });

  await runTest('4-digit PIN generation returns non-leaked PINs after DB hardening', async () => {
    PassGen.setMode('pin', true);
    getElement('lengthBox').value = '4';
    for (let i = 0; i < 20; i++) {
      await PassGen.generate();
      const pin = getElement('passwordText').textContent;
      assert(/^\d{4}$/.test(pin), `Expected a 4-digit PIN, got "${pin}"`);
      assert.strictEqual(LeakedPasswordChecker.isExcluded(pin), false, `Generated PIN was rejected as leaked: ${pin}`);
    }
  });

  await runTest('Bulk PIN generation applies the same leak rejection', () => {
    PassGen.setMode('pin', true);
    getElement('lengthBox').value = '4';
    getElement('bulkCount').value = '10';
    PassGen.renderBulkPasswords();
    const pins = getElement('bulkTextarea').value.split('\n').filter(Boolean);
    assert.strictEqual(pins.length, 10);
    for (const pin of pins) {
      assert(/^\d{4}$/.test(pin), `Expected a 4-digit PIN, got "${pin}"`);
      assert.strictEqual(LeakedPasswordChecker.isExcluded(pin), false, `Bulk PIN was rejected as leaked: ${pin}`);
    }
  });

  await runTest('Strict CSP keeps same-origin service-worker fetches working', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert(html.includes("connect-src 'self'"), 'index.html must allow same-origin connections for precaching');
    assert(!html.includes("connect-src 'none'"), 'connect-src none breaks service worker install');
    assert(!/style="/.test(html), 'Inline style attributes are blocked by style-src self');

    const firebase = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'firebase.json'), 'utf8'));
    const cspHeader = firebase.hosting.headers
      .flatMap((rule) => rule.headers)
      .find((header) => header.key === 'Content-Security-Policy');
    assert(cspHeader && cspHeader.value.includes("connect-src 'self'"), 'HTTP CSP must allow same-origin connections');
  });

  await runTest('In-app updater methods are exported and functional', () => {
    assert.strictEqual(typeof PassGen.showUpdateBanner, 'function');
    assert.strictEqual(typeof PassGen.hideUpdateBanner, 'function');
    assert.strictEqual(typeof PassGen.applyUpdate, 'function');

    PassGen.showUpdateBanner();
    PassGen.hideUpdateBanner();

    let messageSent = false;
    const mockWorker = {
      postMessage: (msg) => {
        if (msg && msg.action === 'skipWaiting') messageSent = true;
      }
    };
    PassGen.showUpdateBanner(mockWorker);
    PassGen.applyUpdate();
    assert.strictEqual(messageSent, true, 'applyUpdate should send skipWaiting to waiting worker');
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed`);

  if (failed > 0) {
    process.exit(1);
  } else {
    console.log('All tests passed successfully!');
    process.exit(0);
  }
}

main();
