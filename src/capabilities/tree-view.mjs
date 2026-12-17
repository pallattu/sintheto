import { computeEntityValues } from '../data-semantics.mjs';
import { allEntityFields, recordLabel } from '../entities.mjs';
import { esc } from '../render.mjs';
import { fail, id, shape, text } from '../validation.mjs';
import { entityDisplayText } from './entity-form.mjs';

function buildTreeModel(block, context) {
  const { entities, readEntity, locale: { msg } } = context;
  const entity = entities.get(block.entity);
  const fields = allEntityFields(entity);
  const fieldById = new Map(fields.map(field => [field.id, field]));
  const labelField = fieldById.get(block.labelField);
  const groupField = fieldById.get(block.groupBy);
  const badgeField = block.badgeField ? fieldById.get(block.badgeField) : null;

  const rows = readEntity(entity.id).filter(row => !row.archivedAt)
    .map(row => entity.computed?.length ? { ...row, values: computeEntityValues(entity, row) } : row);

  const grouped = new Map();
  for (const row of rows) {
    const rawGroup = groupField ? entityDisplayText(groupField, row.values?.[groupField.id], context) : '';
    const groupLabel = String(rawGroup || msg('entity.unassigned'));
    const rawLabel = labelField ? entityDisplayText(labelField, row.values?.[labelField.id], context) : recordLabel(row, entity);
    const label = String(rawLabel || row.id);
    const badge = badgeField ? String(entityDisplayText(badgeField, row.values?.[badgeField.id], context) || '') : '';
    const leaf = {
      id: row.id,
      label,
      ...(badge ? { badge } : {})
    };
    const bucket = grouped.get(groupLabel);
    if (bucket) bucket.push(leaf);
    else grouped.set(groupLabel, [leaf]);
  }

  const groupEntries = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b));
  const nodes = groupEntries.map(([groupLabel, children], idx) => {
    children.sort((a, b) => a.label.localeCompare(b.label));
    return {
      id: 'group-' + idx,
      label: groupLabel,
      badge: String(children.length),
      children
    };
  });
  return { nodes, rowCount: rows.length };
}

export const treeViewCapability = {
  validate(block, at) {
    shape(block, ['type', 'heading', 'entity', 'labelField', 'groupBy', 'badgeField', 'expandedByDefault'], at);
    text(block.heading, at + '.heading');
    id(block.entity, at + '.entity');
    id(block.labelField, at + '.labelField');
    id(block.groupBy, at + '.groupBy');
    if (Object.hasOwn(block, 'badgeField')) id(block.badgeField, at + '.badgeField');
    if (Object.hasOwn(block, 'expandedByDefault') && typeof block.expandedByDefault !== 'boolean') {
      fail(at + '.expandedByDefault: must be true or false');
    }
  },
  validateLinks(block, { entities, at }) {
    const entity = entities.get(block.entity);
    if (!entity) fail(at + ': entity must be declared in this app');
    const fields = new Map(allEntityFields(entity).map(field => [field.id, field]));
    if (!fields.has(block.labelField)) fail(at + ': labelField must refer to a declared field');
    if (!fields.has(block.groupBy)) fail(at + ': groupBy must refer to a declared field');
    if (block.badgeField && !fields.has(block.badgeField)) fail(at + ': badgeField must refer to a declared field');
  },
  render(block, context) {
    const { locale: { t, msg, number } } = context;
    const { nodes, rowCount } = buildTreeModel(block, context);
    const expandedIds = block.expandedByDefault === false ? [] : nodes.map(node => node.id);
    const payload = {
      ariaLabel: t(block.heading),
      nodes,
      expandedIds,
      selectionMode: 'single'
    };
    const fallback = nodes.length
      ? '<ul class="tree-fallback" data-tree-fallback>' + nodes.map(group =>
          '<li class="tree-group"><div class="tree-group-head"><span>' + esc(group.label) + '</span>' +
          '<span class="tree-badge">' + esc(group.badge) + '</span></div>' +
          '<ul>' + group.children.map(child =>
            '<li class="tree-leaf"><span>' + esc(child.label) + '</span>' +
            (child.badge ? '<span class="tree-badge">' + esc(child.badge) + '</span>' : '') + '</li>'
          ).join('') + '</ul></li>'
        ).join('') + '</ul>'
      : '<p class="empty-state" data-tree-fallback>' + esc(msg('entity.noRecords')) + '</p>';

    return '<section class="tree-view" data-sintheto-tree="' + esc(JSON.stringify(payload)) + '">' +
      '<div class="tree-head"><h2>' + esc(t(block.heading)) + '</h2>' +
      '<span class="tree-meta">' + esc(number(rowCount)) + '</span></div>' +
      '<div class="pallattu-tree-mount" data-tree-mount hidden></div>' + fallback + '</section>';
  }
};
