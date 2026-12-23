/** Shared progressive-enhancement dismissal controller for BrandHeader <details class="tb-menu">.
 * Keeps native <details>/<summary> disclosure intact when JavaScript is unavailable.
 */
export function attachMenu(root) {
  const details = root.matches?.('details.tb-menu') ? root : root.querySelector('details.tb-menu');
  if (!details) return () => {};
  const doc = details.ownerDocument, win = doc.defaultView;
  const summary = details.querySelector(':scope > summary') || details.querySelector('summary');
  const panel = details.querySelector('.tb-menu-panel');
  const close = (restore = false) => {
    if (!details.open) return;
    details.open = false;
    if (restore && summary) summary.focus();
  };
  const onKeyDown = event => {
    if (event.key !== 'Escape' || !details.open) return;
    event.preventDefault();
    const active = doc.activeElement;
    close(Boolean(active && details.contains(active)));
  };
  const onFocusOut = event => {
    if (details.open && event.relatedTarget && !details.contains(event.relatedTarget)) close();
  };
  const onPointerDown = event => {
    if (details.open && !details.contains(event.target)) close();
  };
  const onClick = event => {
    if (!details.open) return;
    const link = event.target?.closest?.('a[href]');
    if (link && panel?.contains(link)) close();
  };
  const hasTools = Boolean(details.closest?.('.tb-header-row')?.querySelector?.(':scope > .tb-tools'));
  const media = win?.matchMedia?.(hasTools ? '(min-width: 1500px)' : '(min-width: 1200px)');
  const onMediaChange = event => { if (event.matches) close(); };
  doc.addEventListener('keydown', onKeyDown);
  doc.addEventListener('pointerdown', onPointerDown);
  details.addEventListener('focusout', onFocusOut);
  details.addEventListener('click', onClick);
  if (media) {
    if (media.matches) close();
    if (typeof media.addEventListener === 'function') media.addEventListener('change', onMediaChange);
    else if (typeof media.addListener === 'function') media.addListener(onMediaChange);
  }
  details.setAttribute?.('data-tb-menu-ready', 'true');
  return () => {
    details.removeAttribute?.('data-tb-menu-ready');
    doc.removeEventListener('keydown', onKeyDown);
    doc.removeEventListener('pointerdown', onPointerDown);
    details.removeEventListener('focusout', onFocusOut);
    details.removeEventListener('click', onClick);
    if (media) {
      if (typeof media.removeEventListener === 'function') media.removeEventListener('change', onMediaChange);
      else if (typeof media.removeListener === 'function') media.removeListener(onMediaChange);
    }
  };
}
