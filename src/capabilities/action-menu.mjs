import { pagePath } from '../application.mjs';
import { esc } from '../render.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';

export const actionMenuCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'triggerLabel', 'items'], at);
    if (Object.hasOwn(block, 'heading')) text(block.heading, at + '.heading');
    text(block.triggerLabel, at + '.triggerLabel', 80);
    list(block.items, at + '.items');
    if (block.items.length > 16) fail(at + '.items: at most 16 menu items');
    const seen = new Set();
    for (let i = 0; i < block.items.length; i++) {
      const item = block.items[i];
      const itemAt = at + '.items[' + i + ']';
      shape(item, ['id', 'label', 'page', 'shortcut', 'danger'], itemAt);
      id(item.id, itemAt + '.id');
      if (seen.has(item.id)) fail(itemAt + ': duplicate menu id ' + item.id);
      seen.add(item.id);
      text(item.label, itemAt + '.label');
      id(item.page, itemAt + '.page');
      if (Object.hasOwn(item, 'shortcut')) text(item.shortcut, itemAt + '.shortcut', 32);
      if (Object.hasOwn(item, 'danger') && typeof item.danger !== 'boolean') {
        fail(itemAt + '.danger: must be true or false');
      }
    }
  },
  validateLinks(block, { pages, at }) {
    for (let i = 0; i < block.items.length; i++) {
      const item = block.items[i];
      const target = pages.get(item.page);
      if (!target || target.recordSource) {
        fail(at + '.items[' + i + '].page: must point to a regular app page');
      }
    }
  },
  render(block, { appId, appPrefix, locale: { t } }) {
    const triggerLabel = t(block.triggerLabel);
    const items = block.items.map(item => ({
      id: item.id,
      kind: 'link',
      label: t(item.label),
      href: pagePath(appId, item.page, undefined, appPrefix),
      ...(item.shortcut !== undefined ? { shortcut: item.shortcut } : {}),
      ...(item.danger ? { danger: true } : {})
    }));
    const payload = {
      triggerLabel,
      triggerVariant: 'secondary',
      ariaLabel: t(block.heading ?? block.triggerLabel),
      items
    };
    const fallbackLinks = items.map(item =>
      '<li><a data-ui-href-id="' + esc(item.id) + '" href="' + esc(item.href) + '">' +
      '<span>' + esc(item.label) + '</span>' +
      (item.shortcut ? '<kbd>' + esc(item.shortcut) + '</kbd>' : '') +
      '</a></li>'
    ).join('');
    return '<section class="action-menu-panel" data-sintheto-menu="' + esc(JSON.stringify(payload)) + '">' +
      (block.heading !== undefined ? '<h2>' + esc(t(block.heading)) + '</h2>' : '') +
      '<div class="pallattu-menu-mount" data-menu-mount hidden></div>' +
      '<details class="menu-fallback" data-menu-fallback><summary>' + esc(triggerLabel) + '</summary>' +
      '<ul class="menu-fallback-list">' + fallbackLinks + '</ul></details></section>';
  }
};
