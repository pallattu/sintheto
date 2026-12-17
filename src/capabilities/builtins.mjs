import { createCapabilityRegistry } from '../registry.mjs';
import { browseDetailCapability, contentPageCapability, formPatternCapability } from './screen-patterns.mjs';
import { textCapability } from './text.mjs';
import { operationsOverview } from './operations-overview.mjs';
import { workflowCapability, workflowIntakeCapability } from './workflow.mjs';

import { entityDetailCapability } from './entity-detail.mjs';
import { entityListCapability } from './entity-list.mjs';
import { entityFormCapability } from './entity-form.mjs';
import { layoutCapability } from './layout.mjs';
import { recordCapability, recordsCapability } from './records.mjs';
import { kanbanBoardCapability } from './kanban-board.mjs';
import { scheduleViewCapability } from './schedule-view.mjs';
import { calendarViewCapability } from './calendar-view.mjs';
import { timelineViewCapability } from './timeline-view.mjs';
import { tabsPanelCapability } from './tabs-panel.mjs';
import { accordionPanelCapability } from './accordion-panel.mjs';
import { stepperPanelCapability } from './stepper-panel.mjs';
import { treeViewCapability } from './tree-view.mjs';
import { commandPaletteCapability } from './command-palette.mjs';
import { dialogPanelCapability } from './dialog-panel.mjs';
import { actionMenuCapability } from './action-menu.mjs';
import { splitPaneCapability } from './split-pane.mjs';
import { chartPanelCapability } from './chart-panel.mjs';
import { deckPanelCapability } from './deck-panel.mjs';
import { queryBuilderCapability } from './query-builder.mjs';
import { dataIngestCapability } from './data-ingest.mjs';

export function createBuiltinRegistry() {
  const builtin = capability => ({ ...capability, catalog: { builtin: true } });
  return createCapabilityRegistry()
    .register('text', builtin(textCapability))
    .register('content-page', builtin(contentPageCapability))
    .register('form', builtin(formPatternCapability))
    .register('browse-detail', builtin(browseDetailCapability))
    .register('operations-overview', builtin(operationsOverview))
    .register('workflow', builtin(workflowCapability))
    .register('workflow-intake', builtin(workflowIntakeCapability))
    .register('entity-form', builtin(entityFormCapability))
    .register('entity-list', builtin(entityListCapability))
    .register('entity-detail', builtin(entityDetailCapability))
    .register('layout', builtin(layoutCapability))
    .register('records', builtin(recordsCapability))
    .register('record', builtin(recordCapability))
    .register('kanban-board', builtin(kanbanBoardCapability))
    .register('schedule-view', builtin(scheduleViewCapability))
    .register('calendar-view', builtin(calendarViewCapability))
    .register('timeline-view', builtin(timelineViewCapability))
    .register('tabs-panel', builtin(tabsPanelCapability))
    .register('accordion-panel', builtin(accordionPanelCapability))
    .register('stepper-panel', builtin(stepperPanelCapability))
    .register('tree-view', builtin(treeViewCapability))
    .register('command-palette', builtin(commandPaletteCapability))
    .register('dialog-panel', builtin(dialogPanelCapability))
    .register('action-menu', builtin(actionMenuCapability))
    .register('split-pane', builtin(splitPaneCapability))
    .register('chart-panel', builtin(chartPanelCapability))
    .register('deck-panel', builtin(deckPanelCapability))
    .register('query-builder', builtin(queryBuilderCapability))
    .register('data-ingest', builtin(dataIngestCapability));
}
