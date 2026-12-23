import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';
import type { Readable, Writable } from 'node:stream';

export interface Actor {
  readonly id: string;
  readonly roles: readonly string[];
  readonly scopes?: Readonly<Record<string, string>>;
  readonly authTime?: number;
}

export interface BlueprintAccess {
  readRoles: string[];
  writeRoles: string[];
}

export interface EntityFieldDefinition {
  id: string;
  label: string;
  type: 'text' | 'number' | 'boolean' | 'date' | 'time' | 'reference';
  required?: boolean;
  default?: unknown;
  target?: string;
  currency?: string;
}

export interface ComputedFieldDefinition {
  id: string;
  label: string;
  op: string;
  fields?: string[];
  [key: string]: unknown;
}

export interface EntityDefinition {
  id: string;
  label: string;
  fields: EntityFieldDefinition[];
  unique?: string[][];
  computed?: ComputedFieldDefinition[];
}

export interface BlueprintBlock {
  type: string;
  id?: string;
  [key: string]: unknown;
}

export interface BlueprintPage {
  id: string;
  title: string;
  blocks: BlueprintBlock[];
  recordSource?: string;
  selections?: Record<string, unknown>;
}

export interface BlueprintDefinition {
  version: 1;
  id: string;
  title: string;
  blocks?: BlueprintBlock[];
  pages?: BlueprintPage[];
  entities?: EntityDefinition[];
  translations?: Record<string, Record<string, unknown>>;
  presentation?: 'workspace' | 'editorial' | 'portal' | 'board' | 'console' | 'command';
  access?: BlueprintAccess;
  timeZone?: string;
}

export interface ThemeSpec {
  base?: 'light' | 'midnight';
  tokens?: Record<string, string | number>;
  components?: Record<string, Record<string, string | number>>;
  typography?: 'system' | 'humanist' | 'editorial';
  density?: 'comfortable' | 'compact';
}

export interface WorkflowReceipt {
  id: string;
  [key: string]: unknown;
}

export type StorageScope = 'workflow' | 'entity';

export interface ReadOnlyStorage {
  read(scope: StorageScope, app: string, collection: string): Record<string, unknown>[];
  readonly releaseIdentity?: string;
}

export interface FileStorage extends ReadOnlyStorage {
  save(scope: StorageScope, app: string, collection: string, rows: Record<string, unknown>[]): void;
  writeReceipt(appId: string, workflowId: string, receipt: WorkflowReceipt): void;
}

export interface FileStorageOptions {
  maxRows?: number;
  maxBytes?: number;
  maxReceipts?: number;
  maxReceiptBytes?: number;
  readOnly?: boolean;
}

export interface ReceiptUsage {
  readonly files: number;
  readonly bytes: number;
}

export interface CoordinatedStorageOptions extends Omit<FileStorageOptions, 'readOnly'> {
  leaseMs?: number;
  lockTimeoutMs?: number;
  now?: () => number;
}

export interface VersionedCollection {
  version: number;
  rows: Record<string, unknown>[];
}

export interface WorkerLeaseAcquisition {
  acquired: boolean;
  workerId?: string;
  task?: string;
  token?: string;
  acquiredAt?: number;
  expiresAt: number;
  holder?: string;
  reclaimedFrom?: string | null;
}

export interface WorkerLeaseRenewal {
  renewed: boolean;
  workerId: string;
  task: string;
  token: string;
  expiresAt: number;
}

export interface WorkerLeaseRelease {
  released: boolean;
}

export interface CoordinatedStorage extends FileStorage {
  readVersioned(scope: StorageScope, app: string, collection: string): VersionedCollection;
  saveVersioned(
    scope: StorageScope,
    app: string,
    collection: string,
    rows: Record<string, unknown>[],
    expectedVersion: number
  ): number;
  updateAtomic(
    scope: StorageScope,
    app: string,
    collection: string,
    mutator: (rows: Record<string, unknown>[]) => Record<string, unknown>[] | Promise<Record<string, unknown>[]>
  ): Promise<VersionedCollection>;
  acquireWorkerLease(
    workerId: string,
    options?: { task?: string; strict?: boolean }
  ): WorkerLeaseAcquisition;
  renewWorkerLease(
    workerId: string,
    token: string,
    options?: { task?: string }
  ): WorkerLeaseRenewal;
  releaseWorkerLease(
    workerId: string,
    token: string,
    options?: { task?: string }
  ): WorkerLeaseRelease;
}

export declare class StorageConflictError extends Error {
  readonly code: 'STORAGE_CONFLICT';
  readonly expectedVersion: number;
  readonly actualVersion: number;
  constructor(
    scope: StorageScope,
    app: string,
    collection: string,
    expectedVersion: number,
    actualVersion: number,
    detail?: string
  );
}

export declare class WorkerLeaseError extends Error {
  readonly code: 'WORKER_LEASE_ERROR';
  readonly holder: string | null;
  constructor(message: string, options?: { holder?: string | null });
}

export interface CapabilityDefinition {
  validate: (block: BlueprintBlock, at: string) => void;
  render: (block: BlueprintBlock, context: Record<string, unknown>) => string;
  action?: (block: BlueprintBlock, context: Record<string, unknown>) => unknown;
  children?: (block: BlueprintBlock) => BlueprintBlock[];
  validateLinks?: (block: BlueprintBlock, context: Record<string, unknown>) => void;
  tick?: (block: BlueprintBlock, context: Record<string, unknown>) => unknown;
  scripts?: readonly string[];
  catalog?: Record<string, unknown>;
}

export interface CapabilityPack {
  id: string;
  version: string;
  capabilities?: Record<string, CapabilityDefinition>;
  connectors?: Record<string, ConnectorDefinitionInput>;
}

export interface InstalledPackInfo {
  readonly id: string;
  readonly version: string;
  readonly permissions: readonly string[];
}

export interface CatalogCapabilityEntry {
  type: string;
  action: boolean;
  nested: boolean;
  metadata: Record<string, unknown> | undefined;
}

export interface CatalogConnectorEntry {
  name: string;
  permissions: readonly string[];
  operations: Record<string, {
    mode: 'read' | 'write';
    maxRows: number;
    timeoutMs: number;
    input: Record<string, NormalizedConnectorField>;
    rows?: Record<string, NormalizedConnectorField>;
    result?: Record<string, NormalizedConnectorField>;
  }>;
}

export interface CapabilityRegistry {
  register(type: string, capability: CapabilityDefinition): CapabilityRegistry;
  catalogEntries(): CatalogCapabilityEntry[];
  catalogConnectors(): CatalogConnectorEntry[];
  get(type: string): Readonly<CapabilityDefinition> | undefined;
  getConnector(name: string): DefinedConnector | undefined;
  installedPacks(): InstalledPackInfo[];
  installPack(pack: CapabilityPack, allowed?: readonly string[]): CapabilityRegistry;
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
  raw: string;
}

export interface RuntimeCapabilityPin {
  type: string;
  provider: string;
  version: string;
}

export interface RuntimePin {
  version: string;
  catalog?: string;
  capabilities: RuntimeCapabilityPin[];
}

export interface ReleasePinIssue {
  code: string;
  target: string;
  pinned: string | null;
  current: string | null;
  message: string;
}

export interface ReleasePinEvaluation {
  compatible: boolean;
  exactMatch: boolean;
  mode: 'strict' | 'semver';
  pinnedRuntime: string | null;
  currentRuntime: string | null;
  issues: ReleasePinIssue[];
}

export interface LoadedAppsResult {
  apps: Map<string, BlueprintDefinition>;
  errors: string[];
  releaseId?: string;
  pinCheck?: ReleasePinEvaluation;
}

export interface LoadAppsOptions {
  maxFiles?: number;
  registryForApp?: (appId: string | undefined) => CapabilityRegistry;
}

export interface BlueprintSizeStats {
  structureBytes: number;
  translationBytes: number;
  totalBytes: number;
}

export interface LoadBlueprintSourceOptions {
  rootDir?: string;
}

export interface LoadedBlueprintSource {
  definition: BlueprintDefinition;
  layout: 'file' | 'folder';
  path: string;
  filesRead: string[];
  stats: BlueprintSizeStats;
}

