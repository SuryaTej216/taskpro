/**
 * TaskForge - 6-Digit App PIN Lock
 *
 * - First visit (no valid 6-digit PIN in localStorage): requires setting a new 6-digit PIN.
 * - Subsequent visits / manual lock: locks the entire application behind an opaque PIN gate.
 * - The 6-digit PIN is stored strictly as a plain 6-digit string in localStorage under
 *   `taskforge_app_pin` (never copied to AppState, exports, cookies, sessionStorage, DOM, or logs).
 */

const PinLock = {
  STORAGE_KEY: (typeof StorageService !== 'undefined' && StorageService.KEYS && StorageService.KEYS.APP_PIN)
    ? StorageService.KEYS.APP_PIN
    : 'taskforge_app_pin',
  SESSION_KEY: 'taskforge_pin_unlocked',
  PIN_REGEX: /^\d{6}$/,
  isLocked: true,
  mode: 'unlock', // 'setup' | 'unlock'
  failedAttempts: 0,
  overlayEl: null,

  getStoredPin() {
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (typeof raw !== 'string') return null;
      return this.PIN_REGEX.test(raw) ? raw : null;
    } catch (err) {
      return null;
    }
  },

  hasPin() {
    return this.getStoredPin() !== null;
  },

  _savePin(pin) {
    if (!this.PIN_REGEX.test(pin)) return false;
    try {
      localStorage.setItem(this.STORAGE_KEY, pin);
      return true;
    } catch (err) {
      return false;
    }
  },

  _isSessionUnlocked() {
    try {
      return sessionStorage.getItem(this.SESSION_KEY) === '1';
    } catch (err) {
      return false;
    }
  },

  _setSessionUnlocked(unlocked) {
    try {
      if (unlocked) sessionStorage.setItem(this.SESSION_KEY, '1');
      else sessionStorage.removeItem(this.SESSION_KEY);
    } catch (err) {
      // Fail closed if sessionStorage is unavailable
    }
  },

  init() {
    this._ensureOverlay();
    if (!this.hasPin()) {
      this._setSessionUnlocked(false);
      this.showSetup();
      return;
    }
    if (this._isSessionUnlocked()) {
      this._unlock();
      return;
    }
    this.lock();
  },

  _ensureOverlay() {
    if (this.overlayEl && this.overlayEl.isConnected) return this.overlayEl;
    let el = document.getElementById('pin-lock-overlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pin-lock-overlay';
      el.className = 'pin-lock-overlay';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-labelledby', 'pin-lock-title');
      document.body.appendChild(el);
    }
    this.overlayEl = el;
    return el;
  },

  _setShellBlocked(blocked) {
    document.documentElement.classList.toggle('app-pin-locked', blocked);
    const shell = document.getElementById('app-shell');
    if (shell) {
      shell.inert = blocked;
      if (blocked) shell.setAttribute('aria-hidden', 'true');
      else shell.removeAttribute('aria-hidden');
    }
  },

  _closeOpenAppOverlays() {
    if (typeof CommandPalette !== 'undefined' && CommandPalette.isOpen && typeof CommandPalette.close === 'function') {
      CommandPalette.close();
    }
    if (typeof TaskModal !== 'undefined' && TaskModal.isOpen && typeof TaskModal.closeDetail === 'function') {
      TaskModal.closeDetail(false);
    }
    if (typeof Modal !== 'undefined' && Modal.isOpen && typeof Modal.close === 'function') {
      Modal.close();
    }
    ['project-picker-popover', 'notifications-popover', 'user-profile-popover', 'custom-context-menu'].forEach(id => {
      const node = document.getElementById(id);
      if (node) node.style.display = 'none';
    });
  },

  _buildPinBoxesHTML(group, label, extraClass = '') {
    const inputs = Array.from({ length: 6 }, (_, idx) => (
      `<input type="password" inputmode="numeric" pattern="[0-9]*" maxlength="1"
        autocomplete="off" spellcheck="false" class="pin-digit-input ${extraClass}"
        data-pin-group="${group}" data-pin-idx="${idx}"
        aria-label="${label} digit ${idx + 1}">`
    )).join('');
    return `<div class="pin-digit-row" data-pin-row="${group}">${inputs}</div>`;
  },

  showSetup() {
    this.mode = 'setup';
    this.isLocked = true;
    this.failedAttempts = 0;
    this._closeOpenAppOverlays();
    this._setShellBlocked(true);

    const overlay = this._ensureOverlay();
    overlay.classList.add('is-active');
    overlay.innerHTML = `
      <div class="pin-lock-card" id="pin-lock-card">
        <div class="pin-lock-brand">
          <div class="pin-lock-logo"><i class="fa-solid fa-cube"></i></div>
          <span class="pin-lock-brand-name">TaskForge</span>
        </div>

        <div class="pin-lock-badge is-setup">
          <i class="fa-solid fa-shield-halved"></i>
          <span>First-Time Setup</span>
        </div>

        <h1 id="pin-lock-title" class="pin-lock-title">Set Your 6-Digit PIN</h1>
        <p class="pin-lock-subtitle">
          Create a 6-digit numeric PIN to lock the entire app. You will be asked for this PIN when you open a new browser session.
        </p>

        <form id="pin-setup-form" class="pin-lock-form" novalidate>
          <div class="pin-group-block">
            <div class="pin-group-head">
              <span class="pin-group-label">New 6-digit PIN</span>
              <button type="button" class="pin-visibility-btn" id="pin-toggle-visibility" aria-pressed="false">
                <i class="fa-regular fa-eye"></i>
                <span>Show</span>
              </button>
            </div>
            ${this._buildPinBoxesHTML('new', 'New PIN')}
          </div>

          <div class="pin-group-block">
            <div class="pin-group-head">
              <span class="pin-group-label">Confirm 6-digit PIN</span>
            </div>
            ${this._buildPinBoxesHTML('confirm', 'Confirm PIN')}
          </div>

          <div class="pin-lock-error" id="pin-lock-error" role="alert" aria-live="polite" hidden></div>

          <button type="submit" class="btn btn-primary pin-lock-submit" id="pin-setup-submit">
            <i class="fa-solid fa-lock"></i>
            <span>Save PIN &amp; Open App</span>
          </button>
        </form>

        <p class="pin-lock-note">
          <i class="fa-solid fa-hard-drive"></i>
          <span>Stored exclusively in this browser's Local Storage.</span>
        </p>
      </div>
    `;

    const form = overlay.querySelector('#pin-setup-form');
    const toggleBtn = overlay.querySelector('#pin-toggle-visibility');
    const newInputs = Array.from(overlay.querySelectorAll('[data-pin-group="new"]'));
    const confirmInputs = Array.from(overlay.querySelectorAll('[data-pin-group="confirm"]'));

    this._bindDigitGroup(newInputs, {
      onComplete: () => {
        if (confirmInputs[0]) confirmInputs[0].focus();
      }
    });
    this._bindDigitGroup(confirmInputs, {
      onPrevGroup: () => {
        const last = newInputs[newInputs.length - 1];
        if (last) last.focus();
      }
    });

    if (toggleBtn) {
      let visible = false;
      toggleBtn.addEventListener('click', () => {
        visible = !visible;
        const type = visible ? 'text' : 'password';
        [...newInputs, ...confirmInputs].forEach(inp => { inp.type = type; });
        toggleBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
        toggleBtn.innerHTML = visible
          ? '<i class="fa-regular fa-eye-slash"></i><span>Hide</span>'
          : '<i class="fa-regular fa-eye"></i><span>Show</span>';
      });
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const pin = newInputs.map(i => i.value).join('');
      const confirmPin = confirmInputs.map(i => i.value).join('');

      if (!this.PIN_REGEX.test(pin)) {
        this._showError('Please enter all 6 digits for your new PIN.');
        const firstEmpty = newInputs.find(i => !i.value) || newInputs[0];
        if (firstEmpty) firstEmpty.focus();
        return;
      }

      if (!this.PIN_REGEX.test(confirmPin)) {
        this._showError('Please re-enter all 6 digits to confirm your PIN.');
        const firstEmpty = confirmInputs.find(i => !i.value) || confirmInputs[0];
        if (firstEmpty) firstEmpty.focus();
        return;
      }

      if (pin !== confirmPin) {
        this._showError('PINs do not match. Please confirm your 6-digit PIN again.');
        confirmInputs.forEach(i => { i.value = ''; i.classList.add('is-error'); });
        this._shakeCard();
        if (confirmInputs[0]) confirmInputs[0].focus();
        return;
      }

      if (!this._savePin(pin)) {
        this._showError('Could not save PIN to Local Storage. Check browser storage settings.');
        return;
      }

      this._unlock();
      if (typeof Toast !== 'undefined') {
        Toast.success('6-digit App PIN saved to Local Storage.');
      }
    });

    setTimeout(() => {
      if (newInputs[0]) newInputs[0].focus();
    }, 30);
  },

  lock() {
    this._setSessionUnlocked(false);
    if (!this.hasPin()) {
      this.showSetup();
      return;
    }

    this.mode = 'unlock';
    this.isLocked = true;
    this.failedAttempts = 0;
    this._closeOpenAppOverlays();
    this._setShellBlocked(true);

    const overlay = this._ensureOverlay();
    overlay.classList.add('is-active');
    overlay.innerHTML = `
      <div class="pin-lock-card" id="pin-lock-card">
        <div class="pin-lock-brand">
          <div class="pin-lock-logo"><i class="fa-solid fa-cube"></i></div>
          <span class="pin-lock-brand-name">TaskForge</span>
        </div>

        <div class="pin-lock-badge">
          <i class="fa-solid fa-lock"></i>
          <span>Locked</span>
        </div>

        <h1 id="pin-lock-title" class="pin-lock-title">Enter Your 6-Digit PIN</h1>
        <p class="pin-lock-subtitle">
          TaskForge is locked. Enter your 6-digit PIN to continue to your workspace.
        </p>

        <form id="pin-unlock-form" class="pin-lock-form" novalidate>
          <div class="pin-group-block">
            ${this._buildPinBoxesHTML('unlock', 'PIN')}
          </div>

          <div class="pin-lock-error" id="pin-lock-error" role="alert" aria-live="polite" hidden></div>

          <button type="submit" class="btn btn-primary pin-lock-submit" id="pin-unlock-submit">
            <i class="fa-solid fa-unlock"></i>
            <span>Unlock App</span>
          </button>
        </form>

        <p class="pin-lock-note">
          <i class="fa-solid fa-hard-drive"></i>
          <span>Protected with a Local Storage 6-digit PIN.</span>
        </p>
      </div>
    `;

    const form = overlay.querySelector('#pin-unlock-form');
    const unlockInputs = Array.from(overlay.querySelectorAll('[data-pin-group="unlock"]'));

    const verify = () => {
      const entered = unlockInputs.map(i => i.value).join('');
      if (!this.PIN_REGEX.test(entered)) {
        this._showError('Enter all 6 digits to unlock.');
        const firstEmpty = unlockInputs.find(i => !i.value) || unlockInputs[0];
        if (firstEmpty) firstEmpty.focus();
        return;
      }

      const stored = this.getStoredPin();
      if (!stored) {
        this.showSetup();
        return;
      }

      if (entered === stored) {
        this.failedAttempts = 0;
        this._unlock();
      } else {
        this.failedAttempts += 1;
        const attemptMsg = this.failedAttempts >= 3
          ? `Incorrect PIN (Attempt ${this.failedAttempts}). Please try again.`
          : 'Incorrect PIN. Please try again.';
        this._showError(attemptMsg);
        unlockInputs.forEach(i => {
          i.value = '';
          i.classList.add('is-error');
        });
        this._shakeCard();
        if (unlockInputs[0]) unlockInputs[0].focus();
      }
    };

    this._bindDigitGroup(unlockInputs, {
      onComplete: () => verify()
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      verify();
    });

    setTimeout(() => {
      if (unlockInputs[0]) unlockInputs[0].focus();
    }, 30);
  },

  _unlock() {
    this.isLocked = false;
    this._setSessionUnlocked(true);
    this._setShellBlocked(false);
    if (this.overlayEl) {
      this.overlayEl.classList.remove('is-active');
      this.overlayEl.innerHTML = '';
    }
  },

  _clearError() {
    const errEl = this.overlayEl?.querySelector('#pin-lock-error');
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }
    this.overlayEl?.querySelectorAll('.pin-digit-input.is-error').forEach(el => {
      el.classList.remove('is-error');
    });
  },

  _showError(message) {
    const errEl = this.overlayEl?.querySelector('#pin-lock-error');
    if (errEl) {
      errEl.hidden = false;
      errEl.textContent = message;
    }
  },

  _shakeCard() {
    const card = this.overlayEl?.querySelector('#pin-lock-card');
    if (!card) return;
    card.classList.remove('is-shaking');
    void card.offsetWidth;
    card.classList.add('is-shaking');
  },

  _bindDigitGroup(inputs, options = {}) {
    inputs.forEach((input, idx) => {
      input.addEventListener('input', () => {
        this._clearError();
        const digits = String(input.value || '').replace(/\D/g, '');
        if (digits.length === 0) {
          input.value = '';
          return;
        }
        if (digits.length > 1) {
          // Handle browser autofill or rapid paste into input
          digits.split('').slice(0, inputs.length - idx).forEach((d, offset) => {
            inputs[idx + offset].value = d;
          });
          const nextIdx = Math.min(inputs.length - 1, idx + digits.length);
          inputs[nextIdx].focus();
        } else {
          input.value = digits;
          if (idx < inputs.length - 1) {
            inputs[idx + 1].focus();
          }
        }
        if (inputs.every(i => /^\d$/.test(i.value)) && typeof options.onComplete === 'function') {
          options.onComplete();
        }
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace') {
          if (input.value) {
            input.value = '';
          } else if (idx > 0) {
            inputs[idx - 1].value = '';
            inputs[idx - 1].focus();
            e.preventDefault();
          } else if (typeof options.onPrevGroup === 'function') {
            options.onPrevGroup();
            e.preventDefault();
          }
        } else if (e.key === 'ArrowLeft' && idx > 0) {
          inputs[idx - 1].focus();
          e.preventDefault();
        } else if (e.key === 'ArrowRight' && idx < inputs.length - 1) {
          inputs[idx + 1].focus();
          e.preventDefault();
        }
      });

      input.addEventListener('paste', (e) => {
        e.preventDefault();
        this._clearError();
        const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
        const digits = text.replace(/\D/g, '').slice(0, inputs.length);
        if (!digits) return;
        inputs.forEach((el, i) => { el.value = digits[i] || ''; });
        const focusIdx = Math.min(inputs.length - 1, digits.length);
        inputs[focusIdx].focus();
        if (digits.length === inputs.length && typeof options.onComplete === 'function') {
          options.onComplete();
        }
      });

      input.addEventListener('focus', () => {
        input.select();
      });
    });
  },

  openChangePinModal() {
    if (typeof Modal === 'undefined') return;
    if (!this.hasPin()) {
      this.showSetup();
      return;
    }

    const bodyHTML = `
      <form id="change-pin-form" class="pin-change-form" novalidate>
        <p class="pin-change-intro">
          Enter your current 6-digit PIN and choose a new 6-digit numeric PIN. For security, your existing PIN is never displayed inside the app — it can only be viewed in browser Local Storage.
        </p>
        <div class="form-group">
          <label class="form-label" for="pin-current-input">Current 6-digit PIN</label>
          <input type="password" id="pin-current-input" class="form-input pin-modal-input" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">
        </div>
        <div class="form-group">
          <label class="form-label" for="pin-new-input">New 6-digit PIN</label>
          <input type="password" id="pin-new-input" class="form-input pin-modal-input" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">
        </div>
        <div class="form-group">
          <label class="form-label" for="pin-confirm-input">Confirm New 6-digit PIN</label>
          <input type="password" id="pin-confirm-input" class="form-input pin-modal-input" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="••••••">
        </div>
        <div class="pin-lock-error" id="pin-change-error" role="alert" hidden></div>
      </form>
    `;

    Modal.open({
      title: '<i class="fa-solid fa-key"></i> Change 6-Digit App PIN',
      body: bodyHTML,
      size: 'md',
      footerButtons: [
        { text: 'Cancel', class: 'btn-secondary', onClick: () => Modal.close() },
        {
          text: '<i class="fa-solid fa-check"></i> Update PIN',
          class: 'btn-primary',
          onClick: () => {
            const curEl = document.getElementById('pin-current-input');
            const newEl = document.getElementById('pin-new-input');
            const confEl = document.getElementById('pin-confirm-input');
            const errEl = document.getElementById('pin-change-error');

            const showErr = (msg) => {
              if (errEl) {
                errEl.hidden = false;
                errEl.textContent = msg;
              }
            };

            const cur = (curEl?.value || '').trim();
            const next = (newEl?.value || '').trim();
            const conf = (confEl?.value || '').trim();

            if (!this.PIN_REGEX.test(cur)) return showErr('Current PIN must be exactly 6 digits.');
            if (cur !== this.getStoredPin()) return showErr('Current PIN is incorrect.');
            if (!this.PIN_REGEX.test(next)) return showErr('New PIN must be exactly 6 digits.');
            if (next !== conf) return showErr('New PIN and confirmation do not match.');

            if (!this._savePin(next)) {
              return showErr('Could not save PIN to Local Storage.');
            }

            Modal.close();
            if (typeof Toast !== 'undefined') Toast.success('App PIN updated in Local Storage.');
          }
        }
      ]
    });

    ['pin-current-input', 'pin-new-input', 'pin-confirm-input'].forEach(id => {
      const inp = document.getElementById(id);
      if (inp) {
        inp.addEventListener('input', () => {
          inp.value = inp.value.replace(/\D/g, '').slice(0, 6);
          const errEl = document.getElementById('pin-change-error');
          if (errEl) errEl.hidden = true;
        });
      }
    });
    document.getElementById('pin-current-input')?.focus();
  }
};
