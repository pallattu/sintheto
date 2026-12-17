import { esc } from '../render.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';

export const accordionPanelCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'items', 'exclusive', 'showToggleAll'], at);
    text(block.heading, at + '.heading');
    list(block.items, at + '.items');
    if (block.items.length > 20) fail(at + '.items: at most 20 accordion items');
    const seen = new Set();
    for (let i = 0; i < block.items.length; i++) {
      const item = block.items[i];
      const itemAt = at + '.items[' + i + ']';
      shape(item, ['id', 'summary', 'content', 'open'], itemAt);
      id(item.id, itemAt + '.id');
      if (seen.has(item.id)) fail(itemAt + ': duplicate accordion id ' + item.id);
      seen.add(item.id);
      text(item.summary, itemAt + '.summary');
      text(item.content, itemAt + '.content', 2000);
      if (Object.hasOwn(item, 'open') && typeof item.open !== 'boolean') {
        fail(itemAt + '.open: must be true or false');
      }
    }
    for (const flag of ['exclusive', 'showToggleAll']) {
      if (Object.hasOwn(block, flag) && typeof block[flag] !== 'boolean') {
        fail(at + '.' + flag + ': must be true or false');
      }
    }
  },
  render(block, { locale: { t } }) {
    const items = block.items.map(item => ({
      id: item.id,
      summary: t(item.summary),
      content: t(item.content),
      ...(item.open !== undefined ? { open: item.open } : {})
    }));
    const payload = {
      ariaLabel: t(block.heading),
      items,
      ...(block.exclusive !== undefined ? { exclusive: block.exclusive } : {}),
      ...(block.showToggleAll !== undefined ? { showToggleAll: block.showToggleAll } : {})
    };
    const fallbackItems = items.map(item =>
      '<details class="accordion-fallback-item"' + (item.open ? ' open' : '') + '>' +
      '<summary>' + esc(item.summary) + '</summary>' +
      '<p>' + esc(item.content) + '</p></details>'
    ).join('');
    return '<section class="accordion-panel" data-sintheto-accordion="' + esc(JSON.stringify(payload)) + '">' +
      '<h2>' + esc(t(block.heading)) + '</h2>' +
      '<div class="pallattu-accordion-mount" data-accordion-mount hidden></div>' +
      '<div class="accordion-fallback" data-accordion-fallback>' + fallbackItems + '</div></section>';
  }
};