export interface BundleBlueprintOptions {
  rootDir?: string;
  registry?: Pick<CapabilityRegistry, 'get' | 'getConnector'>;
}

export interface BundledBlueprint {
  app: BlueprintDefinition;
  json: string;
  fingerprint: string;
  layout: 'file' | 'folder';
  filesRead: string[];
  stats: BlueprintSizeStats;
}

export interface SplitBlueprintOptions {
  registry?: Pick<CapabilityRegistry, 'get' | 'getConnector'>;
  overwrite?: boolean;
}

export interface SplitBlueprintResult {
  appId: string;
  directory: string;
  files: string[];
  fingerprint: string;
}

export interface AppServerWorkflowOptions {
  pollMs?: number;
  now?: () => number;
  deliverReceipt?: (receipt: WorkflowReceipt, persist: () => void) => unknown;
  leaseMs?: number;
  workerId?: string;
  leaseTask?: string;
}

export interface ActionAuditEvent {
  type: 'action.completed';
  correlationId: string;
  at: string;
  actor: string | null;
  app: string;
  action: string;
  release: string | null;
  definition: string;
}

export interface DiagnosticEvent {
  type: string;
  correlationId?: string;
  [key: string]: unknown;
}

export interface StudioRouteResult {
  status: number;
  body: string;
  headers?: Record<string, string>;
  autosave?: boolean;
  allowScript?: boolean;
}

export type PresentationRenderer = (
  model: Record<string, unknown>,
  helpers: Record<string, unknown>
) => string;

export interface AppServerBaseOptions {
  registry?: CapabilityRegistry;
  assets?: Map<string, string>;
  workflow?: AppServerWorkflowOptions;
  theme?: 'light' | 'midnight' | ThemeSpec;
  renderers?: Record<string, PresentationRenderer>;
  registryForApp?: (appId: string) => CapabilityRegistry;
  appThemes?: Record<string, 'light' | 'midnight' | ThemeSpec>;
  previewReview?: (device: string | null, actor: Actor | null) => string | null;
  reviewPath?: string;
  appPrefix?: string;
  publicOrigin?: string;
  studioRoutes?: (req: IncomingMessage, url: URL) => StudioRouteResult | Promise<StudioRouteResult>;
  mountStudio?: (server: Server) => ((req: IncomingMessage, res: ServerResponse) => unknown) | undefined;
  sharedBlueprints?: BlueprintDefinition[];
  authenticate?: (
    req: IncomingMessage,
    context: { signal: AbortSignal }
  ) => Actor | null | Promise<Actor | null>;
  requireIdentity?: boolean;
  maxRequests?: number;
  rateLimit?: { maxRequests: number; windowMs: number; maxKeys?: number } | null;
  httpTimeouts?: { headersTimeout?: number; requestTimeout?: number; keepAliveTimeout?: number; maxHeadersCount?: number };
  requestTimeoutMs?: number;
  workerTimeoutMs?: number;
  writeAudit?: (event: ActionAuditEvent) => unknown;
  auditMode?: 'best-effort' | 'strict';
  strictCsp?: boolean;
  onDiagnostic?: (event: Readonly<DiagnosticEvent>) => unknown;
  onWorkflowTransition?: (event: {
    appId: string;
    workflowId: string;
    releaseId: string | null;
    actor: Actor | null;
    from: string;
    to: string;
    decision: string | null;
    record: Record<string, unknown>;
  }) => unknown;
  operatorHandler?: (req: unknown, res: unknown) => boolean | Promise<boolean>;
}

export type AppServerDefinitionsSource =
  | {
      directory: string;
      getDefinitions?: (() => LoadedAppsResult | Promise<LoadedAppsResult>) | undefined;
    }
  | {
      directory?: string | undefined;
      getDefinitions: () => LoadedAppsResult | Promise<LoadedAppsResult>;
    };

export type AppServerStorageSource =
  | {
      dataDirectory: string;
      storage?: FileStorage | undefined;
    }
  | {
      dataDirectory?: string | undefined;
      storage: FileStorage;
    };

export type AppServerOptions = AppServerBaseOptions & AppServerDefinitionsSource & AppServerStorageSource;

export interface ReleaseOperator {
  uid: number;
  username: string;
}

export interface ReleaseDataIssueExample {
  code: string;
  scope: StorageScope;
  app: string;
  collection: string;
  record?: string;
  field?: string;
}

export interface ReleaseDataAssessment {
  scanned: {
    records: number;
    pendingJobs: number;
  };
  affectedRecords: number;
  issues: number;
  examples: ReleaseDataIssueExample[];
}

export interface CheckReleaseOptions {
  drafts: string;
  directory: string;
  registry: CapabilityRegistry;
  storage: ReadOnlyStorage;
  strictPin?: boolean;
}

export interface ReleaseCheckReport {
  current: string | null;
  candidate: string;
  contractCompatible: boolean;
  scanned?: ReleaseDataAssessment['scanned'];
  affectedRecords?: number;
  issues?: number;
  examples?: ReleaseDataIssueExample[];
}

export interface ReleaseSummaryEntry {
  app: string;
  definition: string;
  access: BlueprintAccess | null;
  entities: string[];
  workflows: Array<{
    id: string;
    access: BlueprintAccess | null;
    states: string[];
  }>;
  connectorReferences: string[];
}

export interface ReleaseReviewSummary {
  id: string;
  type: 'publish' | 'rollback';
  release: string;
  previous: string | null;
  preparedBy: ReleaseOperator;
  preparedAt: string;
  checks: string[];
  summary: ReleaseSummaryEntry[];
}

export interface StageReleaseOptions {
  drafts?: string;
  rollbackId?: string;
  directory: string;
  registry: CapabilityRegistry;
  storage?: ReadOnlyStorage;
  resolveOperator?: () => ReleaseOperator;
  operatorKey?: { keyId: string; privateKey: unknown } | null;
  requireSignedApprovals?: boolean;
  strictPin?: boolean;
}

export interface ApproveReleaseOptions {
  reviewId: string;
  directory: string;
  registry: CapabilityRegistry;
  storage?: ReadOnlyStorage;
  resolveOperator?: () => ReleaseOperator;
  operatorKey?: { keyId: string; privateKey: unknown } | null;
  trustedOperatorKeys?: Record<string, unknown> | Map<string, unknown> | null;
  requireSignedApprovals?: boolean;
  strictPin?: boolean;
}

export interface ReleaseStatusReport {
  active: string | null;
  dataCheckRequired?: boolean;
  reviewRequired?: boolean;
  pendingReview?: ReleaseReviewSummary | null;
  operations: Array<{
    type: string;
    release: string;
    previous: string | null;
    operator: string;
    at: string;
    review?: Record<string, unknown>;
  }>;
  releases: Array<{
    id: string;
    pin: RuntimePin;
    apps: string[];
    summary: ReleaseSummaryEntry[];
  }>;
}

export interface CheckRuntimeUpgradeOptions {
  directory: string;
  registry: CapabilityRegistry;
  storage?: ReadOnlyStorage;
  strictPin?: boolean;
  trustedOperatorKeys?: Record<string, unknown> | Map<string, unknown> | null;
  requireSignedApprovals?: boolean;
}

export interface RuntimeUpgradeReport {
  ok: boolean;
  releaseId: string;
  pinnedRuntime: string | null;
  currentRuntime: string | null;
  exactPinMatch: boolean;
  pinMode: 'strict' | 'semver';
  pinIssues: ReleasePinIssue[];
  appChecks: Array<{
    appId: string | null;
    ok: boolean;
    error?: string;
  }>;
  dataCheck?: ReleaseDataAssessment;
}

export interface ReleaseDefinitionsOptions {
  directory: string;
  registry: CapabilityRegistry;
  cache?: boolean;
  recordStore?: string;
  strictPin?: boolean;
  trustedOperatorKeys?: Record<string, unknown> | Map<string, unknown> | null;
  requireSignedApprovals?: boolean;
}

export interface StudioTargetSpecification {
  runtimeVersion?: string;
  capabilities?: Array<{ type: string; version?: string; provider?: string }>;
  roles?: string[];
  [key: string]: unknown;
}

