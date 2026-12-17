import { esc } from '../render.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';

const activations = new Set(['automatic', 'manual']);

export const tabsPanelCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'items', 'activeId', 'activation'], at);
    if (Object.hasOwn(block, 'heading')) text(block.heading, at + '.heading');
    list(block.items, at + '.items');
    if (block.items.length > 12) fail(at + '.items: at most 12 tab items');
    const seen = new Set();
    for (let i = 0; i < block.items.length; i++) {
      const item = block.items[i];
      const itemAt = at + '.items[' + i + ']';
      shape(item, ['id', 'label', 'content', 'badge'], itemAt);
      id(item.id, itemAt + '.id');
      if (seen.has(item.id)) fail(itemAt + ': duplicate tab id ' + item.id);
      seen.add(item.id);
      text(item.label, itemAt + '.label');
      text(item.content, itemAt + '.content', 2000);
      if (Object.hasOwn(item, 'badge')) text(item.badge, itemAt + '.badge', 40);
    }
    if (Object.hasOwn(block, 'activeId')) {
      id(block.activeId, at + '.activeId');
      if (!seen.has(block.activeId)) fail(at + '.activeId: must match a declared tab id');
    }
    if (Object.hasOwn(block, 'activation') && !activations.has(block.activation)) {
      fail(at + '.activation: must be automatic or manual');
    }
  },
  render(block, { locale: { t } }) {
    const items = block.items.map(item => ({
      id: item.id,
      label: t(item.label),
      content: t(item.content),
      ...(item.badge !== undefined ? { badge: t(item.badge) } : {})
    }));
    const payload = {
      ariaLabel: t(block.heading ?? block.items[0].label),
      items,
      ...(block.activeId ? { activeId: block.activeId } : {}),
      ...(block.activation ? { activation: block.activation } : {})
    };
    const fallbackItems = items.map(item =>
      '<article class="tabs-fallback-item"><h3>' + esc(item.label) +
      (item.badge ? ' <span class="tabs-fallback-badge">' + esc(item.badge) + '</span>' : '') +
      '</h3><p>' + esc(item.content) + '</p></article>'
    ).join('');
    return '<section class="tabs-panel" data-sintheto-tabs="' + esc(JSON.stringify(payload)) + '">' +
      (block.heading !== undefined ? '<h2>' + esc(t(block.heading)) + '</h2>' : '') +
      '<div class="pallattu-tabs-mount" data-tabs-mount hidden></div>' +
      '<div class="tabs-fallback" data-tabs-fallback>' + fallbackItems + '</div></section>';
  }
};
