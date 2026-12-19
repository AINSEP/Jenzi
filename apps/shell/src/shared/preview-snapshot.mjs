/**
 * Serialized into the opaque preview. Only painted state travels over the private
 * reply port. The capture host rebuilds plain nodes without loading app markup.
 */
export function previewSnapshot() {
  const properties = ('display position inset z-index float clear visibility opacity overflow box-sizing width height '
    + 'min-width min-height max-width max-height margin padding border border-radius outline box-shadow background-color '
    + 'background-image background-position background-size background-repeat color font font-size line-height text-align '
    + 'text-indent text-decoration text-transform text-shadow letter-spacing word-spacing white-space overflow-wrap '
    + 'word-break vertical-align direction writing-mode flex flex-direction flex-wrap align-items align-content align-self '
    + 'justify-content justify-items justify-self order gap grid-template-columns grid-template-rows grid-column grid-row '
    + 'object-fit object-position transform transform-origin filter clip-path').split(' ');
  /** @param {CSSStyleDeclaration} style */
  function appearance(style) {
    return properties.map(key => {
      const value = style.getPropertyValue(key);
      return value && !value.includes('url(') ? key + ':' + value + ';' : '';
    }).join('');
  }
  /** @param {Element} node */
  function content(node) {
    if (node instanceof HTMLInputElement) {
      if (['password', 'file', 'hidden'].includes(node.type)) return '';
      if (['checkbox', 'radio'].includes(node.type)) return node.checked ? '☑' : '☐';
      return node.value || node.placeholder;
    }
    if (node instanceof HTMLTextAreaElement) return node.value || node.placeholder;
    if (node instanceof HTMLSelectElement) return node.selectedOptions[0]?.text ?? '';
    if (node instanceof HTMLCanvasElement || node instanceof HTMLImageElement) return pixels(node);
  }
  /** @param {HTMLCanvasElement | HTMLImageElement} node */
  function pixels(node) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(4000, Math.ceil(node.getBoundingClientRect().width));
      canvas.height = Math.min(4000, Math.ceil(node.getBoundingClientRect().height));
      canvas.getContext('2d')?.drawImage(node, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } catch { return ''; } // A cross-origin image must not escape the browser's canvas protections.
  }
  /** @type {unknown[][]} */
  const nodes = [];
  /** @param {Node} node @param {number} parent */
  function visit(node, parent) {
    if (nodes.length >= 10000) throw new Error('Preview too large');
    if (node.nodeType === Node.TEXT_NODE) {
      nodes.push([parent, '#text', node.textContent]);
      return;
    }
    if (!(node instanceof Element) || node.matches('head,script,style,link,iframe,object,embed,template')) return;
    const style = getComputedStyle(node);
    if (style.display === 'none') return;
    const value = content(node);
    const index = nodes.push([parent, node.localName, appearance(style), value, node.scrollLeft, node.scrollTop]) - 1;
    if (node === document.documentElement) visit(document.body, index);
    else if (value === undefined) for (const child of node.childNodes) visit(child, index);
  }
  visit(document.documentElement, -1);
  return nodes;
}
