import { pagePath } from '../application.mjs';
import { esc } from '../render.mjs';
import { fail, id, list, shape, text } from '../validation.mjs';

const statuses = new Set(['completed', 'current', 'upcoming', 'error']);
const orientations = new Set(['horizontal', 'vertical']);

export const stepperPanelCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'steps', 'activeId', 'orientation'], at);
    if (Object.hasOwn(block, 'heading')) text(block.heading, at + '.heading');
    list(block.steps, at + '.steps');
    if (block.steps.length > 10) fail(at + '.steps: at most 10 steps');
    const seen = new Set();
    for (let i = 0; i < block.steps.length; i++) {
      const step = block.steps[i];
      const stepAt = at + '.steps[' + i + ']';
      shape(step, ['id', 'label', 'description', 'status', 'page'], stepAt);
      id(step.id, stepAt + '.id');
      if (seen.has(step.id)) fail(stepAt + ': duplicate step id ' + step.id);
      seen.add(step.id);
      text(step.label, stepAt + '.label');
      if (Object.hasOwn(step, 'description')) text(step.description, stepAt + '.description', 400);
      if (Object.hasOwn(step, 'status') && !statuses.has(step.status)) {
        fail(stepAt + '.status: invalid step status');
      }
      if (Object.hasOwn(step, 'page')) id(step.page, stepAt + '.page');
    }
    if (Object.hasOwn(block, 'activeId')) {
      id(block.activeId, at + '.activeId');
      if (!seen.has(block.activeId)) fail(at + '.activeId: must match a declared step id');
    }
    if (Object.hasOwn(block, 'orientation') && !orientations.has(block.orientation)) {
      fail(at + '.orientation: must be horizontal or vertical');
    }
  },
  validateLinks(block, { pages, at }) {
    for (let i = 0; i < block.steps.length; i++) {
      const step = block.steps[i];
      if (!step.page) continue;
      const target = pages.get(step.page);
      if (!target || target.recordSource) {
        fail(at + '.steps[' + i + '].page: must point to a regular app page');
      }
    }
  },
  render(block, { appId, appPrefix, locale: { t } }) {
    const steps = block.steps.map(step => {
      const href = step.page ? pagePath(appId, step.page, undefined, appPrefix) : undefined;
      return {
        id: step.id,
        label: t(step.label),
        ...(step.description !== undefined ? { description: t(step.description) } : {}),
        ...(step.status ? { status: step.status } : {}),
        ...(href ? { href } : {})
      };
    });
    const payload = {
      ariaLabel: t(block.heading ?? block.steps[0].label),
      steps,
      interactive: true,
      ...(block.activeId ? { activeId: block.activeId } : {}),
      ...(block.orientation ? { orientation: block.orientation } : {})
    };
    const fallbackSteps = steps.map(step => {
      const labelNode = step.href
        ? '<a class="stepper-fallback-title" data-ui-href-id="' + esc(step.id) + '" href="' + esc(step.href) + '">' + esc(step.label) + '</a>'
        : '<span class="stepper-fallback-title">' + esc(step.label) + '</span>';
      const desc = step.description ? '<p class="stepper-fallback-desc">' + esc(step.description) + '</p>' : '';
      return '<li class="stepper-fallback-step"' + (step.status ? ' data-status="' + esc(step.status) + '"' : '') + '>' +
        labelNode + desc + '</li>';
    }).join('');
    return '<section class="stepper-panel" data-sintheto-stepper="' + esc(JSON.stringify(payload)) + '">' +
      (block.heading !== undefined ? '<h2>' + esc(t(block.heading)) + '</h2>' : '') +
      '<div class="pallattu-stepper-mount" data-stepper-mount hidden></div>' +
      '<ol class="stepper-fallback" data-stepper-fallback>' + fallbackSteps + '</ol></section>';
  }
};