export interface StudioServerOptions {
  propose?: (
    request: Record<string, unknown>,
    context: { signal: AbortSignal }
  ) => unknown | Promise<unknown>;
  modelTimeoutMs?: number;
  draftDirectory?: string;
  target?: StudioTargetSpecification;
  rehearseIntegrations?: boolean;
  connectors?: CatalogConnectorEntry[];
}

export interface TenantServerLimits {
  apps?: number;
  rowsPerCollection?: number;
  bytesPerCollection?: number;
  activeRequests?: number;
  receipts?: number;
  receiptBytes?: number;
  requestTimeoutMs?: number;
  workerTimeoutMs?: number;
}

export interface TenantConfigureResult {
  assets?: Map<string, string>;
  renderers?: Record<string, PresentationRenderer>;
  theme?: 'light' | 'midnight' | ThemeSpec;
  connectorGrants?: Record<string, string[]>;
  limits?: TenantServerLimits;
  workflow?: AppServerWorkflowOptions;
  onDiagnostic?: (event: Readonly<DiagnosticEvent>) => unknown;
}

export interface TenantMembership {
  tenantId: string;
  actor: Actor;
}

export interface TenantServerOptions {
  root: string;
  tenantId: string;
  authenticate: (
    req: IncomingMessage,
    tenantId: string,
    context: { signal: AbortSignal }
  ) => TenantMembership | null | Promise<TenantMembership | null>;
  configure?: (registry: CapabilityRegistry, tenantId: string) => TenantConfigureResult | void;
}

export interface StartTenantProcessOptions {
  root: string;
  tenantId: string;
  hostModule: string;
  port?: number;
  startupMs?: number;
  heartbeatMs?: number;
  maxMemoryMb?: number;
  maxHeapMb?: number;
  maxCpuMs?: number;
  cpuWindowMs?: number;
  runtimeWorker?: string | URL;
  runtimeChannel?: string;
  sandbox?: boolean;
  extraReadPaths?: string[];
  extraWritePaths?: string[];
  env?: Record<string, string | undefined>;
}

export interface TenantProcessAddress {
  readonly port: number;
  readonly url: string;
  readonly runtimeVersion: string | null;
  readonly runtimeChannel?: string;
}

export interface TenantProcessMetrics {
  readonly rssBytes: number;
  readonly heapUsedBytes: number;
  readonly cpuMs: number;
  readonly windowCpuMs: number;
  readonly updatedAt: number;
}

export interface TenantProcessExit {
  readonly reason: string;
  readonly code: number | null;
  readonly signal: string | null;
}

export interface TenantProcessHandle {
  readonly ready: Promise<TenantProcessAddress>;
  readonly exited: Promise<TenantProcessExit>;
  readonly runtimeChannel: string | null;
  metrics(): TenantProcessMetrics | null;
  stop(): Promise<TenantProcessExit>;
}

export interface HostSessionsOptions {
  name?: string;
  ttlSeconds?: number;
  idleTtlSeconds?: number;
  capacity?: number;
  maxSessionsPerActor?: number;
  now?: () => number;
}

export interface HostSessions {
  issue(options?: { actor: Actor; tenantId?: string | null; replace?: IncomingMessage }): string;
  authenticate(req: IncomingMessage): Actor | null;
  authenticateMembership(req: IncomingMessage, tenantId: string): TenantMembership | null;
  revoke(req: IncomingMessage): string;
  revokeActor(actorId: string, tenantId?: string | null): number;
}

export type ConnectorFieldType = 'text' | 'number' | 'boolean' | 'date' | 'time';

export type ConnectorErrorKind =
  | 'invalid-input'
  | 'permission-denied'
  | 'temporary-failure'
  | 'permanent-failure'
  | 'invalid-output';

export interface ConnectorErrorDetails {
  code?: string;
  status?: number | null;
  retryable?: boolean;
  retryAfterMs?: number | null;
  uncertain?: boolean;
}

export interface ConnectorError extends Error {
  readonly kind: ConnectorErrorKind;
  readonly retryable: boolean;
  readonly code: string;
  readonly status: number | null;
  readonly retryAfterMs: number | null;
  readonly uncertain: boolean;
}

export interface ConnectorInputFieldSpec {
  type: ConnectorFieldType;
  required?: boolean;
  choices?: readonly unknown[];
}

export interface NormalizedConnectorField {
  readonly type: ConnectorFieldType;
  readonly required?: false;
  readonly choices?: readonly unknown[];
}

export interface ConnectorRunContext {
  signal: AbortSignal;
  deadlineAt: number;
  connection?: unknown;
}

export interface ConnectorOperationInput {
  input: Record<string, ConnectorInputFieldSpec>;
  rows?: Record<string, ConnectorFieldType>;
  result?: Record<string, ConnectorFieldType>;
  mode?: 'read' | 'write';
  maxRows?: number;
  timeoutMs?: number;
  requiredPermissions?: string[];
  run: (input: Readonly<Record<string, unknown>>, context: ConnectorRunContext) => unknown;
}

export interface ConnectorDefinitionInput {
  permissions: readonly string[];
  operations: Record<string, ConnectorOperationInput>;
}

export interface DefinedConnectorOperation {
  readonly mode: 'read' | 'write';
  readonly maxRows: number;
  readonly timeoutMs: number;
  readonly requiredPermissions: readonly string[];
  readonly input: Readonly<Record<string, NormalizedConnectorField>>;
  readonly rows?: Readonly<Record<string, NormalizedConnectorField>>;
  readonly result?: Readonly<Record<string, NormalizedConnectorField>>;
  readonly run: (input: Readonly<Record<string, unknown>>, context?: ConnectorRunContext) => unknown;
}

export interface DefinedConnector {
  readonly name: string;
  readonly permissions: readonly string[];
  readonly operations: Readonly<Record<string, DefinedConnectorOperation>>;
}

export interface InvokeConnectorOptions {
  permissions?: Iterable<string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  connection?: unknown;
}

export type ConnectionAuthType = 'bearer' | 'header' | 'none';
export type ConnectionStatus = 'untested' | 'connected' | 'invalid' | 'expired' | 'revoked' | 'missing';

export interface ConnectionScope {
  workspaceId: string;
  appId: string;
  environment: string;
  connectorId: string;
}

export interface ConnectionView extends ConnectionScope {
  readonly scopeKey: string;
  readonly endpoint: string;
  readonly authType: ConnectionAuthType;
  readonly headerName: string | null;
  readonly keyHint: string;
  readonly ownerRole: string;
  readonly status: ConnectionStatus;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
  readonly testedAt: string | null;
  readonly revokedAt: string | null;
  readonly revokedBy: string | null;
  readonly revokeReason: string;
  readonly lastError: string;
}

export interface ConnectionStoreOptions {
  directory?: string;
  allowedEnvironments?: readonly string[];
  secretKey?: string | Buffer;
  keyId?: string;
  previousKeys?: Record<string, string | Buffer>;
  allowPlaintext?: boolean;
  allowLoopback?: boolean;
  allowedHosts?: readonly string[] | Set<string> | null;
}

export interface ConnectionConnectInput extends ConnectionScope {
  endpoint: string;
  authType?: ConnectionAuthType;
  headerName?: string | null;
  secret?: string;
  ownerRole?: string;
  expiresAt?: string | number | null;
}

export interface ConnectionReconnectInput {
  endpoint?: string;
  authType?: ConnectionAuthType;
  headerName?: string | null;
  secret?: string;
  expiresAt?: string | number | null;
  ownerRole?: string;
}

export interface ConnectionProbeContext {
  endpoint: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  connection: ConnectionView;
}

export type ConnectionProbe = (
  context: ConnectionProbeContext
) => { status?: number } | void | Promise<{ status?: number } | void>;

export interface ConnectionTestResult {
  ok: boolean;
  status: ConnectionStatus;
  message: string;
  guidance: string;
  connection: ConnectionView | null;
}

export interface ResolvedConnection {
  endpoint: string;
  headers: Readonly<Record<string, string>>;
  connection: ConnectionView;
}

