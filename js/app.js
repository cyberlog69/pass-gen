(function () {
  'use strict';

  // ── Character Sets & Standards ──────────────────────────────
  const DEFAULT_SYMBOLS = '!@#$%^&*()-_=+[]{}|;:,.<>?';
  const CHARS = {
    upper:   'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
    lower:   'abcdefghijklmnopqrstuvwxyz',
    nums:    '0123456789',
    symbols: DEFAULT_SYMBOLS
  };

  const AMBIGUOUS_CHARS = new Set(['l','1','I','O','0','o','Q','S','5','Z','2']);
  const ALLOWED_THEMES = Object.freeze(['violet', 'emerald', 'sapphire', 'cyberpunk', 'light']);
  const ALLOWED_SEPARATORS = Object.freeze(['hyphen', 'space', 'period', 'underscore']);
  const SEP_MAP = Object.freeze({
    hyphen: '-',
    space: ' ',
    period: '.',
    underscore: '_'
  });

  // ── CSPRNG Helpers ──────────────────────────────────────────
  function secureRandom(max) {
    if (max <= 0) return 0;
    const limit = Math.floor(0xFFFFFFFF / max) * max;
    let val;
    do {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      val = buf[0];
    } while (val >= limit);
    return val % max;
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = secureRandom(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function triggerHaptic() {
    // Avoid a console warning (and pointless vibration) before the first
    // user interaction. The initial Generate call happens on page load.
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    if ('vibrate' in navigator) {
      try { navigator.vibrate(30); } catch (_) {}
    }
  }

  function debounce(fn, delay) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  // ── Password Logic ──────────────────────────────────────────
  function filterAmbiguous(str) {
    let res = '';
    for (let i = 0; i < str.length; i++) {
      if (!AMBIGUOUS_CHARS.has(str[i])) res += str[i];
    }
    return res;
  }

  function getActiveCharsets(toggleEls, excludeAmbiguous, customSymbols) {
    const keys = ['upper', 'lower', 'nums', 'symbols'];
    return toggleEls.map((el, i) => {
      if (!el.classList.contains('active')) return null;
      let set = (keys[i] === 'symbols')
        ? (typeof customSymbols === 'string' && customSymbols.trim() ? customSymbols : CHARS.symbols)
        : CHARS[keys[i]];

      if (excludeAmbiguous) {
        set = filterAmbiguous(set);
      }
      return set;
    }).filter(Boolean);
  }

  function buildCharset(activeSets) {
    // Deduplicate across sets so custom symbols that overlap letters do not
    // skew the pool size or the entropy estimate.
    return Array.from(new Set(activeSets.join(''))).join('');
  }

  function generateStandardPassword(len, activeSets) {
    if (activeSets.length === 0 || len <= 0) return '';
    // Guarantee at least 1 character per active set
    const guaranteed = activeSets.map(set => set[secureRandom(set.length)]);
    const all = buildCharset(activeSets);
    const rest = Array.from({ length: Math.max(0, len - guaranteed.length) }, () => all[secureRandom(all.length)]);
    return shuffle([...guaranteed, ...rest]).join('');
  }

  // ── Passphrase Logic ────────────────────────────────────────
  function generatePassphrase(wordCount, separator, capitalize, includeNumber) {
    const wordsList = window.EFF_WORDS || ['correct', 'horse', 'battery', 'staple', 'secure', 'random'];
    let words = Array.from({ length: wordCount }, () => {
      const w = wordsList[secureRandom(wordsList.length)];
      return capitalize ? w.charAt(0).toUpperCase() + w.slice(1) : w;
    });

    if (includeNumber) {
      const idx = secureRandom(words.length);
      words[idx] += secureRandom(100);
    }

    return words.join(separator);
  }

  // ── PIN Logic ───────────────────────────────────────────────
  function generatePIN(len) {
    if (len <= 0) return '';
    const digits = CHARS.nums;
    return Array.from({ length: len }, () => digits[secureRandom(digits.length)]).join('');
  }

  // ── Entropy & Crack Time Calculations ──────────────────────
  function calcEntropyBits(mode, options) {
    if (mode === 'password') {
      const { len, activeSets } = options;
      const poolSize = buildCharset(activeSets).length;
      if (poolSize === 0 || len <= 0) return 0;
      return Math.floor(len * Math.log2(poolSize));
    } else if (mode === 'passphrase') {
      const { wordCount, includeNumber } = options;
      const poolSize = (window.EFF_WORDS || []).length || 1000;
      let bits = wordCount * Math.log2(poolSize);
      if (includeNumber) bits += Math.log2(100);
      return Math.floor(bits);
    } else {
      // PIN mode: pool of 10 digits
      const { len } = options;
      if (len <= 0) return 0;
      return Math.floor(len * Math.log2(10));
    }
  }

  function plural(value, unit) {
    return `${value} ${unit}${value === 1 ? '' : 's'}`;
  }

  function estimateCrackTime(bits) {
    if (bits <= 0) return 'Instant';
    if (bits >= 128) return 'Effectively uncrackable';

    const combinations = Math.pow(2, bits);
    const seconds = combinations / 1e11;
    const YEAR = 31536000;

    if (seconds < 1) return 'Instant';
    if (seconds < 60) return plural(Math.round(seconds), 'second');
    if (seconds < 3600) return plural(Math.round(seconds / 60), 'minute');
    if (seconds < 86400) return plural(Math.round(seconds / 3600), 'hour');
    if (seconds < YEAR) return plural(Math.round(seconds / 86400), 'day');

    const years = seconds / YEAR;
    if (years < 1000) return plural(Math.round(years), 'year');
    if (years < 1e6) return `${(years / 1e3).toFixed(1)}k years`;
    if (years < 1e9) return `${(years / 1e6).toFixed(1)}M years`;
    if (years < 1e12) return `${(years / 1e9).toFixed(1)}B years`;
    return 'Effectively uncrackable';
  }

  function getStrengthGuidance(mode, bits, options = {}) {
    if (mode === 'pin') {
      const len = options.len || 6;
      if (len < 6) return { status: 'alert', icon: '⚠️', text: 'Short PIN (10,000 combinations). Enable rate-limiting on devices.' };
      if (len >= 8) return { status: 'good', icon: '🛡️', text: 'High security PIN with over 100 million combinations.' };
      return { status: 'warn', icon: '💡', text: 'Standard 6-digit PIN. Good balance for screen locks & cards.' };
    }

    if (mode === 'passphrase') {
      const wc = options.wordCount || 4;
      if (wc < 4) {
        return { status: 'alert', icon: '⚠️', text: 'Use at least 4 random words for a usable passphrase.' };
      }
      if (bits >= 75) {
        return { status: 'good', icon: '🔒', text: 'Excellent passphrase with high resistance to offline dictionary attacks.' };
      }
      if (bits >= 60) {
        return { status: 'good', icon: '🛡️', text: 'Strong passphrase. Easy to type, hard to crack.' };
      }
      return { status: 'warn', icon: '💡', text: 'OK for low-risk accounts. Use 5–6+ words for email, banking, and password-manager access.' };
    }

    // Password mode
    const len = options.len || 16;
    if (len < 8) return { status: 'alert', icon: '⚠️', text: 'Extremely short! Use 12–16+ characters for secure accounts.' };
    if (bits < 40) return { status: 'alert', icon: '⚠️', text: 'Weak password. Increase length and enable more character sets.' };
    if (!options.hasSymbols && bits < 80) return { status: 'warn', icon: '💡', text: 'Tip: Enabling symbols substantially increases brute-force complexity.' };
    if (bits < 60) return { status: 'warn', icon: '💡', text: 'Fair password. Suitable for basic accounts, but 16+ chars recommended.' };
    if (bits >= 80) return { status: 'good', icon: '🔒', text: 'Excellent! Highly resistant to offline GPU cluster attacks.' };
    return { status: 'good', icon: '🛡️', text: 'Strong password with solid entropy.' };
  }

  const STRENGTH_LEVELS = [
    { label: 'Weak',        color: 'var(--weak)',   segs: 1 },
    { label: 'Fair',        color: 'var(--fair)',   segs: 2 },
    { label: 'Strong',      color: 'var(--strong)', segs: 3 },
    { label: 'Very Strong', color: 'var(--great)',  segs: 4 },
  ];

  // ── DOM References ──────────────────────────────────────────
  const tabPassword       = document.getElementById('tabPassword');
  const tabPassphrase     = document.getElementById('tabPassphrase');
  const tabPin            = document.getElementById('tabPin');
  const passwordOpts      = document.getElementById('passwordOptions');
  const passphraseOpts    = document.getElementById('passphraseOptions');
  const pinOpts           = document.getElementById('pinOptions');
  const sliderLabel       = document.getElementById('sliderLabel');

  const slider            = document.getElementById('lengthSlider');
  const lengthBox         = document.getElementById('lengthBox');
  const passText          = document.getElementById('passwordText');
  const copyBtn           = document.getElementById('copyBtn');
  const copyIcon          = document.getElementById('copyIcon');
  const qrBtn             = document.getElementById('qrBtn');
  const regenBtn          = document.getElementById('regenBtn');
  const genBtn            = document.getElementById('generateBtn');
  const bulkBtn           = document.getElementById('bulkBtn');
  const strengthEl        = document.getElementById('strengthText');
  const segs              = [1,2,3,4].map(n => document.getElementById('seg'+n));
  const entropyEl         = document.getElementById('entropyInfo');
  const crackTimeEl       = document.getElementById('crackTimeInfo');
  const strengthGuidanceEl= document.getElementById('strengthGuidance');
  const histWrap          = document.getElementById('historyWrap');
  const histList          = document.getElementById('historyList');
  const clearHistBtn      = document.getElementById('clearHistBtn');
  const toastEl           = document.getElementById('toast');
  const trackEl           = document.querySelector('.strength-track');

  // Password Options
  const toggleIds         = ['tog-upper','tog-lower','tog-nums','tog-sym'];
  const toggleEls         = toggleIds.map(id => document.getElementById(id));
  const togAmbiguous      = document.getElementById('tog-ambiguous');
  const customSymbolsInput= document.getElementById('customSymbolsInput');
  const resetSymbolsBtn   = document.getElementById('resetSymbolsBtn');

  // Passphrase Options
  const selectSeparator   = document.getElementById('selectSeparator');
  const togCapitalize     = document.getElementById('tog-capitalize');
  const togIncludeNum     = document.getElementById('tog-passnum');

  // Bulk Modal
  const bulkModal         = document.getElementById('bulkModal');
  const bulkTitle         = document.getElementById('bulkTitle');
  const closeBulkBtn      = document.getElementById('closeBulkModal');
  const bulkCountSelect   = document.getElementById('bulkCount');
  const bulkTextarea      = document.getElementById('bulkTextarea');
  const copyBulkBtn       = document.getElementById('copyBulkBtn');
  const downloadBulkBtn   = document.getElementById('downloadBulkBtn');

  // QR Modal
  const qrModal           = document.getElementById('qrModal');
  const closeQrBtn        = document.getElementById('closeQrModal');
  const doneQrBtn         = document.getElementById('doneQrBtn');
  const qrContainer       = document.getElementById('qrContainer');

  // Vault Elements
  const openVaultBtn        = document.getElementById('openVaultBtn');
  const saveVaultBtn        = document.getElementById('saveVaultBtn');
  const vaultModal          = document.getElementById('vaultModal');
  const closeVaultModalBtn  = document.getElementById('closeVaultModal');
  const vaultSetupView      = document.getElementById('vaultSetupView');
  const vaultUnlockView     = document.getElementById('vaultUnlockView');
  const vaultContentView    = document.getElementById('vaultContentView');
  const setupPasscode       = document.getElementById('setupPasscode');
  const confirmPasscode     = document.getElementById('confirmPasscode');
  const btnCreateVault      = document.getElementById('btnCreateVault');
  const unlockPasscode      = document.getElementById('unlockPasscode');
  const btnUnlockVault      = document.getElementById('btnUnlockVault');
  const btnLockVault        = document.getElementById('btnLockVault');
  const btnChangePasscode   = document.getElementById('btnChangePasscode');
  const vaultItemTitle      = document.getElementById('vaultItemTitle');
  const btnSaveCurrentToVault = document.getElementById('btnSaveCurrentToVault');
  const vaultItemCount      = document.getElementById('vaultItemCount');
  const vaultList           = document.getElementById('vaultList');
  const btnRestoreBackupSetup = document.getElementById('btnRestoreBackupSetup');
  const btnRestoreBackupUnlock = document.getElementById('btnRestoreBackupUnlock');
  const btnExportVault      = document.getElementById('btnExportVault');
  const btnImportVault      = document.getElementById('btnImportVault');
  const vaultFileInput      = document.getElementById('vaultFileInput');

  // Backup Passcode Modal
  const passcodeModal       = document.getElementById('passcodeModal');
  const passcodeModalTitle  = document.getElementById('passcodeModalTitle');
  const passcodeModalDesc   = document.getElementById('passcodeModalDesc');
  const passcodeModalInput  = document.getElementById('passcodeModalInput');
  const passcodeModalOk     = document.getElementById('passcodeModalOk');
  const passcodeModalCancel = document.getElementById('passcodeModalCancel');
  const closePasscodeBtn    = document.getElementById('closePasscodeModal');

  // Automated PWA Background Update Notification Elements
  const updateBanner        = document.getElementById('updateBanner');
  const dismissUpdateBtn    = document.getElementById('dismissUpdateBtn');
  const applyUpdateBtn      = document.getElementById('applyUpdateBtn');

  // State
  let currentMode = 'password'; // 'password', 'passphrase', or 'pin'
  const modeLengths = {
    password: 16,
    passphrase: 6,
    pin: 6
  };
  const modeOutputs = {
    password: null,
    passphrase: null,
    pin: null
  };
  const history = [];
  let toastTimer = null;
  let clipboardWipeTimer = null;
  let currentCopiedText = null;
  let lastActiveModalTrigger = null;

  // Deduplication & Vault State
  let devicePepper = (window.VaultCrypto && typeof window.VaultCrypto.getOrCreateDevicePepper === 'function')
    ? window.VaultCrypto.getOrCreateDevicePepper()
    : 'device_pepper_fallback_0123456789';
  // Collision detection is session-only. Generated-password verifiers must
  // never be written to unencrypted persistent storage.
  const pastHashes = new Set();
  try {
    localStorage.removeItem('passgen_hashes');
  } catch (_) {}

  let vaultUnlockedItems = null; // Array of items when unlocked, null when locked
  let vaultPasscode = null;      // Kept in volatile memory only while unlocked
  let vaultAutoLockTimer = null;
  let cleanupVaultFocus = null;
  let cleanupPasscodeFocus = null;
  let passcodeModalResolve = null;
  let passcodeModalReturnFocus = null;

  // ── Mode Switcher ───────────────────────────────────────────
  function setMode(mode, skipSave = false) {
    currentMode = mode;

    tabPassword.classList.toggle('active', mode === 'password');
    tabPassword.setAttribute('aria-selected', (mode === 'password').toString());

    tabPassphrase.classList.toggle('active', mode === 'passphrase');
    tabPassphrase.setAttribute('aria-selected', (mode === 'passphrase').toString());

    tabPin.classList.toggle('active', mode === 'pin');
    tabPin.setAttribute('aria-selected', (mode === 'pin').toString());

    passwordOpts.hidden   = (mode !== 'password');
    passphraseOpts.hidden = (mode !== 'passphrase');
    pinOpts.hidden        = (mode !== 'pin');

    if (mode === 'password') {
      sliderLabel.textContent = 'Password Length';
      slider.min = 4; slider.max = 128;
      const val = Math.min(128, Math.max(4, modeLengths.password || 16));
      slider.value = val; lengthBox.value = val;
    } else if (mode === 'passphrase') {
      sliderLabel.textContent = 'Word Count';
      slider.min = 4; slider.max = 10;
      const val = Math.min(10, Math.max(4, modeLengths.passphrase || 6));
      slider.value = val; lengthBox.value = val;
    } else {
      sliderLabel.textContent = 'PIN Digits';
      slider.min = 4; slider.max = 16;
      const val = Math.min(16, Math.max(4, modeLengths.pin || 6));
      slider.value = val; lengthBox.value = val;
    }

    if (!skipSave) saveSettings();

    // Preserve generated output per mode without re-rolling or polluting history
    if (modeOutputs[mode]) {
      passText.textContent = modeOutputs[mode].password;
      updateStrengthUI(modeOutputs[mode].bits, modeOutputs[mode].guidance);
    } else {
      // First visit to this mode: generate initial password
      generate();
    }
  }

  // ── Settings Persistence ────────────────────────────────────
  function setToggleState(el, active) {
    if (!el) return;
    el.classList.toggle('active', active);
    el.setAttribute('aria-checked', active.toString());
  }

  function saveSettings() {
    try {
      const prefs = {
        mode: currentMode,
        length: parseInt(lengthBox.value, 10) || 16,
        lengths: modeLengths,
        toggles: {
          upper: toggleEls[0]?.classList.contains('active'),
          lower: toggleEls[1]?.classList.contains('active'),
          nums: toggleEls[2]?.classList.contains('active'),
          sym: toggleEls[3]?.classList.contains('active'),
          ambiguous: togAmbiguous?.classList.contains('active'),
          capitalize: togCapitalize?.classList.contains('active'),
          passnum: togIncludeNum?.classList.contains('active')
        },
        separator: selectSeparator?.value || 'hyphen',
        customSymbols: customSymbolsInput?.value || DEFAULT_SYMBOLS
      };
      // Only non-secret UI configuration is persisted here: mode, length
      // numbers, boolean toggles, separator, and the custom symbol set.
      // Generated credentials are never written to storage. The encoded
      // prefix also keeps this separate from the old raw-JSON format.
      localStorage.setItem(
        'passgen_prefs',
        'v2:' + encodeURIComponent(JSON.stringify(prefs))
      );
    } catch (_) {}
  }

  function loadSettings() {
    try {
      const raw = localStorage.getItem('passgen_prefs');
      if (!raw) return;
      const prefs = raw.startsWith('v2:')
        ? JSON.parse(decodeURIComponent(raw.slice(3)))
        : JSON.parse(raw);

      if (prefs.toggles) {
        if (typeof prefs.toggles.upper === 'boolean') setToggleState(toggleEls[0], prefs.toggles.upper);
        if (typeof prefs.toggles.lower === 'boolean') setToggleState(toggleEls[1], prefs.toggles.lower);
        if (typeof prefs.toggles.nums === 'boolean') setToggleState(toggleEls[2], prefs.toggles.nums);
        if (typeof prefs.toggles.sym === 'boolean') setToggleState(toggleEls[3], prefs.toggles.sym);
        if (typeof prefs.toggles.ambiguous === 'boolean') setToggleState(togAmbiguous, prefs.toggles.ambiguous);
        if (typeof prefs.toggles.capitalize === 'boolean') setToggleState(togCapitalize, prefs.toggles.capitalize);
        if (typeof prefs.toggles.passnum === 'boolean') setToggleState(togIncludeNum, prefs.toggles.passnum);
      }

      if (prefs.separator && ALLOWED_SEPARATORS.includes(prefs.separator)) {
        selectSeparator.value = prefs.separator;
      }

      if (prefs.customSymbols && typeof prefs.customSymbols === 'string') {
        customSymbolsInput.value = prefs.customSymbols;
      }

      if (prefs.lengths && typeof prefs.lengths === 'object') {
        if (Number.isInteger(prefs.lengths.password)) modeLengths.password = Math.min(128, Math.max(4, prefs.lengths.password));
        if (Number.isInteger(prefs.lengths.passphrase)) modeLengths.passphrase = Math.min(10, Math.max(4, prefs.lengths.passphrase));
        if (Number.isInteger(prefs.lengths.pin)) modeLengths.pin = Math.min(16, Math.max(4, prefs.lengths.pin));
      } else if (prefs.length) {
        modeLengths.password = Math.min(128, Math.max(4, prefs.length));
      }

      if (prefs.mode && ['password', 'passphrase', 'pin'].includes(prefs.mode)) {
        currentMode = prefs.mode;
      }
    } catch (_) {}
  }

  // ── Generator Dispatch ──────────────────────────────────────
  function clampModeLength(mode, rawValue) {
    const raw = parseInt(rawValue, 10);
    if (mode === 'password') return isNaN(raw) ? 16 : Math.min(128, Math.max(4, raw));
    if (mode === 'passphrase') return isNaN(raw) ? 6 : Math.min(10, Math.max(4, raw));
    return isNaN(raw) ? 6 : Math.min(16, Math.max(4, raw));
  }

  function buildCandidate(mode) {
    if (mode === 'password') {
      const len = clampModeLength('password', lengthBox.value);
      modeLengths.password = len;
      const excludeAmbiguous = togAmbiguous.classList.contains('active');
      const customSym = customSymbolsInput.value || DEFAULT_SYMBOLS;
      const activeSets = getActiveCharsets(toggleEls, excludeAmbiguous, customSym);

      if (activeSets.length === 0) return null;

      const password = generateStandardPassword(len, activeSets);
      const bits = calcEntropyBits('password', { len, activeSets });
      const guidance = getStrengthGuidance('password', bits, {
        len,
        hasSymbols: toggleEls[3]?.classList.contains('active')
      });
      return { password, bits, guidance };
    }

    if (mode === 'passphrase') {
      const wordCount = clampModeLength('passphrase', lengthBox.value);
      modeLengths.passphrase = wordCount;
      const rawSep = selectSeparator.value;
      const safeSep = ALLOWED_SEPARATORS.includes(rawSep) ? rawSep : 'hyphen';
      const separator = SEP_MAP[safeSep];
      const capitalize = togCapitalize.classList.contains('active');
      const includeNumber = togIncludeNum.classList.contains('active');

      const password = generatePassphrase(wordCount, separator, capitalize, includeNumber);
      const bits = calcEntropyBits('passphrase', { wordCount, includeNumber });
      const guidance = getStrengthGuidance('passphrase', bits, { wordCount });
      return { password, bits, guidance };
    }

    const len = clampModeLength('pin', lengthBox.value);
    modeLengths.pin = len;
    const password = generatePIN(len);
    const bits = calcEntropyBits('pin', { len });
    const guidance = getStrengthGuidance('pin', bits, { len });
    return { password, bits, guidance };
  }

  function isCandidateLeaked(password) {
    if (!password || !window.LeakedPasswordChecker ||
        typeof window.LeakedPasswordChecker.checkLeakedPassword !== 'function') {
      return false;
    }
    const result = window.LeakedPasswordChecker.checkLeakedPassword(password);
    return !!(result && result.isLeaked);
  }

  function rememberCandidateHash(password) {
    if (!window.VaultCrypto || typeof window.VaultCrypto.hashPassword !== 'function') {
      return Promise.resolve(true);
    }
    return window.VaultCrypto.hashPassword(devicePepper, password).then((hash) => {
      if (pastHashes.has(hash)) return false;
      pastHashes.add(hash);
      if (pastHashes.size > 2000) {
        const oldest = pastHashes.values().next().value;
        pastHashes.delete(oldest);
      }
      return true;
    }).catch(() => true);
  }

  async function generate() {
    triggerHaptic();
    const mode = currentMode;
    let accepted = null;

    // Rejection sampling against breached passwords and recent duplicates.
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = buildCandidate(mode);
      if (!candidate) {
        passText.textContent = '';
        showToast('Enable at least one character set', 'error');
        return;
      }

      if (isCandidateLeaked(candidate.password)) continue;

      // Skip session hashing for low-entropy PINs; it adds no useful
      // collision protection in a 10^N keyspace.
      if (mode === 'pin') {
        accepted = candidate;
        break;
      }

      const isNew = await rememberCandidateHash(candidate.password);
      if (isNew) {
        accepted = candidate;
        break;
      }
    }

    if (!accepted) {
      showToast('Could not generate a safe candidate. Please try again.', 'error');
      return;
    }

    // A mode switch may have happened while the hash was being computed.
    if (mode !== currentMode) return;

    modeOutputs[mode] = {
      password: accepted.password,
      bits: accepted.bits,
      guidance: accepted.guidance
    };

    passText.textContent = accepted.password;
    updateStrengthUI(accepted.bits, accepted.guidance);
    addToHistory(accepted.password);

    // Rotate icon animation
    const icon = genBtn.querySelector('svg');
    if (icon) {
      icon.style.transform = 'rotate(360deg)';
      setTimeout(() => { icon.style.transform = ''; }, 500);
    }
  }

  function updateStrengthUI(bits, guidance) {
    let level;
    if      (bits < 40) level = 0;
    else if (bits < 60) level = 1;
    else if (bits < 80) level = 2;
    else                level = 3;

    const { label, color, segs: fill } = STRENGTH_LEVELS[level];

    segs.forEach((seg, i) => {
      seg.style.background = i < fill ? color : 'rgba(255,255,255,0.07)';
    });

    strengthEl.textContent = label;
    strengthEl.style.color = color;
    trackEl.setAttribute('aria-valuenow', fill);
    entropyEl.textContent = `~${bits} bits entropy`;
    crackTimeEl.textContent = `Time to crack: ${estimateCrackTime(bits)}`;

    if (guidance) {
      strengthGuidanceEl.className = `strength-guidance ${guidance.status}`;
      strengthGuidanceEl.innerHTML = '';
      const iconSpan = document.createElement('span');
      iconSpan.className = 'guidance-icon';
      iconSpan.textContent = guidance.icon;
      const textSpan = document.createElement('span');
      textSpan.className = 'guidance-text';
      textSpan.textContent = guidance.text;
      strengthGuidanceEl.append(iconSpan, textSpan);
    }
  }

  // ── Relative Time Formatter ─────────────────────────────────
  function getRelativeTime(timestamp) {
    const diff = Math.floor((Date.now() - timestamp) / 1000);
    if (diff < 30) return 'Just now';
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    return `${Math.floor(diff / 3600)}h ago`;
  }

  // ── History Management ──────────────────────────────────────
  function addToHistory(pass) {
    if (!pass || (history[0] && history[0].text === pass)) return;
    history.unshift({ text: pass, masked: true, timestamp: Date.now() });
    if (history.length > 5) history.pop();
    renderHistory();
  }

  function renderHistory() {
    // Avoid destroying focus while the user is interacting with a history
    // item during the periodic 30-second refresh.
    if (histList.contains && document.activeElement && histList.contains(document.activeElement)) {
      return;
    }
    histList.innerHTML = '';
    history.forEach((item) => {
      const li = document.createElement('li');
      li.className = 'hist-item';

      const span = document.createElement('span');
      span.className = `hist-pass ${item.masked ? 'masked' : ''}`;
      span.textContent = item.masked ? '••••••••••••' : item.text;

      const metaDiv = document.createElement('div');
      metaDiv.className = 'hist-meta';

      const timeSpan = document.createElement('span');
      timeSpan.className = 'hist-time';
      timeSpan.textContent = getRelativeTime(item.timestamp);
      metaDiv.appendChild(timeSpan);

      const actions = document.createElement('div');
      actions.className = 'hist-actions';

      const toggleEyeBtn = document.createElement('button');
      toggleEyeBtn.className = 'hist-btn';
      toggleEyeBtn.title = item.masked ? 'Reveal' : 'Mask';
      (() => {
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '12');
        svg.setAttribute('height', '12');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', '2');
        if (item.masked) {
          const path = document.createElementNS(NS, 'path');
          path.setAttribute('d', 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z');
          const circle = document.createElementNS(NS, 'circle');
          circle.setAttribute('cx', '12'); circle.setAttribute('cy', '12'); circle.setAttribute('r', '3');
          svg.append(path, circle);
        } else {
          const path = document.createElementNS(NS, 'path');
          path.setAttribute('d', 'M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24');
          const line = document.createElementNS(NS, 'line');
          line.setAttribute('x1', '1'); line.setAttribute('y1', '1');
          line.setAttribute('x2', '23'); line.setAttribute('y2', '23');
          svg.append(path, line);
        }
        toggleEyeBtn.appendChild(svg);
      })();
      toggleEyeBtn.addEventListener('click', () => {
        item.masked = !item.masked;
        renderHistory();
      });

      const copyHistBtn = document.createElement('button');
      copyHistBtn.className = 'hist-btn';
      copyHistBtn.textContent = 'Copy';
      copyHistBtn.addEventListener('click', () => copyText(item.text));

      actions.append(toggleEyeBtn, copyHistBtn);
      metaDiv.appendChild(actions);
      li.append(span, metaDiv);
      histList.appendChild(li);
    });

    histWrap.hidden = history.length === 0;
  }

  function clearHistory() {
    if (history.length === 0 && pastHashes.size === 0) return;
    history.length = 0;
    pastHashes.clear();
    try {
      localStorage.removeItem('passgen_hashes');
    } catch (_) {}
    renderHistory();
    showToast('History & collision cache cleared', 'info');
  }

  // ── Clipboard & Auto-wipe Timer ─────────────────────────────
  async function announceCopied(text) {
    // Reading back the clipboard needs a permission and a user gesture in
    // several browsers. Check now, while we still have that gesture, so the
    // toast does not promise an auto-clear that cannot happen.
    let canVerify = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.readText === 'function' &&
          navigator.permissions && typeof navigator.permissions.query === 'function') {
        const status = await navigator.permissions.query({ name: 'clipboard-read' });
        if (status.state === 'granted') {
          canVerify = (await navigator.clipboard.readText()) === text;
        }
      }
    } catch (_) {}

    startAutoWipe(text, canVerify);
    showToast(
      canVerify ? 'Copied! Will auto-clear in 30s' : 'Copied! Clear your clipboard when done',
      canVerify ? 'success' : 'info'
    );
  }

  async function copyText(text) {
    if (!text) { showToast('Nothing to copy', 'error'); return; }
    triggerHaptic();
    try {
      await navigator.clipboard.writeText(text);
      await announceCopied(text);
    } catch {
      // Secure fallback
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('aria-hidden', 'true');
      ta.setAttribute('tabindex', '-1');
      ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none';
      try {
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const copied = document.execCommand('copy');
        if (!copied) {
          showToast('Copy failed. Please select and copy manually.', 'error');
          return;
        }
        await announceCopied(text);
      } finally {
        if (ta.parentNode) document.body.removeChild(ta);
      }
    }
  }

  function startAutoWipe(copiedText, canVerify) {
    currentCopiedText = copiedText;
    clearTimeout(clipboardWipeTimer);
    if (!canVerify) return;
    clipboardWipeTimer = setTimeout(async () => {
      try {
        const readText = await navigator.clipboard.readText();
        if (readText === currentCopiedText) {
          await navigator.clipboard.writeText('');
          currentCopiedText = null;
          showToast('Clipboard auto-cleared for security', 'info');
        }
      } catch (_) {}
    }, 30000);
  }

  function setSvgIcon(svgEl, nodes) {
    while (svgEl.firstChild) svgEl.removeChild(svgEl.firstChild);
    const NS = 'http://www.w3.org/2000/svg';
    nodes.forEach(({ tag, attrs }) => {
      const el = document.createElementNS(NS, tag);
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      svgEl.appendChild(el);
    });
  }

  function copyCurrentPassword() {
    const text = passText.textContent;
    if (!text) { showToast('Generate an output first', 'error'); return; }

    copyBtn.classList.add('copied');
    setSvgIcon(copyIcon, [{ tag: 'polyline', attrs: { points: '20 6 9 17 4 12' } }]);
    copyText(text);

    setTimeout(() => {
      copyBtn.classList.remove('copied');
      setSvgIcon(copyIcon, [
        { tag: 'rect', attrs: { x: '9', y: '9', width: '13', height: '13', rx: '2' } },
        { tag: 'path', attrs: { d: 'M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1' } }
      ]);
    }, 2000);
  }

  function showToast(msg, type = 'success') {
    clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.className = `toast show ${type}`;
    toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, 3200);
  }

  // ── Modal Focus Trap ────────────────────────────────────────
  function trapFocus(modalEl, closeFn) {
    const focusable = modalEl.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (first) first.focus();

    function handleKey(e) {
      if (e.key === 'Escape') {
        closeFn();
        return;
      }
      if (e.key === 'Tab') {
        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    }

    modalEl.addEventListener('keydown', handleKey);
    return () => modalEl.removeEventListener('keydown', handleKey);
  }

  // ── Bulk Modal ──────────────────────────────────────────────
  let cleanupBulkFocus = null;

  function openBulkModal() {
    lastActiveModalTrigger = bulkBtn;
    const titles = {
      password: 'Bulk Password Generator',
      passphrase: 'Bulk Passphrase Generator',
      pin: 'Bulk PIN Generator'
    };
    bulkTitle.textContent = titles[currentMode] || 'Bulk Generator';
    renderBulkPasswords();
    bulkModal.classList.add('open');
    cleanupBulkFocus = trapFocus(bulkModal, closeBulkModal);
  }

  function closeBulkModal() {
    bulkModal.classList.remove('open');
    if (cleanupBulkFocus) cleanupBulkFocus();
    if (lastActiveModalTrigger) lastActiveModalTrigger.focus();
  }

  function buildSafeCandidate(mode) {
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = buildCandidate(mode);
      if (!candidate) return null;
      if (!isCandidateLeaked(candidate.password)) return candidate.password;
    }
    return null;
  }

  function renderBulkPasswords() {
    const rawCount = parseInt(bulkCountSelect.value, 10);
    const count = (isNaN(rawCount) ? 10 : Math.min(50, Math.max(1, rawCount)));
    const mode = currentMode;
    const items = [];

    for (let i = 0; i < count; i++) {
      const candidate = buildSafeCandidate(mode);
      if (!candidate) {
        if (i === 0) {
          showToast('Enable at least one character set', 'error');
        } else {
          showToast('Could not generate safe values. Please try again.', 'error');
        }
        break;
      }
      items.push(candidate);
    }

    bulkTextarea.value = items.join('\n');
  }

  function downloadBulkTxt() {
    const content = bulkTextarea.value;
    if (!content) return;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const randHex = Array.from(crypto.getRandomValues(new Uint8Array(4)))
      .map(b => b.toString(16).padStart(2, '0')).join('');
    a.download = `${currentMode}_${randHex}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 0);
    showToast('Downloaded TXT file', 'success');
  }

  // ── QR Code Modal ───────────────────────────────────────────
  let cleanupQrFocus = null;

  function openQrModal() {
    const text = passText.textContent;
    if (!text) {
      showToast('Generate an output first', 'error');
      return;
    }
    lastActiveModalTrigger = qrBtn;
    try {
      if (window.QRCode && typeof window.QRCode.renderToElement === 'function') {
        window.QRCode.renderToElement(qrContainer, text, {
          fgColor: '#0a0a0f',
          bgColor: '#ffffff',
          margin: 2
        });
      }
    } catch (_) {
      showToast('This output is too long to encode as a QR code', 'error');
      return;
    }
    qrModal.classList.add('open');
    cleanupQrFocus = trapFocus(qrModal, closeQrModal);
  }

  function closeQrModal() {
    qrModal.classList.remove('open');
    if (cleanupQrFocus) cleanupQrFocus();
    if (lastActiveModalTrigger) lastActiveModalTrigger.focus();
  }

  // ── Encrypted Vault Management ──────────────────────────────
  function readStoredVault() {
    try {
      return localStorage.getItem('passgen_vault');
    } catch (_) {
      return null;
    }
  }

  function resetVaultAutoLock() {
    clearTimeout(vaultAutoLockTimer);
    vaultAutoLockTimer = setTimeout(() => {
      if (vaultUnlockedItems !== null) {
        lockVault();
        showToast('Vault auto-locked after inactivity', 'info');
      }
    }, 60000);
  }

  function openVaultModal() {
    lastActiveModalTrigger = openVaultBtn;
    resetVaultAutoLock();

    let storedBundle = null;
    try {
      const raw = localStorage.getItem('passgen_vault');
      if (raw) storedBundle = JSON.parse(raw);
    } catch (_) {}

    if (!storedBundle) {
      // First time: setup master passcode
      if (vaultSetupView) vaultSetupView.hidden = false;
      if (vaultUnlockView) vaultUnlockView.hidden = true;
      if (vaultContentView) vaultContentView.hidden = true;
      if (setupPasscode) setupPasscode.value = '';
      if (confirmPasscode) confirmPasscode.value = '';
    } else if (vaultUnlockedItems !== null) {
      // Already unlocked
      if (vaultSetupView) vaultSetupView.hidden = true;
      if (vaultUnlockView) vaultUnlockView.hidden = true;
      if (vaultContentView) vaultContentView.hidden = false;
      renderVaultList();
    } else {
      // Locked: prompt for unlock
      if (vaultSetupView) vaultSetupView.hidden = true;
      if (vaultUnlockView) vaultUnlockView.hidden = false;
      if (vaultContentView) vaultContentView.hidden = true;
      if (unlockPasscode) unlockPasscode.value = '';
    }

    if (vaultModal) {
      vaultModal.classList.add('open');
      cleanupVaultFocus = trapFocus(vaultModal, closeVaultModal);
    }
  }

  function closeVaultModal() {
    if (vaultModal) vaultModal.classList.remove('open');
    if (cleanupVaultFocus) cleanupVaultFocus();
    if (lastActiveModalTrigger) lastActiveModalTrigger.focus();
  }

  async function handleCreateVault() {
    const p1 = setupPasscode ? setupPasscode.value : '';
    const p2 = confirmPasscode ? confirmPasscode.value : '';
    if (!p1 || p1.length < 10) {
      showToast('Passcode must be at least 10 characters', 'error');
      return;
    }
    if (p1 !== p2) {
      showToast('Passcodes do not match', 'error');
      return;
    }

    try {
      const bundle = await window.VaultCrypto.encryptVault([], p1);
      localStorage.setItem('passgen_vault', JSON.stringify(bundle));
      vaultPasscode = p1;
      vaultUnlockedItems = [];
      if (setupPasscode) setupPasscode.value = '';
      if (confirmPasscode) confirmPasscode.value = '';
      showToast('Vault created & encrypted with AES-256-GCM!', 'success');

      if (vaultSetupView) vaultSetupView.hidden = true;
      if (vaultUnlockView) vaultUnlockView.hidden = true;
      if (vaultContentView) vaultContentView.hidden = false;
      renderVaultList();
      resetVaultAutoLock();
    } catch (err) {
      showToast('Error creating vault: ' + err.message, 'error');
    }
  }

  async function handleUnlockVault() {
    const p = unlockPasscode ? unlockPasscode.value : '';
    if (!p) {
      showToast('Enter your master passcode', 'error');
      return;
    }

    const raw = readStoredVault();
    if (!raw) {
      showToast('No vault found', 'error');
      return;
    }

    try {
      const bundle = JSON.parse(raw);
      const items = await window.VaultCrypto.decryptVault(bundle, p);
      vaultUnlockedItems = items;
      vaultPasscode = p;

      // Transparently upgrade vaults created before the 600k iteration change.
      const usedIterations = window.VaultCrypto.getBundleIterations(bundle);
      if (usedIterations === null || usedIterations < window.VaultCrypto.KDF_ITERATIONS) {
        try {
          const upgraded = await window.VaultCrypto.encryptVault(items, p);
          localStorage.setItem('passgen_vault', JSON.stringify(upgraded));
        } catch (_) {}
      }

      if (unlockPasscode) unlockPasscode.value = '';
      showToast('Vault unlocked successfully!', 'success');

      if (vaultSetupView) vaultSetupView.hidden = true;
      if (vaultUnlockView) vaultUnlockView.hidden = true;
      if (vaultContentView) vaultContentView.hidden = false;
      renderVaultList();
      resetVaultAutoLock();
    } catch (_) {
      showToast('Incorrect passcode or corrupted vault', 'error');
    }
  }

  async function handleChangeVaultPasscode() {
    if (vaultUnlockedItems === null || !vaultPasscode) {
      showToast('Unlock the vault first', 'error');
      return;
    }

    const newPasscode = await askPasscode(
      'Change Master Passcode',
      'Enter a new master passcode (at least 10 characters).'
    );
    if (!newPasscode) return;
    if (newPasscode.length < 10) {
      showToast('Passcode must be at least 10 characters', 'error');
      return;
    }

    const confirmPasscode = await askPasscode(
      'Change Master Passcode',
      'Re-enter the new master passcode to confirm.'
    );
    if (!confirmPasscode) return;
    if (confirmPasscode !== newPasscode) {
      showToast('Passcodes do not match', 'error');
      return;
    }

    try {
      const bundle = await window.VaultCrypto.encryptVault(vaultUnlockedItems, newPasscode);
      localStorage.setItem('passgen_vault', JSON.stringify(bundle));
      vaultPasscode = newPasscode;
      resetVaultAutoLock();
      showToast('Master passcode updated', 'success');
    } catch (err) {
      showToast('Failed to update passcode: ' + err.message, 'error');
    }
  }

  function lockVault() {
    vaultPasscode = null;
    vaultUnlockedItems = null;
    clearTimeout(vaultAutoLockTimer);
    if (vaultList) vaultList.innerHTML = '';
    if (vaultItemCount) vaultItemCount.textContent = '0 items';
    if (vaultItemTitle) vaultItemTitle.value = '';
    if (vaultFileInput) vaultFileInput.value = '';
    if (vaultSetupView) vaultSetupView.hidden = true;
    if (vaultUnlockView) vaultUnlockView.hidden = false;
    if (vaultContentView) vaultContentView.hidden = true;
    if (unlockPasscode) unlockPasscode.value = '';
  }

  async function saveItemToVault(title, pass) {
    if (!pass) {
      showToast('Generate a password first', 'error');
      return;
    }

    const raw = readStoredVault();
    if (!raw || vaultUnlockedItems === null) {
      openVaultModal();
      showToast('Unlock or create vault to save', 'info');
      return;
    }

    const item = {
      id: Date.now().toString(36) + Math.random().toString(36).substring(2, 6),
      title: title && title.trim() ? title.trim() : `Password (${new Date().toLocaleDateString()})`,
      password: pass,
      createdAt: Date.now()
    };

    vaultUnlockedItems.unshift(item);
    try {
      const bundle = await window.VaultCrypto.encryptVault(vaultUnlockedItems, vaultPasscode);
      localStorage.setItem('passgen_vault', JSON.stringify(bundle));
      renderVaultList();
      resetVaultAutoLock();
      showToast(`Saved "${item.title}" to encrypted vault!`, 'success');
    } catch (err) {
      showToast('Failed to save to vault: ' + err.message, 'error');
    }
  }

  async function deleteVaultItem(id) {
    if (!vaultUnlockedItems || !vaultPasscode) return;
    vaultUnlockedItems = vaultUnlockedItems.filter(i => i.id !== id);
    try {
      const bundle = await window.VaultCrypto.encryptVault(vaultUnlockedItems, vaultPasscode);
      localStorage.setItem('passgen_vault', JSON.stringify(bundle));
      renderVaultList();
      resetVaultAutoLock();
      showToast('Deleted item from vault', 'info');
    } catch (err) {
      showToast('Failed to update vault', 'error');
    }
  }

  function renderVaultList() {
    if (!vaultUnlockedItems || !vaultList) return;
    if (vaultItemCount) {
      vaultItemCount.textContent = `${vaultUnlockedItems.length} item${vaultUnlockedItems.length === 1 ? '' : 's'}`;
    }
    vaultList.innerHTML = '';

    if (vaultUnlockedItems.length === 0) {
      const emptyLi = document.createElement('li');
      emptyLi.className = 'vault-empty';
      emptyLi.textContent = 'No saved passwords yet.';
      vaultList.appendChild(emptyLi);
      return;
    }

    vaultUnlockedItems.forEach(item => {
      const li = document.createElement('li');
      li.className = 'vault-item';

      const infoDiv = document.createElement('div');
      infoDiv.className = 'vault-item-info';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'vault-item-title';
      titleSpan.textContent = item.title;

      const passSpan = document.createElement('span');
      passSpan.className = 'vault-item-pass masked';
      passSpan.textContent = '••••••••••••';

      infoDiv.append(titleSpan, passSpan);

      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'vault-item-actions';

      // Eye button
      const eyeBtn = document.createElement('button');
      eyeBtn.className = 'vault-btn';
      eyeBtn.title = 'Reveal / Mask';
      eyeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
      eyeBtn.addEventListener('click', () => {
        const isMasked = passSpan.classList.toggle('masked');
        passSpan.textContent = isMasked ? '••••••••••••' : item.password;
        resetVaultAutoLock();
      });

      // Copy button
      const copyBtnItem = document.createElement('button');
      copyBtnItem.className = 'vault-btn';
      copyBtnItem.title = 'Copy';
      copyBtnItem.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>';
      copyBtnItem.addEventListener('click', () => {
        copyText(item.password);
        resetVaultAutoLock();
      });

      // Delete button
      const delBtn = document.createElement('button');
      delBtn.className = 'vault-btn del-btn';
      delBtn.title = 'Delete';
      delBtn.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
      delBtn.addEventListener('click', () => {
        if (confirm(`Delete "${item.title}" from the vault?`)) {
          deleteVaultItem(item.id);
        }
      });

      actionsDiv.append(eyeBtn, copyBtnItem, delBtn);
      li.append(infoDiv, actionsDiv);
      vaultList.appendChild(li);
    });
  }

  // ── Vault Backup Export & Import ─────────────────────────────
  async function handleExportVault() {
    if (!vaultUnlockedItems || !vaultPasscode) {
      showToast('Unlock vault to export', 'error');
      return;
    }
    try {
      const backupJson = await window.VaultCrypto.exportVaultBackup(vaultUnlockedItems, vaultPasscode);
      const blob = new Blob([backupJson], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `passgen-vault-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('Vault exported securely (AES-256-GCM)', 'success');
      resetVaultAutoLock();
    } catch (err) {
      showToast('Export failed: ' + err.message, 'error');
    }
  }

  function handleImportVaultClick() {
    if (vaultFileInput) {
      vaultFileInput.value = '';
      vaultFileInput.click();
    }
  }

  function askPasscode(title, description) {
    if (!passcodeModal) {
      // Fail closed rather than falling back to a plaintext window.prompt().
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      passcodeModalResolve = resolve;
      passcodeModalReturnFocus = document.activeElement;
      if (passcodeModalTitle) passcodeModalTitle.textContent = title;
      if (passcodeModalDesc) passcodeModalDesc.textContent = description;
      if (passcodeModalInput) passcodeModalInput.value = '';
      passcodeModal.classList.add('open');
      cleanupPasscodeFocus = trapFocus(passcodeModal, () => closePasscodeModal(null));
      if (passcodeModalInput) {
        passcodeModalInput.focus();
        if (typeof passcodeModalInput.select === 'function') passcodeModalInput.select();
      }
    });
  }

  function closePasscodeModal(value = null) {
    if (!passcodeModal) return;
    passcodeModal.classList.remove('open');
    if (cleanupPasscodeFocus) {
      cleanupPasscodeFocus();
      cleanupPasscodeFocus = null;
    }
    if (passcodeModalInput) passcodeModalInput.value = '';
    const resolve = passcodeModalResolve;
    passcodeModalResolve = null;
    if (resolve) resolve(value);
    const returnFocus = passcodeModalReturnFocus;
    passcodeModalReturnFocus = null;
    if (returnFocus && typeof returnFocus.focus === 'function') {
      try { returnFocus.focus(); } catch (_) {}
    }
  }

  function submitPasscodeModal() {
    const value = passcodeModalInput ? passcodeModalInput.value.trim() : '';
    if (!value) {
      showToast('Enter a passcode', 'error');
      return;
    }
    closePasscodeModal(value);
  }

  async function handleImportVaultFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      const text = e.target.result;
      try {
        const backupPasscode = await askPasscode(
          'Restore Encrypted Backup',
          'Enter the Master Passcode that was used to encrypt this backup file.'
        );
        if (!backupPasscode) return;

        const importedItems = await window.VaultCrypto.importVaultBackup(text, backupPasscode);
        if (!Array.isArray(importedItems)) {
          showToast('Invalid backup content', 'error');
          return;
        }

        const hasExistingVault = !!readStoredVault();
        let finalItems = importedItems;
        let targetPasscode = backupPasscode;

        if (hasExistingVault) {
          if (vaultUnlockedItems !== null && vaultPasscode) {
            const shouldMerge = confirm(
              `Imported ${importedItems.length} items.\n\n` +
              `OK: merge with your current ${vaultUnlockedItems.length} items.\n` +
              `Cancel: replace the existing vault.`
            );
            if (shouldMerge) {
              const existingIds = new Set(vaultUnlockedItems.map(i => i.id));
              const newItems = importedItems.filter(i => !existingIds.has(i.id));
              finalItems = [...newItems, ...vaultUnlockedItems];
              targetPasscode = vaultPasscode;
            } else if (!confirm(
              'Replace the existing vault with this backup? This cannot be undone.'
            )) {
              return;
            }
          } else if (!confirm(
            'A vault already exists and is locked. Replace it with this backup? ' +
            'Your existing vault items will be permanently lost.'
          )) {
            return;
          }
        }

        const bundle = await window.VaultCrypto.encryptVault(finalItems, targetPasscode);
        localStorage.setItem('passgen_vault', JSON.stringify(bundle));

        vaultPasscode = targetPasscode;
        vaultUnlockedItems = finalItems;

        if (vaultSetupView) vaultSetupView.hidden = true;
        if (vaultUnlockView) vaultUnlockView.hidden = true;
        if (vaultContentView) vaultContentView.hidden = false;
        renderVaultList();
        resetVaultAutoLock();
        showToast(
          `Successfully restored ${importedItems.length} item${importedItems.length === 1 ? '' : 's'}!`,
          'success'
        );
      } catch (err) {
        showToast(err.message || 'Decryption failed: Incorrect passcode', 'error');
      }
    };
    reader.onerror = () => showToast('Could not read the backup file', 'error');
    reader.readAsText(file);
  }

  // ── Theme Switcher ──────────────────────────────────────────
  function initTheme() {
    let saved = null;
    try {
      saved = localStorage.getItem('passgen_theme');
    } catch (_) {}
    if (!saved) {
      // Auto detect prefers-color-scheme
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
        saved = 'light';
      } else {
        saved = 'violet';
      }
    }
    const safeTheme = ALLOWED_THEMES.includes(saved) ? saved : 'violet';
    setTheme(safeTheme);
  }

  function setTheme(themeName) {
    if (!ALLOWED_THEMES.includes(themeName)) return;
    if (themeName === 'violet') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', themeName);
    }
    try {
      localStorage.setItem('passgen_theme', themeName);
    } catch (_) {}

    const themeColors = {
      violet: '#7c3aed',
      emerald: '#059669',
      sapphire: '#2563eb',
      cyberpunk: '#d946ef',
      light: '#f8fafc'
    };
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta && themeColors[themeName]) {
      themeMeta.setAttribute('content', themeColors[themeName]);
    }

    document.querySelectorAll('.theme-dot').forEach(dot => {
      const isActive = dot.getAttribute('data-set-theme') === themeName;
      dot.classList.toggle('active', isActive);
      dot.setAttribute('aria-pressed', isActive.toString());
    });
  }

  // ── Event Listeners Setup ───────────────────────────────────
  tabPassword.addEventListener('click', () => setMode('password'));
  tabPassphrase.addEventListener('click', () => setMode('passphrase'));
  tabPin.addEventListener('click', () => setMode('pin'));

  function updateLength(v) {
    if (currentMode === 'password') modeLengths.password = v;
    else if (currentMode === 'passphrase') modeLengths.passphrase = v;
    else modeLengths.pin = v;
    saveSettings();
  }

  slider.addEventListener('input', () => {
    lengthBox.value = slider.value;
    updateLength(parseInt(slider.value, 10));
  });

  lengthBox.addEventListener('input', () => {
    const v = parseInt(lengthBox.value, 10);
    const max = currentMode === 'password' ? 128 : (currentMode === 'pin' ? 16 : 10);
    const min = 4;
    if (!isNaN(v) && v >= min && v <= max) {
      slider.value = v;
      updateLength(v);
    }
  });

  // Custom Symbols Input & Reset
  customSymbolsInput.addEventListener('input', () => {
    saveSettings();
  });
  resetSymbolsBtn.addEventListener('click', () => {
    customSymbolsInput.value = DEFAULT_SYMBOLS;
    saveSettings();
  });

  // Toggles
  [...toggleEls, togAmbiguous, togCapitalize, togIncludeNum].forEach(el => {
    if (!el) return;
    function toggle() {
      setToggleState(el, !el.classList.contains('active'));
      saveSettings();
    }
    el.addEventListener('click', toggle);
    el.addEventListener('keydown', e => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        toggle();
      }
    });
  });

  selectSeparator.addEventListener('change', () => {
    saveSettings();
  });

  // One-click regeneration via the dedicated output action button.
  if (regenBtn) regenBtn.addEventListener('click', generate);

  genBtn.addEventListener('click', generate);
  copyBtn.addEventListener('click', copyCurrentPassword);
  qrBtn.addEventListener('click', openQrModal);
  clearHistBtn.addEventListener('click', clearHistory);

  // Bulk modal events
  bulkBtn.addEventListener('click', openBulkModal);
  closeBulkBtn.addEventListener('click', closeBulkModal);
  bulkModal.addEventListener('click', e => { if (e.target === bulkModal) closeBulkModal(); });
  bulkCountSelect.addEventListener('change', renderBulkPasswords);
  copyBulkBtn.addEventListener('click', () => copyText(bulkTextarea.value));
  downloadBulkBtn.addEventListener('click', downloadBulkTxt);

  // QR modal events
  closeQrBtn.addEventListener('click', closeQrModal);
  doneQrBtn.addEventListener('click', closeQrModal);
  qrModal.addEventListener('click', e => { if (e.target === qrModal) closeQrModal(); });

  // Vault modal events
  if (openVaultBtn) openVaultBtn.addEventListener('click', openVaultModal);
  if (saveVaultBtn) saveVaultBtn.addEventListener('click', () => saveItemToVault('', passText.textContent));
  if (closeVaultModalBtn) closeVaultModalBtn.addEventListener('click', closeVaultModal);
  if (vaultModal) {
    vaultModal.addEventListener('click', e => { if (e.target === vaultModal) closeVaultModal(); });
    vaultModal.addEventListener('mousemove', resetVaultAutoLock);
    vaultModal.addEventListener('keydown', resetVaultAutoLock);
  }
  if (btnCreateVault) btnCreateVault.addEventListener('click', handleCreateVault);
  if (btnUnlockVault) btnUnlockVault.addEventListener('click', handleUnlockVault);
  if (btnLockVault) btnLockVault.addEventListener('click', () => { lockVault(); showToast('Vault locked', 'info'); });
  if (btnChangePasscode) btnChangePasscode.addEventListener('click', handleChangeVaultPasscode);
  if (btnSaveCurrentToVault) {
    btnSaveCurrentToVault.addEventListener('click', () => {
      saveItemToVault(vaultItemTitle.value, passText.textContent);
      if (vaultItemTitle) vaultItemTitle.value = '';
    });
  }
  if (setupPasscode) setupPasscode.addEventListener('keydown', e => { if (e.key === 'Enter') handleCreateVault(); });
  if (confirmPasscode) confirmPasscode.addEventListener('keydown', e => { if (e.key === 'Enter') handleCreateVault(); });
  if (unlockPasscode) unlockPasscode.addEventListener('keydown', e => { if (e.key === 'Enter') handleUnlockVault(); });

  // Backup & Restore
  if (btnExportVault) btnExportVault.addEventListener('click', handleExportVault);
  if (btnImportVault) btnImportVault.addEventListener('click', handleImportVaultClick);
  if (btnRestoreBackupSetup) btnRestoreBackupSetup.addEventListener('click', handleImportVaultClick);
  if (btnRestoreBackupUnlock) btnRestoreBackupUnlock.addEventListener('click', handleImportVaultClick);
  if (vaultFileInput) {
    vaultFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleImportVaultFile(file);
    });
  }

  // Backup passcode modal
  if (passcodeModalOk) passcodeModalOk.addEventListener('click', submitPasscodeModal);
  if (passcodeModalCancel) passcodeModalCancel.addEventListener('click', () => closePasscodeModal(null));
  if (closePasscodeBtn) closePasscodeBtn.addEventListener('click', () => closePasscodeModal(null));
  if (passcodeModal) {
    passcodeModal.addEventListener('click', e => { if (e.target === passcodeModal) closePasscodeModal(null); });
  }
  if (passcodeModalInput) {
    passcodeModalInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitPasscodeModal();
      }
    });
  }

  // Themes
  document.querySelectorAll('.theme-dot').forEach(dot => {
    dot.addEventListener('click', () => {
      const theme = dot.getAttribute('data-set-theme');
      if (ALLOWED_THEMES.includes(theme)) setTheme(theme);
    });
  });

  // Global Keyboard shortcuts
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      generate();
    }
  });

  // ── In-App Service Worker Updater & About Modal ─────────────
  let swRegistration = null;
  let waitingWorker = null;
  let isRefreshing = false;

  function showUpdateBanner(worker) {
    if (worker) waitingWorker = worker;
    if (updateBanner) {
      updateBanner.hidden = false;
    }
  }

  function hideUpdateBanner() {
    if (updateBanner) updateBanner.hidden = true;
  }

  function applyUpdate() {
    if (waitingWorker) {
      waitingWorker.postMessage({ action: 'skipWaiting' });
    } else if (swRegistration && swRegistration.waiting) {
      swRegistration.waiting.postMessage({ action: 'skipWaiting' });
    } else {
      window.location.reload();
    }
  }


  function initServiceWorkerUpdater() {
    if (!('serviceWorker' in navigator)) return;

    // On the very first install the new worker claims this page; there is no
    // old version to refresh away from. Only reload for actual updates.
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      if (isRefreshing) return;
      isRefreshing = true;
      window.location.reload();
    });

    window.addEventListener('load', async () => {
      try {
        const reg = await navigator.serviceWorker.register('./sw.js');
        swRegistration = reg;

        // Check if an update is already waiting
        if (reg.waiting) {
          showUpdateBanner(reg.waiting);
        }

        // Listen for new workers being installed
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;

          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              // New update installed and waiting to take over
              showUpdateBanner(newWorker);
              showToast('New PassGen update ready! Reload to apply.', 'info');
            }
          });
        });
      } catch (_) {}
    });

    // Check for updates when returning to the tab
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && swRegistration) {
        swRegistration.update().catch(() => {});
      }
    });
  }

  // Update Banner Event Listeners
  if (applyUpdateBtn) applyUpdateBtn.addEventListener('click', applyUpdate);
  if (dismissUpdateBtn) dismissUpdateBtn.addEventListener('click', hideUpdateBanner);

  // Service Worker Registration & Updater Initialization
  initServiceWorkerUpdater();

  // Periodic Relative Time refresh for history
  setInterval(renderHistory, 30000);

  // Initialization
  initTheme();
  loadSettings();
  setMode(currentMode, true);

  // Test Export
  if (typeof window.__PASSGEN_TEST__ !== 'undefined' && window.__PASSGEN_TEST__ === true) {
    window.PassGen = Object.freeze({
      secureRandom,
      shuffle,
      getActiveCharsets,
      buildCharset,
      generateStandardPassword,
      generatePassphrase,
      generatePIN,
      calcEntropyBits,
      estimateCrackTime,
      getStrengthGuidance,
      getRelativeTime,
      CHARS,
      DEFAULT_SYMBOLS,
      ALLOWED_THEMES,
      ALLOWED_SEPARATORS,
      SEP_MAP,
      STRENGTH_LEVELS,
      showUpdateBanner,
      hideUpdateBanner,
      applyUpdate,
      generate,
      setMode,
      buildCandidate,
      buildSafeCandidate,
      isCandidateLeaked,
      clampModeLength,
      renderBulkPasswords
    });
  }
})();
