import { pagePath } from '../application.mjs';
import { esc } from '../render.mjs';
import { fail, id, shape, text } from '../validation.mjs';

const variants = new Set(['modal', 'drawer-end', 'drawer-start']);

export const dialogPanelCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'triggerLabel', 'title', 'body', 'variant', 'primaryAction'], at);
    if (Object.hasOwn(block, 'heading')) text(block.heading, at + '.heading');
    text(block.triggerLabel, at + '.triggerLabel', 80);
    text(block.title, at + '.title');
    text(block.body, at + '.body', 2000);
    if (Object.hasOwn(block, 'variant') && !variants.has(block.variant)) {
      fail(at + '.variant: must be modal, drawer-end, or drawer-start');
    }
    if (Object.hasOwn(block, 'primaryAction')) {
      const action = block.primaryAction;
      shape(action, ['label', 'page'], at + '.primaryAction');
      text(action.label, at + '.primaryAction.label', 80);
      id(action.page, at + '.primaryAction.page');
    }
  },
  validateLinks(block, { pages, at }) {
    if (!block.primaryAction) return;
    const target = pages.get(block.primaryAction.page);
    if (!target || target.recordSource) {
      fail(at + '.primaryAction.page: must point to a regular app page');
    }
  },
  render(block, { appId, appPrefix, locale: { t } }) {
    const title = t(block.title);
    const body = t(block.body);
    const triggerLabel = t(block.triggerLabel);
    const variant = block.variant ?? 'drawer-end';
    const primaryHref = block.primaryAction
      ? pagePath(appId, block.primaryAction.page, undefined, appPrefix)
      : undefined;
    const primaryAction = block.primaryAction
      ? { label: t(block.primaryAction.label), href: primaryHref, variant: 'primary' }
      : undefined;

    const payload = {
      triggerLabel,
      triggerVariant: 'secondary',
      title,
      body,
      variant,
      ...(primaryAction ? { primaryAction } : {})
    };
    const fallbackAction = primaryAction
      ? '<p class="dialog-fallback-action"><a data-ui-href-id="primary" href="' + esc(primaryHref) + '">' + esc(primaryAction.label) + '</a></p>'
      : '';
    return '<section class="dialog-panel" data-sintheto-dialog="' + esc(JSON.stringify(payload)) + '">' +
      (block.heading !== undefined ? '<h2>' + esc(t(block.heading)) + '</h2>' : '') +
      '<div class="pallattu-dialog-mount" data-dialog-mount hidden></div>' +
      '<details class="dialog-fallback" data-dialog-fallback><summary>' + esc(triggerLabel) + '</summary>' +
      '<div class="dialog-fallback-body"><h3>' + esc(title) + '</h3><p>' + esc(body) + '</p>' + fallbackAction + '</div>' +
      '</details></section>';
  }
};
