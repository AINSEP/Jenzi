// A chat link can point at what is already on screen (the board you are looking at). Nothing changes
// then, so the click looks broken. Every in-app chat link rings the page it lands on.

/**
 * @param {Document} document
 * @returns {() => void} stops listening
 */
export function ringPageOnChatLink(document) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const panel = () => document.querySelector('.jini-admin-content');
  const ring = () => {
    const page = panel();
    if (!page) return;
    clearTimeout(timer);
    page.removeAttribute('data-arrived');
    page.getBoundingClientRect(); // so a second click starts the ring again
    page.setAttribute('data-arrived', '');
    timer = setTimeout(() => page.removeAttribute('data-arrived'), 1400);
  };
  /** @param {MouseEvent} event */
  const onClick = event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('.admin-chat-dock a[href]') : null;
    const href = link?.getAttribute('href');
    if (link?.getAttribute('target') === '_blank' || !href?.startsWith('/') || href.startsWith('//')) return;
    setTimeout(ring); // after the link's own handler has opened the page
  };
  document.addEventListener('click', onClick, true);
  return () => {
    document.removeEventListener('click', onClick, true);
    clearTimeout(timer);
    panel()?.removeAttribute('data-arrived');
  };
}
