export {
  Application,
  type ApplicationOptions,
  type InspectOptions,
} from "./application/application.js"
export { renderBanner } from "./application/banner.js"
export {
  definePlugin,
  instantiatePlugin,
  type Plugin,
  type PluginFactory,
  type PluginSetupContext,
  type PluginStartContext,
} from "./application/plugin.js"
export { createTestApp } from "./application/testing.js"
export {
  isTransport,
  TRANSPORT,
  type Transport,
  type TransportAddress,
} from "./application/transport.js"

export {
  type ConfigDefinition,
  type ConfigShape,
  type ConfigSource,
  defineConfig,
  type InferConfig,
  type LoadConfigOptions,
} from "./config/define-config.js"
export { type EnvField, type EnvResult, env, isEnvField } from "./config/env.js"

export { type Context, type Correlation, createContext } from "./context/context.js"
export { currentContext, requireContext, runInContext } from "./context/storage.js"

export { Container, type ResolveOptions, type ScopeState } from "./di/container.js"
export {
  defineService,
  isServiceDefinition,
  type ServiceDefinition,
  type ServiceDefinitionOptions,
} from "./di/define-service.js"
export {
  Injectable,
  type InjectableMetadata,
  type InjectableOptions,
  readDeclaredDeps,
  readInjectable,
} from "./di/injectable.js"
export {
  type ClassProvider,
  type ConditionalProvider,
  type ConditionSelector,
  type ExistingProvider,
  type FactoryProvider,
  isTenantVariantProvider,
  type NormalizedProvider,
  normalizeProvider,
  normalizeVariant,
  type Provider,
  type ProviderKind,
  type TenantVariant,
  type TenantVariantProvider,
  tenantProvider,
  type ValueProvider,
} from "./di/provider.js"
export { CACHED_SCOPES, isScopeCompatible, Scope, scopeRank } from "./di/scope.js"
export {
  type Constructor,
  type InjectionToken,
  isInjectionToken,
  isToken,
  type Resolved,
  type Token,
  token,
  tokenName,
} from "./di/token.js"

export {
  AppError,
  type AppErrorOptions,
  type ErrorDetails,
  type SerializedError,
} from "./errors/app-error.js"
export { LatticeErrorCode } from "./errors/error-codes.js"
export { LatticeError, type LatticeErrorOptions } from "./errors/lattice-error.js"
export {
  type BuildOptions,
  type BuildResult,
  buildGraph,
  collectModuleDefinitions,
  FALLBACK_VARIANT,
  type GraphBindings,
  type UnresolvedDependency,
} from "./graph/builder.js"
export type { VariantMap } from "./graph/nodes.js"
export {
  type ApplicationGraph,
  type DependencyEdge,
  type EdgeKind,
  type EventNode,
  eventId,
  GRAPH_VERSION,
  type ModuleNode,
  moduleId,
  type ProviderNode,
  type ProviderRole,
  providerId,
  type QueueNode,
  queueId,
  type RouteNode,
  routeId,
  type Visibility,
  type WorkflowNode,
  workflowId,
} from "./graph/nodes.js"
export { normalizeGraph, parseGraph, serializeGraph } from "./graph/serialize.js"
export {
  assertGraphValid,
  type GraphIssue,
  hasErrors,
  type IssueSeverity,
  validateGraph,
} from "./graph/validator.js"
export {
  type BeforeApplicationShutdown,
  type Disposable,
  implementsHook,
  LIFECYCLE_HOOKS,
  type LifecycleHook,
  type OnApplicationBootstrap,
  type OnApplicationError,
  type OnApplicationListen,
  type OnApplicationReady,
  type OnApplicationShutdown,
  type OnConfigLoaded,
  type OnGraphReady,
  type OnHealthCheck,
  type OnModuleDestroy,
  type OnModuleInit,
  type OnModuleReady,
  SHUTDOWN_HOOKS,
  STARTUP_HOOKS,
} from "./lifecycle/hooks.js"
export { type LifecycleListener, LifecycleManager } from "./lifecycle/lifecycle-manager.js"
export {
  getMetadata,
  type MetadataBag,
  type MetadataCarrier,
  type MetadataKey,
  metadataKey,
  pushMetadata,
  readClassMetadata,
  setMetadata,
} from "./metadata/registry.js"
export { METADATA_SYMBOL } from "./metadata/symbol.js"
export { createModuleDefinition, defineModule, isModuleDefinition } from "./module/define-module.js"
export { Module, readModuleDefinition } from "./module/module-decorator.js"
export { resolveModule } from "./module/resolve-module.js"
export type { ModuleDefinition, ModuleOptions, ModuleRef } from "./module/types.js"
export {
  createLogger,
  createNoopLogger,
  type LogFields,
  type Logger,
  type LoggerOptions,
  type LogLevel,
} from "./observability/logger.js"
export {
  type AotManifest,
  type AotProviderPlan,
  type BootAotOptions,
  bootAot,
  computeGraphChecksum,
  verifyAotManifest,
} from "./runtime/aot.js"
export {
  APPLICATION_GRAPH,
  CONTAINER,
  createRuntimeModule,
  LOGGER,
  type RuntimeRefs,
} from "./runtime/runtime-module.js"
export {
  currentTenant,
  loadTenant,
  requireTenant,
  TENANCY_OPTIONS,
  TenancyModule,
  type TenancyOptions,
} from "./tenancy/tenancy-module.js"
export {
  createTenant,
  isServable,
  TENANT,
  type Tenant,
  type TenantStatus,
} from "./tenancy/tenant.js"
export {
  CachingTenantRegistry,
  InMemoryTenantRegistry,
  TENANT_REGISTRY,
  type TenantRegistry,
} from "./tenancy/tenant-registry.js"
export {
  claimResolver,
  compositeResolver,
  headerResolver,
  headersResolver,
  mapResolver,
  pathResolver,
  queryResolver,
  staticResolver,
  subdomainResolver,
  TENANT_RESOLVER,
  type TenantHints,
  type TenantResolver,
} from "./tenancy/tenant-resolver.js"
export {
  type TenantLease,
  TenantScopeManager,
  type TenantScopeManagerOptions,
  type TenantScopeStats,
} from "./tenancy/tenant-scope-manager.js"