export interface ConnectionFilter {
  workspaceId?: string;
  appId?: string;
  environment?: string;
  connectorId?: string;
  status?: ConnectionStatus;
}

export interface ConnectionStore {
  connect(input?: ConnectionConnectInput): ConnectionView;
  reconnect(scope: ConnectionScope, patch?: ConnectionReconnectInput): ConnectionView;
  revoke(scope: ConnectionScope, options?: { actor?: string; reason?: string }): ConnectionView;
  testConnection(
    scope: ConnectionScope,
    options?: { probe?: ConnectionProbe; timeoutMs?: number; now?: number }
  ): Promise<ConnectionTestResult>;
  resolveForExecution(
    scope: ConnectionScope,
    options?: { now?: number; allowUntested?: boolean }
  ): ResolvedConnection;
  getConnection(scope: ConnectionScope): ConnectionView | null;
  listConnections(filter?: ConnectionFilter): ConnectionView[];
  isExpired(scope: ConnectionScope, now?: number): boolean;
  listExpiring(options?: { withinMs?: number; now?: number }): ConnectionView[];
  rotateSecret(scope: ConnectionScope, options?: { secret?: string; expiresAt?: string | number | null; actor?: string; audit?: Record<string, unknown> | null }): ConnectionView;
  transferOwner(scope: ConnectionScope, options?: { owner?: string; ownerRole?: string; actor?: string; audit?: Record<string, unknown> | null }): ConnectionView;
  reencryptSecrets(options: { secretKey: string | Buffer; keyId: string; actor?: string; audit?: Record<string, unknown> | null }): Readonly<{ keyId: string; previousKeyId: string; reencryptedCount: number }>;
  exportSafeMetadata(): readonly ConnectionView[];
}

export type MappingConversion = 'none' | 'trim' | 'number' | 'boolean' | 'date' | 'lowercase' | 'uppercase';

export interface ConnectorMappingFieldInput {
  source: string;
  target: string;
  convert?: MappingConversion;
  required?: boolean;
  defaultValue?: unknown;
}

export interface ConnectorMappingInput {
  id: string;
  connector: string;
  operation: string;
  entity: string;
  matchOn: {
    sourceField: string;
    targetField: string;
  };
  onDuplicate?: 'update' | 'skip' | 'flag';
  fields: ConnectorMappingFieldInput[];
}

export interface ValidatedConnectorMapping {
  readonly id: string;
  readonly connector: string;
  readonly operation: string;
  readonly entity: string;
  readonly onDuplicate: 'update' | 'skip' | 'flag';
  readonly matchOn: Readonly<{
    sourceField: string;
    targetField: string;
  }>;
  readonly fields: readonly Readonly<{
    source: string;
    target: string;
    convert: MappingConversion;
    required?: boolean;
    defaultValue?: unknown;
  }>[];
}

export interface MappingDecision {
  action: 'skip' | 'update' | 'create' | 'override';
  overrides?: Record<string, unknown>;
}

export interface PreviewConnectorMappingOptions {
  entity?: EntityDefinition;
  decisions?: Record<string, MappingDecision>;
}

export interface ConnectorMappingPreviewRow {
  rowIndex: number;
  rowKey: string;
  source: Record<string, unknown>;
  values: Record<string, unknown>;
  status: 'create' | 'update' | 'skip' | 'duplicate' | 'rejected';
  matchedRecordId: string | null;
  errors: string[];
  notes: string[];
  decision: MappingDecision | null;
}

export interface ConnectorMappingPreview {
  ok: boolean;
  summary: {
    total: number;
    create: number;
    update: number;
    skip: number;
    duplicate: number;
    rejected: number;
  };
  rows: ConnectorMappingPreviewRow[];
  readyRecords: Array<{
    rowIndex: number;
    action: 'create' | 'update';
    matchedRecordId: string | null;
    values: Record<string, unknown>;
  }>;
}

export type DeliveryJobStatus =
  | 'queued'
  | 'delivering'
  | 'retry-wait'
  | 'delivered'
  | 'uncertain'
  | 'failed'
  | 'reconciled';

export interface DeliveryJob {
  jobId: string;
  idempotencyKey: string;
  appId: string;
  revision: string;
  recordId: string;
  connector: string;
  operation: string;
  connectionScope: (ConnectionScope & { scopeKey?: string }) | null;
  permissions?: string[] | null;
  input: Record<string, unknown>;
  idempotentProvider: boolean;
  status: DeliveryJobStatus;
  attemptLimit: number;
  nextAttemptAt: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  externalId: string | null;
  summary: string;
  lastError: Record<string, unknown> | null;
  reconciledBy: string | null;
  reconciledAt: string | null;
  reconcileNote: string;
  attempts: Record<string, unknown>[];
  replays: Record<string, unknown>[];
}

export interface DeliveryQueueOptions {
  directory?: string;
  now?: () => number;
  maxAttempts?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}

export interface EnqueueDeliveryOptions {
  idempotencyKey: string;
  appId: string;
  revision?: string;
  recordId: string;
  connector: string;
  operation: string;
  connectionScope?: (ConnectionScope & { scopeKey?: string }) | null;
  permissions?: string[] | null;
  input?: Record<string, unknown>;
  idempotentProvider?: boolean;
}

export interface DeliveryAttemptContext {
  jobId: string;
  idempotencyKey: string;
  appId: string;
  revision: string;
  recordId: string;
  connector: string;
  operation: string;
  connectionScope: (ConnectionScope & { scopeKey?: string }) | null;
  permissions?: string[] | null;
  input: Record<string, unknown>;
  attempt: number;
}

export interface DeliveryExecutionOutcome {
  externalId?: string | null;
  summary?: string;
}

export interface DeliveryBatchSummary {
  processed: number;
  delivered: number;
  retryWait: number;
  uncertain: number;
  failed: number;
  skipped: number;
}

export interface DeliveryQueueSummary {
  readonly total: number;
  readonly queued: number;
  readonly delivering: number;
  readonly 'retry-wait': number;
  readonly delivered: number;
  readonly uncertain: number;
  readonly failed: number;
  readonly reconciled: number;
}

export interface DeliveryQueue {
  enqueue(options?: EnqueueDeliveryOptions): { job: DeliveryJob; duplicate: boolean };
  processDue(options?: {
    execute: (context: DeliveryAttemptContext) => DeliveryExecutionOutcome | void | Promise<DeliveryExecutionOutcome | void>;
    limit?: number;
  }): Promise<DeliveryBatchSummary>;
  replay(jobId: string, options?: { actor?: string; reason?: string }): DeliveryJob;
  reconcile(jobId: string, options?: { actor?: string; externalId: string; note?: string }): DeliveryJob;
  getJob(jobId: string): DeliveryJob | null;
  findByIdempotencyKey(key: string): DeliveryJob | null;
  listJobs(filter?: {
    status?: DeliveryJobStatus;
    appId?: string;
    recordId?: string;
    connector?: string;
  }): DeliveryJob[];
  summarize(): DeliveryQueueSummary;
}

export interface SignWebhookPayloadOptions {
  payload: string | Buffer;
  timestamp: number;
  secret: string;
}

export interface SignedWebhookPayload {
  timestamp: string;
  signature: string;
}

export interface VerifyWebhookSignatureOptions {
  payload: string | Buffer;
  signatureHeader: string;
  timestampHeader: string;
  secret: string;
  maxSkewSeconds?: number;
  now?: () => number;
}

export type WebhookVerificationResult =
  | { ok: true; timestamp: number }
  | { ok: false; code: 'missing-signature' | 'invalid-timestamp' | 'stale-timestamp' | 'invalid-signature'; error: string };

export type SyncOwnershipMode = 'external' | 'local' | 'latest';

export interface SyncEngineOptions {
  directory?: string;
  streamId: string;
  ownership?: Record<string, SyncOwnershipMode>;
  externalIdField?: string;
  now?: () => number;
}

export interface SyncInboundEvent {
  eventId: string;
  externalId: string;
  sequence?: number;
  occurredAt: number | string;
  data?: Record<string, unknown>;
  source?: string;
}

