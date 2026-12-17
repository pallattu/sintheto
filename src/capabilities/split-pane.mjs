import { esc } from '../render.mjs';
import { fail, id, shape, text } from '../validation.mjs';

const orientations = new Set(['horizontal', 'vertical']);

export const splitPaneCapability = {
  validate(block, at) {
    shape(block, ['type', 'id', 'heading', 'orientation', 'initialRatio', 'primaryTitle', 'primaryText', 'secondaryTitle', 'secondaryText'], at);
    id(block.id, at + '.id');
    if (Object.hasOwn(block, 'heading')) text(block.heading, at + '.heading');
    if (Object.hasOwn(block, 'orientation') && !orientations.has(block.orientation)) {
      fail(at + '.orientation: must be horizontal or vertical');
    }
    if (Object.hasOwn(block, 'initialRatio') &&
        (typeof block.initialRatio !== 'number' || !Number.isFinite(block.initialRatio) ||
         block.initialRatio < 0.2 || block.initialRatio > 0.8)) {
      fail(at + '.initialRatio: must be between 0.2 and 0.8');
    }
    text(block.primaryTitle, at + '.primaryTitle');
    text(block.primaryText, at + '.primaryText', 2000);
    text(block.secondaryTitle, at + '.secondaryTitle');
    text(block.secondaryText, at + '.secondaryText', 2000);
  },
  render(block, { appId, locale: { t } }) {
    const primaryTitle = t(block.primaryTitle);
    const primaryText = t(block.primaryText);
    const secondaryTitle = t(block.secondaryTitle);
    const secondaryText = t(block.secondaryText);
    const payload = {
      ariaLabel: t(block.heading ?? block.primaryTitle),
      orientation: block.orientation ?? 'horizontal',
      ...(block.initialRatio !== undefined ? { initialRatio: block.initialRatio } : {}),
      storageKey: 'sintheto-split:' + appId + ':' + block.id,
      primaryTitle,
      primaryText,
      secondaryTitle,
      secondaryText
    };
    const fallback = '<div class="split-fallback" data-split-fallback>' +
      '<div class="split-fallback-pane"><h3>' + esc(primaryTitle) + '</h3><p>' + esc(primaryText) + '</p></div>' +
      '<div class="split-fallback-pane"><h3>' + esc(secondaryTitle) + '</h3><p>' + esc(secondaryText) + '</p></div>' +
      '</div>';
    return '<section class="split-pane-panel" data-sintheto-split="' + esc(JSON.stringify(payload)) + '">' +
      (block.heading !== undefined ? '<h2>' + esc(t(block.heading)) + '</h2>' : '') +
      '<div class="pallattu-split-mount" data-split-mount hidden></div>' + fallback + '</section>';
  }
};
