export type {
  AdapterOptions,
  Dispatch,
  HttpAdapter,
  ListenOptions,
  UpgradeHandler,
} from "./adapter/adapter.js"
export { NodeHttpAdapter } from "./adapter/node-adapter.js"

export type { HttpContext, RouteInfo } from "./context/http-context.js"

export {
  type ContractContext,
  contractNames,
  type InferContract,
  type RouteContract,
  type ValidateOptions,
  validate,
} from "./contract/route-contract.js"

export {
  Controller,
  type ControllerOptions,
  isController,
  joinPath,
} from "./decorators/controller.js"
export {
  type ControllerMetadata,
  type RouteMetadata,
  readClassStages,
  readController,
  readRoutes,
  registerController,
  routeRecord,
} from "./decorators/metadata.js"
export {
  Contract,
  Delete,
  Get,
  Head,
  HttpCode,
  Options,
  Patch,
  Post,
  Put,
  Use,
} from "./decorators/route.js"

export {
  BadRequest,
  Conflict,
  type ErrorResponse,
  Forbidden,
  MethodNotAllowed,
  NotFound,
  PayloadTooLarge,
  RequestTimeout,
  ServiceUnavailable,
  TooManyRequests,
  toErrorResponse,
  Unauthorized,
  UnsupportedMediaType,
} from "./errors/http-errors.js"

export {
  RouteBuilder,
  type RouteSpec,
  type RouteSpecOptions,
  routes,
} from "./functional/route-builder.js"

export {
  BODY_METHODS,
  BODYLESS_RESPONSE_METHODS,
  HttpMethod,
  isHttpMethod,
} from "./http/method.js"
export {
  type ClientAddressOptions,
  clientAddress,
  decodeFormComponent,
  type HttpRequest,
  parseQuery,
  type QueryValue,
} from "./http/request.js"
export {
  type CookieAttributes,
  type HttpResponse,
  parseCookies,
  type ResponseBody,
  serializeCookie,
} from "./http/response.js"
export { defaultSuccessStatus, isBodyless, statusText } from "./http/status.js"

export { type BodyParserOptions, bodyParser } from "./middleware/body-parser.js"
export {
  type CompressionOptions,
  type CompressionPolicy,
  compress,
  compression,
  type Encoding,
  negotiateEncoding,
} from "./middleware/compression.js"
export {
  type CookieParserOptions,
  cookies,
  signValue,
  verifyValue,
} from "./middleware/cookies.js"
export { type CorsOptions, cors, type OriginPredicate } from "./middleware/cors.js"
export {
  computeEtag,
  type EtagOptions,
  type EtagPolicy,
  etag,
  matchesEtag,
} from "./middleware/etag.js"
export {
  MemoryRateLimitStore,
  type RateLimitOptions,
  type RateLimitStore,
  type RateLimitVerdict,
  rateLimit,
} from "./middleware/rate-limit.js"
export { type RequestIdOptions, readCorrelation, requestId } from "./middleware/request-id.js"
export { type RequestLoggerOptions, requestLogger } from "./middleware/request-logger.js"
export {
  type ContentSecurityPolicyOptions,
  type SecurityHeadersOptions,
  type StrictTransportSecurityOptions,
  securityHeaders,
} from "./middleware/security-headers.js"
export { type TimeoutOptions, timeout } from "./middleware/timeout.js"
export {
  type CheckStatus,
  type HealthOptions,
  type HealthReport,
  healthHandlers,
  runHealthChecks,
} from "./module/health.js"
export { HttpModule, type HttpModuleOptions, SOCKETS } from "./module/http-module.js"
export {
  buildOpenApiDocument,
  type OpenApiDocument,
  type OpenApiInfo,
  openApiDocument,
  storeOpenApiDocument,
} from "./openapi/document.js"
export {
  compose,
  type Handler,
  type NamedStage,
  type Next,
  named,
  type Stage,
} from "./pipeline/stage.js"
export {
  commonPrefixLength,
  decodeParam,
  normalizePath,
  type PatternToken,
  parsePattern,
} from "./router/path.js"
export {
  RadixTree,
  type RouteMatch,
  type RouteRecord,
} from "./router/radix-tree.js"
export { type CompiledRoute, type RouteDefinition, Router } from "./router/router.js"
export { createTestServer, type TestServer } from "./testing.js"

export {
  HttpTransport,
  type HttpTransportOptions,
  type TenancyBinding,
} from "./transport/http-transport.js"
export { acceptKey } from "./websocket/frame.js"
export {
  defineSocket,
  type SocketContext,
  type SocketDefinition,
  type SocketDefinitionOptions,
  SocketServer,
} from "./websocket/gateway.js"
export { SocketHub, WebSocketConnection } from "./websocket/socket.js"