export interface SyncEventOutcome {
  status: 'created' | 'updated' | 'duplicate-ignored' | 'out-of-order-ignored';
  record: Record<string, unknown> | null;
  preservedFields: string[];
}

export interface SyncPageResult {
  items: SyncInboundEvent[];
  nextCursor?: string | null;
  hasMore?: boolean;
}

export interface ScheduledSyncResult {
  mode: 'incremental' | 'backfill';
  pagesProcessed: number;
  startCursor: string | null;
  endCursor: string | null;
  counts: {
    created: number;
    updated: number;
    duplicateIgnored: number;
    outOfOrderIgnored: number;
  };
}

export interface SyncEngineState {
  readonly streamId: string;
  readonly cursor: string | null;
  readonly recordCount: number;
  readonly seenEvents: number;
  readonly historyLength: number;
}

export interface SyncEngine {
  applyLocalEdit(
    externalId: string,
    patch?: Record<string, unknown>,
    options?: { actor?: string; at?: number | string }
  ): Record<string, unknown>;
  applyInboundEvent(event: SyncInboundEvent): SyncEventOutcome;
  runScheduledSync(options?: {
    fetchPage: (cursor: string | null) => SyncPageResult | Promise<SyncPageResult>;
    mode?: 'incremental' | 'backfill';
    startCursor?: string | null;
    maxPages?: number;
  }): Promise<ScheduledSyncResult>;
  getState(): SyncEngineState;
  getRecord(externalId: string): Record<string, unknown> | null;
  listRecords(): Record<string, unknown>[];
  getHistory(externalId?: string): Record<string, unknown>[];
}

export interface PackCompatibilityInfo {
  readonly id: string;
  readonly supportedVersions: readonly string[];
  readonly capabilities: readonly string[];
  readonly connectors: Readonly<Record<string, readonly string[]>>;
  readonly permissions: readonly string[];
  readonly configuration: string;
  readonly dataAccess: string;
  readonly upgradeBehavior: string;
  readonly fallback: string;
}

export interface CompatibilityMatrix {
  readonly runtimeVersion: string;
  readonly blueprintVersion: number;
  readonly connectorContract: string;
  readonly pallattuDefaultVersion: string;
  readonly supportedPallattuVersions: readonly string[];
  readonly packs: Readonly<Record<string, PackCompatibilityInfo>>;
}

export interface DiagnoseCompatibilityOptions {
  registry: CapabilityRegistry;
  requirements?: {
    packs?: Array<{ id: string; version?: string }>;
    capabilities?: Array<{ type: string; version?: string }>;
    connectors?: Array<{ name: string; operations?: string[] }>;
  };
}

export interface CompatibilityIssue {
  code: string;
  target: string;
  expectedVersion: string | null;
  actualVersion: string | null;
  message: string;
  fallback: string;
}

export interface CompatibilityDiagnosis {
  readonly ok: boolean;
  readonly runtimeVersion: string;
  readonly installed: Readonly<{
    packs: Array<{ id: string; version: string }>;
    capabilities: Array<{ type: string; provider: string; version: string }>;
    connectors: Array<{ name: string; operations: string[] }>;
  }>;
  readonly issues: readonly CompatibilityIssue[];
}

export interface ProductionAuditOptions {
  directory?: string;
  retentionDays?: number;
  maxEntries?: number;
  signingSecret?: string | null;
  now?: () => number;
}

export interface ProductionAuditInput {
  eventType?: string;
  actor?: string;
  appId?: string | null;
  releaseId?: string | null;
  definitionHash?: string | null;
  action?: string | null;
  recordId?: string | null;
  checksPassed?: string[];
  capabilities?: string[];
  correlationId?: string | null;
}

export interface ProductionAuditEntry {
  seq: number;
  at: string;
  eventType: string;
  actor: string;
  appId: string | null;
  releaseId: string | null;
  definitionHash: string | null;
  action: string | null;
  recordId: string | null;
  checksPassed: string[];
  capabilities: string[];
  correlationId: string | null;
  prevHash: string;
  entryHash: string;
  signature?: string;
}

export interface AuditChainVerification {
  ok: boolean;
  count: number;
  brokenAt: number | null;
  reason: string;
}

export interface ProductionAuditFilter {
  releaseId?: string;
  appId?: string;
  actor?: string;
  recordId?: string;
  eventType?: string;
  correlationId?: string;
  action?: string;
}

export interface ProductionAuditPruneResult {
  archivedCount: number;
  remainingCount: number;
  archivePath: string | null;
}

export interface ProductionAudit {
  record(event: ProductionAuditInput): ProductionAuditEntry;
  verifyChain(): AuditChainVerification;
  exportCheckpoint(): Readonly<Record<string, unknown>>;
  verifyCheckpoint(checkpoint: Record<string, unknown>): { ok: boolean; reason: string };
  readEntries(filter?: ProductionAuditFilter): ProductionAuditEntry[];
  pruneExpired(options?: { retentionDays?: number; now?: () => number }): ProductionAuditPruneResult;
}

export interface TraceReleaseOptions {
  releaseDirectory: string;
  auditDirectory: string;
  releaseId?: string;
  recordId?: string;
  actionId?: string;
  signingSecret?: string | null;
}

export interface ReleaseActionTrace {
  readonly releaseId: string;
  readonly active: boolean;
  readonly pin: RuntimePin;
  readonly apps: Array<{
    appId: string;
    title: string;
    definitionHash: string;
    access: BlueprintAccess | null;
    entities: string[];
    pages: string[];
  }>;
  readonly operations: Record<string, unknown>[];
  readonly chainVerified: boolean;
  readonly chainReport: AuditChainVerification;
  readonly auditEntries: ProductionAuditEntry[];
}

export interface WorkspaceAdminOptions {
  directory?: string;
  sessions?: HostSessions | null;
  connectionStore?: ConnectionStore | null;
  allowedEnvironments?: readonly string[];
  now?: () => number;
}

export interface WorkspaceMember {
  userId: string;
  email: string;
  roles: string[];
  status: 'active' | 'removed';
  joinedAt: string;
  updatedBy?: string;
  updatedAt?: string;
  removedBy?: string;
  removedAt?: string;
}

export interface WorkspaceRecord {
  workspaceId: string;
  name: string;
  createdAt: string;
  members: Record<string, WorkspaceMember>;
  environments: Record<string, Record<string, unknown>>;
  connectorGrants: Record<string, string[]>;
  credentialOwners: Record<string, Record<string, unknown>>;
}

export interface WorkspaceAdmin {
  createWorkspace(options?: {
    workspaceId: string;
    name: string;
    adminUserId: string;
    adminEmail: string;
  }): WorkspaceRecord;
  setEnvironmentConfig(options?: {
    workspaceId: string;
    environment: string;
    config?: Record<string, unknown>;
    actorId: string;
  }): Record<string, unknown>;
  getEnvironmentConfig(workspaceId: string, environment: string): Record<string, unknown> | null;
  grantConnector(options?: {
    workspaceId: string;
    appId: string;
    connectorOperation: string;
    actorId: string;
  }): string[];
  revokeConnectorGrant(options?: {
    workspaceId: string;
    appId: string;
    connectorOperation: string;
    actorId: string;
  }): string[];
  setCredentialOwner(options?: {
    workspaceId: string;
    appId: string;
    environment: string;
    connectorId: string;
    ownerRole: string;
    actorId: string;
  }): Record<string, unknown>;
  inviteMember(options?: {
    workspaceId: string;
    email: string;
    roles: string[];
    invitedBy: string;
  }): {
    inviteId: string;
    token: string;
    workspaceId: string;
    email: string;
    roles: string[];
    expiresAt: number;
  };
  acceptInvite(options?: { token: string; userId: string }): {
    member: WorkspaceMember;
    cookie: string | null;
  };
  updateMemberRoles(options?: {
    workspaceId: string;
    userId: string;
    roles: string[];
    updatedBy: string;
  }): WorkspaceMember;
  removeMember(options?: {
    workspaceId: string;
    userId: string;
    removedBy: string;
  }): { member: WorkspaceMember; revokedSessions: number };
  authenticateRequest(req: IncomingMessage, workspaceId: string): TenantMembership | null;
  authorizeConnector(options?: {
    req: IncomingMessage;
    workspaceId: string;
    appId: string;
    connectorOperation: string;
    appDefinition?: BlueprintDefinition | null;
  }): { allowed: boolean; actor: Actor | null; reason: string };
  canManageConnection(options?: {
    req: IncomingMessage;
    workspaceId: string;
    appId: string;
    environment: string;
    connectorId: string;
  }): { allowed: boolean; actor: Actor | null; reason: string };
  listMembers(workspaceId: string): WorkspaceMember[];
  getWorkspace(workspaceId: string): WorkspaceRecord;
}

