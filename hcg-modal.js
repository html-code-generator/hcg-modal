/*!
 * hcg-modal - Vanilla JavaScript popup modal
 * HTML Code Generator (https://www.html-code-generator.com/javascript/modal-popup-library)
 * License: MIT
 */
(function (global) {
    'use strict';

    // - Stack of currently open modals, oldest first. The last item is the
    //   topmost layer. Used for body scroll lock, z-index layering, and to
    //   route Esc / focus-trap only to the topmost modal.
    const stack = [];

    // - Base z-index for the first layer; each stacked modal sits above the
    //   previous one. Keep in sync with --hcg-modal-z in hcg-modal.css.
    const Z_BASE = 9999;
    const Z_STEP = 10;

    // - Allowed option values, used to fall back when an unknown value is given
    //   so we never emit a dead class like hcg-modal--giant.
    const SIZES = ['small', 'medium', 'large', 'fullscreen'];
    const POSITIONS = ['center', 'top', 'bottom'];
    const BUTTON_TYPES = ['primary', 'secondary', 'danger'];

    function oneOf(value, list, fallback) {
        if (typeof value !== 'string') return fallback;
        const normalized = value.toLowerCase();
        return list.indexOf(normalized) !== -1 ? normalized : fallback;
    }

    // - Keep stacked modals' z-indices contiguous and correct, even after a
    //   middle modal is closed, so a newly opened modal never collides.
    function updateStackZIndices() {
        for (let i = 0; i < stack.length; i++) {
            if (stack[i]._overlay) {
                stack[i]._overlay.style.zIndex = Z_BASE + i * Z_STEP;
            }
        }
    }

    // - Back button handling. A single shared popstate listener (added once,
    //   lazily) closes the topmost modal, so one back press closes one layer.
    //   suppressPop counts popstate events we trigger ourselves via
    //   history.back() during a manual close, so those do not close a modal.
    let popListenerAdded = false;
    let suppressPop = 0;

    function onModalPopState() {
        if (suppressPop > 0) {
            suppressPop--;
            return;
        }
        // - Close the topmost modal that actually pushed a history entry, not
        //   just whatever is visually on top. A back press pops the most recent
        //   pushed entry, so a modal that never opted into closeOnBackButton must
        //   not be closed by another modal's entry.
        for (let i = stack.length - 1; i >= 0; i--) {
            // - If the topmost modal is mid-close (e.g. awaiting an async
            //   beforeClose), ignore this back press so we don't close a lower
            //   modal underneath it.
            if (stack[i]._closing) return;
            if (stack[i]._isOpen && stack[i]._pushedState) {
                // - The back press already popped this entry, so clear the flag
                //   to avoid a redundant history.back() in close().
                stack[i]._pushedState = false;
                stack[i].close('back');
                return;
            }
        }
    }

    const FOCUSABLE = [
        'a[href]',
        'button:not([disabled])',
        'input:not([disabled]):not([type="hidden"])',
        'select:not([disabled])',
        'textarea:not([disabled])',
        '[tabindex]:not([tabindex="-1"])'
    ].join(',');

    let uid = 0;

    // - Longest transition (duration + delay) on an element, in milliseconds.
    //   Used to know when to remove a closing modal from the DOM. Returns 0 when
    //   there is no transition (e.g. under prefers-reduced-motion).
    function transitionMs(el) {
        const cs = global.getComputedStyle(el);
        const durs = (cs.transitionDuration || '0s').split(',');
        const dels = (cs.transitionDelay || '0s').split(',');
        // - getComputedStyle is spec'd to return seconds, but parse defensively
        //   so a stray 'ms' value never becomes a 200000ms removal delay.
        const toMs = function (v) {
            const n = parseFloat(v) || 0;
            return v.indexOf('ms') !== -1 ? n : n * 1000;
        };
        let max = 0;
        for (let i = 0; i < durs.length; i++) {
            const total = toMs(durs[i] || '0s') + toMs(dels[i] || '0s');
            if (total > max) max = total;
        }
        return max;
    }

    function HcgModal(options) {
        const o = options || {};

        this._opts = {
            title: o.title || '',
            content: o.content != null ? o.content : '',
            size: oneOf(o.size, SIZES, 'medium'),
            // - Optional custom width: number (px) or any CSS length string.
            //   Overrides the size preset's width.
            width: (typeof o.width === 'number' && isFinite(o.width)) ? o.width + 'px'
                : (typeof o.width === 'string' && o.width) ? o.width : null,
            position: oneOf(o.position, POSITIONS, 'center'),
            // - true (default): header/footer pinned, only the body scrolls.
            //   false: the whole dialog scrolls within the overlay.
            scrollBody: o.scrollBody !== false,
            closeOnBackdrop: o.closeOnBackdrop !== false,
            closeOnEsc: o.closeOnEsc !== false,
            closeOnBackButton: o.closeOnBackButton === true,
            showClose: o.showClose !== false,
            className: o.className || '',
            // - Accessible name for screen readers, useful for headerless modals.
            ariaLabel: o.ariaLabel || '',
            ariaLabelledBy: o.ariaLabelledBy || '',
            // - Use your own box (DOM node or HTML string) as the whole dialog.
            //   When set, title / content / buttons / showClose are ignored.
            box: o.box != null ? o.box : null,
            buttons: Array.isArray(o.buttons) ? o.buttons : null,
            // - Called before any close with the reason; return false (or a
            //   Promise resolving false) to cancel the close.
            beforeClose: typeof o.beforeClose === 'function' ? o.beforeClose : null,
            // - Auto-close after N ms; optional shrinking progress bar.
            timer: (typeof o.timer === 'number' && isFinite(o.timer) && o.timer > 0) ? o.timer : 0,
            timerProgressBar: o.timerProgressBar === true,
            // - Enter triggers the primary footer button (ignored in a textarea).
            confirmOnEnter: o.confirmOnEnter === true,
            onOpen: typeof o.onOpen === 'function' ? o.onOpen : null,
            onClose: typeof o.onClose === 'function' ? o.onClose : null
        };

        this._id = 'hcg-modal-' + (++uid);
        this._built = false;
        this._isOpen = false;
        this._lastFocus = null;
        this._closeTimer = null;
        this._pushedState = false;
        this._mouseDownOnOverlay = false;
        // - Promise / result-value support.
        this._result = undefined;
        this._resolve = null;
        this._resultPromise = null;
        // - Auto-close timer state.
        this._timer = null;
        this._timerBar = null;
        this._timerDeadline = 0;
        this._timerRemaining = 0;
        this._primaryBtn = null;
        this._closing = false;

        // - Bound handlers so they can be added and removed reliably.
        this._onKeydown = this._onKeydown.bind(this);
        this._onOverlayClick = this._onOverlayClick.bind(this);
        this._onOverlayMouseDown = this._onOverlayMouseDown.bind(this);
        this._onDialogClick = this._onDialogClick.bind(this);
    }

    HcgModal.prototype._build = function () {
        const opts = this._opts;

        const overlay = document.createElement('div');
        overlay.className = 'hcg-modal hcg-modal--' + opts.size +
            ' hcg-modal--pos-' + opts.position +
            // - Default (scrollBody true) needs no class; only the whole-dialog
            //   scroll mode gets a modifier.
            (opts.scrollBody ? '' : ' hcg-modal--scroll-all') +
            (opts.className ? ' ' + opts.className : '');
        if (opts.width) overlay.style.setProperty('--hcg-modal-width', opts.width);

        const dialog = document.createElement('div');
        dialog.className = 'hcg-modal-dialog';
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        dialog.setAttribute('tabindex', '-1');
        // - Accessible name. aria-labelledby (explicit, or the built-in title set
        //   below) takes precedence; aria-label is a fallback for headerless modals.
        if (opts.ariaLabelledBy) dialog.setAttribute('aria-labelledby', opts.ariaLabelledBy);
        else if (opts.ariaLabel) dialog.setAttribute('aria-label', opts.ariaLabel);
        // - Delegated close: any .close / [data-hcg-close] inside the dialog closes
        //   the modal. Avoids per-element listeners that leak across reused nodes.
        dialog.addEventListener('click', this._onDialogClick);

        // - Custom box mode: use the supplied element / HTML as the entire dialog
        //   and skip the built-in header / body / footer.
        if (opts.box != null) {
            dialog.classList.add('hcg-modal-dialog--box');
            this._bodyEl = dialog;
            this._setContent(opts.box);
            overlay.appendChild(dialog);
            overlay.addEventListener('mousedown', this._onOverlayMouseDown);
            overlay.addEventListener('click', this._onOverlayClick);
            this._overlay = overlay;
            this._dialog = dialog;
            this._built = true;
            return;
        }

        // - Header (only when there is a title or a close button).
        if (opts.title || opts.showClose) {
            const header = document.createElement('div');
            header.className = 'hcg-modal-header';

            if (opts.title) {
                const titleEl = document.createElement('div');
                titleEl.className = 'hcg-modal-title';
                titleEl.id = this._id + '-title';
                titleEl.innerHTML = opts.title;
                dialog.setAttribute('aria-labelledby', titleEl.id);
                header.appendChild(titleEl);
            }

            if (opts.showClose) {
                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className = 'hcg-modal-close';
                closeBtn.setAttribute('aria-label', 'Close');
                closeBtn.innerHTML =
                    '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">' +
                    '<path fill="currentColor" d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 ' +
                    '5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"></path></svg>';
                const self = this;
                closeBtn.addEventListener('click', function () { self.close('close-button'); });
                header.appendChild(closeBtn);
            }

            dialog.appendChild(header);
        }

        // - Body.
        const body = document.createElement('div');
        body.className = 'hcg-modal-body';
        dialog.appendChild(body);
        this._bodyEl = body;
        this._setContent(opts.content);

        // - Footer with action buttons.
        if (opts.buttons && opts.buttons.length) {
            const footer = document.createElement('div');
            footer.className = 'hcg-modal-footer';
            const self = this;
            opts.buttons.forEach(function (b) {
                const type = oneOf(b.type, BUTTON_TYPES, 'secondary');
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'hcg-modal-btn hcg-modal-btn--' + type;
                btn.textContent = b.text != null ? b.text : '';
                btn.addEventListener('click', function () {
                    // - Record the resolve value (if any) so opened() resolves with it.
                    if ('value' in b) self._result = b.value;
                    if (typeof b.onClick === 'function') {
                        b.onClick(self);
                    } else {
                        self.close('button');
                    }
                });
                // - Remember the first primary button for Enter-to-confirm.
                if (type === 'primary' && !self._primaryBtn) self._primaryBtn = btn;
                footer.appendChild(btn);
            });
            dialog.appendChild(footer);
        }

        // - Optional auto-close progress bar (filled visually via CSS width).
        if (opts.timer && opts.timerProgressBar) {
            const bar = document.createElement('div');
            bar.className = 'hcg-modal-timer-bar';
            dialog.appendChild(bar);
            this._timerBar = bar;
        }

        overlay.appendChild(dialog);
        // - Track where the press started so a text selection that begins inside
        //   the dialog and ends on the backdrop does not close the modal.
        overlay.addEventListener('mousedown', this._onOverlayMouseDown);
        overlay.addEventListener('click', this._onOverlayClick);

        this._overlay = overlay;
        this._dialog = dialog;
        this._built = true;
    };

    HcgModal.prototype._setContent = function (content) {
        const body = this._bodyEl;
        if (!body) return;
        body.innerHTML = '';
        // - Accept any DOM node (HTMLElement, SVG, Text, DocumentFragment);
        //   otherwise treat the value as an HTML string.
        if (content instanceof global.Node) {
            // - Reveal a node hidden with the `hidden` attribute or an inline
            //   display:none, so a hidden template just works when shown.
            if (content instanceof global.HTMLElement) {
                content.hidden = false;
                if (content.style.display === 'none') content.style.display = '';
            }
            body.appendChild(content);
        } else {
            body.innerHTML = content != null ? content : '';
        }
    };

    HcgModal.prototype._onDialogClick = function (e) {
        // - Delegated close: walk up from the click target to the dialog. Any
        //   .close or [data-hcg-close] element in between closes the modal. This
        //   handles dynamically added content and avoids per-element listeners
        //   that would leak when a DOM node is reused across modal instances.
        let el = e.target;
        while (el && el !== this._dialog) {
            if (el.nodeType === 1 &&
                (el.classList.contains('close') || el.hasAttribute('data-hcg-close'))) {
                this.close('close-button');
                return;
            }
            el = el.parentNode;
        }
    };

    HcgModal.prototype._onOverlayMouseDown = function (e) {
        this._mouseDownOnOverlay = (e.target === this._overlay);
    };

    HcgModal.prototype._onOverlayClick = function (e) {
        // - Close only when both the press and the release happened on the
        //   backdrop itself, so dragging a text selection out of the dialog
        //   does not dismiss the modal.
        const onOverlay = e.target === this._overlay && this._mouseDownOnOverlay;
        this._mouseDownOnOverlay = false;
        if (this._opts.closeOnBackdrop && onOverlay) {
            this.close('backdrop');
        }
    };

    HcgModal.prototype._onKeydown = function (e) {
        // - Only the topmost modal reacts to keys, so Esc closes the top layer
        //   (C, then B, then A) and the focus trap stays within it.
        if (stack[stack.length - 1] !== this) return;

        if (this._opts.closeOnEsc && (e.key === 'Escape' || e.key === 'Esc')) {
            e.preventDefault();
            this.close('escape');
            return;
        }
        // - Enter triggers the primary footer button, but never when focus is on
        //   an element that handles Enter itself (textarea = newline; buttons,
        //   links and button-like inputs = activate the focused element).
        if (e.key === 'Enter' && this._opts.confirmOnEnter && this._primaryBtn) {
            const ae = document.activeElement;
            // - Let editable regions keep Enter (newline), like a textarea.
            if (ae && ae.isContentEditable) return;
            if (ae && ae.tagName) {
                const tag = ae.tagName.toLowerCase();
                if (tag === 'textarea' || tag === 'button' || tag === 'a') return;
                if (tag === 'input' &&
                    ['button', 'submit', 'reset', 'file'].indexOf(ae.type) !== -1) return;
                const role = ae.getAttribute && ae.getAttribute('role');
                if (role === 'button' || role === 'link') return;
            }
            e.preventDefault();
            this._primaryBtn.click();
            return;
        }
        if (e.key === 'Tab') {
            this._trapFocus(e);
        }
    };

    HcgModal.prototype._trapFocus = function (e) {
        // - Only visible focusables, so Tab never lands on a hidden element.
        const nodes = Array.prototype.slice
            .call(this._dialog.querySelectorAll(FOCUSABLE))
            .filter(function (el) {
                return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
            });
        if (!nodes.length) {
            e.preventDefault();
            this._dialog.focus();
            return;
        }
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement;

        // - If focus has escaped the dialog entirely, pull it back inside.
        if (!this._dialog.contains(active)) {
            e.preventDefault();
            first.focus();
            return;
        }

        if (e.shiftKey && (active === first || active === this._dialog)) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && active === last) {
            e.preventDefault();
            first.focus();
        }
    };

    HcgModal.prototype.open = function () {
        if (this._isOpen) return this;
        if (this._closeTimer) {
            clearTimeout(this._closeTimer);
            this._closeTimer = null;
        }
        // - Reset the resolve value for this open cycle.
        this._result = undefined;
        if (!this._built) this._build();

        this._lastFocus = document.activeElement;
        document.body.appendChild(this._overlay);

        // - Push onto the stack and place this modal on its own layer above
        //   any modal opened before it.
        stack.push(this);
        // - Reindex so every open modal has a correct, collision-free z-index.
        updateStackZIndices();
        // - Before hiding the scrollbar, measure its width and expose it as a CSS
        //   variable. The stylesheet uses it to pad the body (and the overlay in the
        //   default scroll mode) by the same amount, so removing the scrollbar does not
        //   widen the layout and shift the page and the centered modal. Only the first
        //   modal locks, so only it needs to measure.
        if (stack.length === 1) {
            const sbw = global.innerWidth - document.documentElement.clientWidth;
            document.documentElement.style.setProperty('--hcg-modal-sbw', (sbw > 0 ? sbw : 0) + 'px');
        }
        // - Lock scroll on both <html> and <body> (body alone is unreliable on iOS).
        document.documentElement.classList.add('hcg-modal-open');
        document.body.classList.add('hcg-modal-open');

        // - Bubble phase so inputs / widgets inside the modal can handle Esc
        //   first and call stopPropagation() to keep the modal open.
        document.addEventListener('keydown', this._onKeydown, false);

        // - Optionally intercept the browser/mobile back button: push a history
        //   entry now, so a back press pops it and fires popstate (which closes
        //   the topmost modal) instead of navigating away from the page. A single
        //   shared listener handles all modals, so one press closes one layer.
        if (this._opts.closeOnBackButton && global.history && global.history.pushState) {
            // - pushState can throw (e.g. sandboxed contexts); fail soft so the
            //   modal still opens, just without back-button handling.
            try {
                if (!popListenerAdded) {
                    global.addEventListener('popstate', onModalPopState);
                    popListenerAdded = true;
                }
                global.history.pushState({ hcgModal: this._id }, '');
                this._pushedState = true;
            } catch (err) {
                this._pushedState = false;
            }
        }

        // - Force a reflow so the hidden start state is committed, then add the
        //   visible class so the transition runs. This is more reliable than
        //   requestAnimationFrame, which is throttled in backgrounded tabs.
        void this._overlay.offsetWidth;
        this._overlay.classList.add('hcg-modal--visible');

        this._isOpen = true;

        // - Move focus into the dialog (first focusable, else dialog itself).
        const focusable = this._dialog.querySelector(FOCUSABLE);
        (focusable || this._dialog).focus();

        // - Start the auto-close timer (and its progress bar) if configured.
        if (this._opts.timer) this._startTimer(this._opts.timer);

        if (this._opts.onOpen) this._opts.onOpen(this);
        return this;
    };

    // - Open and return a Promise that resolves when the modal closes, to the
    //   clicked button's `value` (or undefined when dismissed).
    HcgModal.prototype.opened = function () {
        if (!this._resultPromise) {
            const self = this;
            this._resultPromise = new Promise(function (resolve) { self._resolve = resolve; });
        }
        this.open();
        return this._resultPromise;
    };

    HcgModal.prototype._startTimer = function (ms) {
        const self = this;
        this._clearTimer();
        this._timerRemaining = ms;
        this._timerDeadline = Date.now() + ms;
        this._timer = setTimeout(function () { self.close('timer'); }, ms);
        const bar = this._timerBar;
        if (bar) {
            bar.style.transition = 'none';
            // - Only snap to full on a fresh start; on resume keep the frozen
            //   width so the bar doesn't jump back and speed up.
            if (ms === this._opts.timer) bar.style.width = '100%';
            void bar.offsetWidth;                       // commit current state
            bar.style.transition = 'width ' + ms + 'ms linear';
            bar.style.width = '0%';
        }
        // - Pause while the pointer is over the dialog, resume on leave.
        if (!this._timerHoverBound) {
            this._timerHoverBound = true;
            this._dialog.addEventListener('mouseenter', function () { self._pauseTimer(); });
            this._dialog.addEventListener('mouseleave', function () {
                if (self._isOpen && self._timerRemaining > 0) self._startTimer(self._timerRemaining);
            });
        }
    };

    HcgModal.prototype._pauseTimer = function () {
        if (!this._timer) return;
        clearTimeout(this._timer);
        this._timer = null;
        this._timerRemaining = Math.max(0, this._timerDeadline - Date.now());
        const bar = this._timerBar;
        if (bar) {
            // - Freeze using a responsive percentage (no layout reflow, and it
            //   stays correct if the window is resized while paused).
            const pct = (this._timerRemaining / this._opts.timer) * 100;
            bar.style.transition = 'none';
            bar.style.width = pct + '%';
        }
    };

    HcgModal.prototype._clearTimer = function () {
        if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    };

    HcgModal.prototype.close = function (reason) {
        if (!this._isOpen || this._closing) return this;

        // - Consult beforeClose (may be async). Returning false cancels the close.
        if (this._opts.beforeClose) {
            const self = this;
            this._closing = true;
            this._pauseTimer();                         // do not auto-close during the prompt
            // - Keep the modal open and usable when the guard says false OR
            //   throws/rejects, so a faulty beforeClose can never lock it shut.
            const stayOpen = function () {
                self._closing = false;
                if (self._opts.timer && self._timerRemaining > 0) self._startTimer(self._timerRemaining);
                if (reason === 'back') self._repushHistory();
            };
            Promise.resolve()
                .then(function () { return self._opts.beforeClose(reason || 'api'); })
                .then(function (ok) {
                    self._closing = false;
                    if (ok === false) { stayOpen(); return; }
                    self._doClose(reason);
                })
                .catch(function () { stayOpen(); });
            return this;
        }

        this._doClose(reason);
        return this;
    };

    HcgModal.prototype._repushHistory = function () {
        if (!this._opts.closeOnBackButton || this._pushedState) return;
        if (!(global.history && global.history.pushState)) return;
        try {
            if (!popListenerAdded) {
                global.addEventListener('popstate', onModalPopState);
                popListenerAdded = true;
            }
            global.history.pushState({ hcgModal: this._id }, '');
            this._pushedState = true;
        } catch (err) { /* ignore */ }
    };

    HcgModal.prototype._doClose = function () {
        if (!this._isOpen) return this;
        this._isOpen = false;
        this._clearTimer();

        document.removeEventListener('keydown', this._onKeydown, false);
        this._overlay.classList.remove('hcg-modal--visible');

        // - If we pushed a history entry and the modal is being closed by the UI
        //   (X, Esc, backdrop) rather than the back button, pop that entry so the
        //   browser history stays clean. Flag the resulting popstate as one we
        //   triggered, so onModalPopState ignores it instead of closing a lower
        //   modal. When closed by the back button the entry is already gone and
        //   _pushedState was cleared in onModalPopState.
        if (this._pushedState) {
            this._pushedState = false;
            suppressPop++;
            global.history.back();
        }

        const idx = stack.indexOf(this);
        if (idx !== -1) stack.splice(idx, 1);
        updateStackZIndices();

        const self = this;
        const remove = function () {
            if (self._overlay && self._overlay.parentNode) {
                self._overlay.parentNode.removeChild(self._overlay);
            }
            // - Release the scroll lock and scrollbar-width compensation only after the
            //   close animation, so the page does not visibly shift back while the modal
            //   is still fading out. Re-check the stack in case another modal opened (or
            //   this layer was not the last) during the transition.
            if (stack.length === 0) {
                document.documentElement.classList.remove('hcg-modal-open');
                document.body.classList.remove('hcg-modal-open');
                document.documentElement.style.removeProperty('--hcg-modal-sbw');
            }
            self._closeTimer = null;
        };
        // - Remove from the DOM after the CSS close transition (if any) finishes,
        //   so a className-driven animation can play out before teardown.
        const wait = Math.max(transitionMs(this._overlay), transitionMs(this._dialog));
        this._closeTimer = setTimeout(remove, wait);

        // - Move focus into the new topmost modal if one is still open, so a
        //   background close does not steal focus to an element behind it.
        //   Only when the stack is empty do we restore the pre-open focus.
        if (stack.length > 0) {
            const top = stack[stack.length - 1];
            const f = top._dialog.querySelector(FOCUSABLE) || top._dialog;
            f.focus();
        } else if (this._lastFocus && typeof this._lastFocus.focus === 'function') {
            this._lastFocus.focus();
        }

        if (this._opts.onClose) this._opts.onClose(this);

        // - Resolve the opened() promise with the recorded result value.
        if (this._resolve) {
            const resolve = this._resolve;
            const value = this._result;
            this._resolve = null;
            this._resultPromise = null;
            resolve(value);
        }
        return this;
    };

    HcgModal.prototype.setContent = function (content) {
        this._opts.content = content;
        if (this._built) this._setContent(content);
        return this;
    };

    HcgModal.prototype.setTitle = function (title) {
        this._opts.title = title;
        if (!this._built) return this;

        let titleEl = this._dialog.querySelector('.hcg-modal-title');
        if (!titleEl) {
            // - Nothing to create if clearing a title that was never there.
            if (title == null || title === '') return this;
            // - Build the title element (and a header to hold it, if needed).
            let header = this._dialog.querySelector('.hcg-modal-header');
            if (!header) {
                header = document.createElement('div');
                header.className = 'hcg-modal-header';
                this._dialog.insertBefore(header, this._dialog.firstChild);
            }
            titleEl = document.createElement('div');
            titleEl.className = 'hcg-modal-title';
            titleEl.id = this._id + '-title';
            header.insertBefore(titleEl, header.firstChild);
            this._dialog.setAttribute('aria-labelledby', titleEl.id);
        }
        titleEl.innerHTML = title != null ? title : '';
        return this;
    };

    HcgModal.prototype.isOpen = function () {
        return this._isOpen;
    };

    HcgModal.prototype.destroy = function () {
        if (this._closeTimer) clearTimeout(this._closeTimer);
        this._clearTimer();
        document.removeEventListener('keydown', this._onKeydown, false);
        if (this._pushedState) {
            this._pushedState = false;
            suppressPop++;
            global.history.back();
        }
        if (this._overlay && this._overlay.parentNode) {
            this._overlay.parentNode.removeChild(this._overlay);
        }
        const idx = stack.indexOf(this);
        if (idx !== -1) stack.splice(idx, 1);
        updateStackZIndices();
        if (stack.length === 0) {
            document.documentElement.classList.remove('hcg-modal-open');
            document.body.classList.remove('hcg-modal-open');
            document.documentElement.style.removeProperty('--hcg-modal-sbw');
        }
        this._isOpen = false;
        this._built = false;
        this._overlay = null;
        this._dialog = null;
        this._bodyEl = null;
        this._timerBar = null;
        this._primaryBtn = null;
        // - Settle any pending opened() promise so awaiters do not hang.
        if (this._resolve) {
            const resolve = this._resolve;
            this._resolve = null;
            this._resultPromise = null;
            resolve(this._result);
        }
    };

    function hcgModal(options) {
        return new HcgModal(options);
    }

    hcgModal.version = '1.0.0';

    global.hcgModal = hcgModal;

})(typeof window !== 'undefined' ? window : this);
