import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/*
 * Thin React wrapper around the vanilla hcg-modal.
 *
 * It does NOT reimplement the modal. It reuses all of the vanilla behavior
 * (backdrop, Esc, focus trap, body scroll lock, stacking, back-button close)
 * and renders your React children into the modal body through a portal, so you
 * get a single source of truth.
 *
 * Requirements: the vanilla hcg-modal.js (which defines window.hcgModal) and
 * hcg-modal.css must be loaded on the page.
 *
 * Usage:
 *   <HcgModal open={isOpen} onClose={() => setOpen(false)} title="Edit profile">
 *     <MyForm />
 *   </HcgModal>
 *
 * Any other vanilla option (size, width, position, scroll, closeOnEsc,
 * closeOnBackdrop, closeOnBackButton, showClose, className, ariaLabel, ...) can
 * be passed as a prop and is forwarded to hcgModal(). `content` and `box` are
 * managed by the wrapper and should not be passed.
 */
export default function HcgModal({ open, onClose, title, children, ...options }) {
    // - Stable host node that React portals children into. The vanilla modal
    //   moves this node into its body, so React keeps owning the children while
    //   the modal owns the chrome around them.
    const hostRef = useRef(null);
    if (hostRef.current === null && typeof document !== 'undefined') {
        hostRef.current = document.createElement('div');
    }

    const instanceRef = useRef(null);

    // - Always call the latest onClose without re-running the open effect.
    const onCloseRef = useRef(onClose);
    useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

    // - Open / close the vanilla modal in step with the `open` prop. Options are
    //   read once at open time.
    const optionsRef = useRef(options);
    optionsRef.current = options;
    useEffect(() => {
        if (!open) return undefined;
        const factory = typeof window !== 'undefined' && window.hcgModal;
        if (!factory) {
            // eslint-disable-next-line no-console
            console.error('[HcgModal] window.hcgModal not found - load hcg-modal.js first.');
            return undefined;
        }
        const m = factory({
            ...optionsRef.current,
            title,
            content: hostRef.current,
            onClose: () => { if (onCloseRef.current) onCloseRef.current(); }
        });
        instanceRef.current = m;
        m.open();
        return () => {
            instanceRef.current = null;
            m.close();
        };
        // - Intentionally keyed on `open` only; other options are read at open.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    // - Live-update the title while the modal is open.
    useEffect(() => {
        if (open && instanceRef.current) instanceRef.current.setTitle(title || '');
    }, [title, open]);

    if (!open || !hostRef.current) return null;
    return createPortal(children, hostRef.current);
}
