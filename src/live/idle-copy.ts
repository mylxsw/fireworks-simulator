const blockTags = new Set(['div', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const inlineTags = new Set(['span', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sub', 'sup', 'mark', 'wbr']);
const textStyles = [
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
  'color', 'text-align', 'text-decoration-line', 'text-shadow', 'white-space',
  'margin-top', 'margin-bottom',
];

export function renderIdleCopy(target: HTMLElement, source: string): string {
  const template = document.createElement('template');
  template.innerHTML = source;
  const html = template.content.querySelector('*') !== null;
  target.toggleAttribute('data-html', html);

  if (!html) {
    target.textContent = source;
    target.hidden = !source.trim();
    const lines = source.split(/\r\n?|\n/);
    const longest = Math.max(1, ...lines.map(line => Array.from(line).length));
    target.style.setProperty('--idle-width-limit', `${78 / longest}cqw`);
    target.style.setProperty('--idle-height-limit', `${44 / lines.length}cqh`);
    return source.replace(/\s*\n\s*/g, ' ');
  }

  // The template is inert. Only rebuild text, formatting elements and typography styles.
  const content = document.createDocumentFragment();
  const plainText: string[] = [];
  function append(node: Node, parent: DocumentFragment | HTMLElement): void {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? '';
      parent.append(text);
      plainText.push(text);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.localName;
    const block = blockTags.has(tag);
    if (!block && !inlineTags.has(tag)) return;

    const element = document.createElement(tag);
    for (const property of textStyles) {
      const value = node.style.getPropertyValue(property);
      if (value) element.style.setProperty(property, value);
    }
    const display = node.style.display;
    if (display === 'block' || display === 'inline' || display === 'inline-block') {
      element.style.display = display;
    }
    const separatesLines = element.style.display ? element.style.display === 'block' : block;
    if (separatesLines || tag === 'br') plainText.push('\n');
    node.childNodes.forEach(child => append(child, element));
    if (separatesLines) plainText.push('\n');
    parent.append(element);
  }
  template.content.childNodes.forEach(node => append(node, content));

  const summary = plainText.join('').replace(/\s+/g, ' ').trim();
  target.replaceChildren(content);
  target.hidden = !summary;
  target.style.removeProperty('--idle-width-limit');
  target.style.removeProperty('--idle-height-limit');
  return summary;
}