export interface IncidentAlert {
  readonly id: string;
  readonly rule: string;
  readonly severity: string;
  readonly correlationId: string | null;
  readonly summary: string;
  readonly openedAt: string;
  readonly acknowledgedBy: string | null;
  readonly acknowledgedAt: string | null;
  readonly acknowledgeNote: string;
}

export interface IncidentMonitorOptions {
  alertThresholds?: {
    errorRate5xx?: number;
    minRequestsForRate?: number;
    consecutiveWorkerFailures?: number;
    uncertainJobs?: number;
    failedJobs?: number;
  };
  maxEvents?: number;
  onAlert?: ((alert: IncidentAlert) => unknown) | null;
  now?: () => number;
}

export interface IncidentHealthReport {
  readonly status: 'healthy' | 'degraded' | 'unhealthy';
  readonly checkedAt: string;
  readonly openAlerts: number;
  readonly signals: Readonly<{
    storage: 'ok' | 'failed';
    release: 'ok' | 'failed';
    worker: 'ok' | 'degraded';
    delivery: 'ok' | 'degraded';
  }>;
  readonly deliverySummary: DeliveryQueueSummary | null;
}

export interface IncidentMonitor {
  recordEvent(rawEvent: Record<string, unknown>): Readonly<DiagnosticEvent>;
  acknowledgeAlert(alertId: string, options?: { actor?: string; note?: string }): IncidentAlert;
  listAlerts(options?: { openOnly?: boolean }): IncidentAlert[];
  correlate(correlationId: string): Readonly<DiagnosticEvent>[];
  listEvents(): Readonly<DiagnosticEvent>[];
  getHealth(options?: {
    deliveryQueue?: Pick<DeliveryQueue, 'summarize'> | null;
    releaseHealthy?: boolean;
    storageHealthy?: boolean;
  }): IncidentHealthReport;
}

export interface DataGovernancePolicy {
  readonly policyVersion: string;
  readonly supportedDataTypes: readonly string[];
  readonly excludedDataWithoutDedicatedControls: readonly string[];
  readonly retention: Readonly<{
    activeRecords: string;
    productionAuditDays: number;
    backupSnapshotsDays: number;
    hostSessionMaxSeconds: number;
  }>;
  readonly storageLocations: Readonly<Record<string, string>>;
  readonly dependencyPolicy: string;
  readonly incidentResponse: Readonly<{
    vulnerabilityAckTargetHours: number;
    credentialRevocationSlaMinutes: number;
    backupRestoreRtoMinutes: number;
  }>;
}

export interface ExportSubjectDataOptions {
  storage: ReadOnlyStorage;
  appId: string;
  entities?: string[];
  workflows?: string[];
  match: (
    record: Record<string, unknown>,
    context: { scope: StorageScope; collection: string }
  ) => boolean;
}

export interface SubjectDataExport {
  readonly exportedAt: string;
  readonly appId: string;
  readonly counts: Readonly<{
    entities: number;
    workflows: number;
    total: number;
  }>;
  readonly records: Readonly<{
    entities: Record<string, Record<string, unknown>[]>;
    workflows: Record<string, Record<string, unknown>[]>;
  }>;
}

export interface DeleteSubjectDataOptions {
  storage: FileStorage;
  appId: string;
  scope?: StorageScope;
  collectionId: string;
  recordId: string;
  actor?: string;
  audit?: Pick<ProductionAudit, 'record'> | null;
}

export interface DeleteSubjectDataResult {
  readonly deleted: boolean;
  readonly deletedCount: number;
  readonly verifiedRemoved: boolean;
}

export interface RotateConnectionSecretOptions {
  connectionStore: ConnectionStore;
  scope: ConnectionScope;
  newSecret: string;
  probe?: ConnectionProbe;
  actor?: string;
  audit?: Pick<ProductionAudit, 'record'> | null;
}

export interface RotateConnectionSecretResult {
  readonly ok: boolean;
  readonly status: ConnectionStatus;
  readonly message: string;
  readonly connection: ConnectionView | null;
}

export interface OpenAIModelConnectionOptions {
  apiKey: string;
  models: string[];
  timeoutMs?: number;
}

export interface OllamaModelConnectionOptions {
  models: string[];
  origin?: string;
  timeoutMs?: number;
}

export interface StudioModelConnection {
  label: string;
  models: string[];
  test(options: { model: string; signal?: AbortSignal }): Promise<boolean>;
  propose(request: Record<string, unknown>, options: { model: string; signal?: AbortSignal }): Promise<Record<string, unknown>>;
}

export interface JwkKey {
  kty: string;
  use?: string;
  alg?: string;
  kid?: string;
  [key: string]: unknown;
}

export type JwksInput = JwkKey[] | { keys: JwkKey[] };

export interface VerifyIdTokenOptions {
  issuer: string;
  audience: string;
  nonce?: string;
  jwks: JwksInput;
  now?: () => number;
  clockSkewSeconds?: number;
}

export interface IdTokenClaims {
  readonly iss: string;
  readonly aud: string | string[];
  readonly sub: string;
  readonly exp: number;
  readonly nbf?: number;
  readonly iat?: number;
  readonly nonce?: string;
  readonly [claim: string]: unknown;
}

export interface HttpResponseBodyReader {
  read(): Promise<{ value?: Uint8Array; done: boolean }>;
  cancel(): Promise<void>;
  releaseLock(): void;
}

export interface HttpResponseLike {
  readonly ok: boolean;
  readonly headers: {
    get(name: string): string | null;
  };
  readonly body: {
    getReader(): HttpResponseBodyReader;
    cancel(): Promise<void>;
  } | null;
}

