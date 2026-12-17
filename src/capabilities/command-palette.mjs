import { pagePath } from '../application.mjs';
import { esc } from '../render.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';

export const commandPaletteCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'triggerLabel', 'placeholder', 'includePages', 'items'], at);
    if (Object.hasOwn(block, 'heading')) text(block.heading, at + '.heading');
    if (Object.hasOwn(block, 'triggerLabel')) text(block.triggerLabel, at + '.triggerLabel', 80);
    if (Object.hasOwn(block, 'placeholder')) text(block.placeholder, at + '.placeholder', 120);
    if (Object.hasOwn(block, 'includePages') && typeof block.includePages !== 'boolean') {
      fail(at + '.includePages: must be true or false');
    }
    if (Object.hasOwn(block, 'items')) {
      list(block.items, at + '.items');
      if (block.items.length > 24) fail(at + '.items: at most 24 command items');
      const seen = new Set();
      for (let i = 0; i < block.items.length; i++) {
        const item = block.items[i];
        const itemAt = at + '.items[' + i + ']';
        shape(item, ['id', 'label', 'subtitle', 'group', 'page', 'shortcut'], itemAt);
        id(item.id, itemAt + '.id');
        if (seen.has(item.id)) fail(itemAt + ': duplicate command id ' + item.id);
        seen.add(item.id);
        text(item.label, itemAt + '.label');
        id(item.page, itemAt + '.page');
        if (Object.hasOwn(item, 'subtitle')) text(item.subtitle, itemAt + '.subtitle');
        if (Object.hasOwn(item, 'group')) text(item.group, itemAt + '.group', 80);
        if (Object.hasOwn(item, 'shortcut')) text(item.shortcut, itemAt + '.shortcut', 32);
      }
    }
  },
  validateLinks(block, { pages, at }) {
    for (let i = 0; i < (block.items ?? []).length; i++) {
      const item = block.items[i];
      const target = pages.get(item.page);
      if (!target || target.recordSource) {
        fail(at + '.items[' + i + '].page: must point to a regular app page');
      }
    }
  },
  render(block, { appId, appPrefix, navPages = [], locale: { t } }) {
    const items = [];
    const seenIds = new Set();
    const seenPages = new Set();

    for (const raw of block.items ?? []) {
      seenIds.add(raw.id);
      seenPages.add(raw.page);
      items.push({
        id: raw.id,
        label: t(raw.label),
        ...(raw.subtitle !== undefined ? { subtitle: t(raw.subtitle) } : {}),
        ...(raw.group !== undefined ? { group: t(raw.group) } : {}),
        ...(raw.shortcut !== undefined ? { shortcut: raw.shortcut } : {}),
        href: pagePath(appId, raw.page, undefined, appPrefix)
      });
    }

    if (block.includePages !== false) {
      for (const page of navPages) {
        if (seenPages.has(page.id)) continue;
        seenPages.add(page.id);
        let itemId = 'page-' + page.id;
        while (seenIds.has(itemId)) itemId += '-nav';
        seenIds.add(itemId);
        items.push({
          id: itemId,
          label: t(page.title),
          group: 'Pages',
          href: pagePath(appId, page.id, undefined, appPrefix)
        });
      }
    }

    const headingText = block.heading !== undefined ? t(block.heading) : 'Quick navigation';
    const triggerLabel = block.triggerLabel !== undefined ? t(block.triggerLabel) : 'Quick jump (Cmd+K)';
    const placeholder = block.placeholder !== undefined ? t(block.placeholder) : 'Jump to a page or action...';
    const payload = {
      title: headingText,
      triggerLabel,
      triggerVariant: 'secondary',
      placeholder,
      globalShortcut: true,
      items
    };
    const fallbackLinks = items.map(item =>
      '<a class="command-fallback-link" data-ui-href-id="' + esc(item.id) + '" href="' + esc(item.href) + '">' +
      '<span class="command-fallback-label">' + esc(item.label) + '</span>' +
      (item.shortcut ? '<kbd>' + esc(item.shortcut) + '</kbd>' : '') +
      '</a>'
    ).join('');

    return '<section class="command-palette-panel" data-sintheto-command="' + esc(JSON.stringify(payload)) + '">' +
      (block.heading !== undefined ? '<h2>' + esc(headingText) + '</h2>' : '') +
      '<div class="pallattu-command-mount" data-command-mount hidden></div>' +
      '<nav class="command-fallback" aria-label="' + esc(headingText) + '" data-command-fallback>' +
      fallbackLinks + '</nav></section>';
  }
};
