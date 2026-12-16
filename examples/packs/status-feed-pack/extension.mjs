const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => htmlEntities[ch]);

const feeds = {
  core: [
    { service: 'Auth Gateway', state: 'Operational', uptime: '99.98%' },
    { service: 'Workflow Queue', state: 'Operational', uptime: '99.95%' }
  ],
  edge: [
    { service: 'Webhook Relay', state: 'Degraded', uptime: '99.12%' },
    { service: 'Static CDN', state: 'Operational', uptime: '99.99%' }
  ]
};

const version = '1.0.0';
const allowedColumns = ['service', 'state', 'uptime'];

const statusFeedCapability = {
  catalog: {
    provider: 'status-feed-pack',
    version,
    summary: 'Display service health rows returned by the permissioned service-status-feed connector.',
    example: {
      type: 'status-feed',
      heading: 'Core services',
      connector: 'service-status-feed',
      operation: 'list',
      input: { group: 'core' },
      columns: ['service', 'state', 'uptime']
    },
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'heading', 'connector', 'operation', 'input', 'columns'],
      properties: {
        type: { const: 'status-feed' },
        heading: { type: 'string', minLength: 1, maxLength: 200 },
        connector: { const: 'service-status-feed' },
        operation: { const: 'list' },
        input: {
          type: 'object',
          additionalProperties: false,
          required: ['group'],
          properties: { group: { enum: ['core', 'edge'] } }
        },
        columns: {
          type: 'array',
          minItems: 1,
          maxItems: 3,
          uniqueItems: true,
          items: { enum: allowedColumns }
        }
      }
    }
  },
  validate(block, at) {
    if (!block || typeof block !== 'object' || Array.isArray(block)) {
      throw new Error(at + ' must be a map');
    }
    const keys = ['type', 'heading', 'connector', 'operation', 'input', 'columns'];
    for (const key of Object.keys(block)) {
      if (!keys.includes(key)) throw new Error(at + ': unknown key ' + key);
    }
    if (typeof block.heading !== 'string' || !block.heading.trim() || block.heading.length > 200) {
      throw new Error(at + '.heading must be a non-empty string');
    }
    if (typeof block.connector !== 'string' || !block.connector.trim()) {
      throw new Error(at + '.connector must be a connector id');
    }
    if (typeof block.operation !== 'string' || !block.operation.trim()) {
      throw new Error(at + '.operation must be an operation id');
    }
    if (!block.input || typeof block.input !== 'object' || Array.isArray(block.input)) {
      throw new Error(at + '.input must be an object');
    }
    if (!Array.isArray(block.columns) || block.columns.length < 1 || block.columns.length > 3) {
      throw new Error(at + '.columns must be a list of 1 to 3 entries');
    }
    if (new Set(block.columns).size !== block.columns.length) {
      throw new Error(at + ': duplicate column');
    }
  },
  validateLinks(block, { registry, at }) {
    const operation = registry.getConnector(block.connector)?.operations?.[block.operation];
    if (!operation) throw new Error(at + ': connector operation is not installed');
    if (!Object.hasOwn(feeds, block.input.group)) {
      throw new Error(at + '.input: group must be core or edge');
    }
    for (const column of block.columns) {
      if (!Object.hasOwn(operation.rows, column)) {
        throw new Error(at + ': unknown output column ' + column);
      }
    }
  },
  render(block, { registry }) {
    const operation = registry.getConnector(block.connector)?.operations?.[block.operation];
    if (!operation) {
      return renderTable(block, null);
    }
    try {
      const rows = operation.run(block.input);
      return renderTable(block, Array.isArray(rows) ? rows : null);
    } catch {
      return renderTable(block, null);
    }
  }
};

function renderTable(block, rows) {
  const heading = '<h2>' + esc(block.heading) + '</h2>';
  if (rows === null) {
    return '<section>' + heading + '<p role="status">Status feed is unavailable. Refresh to try again.</p></section>';
  }
  const headers = block.columns.map(column => '<th scope="col">' + esc(column) + '</th>').join('');
  const body = rows
    .map(row => '<tr>' + block.columns.map(column => '<td>' + esc(row[column]) + '</td>').join('') + '</tr>')
    .join('');
  return '<section>' + heading +
    (rows.length
      ? '<div class="entity-table"><table><caption>' + esc(block.heading) + '</caption><thead><tr>' +
        headers + '</tr></thead><tbody>' + body + '</tbody></table></div>'
      : '<p>No service status entries.</p>') +
    '</section>';
}

export const statusFeedPack = {
  id: 'status-feed-pack',
  version,
  capabilities: {
    'status-feed': statusFeedCapability
  },
  connectors: {
    'service-status-feed': {
      permissions: ['status-feed:read'],
      operations: {
        list: {
          mode: 'read',
          input: { group: { type: 'text', choices: Object.keys(feeds) } },
          rows: { service: 'text', state: 'text', uptime: 'text' },
          run(input) {
            return feeds[input.group];
          }
        }
      }
    }
  }
};