export type FetchLike = (
  url: string,
  init?: {
    method?: string;
    redirect?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
) => Promise<HttpResponseLike>;

export interface OidcHostAuthOptions {
  issuer: string;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  authorizeEndpoint: string;
  tokenEndpoint: string;
  jwks: JwksInput | (() => JwksInput | Promise<JwksInput>);
  roleClaim?: string;
  roleMap: Map<string, string | string[]> | Record<string, string | string[]>;
  sessions?: HostSessions;
  stateCookieName?: string;
  stateTtlSeconds?: number;
  maxPending?: number;
  tenantId?: string | null;
  now?: () => number;
  fetchImpl?: FetchLike;
  clockSkewSeconds?: number;
}

export interface OidcHostAuth {
  readonly sessions: HostSessions;
  authenticate(req: IncomingMessage): Actor | null;
  authenticateMembership(req: IncomingMessage, tenantId: string): TenantMembership | null;
  startLogin(options?: { returnTo?: string }): {
    authorizationUrl: string;
    stateCookie: string;
  };
  handleCallback(options?: {
    code: string;
    state: string;
    stateCookie?: string;
    request?: IncomingMessage;
  }): Promise<{
    actor: Actor;
    claims: Readonly<IdTokenClaims>;
    setCookie: string;
    clearStateCookie: string;
    returnTo: string;
  }>;
  handleLogout(options?: { request?: IncomingMessage }): { clearCookie: string };
  revokeUser(actorId: string): number;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface McpServerOptions {
  registry?: CapabilityRegistry;
  appsDir?: string;
  rehearseIntegrations?: boolean;
  policyInvariants?: PolicyInvariants;
  version?: string;
}

export interface McpServer {
  handleMessage(raw: string | Record<string, unknown>): Promise<JsonRpcResponse | null>;
  close(): Promise<boolean>;
}

export interface ServeMcpStdioOptions {
  registry?: CapabilityRegistry;
  appsDir?: string;
  rehearseIntegrations?: boolean;
  policyInvariants?: PolicyInvariants;
  input?: Readable;
  output?: Writable;
  errorOutput?: Writable;
}

export type PackKind = 'workflow-pack' | 'capability-pack' | 'hybrid-pack';

export interface PackBlueprintEntry {
  id: string;
  title: string;
  path: string;
  summary?: string;
  fixtures?: string;
}

export interface PackExtensionEntry {
  module: string;
  exportName?: string;
}

export interface PackCapabilitiesSpec {
  provides?: string[];
  requires?: string[];
}

export interface PackManifest {
  manifestVersion: 1;
  id: string;
  version: string;
  name: string;
  summary: string;
  kind: PackKind;
  runtimeVersion?: string;
  tags?: string[];
  author?: string;
  license?: string;
  capabilities?: PackCapabilitiesSpec;
  permissions?: string[];
  blueprints?: PackBlueprintEntry[];
  extension?: PackExtensionEntry;
}

export interface LoadedPackBlueprint {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly summary: string | null;
  readonly definition: Readonly<BlueprintDefinition>;
}

export interface LoadedShareablePack {
  readonly manifest: Readonly<PackManifest>;
  readonly rootDir: string;
  readonly digest: string;
  readonly runtimeCompatible: boolean;
  readonly extensionLoaded: boolean;
  readonly extensionPack: CapabilityPack | null;
  readonly blueprints: readonly LoadedPackBlueprint[];
  readonly fixtures: Readonly<Record<string, readonly Record<string, unknown>[]>>;
  readonly warnings: readonly string[];
}

export interface PackRegistryEntry {
  readonly id: string;
  readonly version: string;
  readonly name: string;
  readonly summary: string;
  readonly kind: PackKind;
  readonly tags: readonly string[];
  readonly permissions: readonly string[];
  readonly blueprints: readonly string[];
  readonly hasExtension: boolean;
  readonly extensionLoaded: boolean;
  readonly runtimeCompatible: boolean;
  readonly digest: string;
  readonly rootDir: string;
  readonly warnings: readonly string[];
}

export interface PackRegistryResult {
  readonly packs: ReadonlyMap<string, LoadedShareablePack>;
  readonly entries: readonly PackRegistryEntry[];
  readonly errors: readonly string[];
  readonly digest: string;
}

export interface LoadShareablePackOptions {
  registry?: CapabilityRegistry;
  allowExtensions?: boolean;
  grantPermissions?: readonly string[];
  validateBlueprints?: boolean;
}

export interface DiscoverPackRegistryOptions extends LoadShareablePackOptions {
  kind?: PackKind;
  tag?: string;
  query?: string;
}

export interface InstallShareablePackOptions {
  registry: CapabilityRegistry;
  allowExtensions?: boolean;
  grantPermissions?: readonly string[];
}

export interface InstalledShareablePack {
  readonly pack: LoadedShareablePack;
  readonly installedExtension: boolean;
  readonly blueprints: readonly BlueprintDefinition[];
  readonly diagnosis: Readonly<CompatibilityDiagnosis>;
}

export interface MaterializePackOptions {
  overwrite?: boolean;
  allowExtensions?: boolean;
  grantPermissions?: readonly string[];
  registry?: CapabilityRegistry;
}

export interface MaterializePackResult {
  readonly packId: string;
  readonly version: string;
  readonly targetDir: string;
  readonly files: readonly string[];
}

export declare function attachAppRuntime(server: Server, options: AppServerOptions): RequestListener;
export declare function createAppServer(options: AppServerOptions): Server;
export declare function createBuiltinRegistry(): CapabilityRegistry;
export declare function createCapabilityRegistry(): CapabilityRegistry;
export declare function loadApps(
  directory: string,
  registry: CapabilityRegistry,
  options?: LoadAppsOptions
): Promise<LoadedAppsResult>;
export declare function validateBlueprint<T extends BlueprintDefinition = BlueprintDefinition>(
  app: T,
  registry: Pick<CapabilityRegistry, 'get' | 'getConnector'>
): T;
export declare function bundleBlueprint(
  sourcePath: string,
  options?: BundleBlueprintOptions
): Promise<BundledBlueprint>;
export declare function loadBlueprintSource(
  sourcePath: string,
  options?: LoadBlueprintSourceOptions
): Promise<LoadedBlueprintSource>;
export declare function splitBlueprint(
  definition: BlueprintDefinition,
  targetDir: string,
  options?: SplitBlueprintOptions
): Promise<SplitBlueprintResult>;
export declare function fingerprint(value: unknown): string;

export declare function createFileStorage(
  directory: string,
  options: FileStorageOptions & { readOnly: true }
): ReadOnlyStorage;
export declare function createFileStorage(
  directory: string,
  options?: FileStorageOptions & { readOnly?: false }
): FileStorage;
export declare function createFileStorage(
  directory: string,
  options: FileStorageOptions
): ReadOnlyStorage | FileStorage;

export declare function measureReceiptUsage(directory: string): Readonly<ReceiptUsage>;
export declare function approveRelease(options: ApproveReleaseOptions): Promise<string>;
export declare function checkRelease(options: CheckReleaseOptions): Promise<ReleaseCheckReport>;
export declare function checkRuntimeUpgrade(options: CheckRuntimeUpgradeOptions): Promise<RuntimeUpgradeReport>;
export declare function evaluateReleasePin(
  releasePin: RuntimePin | null | undefined,
  currentPin: RuntimePin | null | undefined,
  options?: { strictPin?: boolean }
): ReleasePinEvaluation;
export declare function releaseDefinitions(
  options: ReleaseDefinitionsOptions
): () => Promise<LoadedAppsResult>;
export declare function releaseStatus(directory: string): Promise<ReleaseStatusReport>;
export declare function stageRelease(options: StageReleaseOptions): Promise<ReleaseReviewSummary>;
export declare function compareSemver(
  a: string | ParsedSemver,
  b: string | ParsedSemver
): number;
export declare function isSemverCompatible(
  pinned: string | ParsedSemver,
  actual: string | ParsedSemver
): boolean;
export declare function parseSemver(version: string): ParsedSemver | null;
export declare function createStudioServer(options?: StudioServerOptions): Server;
export declare function createTenantServer(options: TenantServerOptions): Server;
export declare function startTenantProcess(options: StartTenantProcessOptions): TenantProcessHandle;
export declare function createHostSessions(options?: HostSessionsOptions): HostSessions;
export declare function createSqliteHostSessions(options: HostSessionsOptions & { filePath: string }): HostSessions & { close(): void };
export declare function connectorError(
  kind: ConnectorErrorKind,
  message: string,
  details?: ConnectorErrorDetails
): ConnectorError;
export declare function defineConnector(
  name: string,
  entry: ConnectorDefinitionInput
): DefinedConnector;
export declare function invokeConnectorAsync(
  operation: DefinedConnectorOperation,
  input: Record<string, unknown>,
  options?: InvokeConnectorOptions
): Promise<Record<string, unknown> | Record<string, unknown>[]>;
export declare function createConnectionStore(options?: ConnectionStoreOptions): ConnectionStore;
export declare function formatRecoveryGuidance(
  connection: Partial<ConnectionView> & ConnectionScope
): string;
export declare function renderConnectionBanner(
  connection: Partial<ConnectionView> & ConnectionScope
): string;
export declare const mappingConversions: readonly [
  'none',
  'trim',
  'number',
  'boolean',
  'date',
  'lowercase',
  'uppercase'
];
export declare function previewConnectorMapping(
  mapping: ConnectorMappingInput | ValidatedConnectorMapping,
  sourceRows?: Record<string, unknown>[],
  existingRecords?: Record<string, unknown>[],
  options?: PreviewConnectorMappingOptions
): ConnectorMappingPreview;
export declare function validateConnectorMapping(
  mapping: ConnectorMappingInput,
  context?: {
    connector?: DefinedConnector;
    operation?: DefinedConnectorOperation;
    entity?: EntityDefinition;
  }
): Readonly<ValidatedConnectorMapping>;
export declare function createDeliveryQueue(options?: DeliveryQueueOptions): DeliveryQueue;
export declare function createSyncEngine(options?: SyncEngineOptions): SyncEngine;
export declare function signWebhookPayload(options: SignWebhookPayloadOptions): SignedWebhookPayload;
export declare function verifyWebhookSignature(
  options?: VerifyWebhookSignatureOptions
): WebhookVerificationResult;
export declare const compatibilityMatrix: Readonly<CompatibilityMatrix>;
export declare function diagnoseCompatibility(
  options?: DiagnoseCompatibilityOptions
): Readonly<CompatibilityDiagnosis>;
export declare function createLocalAudit(directory: string): (event: unknown) => void;
export declare function createProductionAudit(options?: ProductionAuditOptions): ProductionAudit;
export declare function traceReleaseAndActions(
  options?: TraceReleaseOptions
): Readonly<ReleaseActionTrace>;
export declare function createCoordinatedStorage(
  directory: string,
  options?: CoordinatedStorageOptions
): CoordinatedStorage;
export declare function createWorkspaceAdmin(options?: WorkspaceAdminOptions): WorkspaceAdmin;
export declare function createIncidentMonitor(options?: IncidentMonitorOptions): IncidentMonitor;
export declare const dataGovernancePolicy: Readonly<DataGovernancePolicy>;
export declare function deleteSubjectData(
  options?: DeleteSubjectDataOptions
): Readonly<DeleteSubjectDataResult>;
export declare function exportSubjectData(
  options: ExportSubjectDataOptions
): Readonly<SubjectDataExport>;
export declare function rotateConnectionSecret(
  options?: RotateConnectionSecretOptions
): Promise<Readonly<RotateConnectionSecretResult>>;
export declare function createOllamaModelConnection(
  options?: OllamaModelConnectionOptions
): StudioModelConnection;
export declare function createOpenAIModelConnection(
  options?: OpenAIModelConnectionOptions
): StudioModelConnection;
export declare function createOidcHostAuth(options?: OidcHostAuthOptions): OidcHostAuth;
export declare function verifySignedIdToken(
  token: string,
  options?: VerifyIdTokenOptions
): Readonly<IdTokenClaims>;
export declare function createMcpServer(options?: McpServerOptions): McpServer;
export declare function serveMcpStdio(options?: ServeMcpStdioOptions): Promise<void>;
export declare const bundledPacksDir: string;
export declare function validatePackManifest(
  manifest: PackManifest,
  sourceLabel?: string
): Readonly<PackManifest>;
export declare function loadShareablePack(
  packDir: string,
  options?: LoadShareablePackOptions
): Promise<LoadedShareablePack>;
export declare function discoverPackRegistry(
  packsDir?: string,
  options?: DiscoverPackRegistryOptions
): Promise<PackRegistryResult>;
export declare function installShareablePack(
  packOrDir: string | LoadedShareablePack,
  options: InstallShareablePackOptions
): Promise<InstalledShareablePack>;
export declare function materializePackBlueprints(
  packOrDir: string | LoadedShareablePack,
  targetDir: string,
  options?: MaterializePackOptions
): Promise<MaterializePackResult>;
export declare function analyzeBriefAmbiguities(brief: string): {
  thresholdOperator: 'gt' | 'gte' | null;
  thresholdAmount: number | null;
  questions: Array<{ id: string; prompt: string; options: string[] }>;
  unsupportedReasons: string[];
};
export declare function createConversationalAuthoringSession(options: {
  registry: CapabilityRegistry;
  propose?: ((request: unknown, context: unknown) => unknown | Promise<unknown>) | null;
}): Record<string, unknown>;
export declare function createNotificationDispatcher(options: {
  storage?: (ReadOnlyStorage & Partial<Pick<FileStorage, 'save'>>) | null;
  send: (message: Record<string, unknown>) => unknown;
  now?: () => number;
}): {
  notifySubmission: (input: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
  notifyDecision: (input: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
  scanOverdueReminders: (input: Record<string, unknown>) => Promise<Array<Record<string, unknown>>>;
  sentCount: () => number;
};
export declare function amountToCents(amount: number | string, currency?: string): number;
export declare function createWorkflowDeliveryBridge(options: Record<string, unknown>): {
  handleTransition: (event: Record<string, unknown>) => Record<string, unknown>;
};
export declare function buildDeliveryTrace(options: Record<string, unknown>): Readonly<Record<string, unknown>>;
export declare function renderDeliveryTraceHtml(trace: Record<string, unknown>): string;
export declare function createOperatorDeliveryController(options: Record<string, unknown>): Readonly<{
  inspect: (jobId: string, options?: Record<string, unknown>) => Readonly<Record<string, unknown>>;
  listTraces: (filter?: Record<string, unknown>, options?: Record<string, unknown>) => Array<Readonly<Record<string, unknown>>>;
  replay: (jobId: string, options?: Record<string, unknown>) => Record<string, unknown>;
  reconcile: (jobId: string, options?: Record<string, unknown>) => Record<string, unknown>;
  reconnectAndReplay: (jobId: string, options?: Record<string, unknown>) => Promise<{ job: Record<string, unknown>; connection: Record<string, unknown> }>;
}>;
export declare function capturePilotBackup(options: Record<string, unknown>): Record<string, unknown>;
export declare function restorePilotBackup(options: Record<string, unknown>): Record<string, unknown>;
export declare function createSqliteStorage(filePath: string, options?: Record<string, unknown>): Readonly<Record<string, unknown>>;
export declare function migrateFileStorageToSqlite(sourceDir: string, sqliteFilePath: string, options?: Record<string, unknown>): { collectionsMigrated: number; recordsMigrated: number; receiptsMigrated: number };
export declare function migrateSqliteToFileStorage(sqliteFilePath: string, targetDir: string, options?: Record<string, unknown>): { collectionsMigrated: number; recordsMigrated: number; receiptsMigrated: number };
export declare function collectOperatorSnapshot(options?: Record<string, unknown>): Promise<Readonly<Record<string, unknown>>>;
export declare function createOperatorDashboardHandler(options?: Record<string, unknown>): (req: unknown, res: unknown, context?: Record<string, unknown>) => Promise<boolean>;
export declare function createUsageTracker(options?: Record<string, unknown>): Readonly<Record<string, unknown>>;
export declare function createPackInstallManager(options: Record<string, unknown>): Readonly<Record<string, unknown>>;
export declare function rehearseUpgrade(options: Record<string, unknown>): Promise<Readonly<Record<string, unknown>>>;
export declare function isBlockedIp(rawIp: string, options?: { allowLoopback?: boolean }): boolean;
export declare function assertSafeOutboundUrl(rawUrl: string, options?: Record<string, unknown>): URL;
export declare function readBoundedResponse(response: Response, options?: { maxBytes?: number; expectJson?: boolean }): Promise<unknown>;
export declare function safeFetch(rawUrl: string, options?: Record<string, unknown>): Promise<Response>;
export declare function computePackTreeDigest(packDir: string): Readonly<{ format: string; digest: string; files: ReadonlyArray<{ path: string; sha256: string; bytes: number }> }>;
export declare function signPack(packDir: string, options: Record<string, unknown>): Readonly<Record<string, unknown>>;
export declare function verifyPackSignature(packDir: string, options: Record<string, unknown>): Readonly<{ ok: boolean; keyId: string | null; treeDigest: string | null; reason: string }>;

export interface PolicyInvariantViolation {
  rule: string;
  message: string;
  path?: string;
}

export interface PolicyInvariants {
  immutableAccess?: boolean;
  immutableStates?: boolean;
  maxNumericThreshold?: Record<string, number | Record<string, number>>;
  disallowThresholdRelaxation?: boolean;
  disallowNewConnectors?: boolean;
  disallowAutoApprove?: boolean;
}

export interface PolicyInvariantResult {
  readonly ok: boolean;
  readonly violations: PolicyInvariantViolation[];
}

export declare function checkPolicyInvariants(
  beforeApp: BlueprintDefinition | null | undefined,
  afterApp: BlueprintDefinition,
  invariants: PolicyInvariants,
  registry?: CapabilityRegistry
): PolicyInvariantResult;
