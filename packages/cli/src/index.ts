export {
  ArgError,
  type FlagSpec,
  type FlagSpecs,
  type ParsedArgs,
  type PositionalSpec,
  parseArgs,
  suggest,
} from "./args/parser.js"
export { COMMANDS, type RunOptions, run } from "./cli.js"
export {
  type Command,
  type CommandContext,
  defineCommand,
  ExitCode,
  GLOBAL_FLAGS,
} from "./command.js"
export { buildCommand, CLI_VERSION } from "./commands/build.js"
export { devCommand } from "./commands/dev.js"
export { diffCommand } from "./commands/diff.js"
export { doctorCommand } from "./commands/doctor.js"
export { generateCommand } from "./commands/generate.js"
export { graphCommand } from "./commands/graph.js"
export { impactCommand } from "./commands/impact.js"
export { infoCommand } from "./commands/info.js"
export { modulesCommand } from "./commands/modules.js"
export { newCommand } from "./commands/new.js"
export { openapiCommand } from "./commands/openapi.js"
export { routesCommand } from "./commands/routes.js"
export { startCommand } from "./commands/start.js"
export {
  type GeneratedFile,
  renderSchematic,
  SCHEMATICS,
  type SchematicKind,
  toCamelCase,
  toKebabCase,
  toPascalCase,
} from "./commands/templates.js"
export {
  type AppMetadata,
  type BuildMetadataInput,
  buildMetadata,
  METADATA_FILE,
  METADATA_VERSION,
  type MetadataCounts,
  type MetadataModule,
  type MetadataProvider,
  type MetadataRoute,
  renderMetadata,
} from "./metadata/app-metadata.js"
export { parseJsonc, stripJsonComments } from "./metadata/jsonc.js"
export {
  defineLatticeConfig,
  isModuleRef,
  type LatticeConfig,
  resolveRoot,
} from "./project/config.js"
export {
  findConfig,
  inspectProject,
  loadProject,
  type Project,
  ProjectError,
} from "./project/project.js"
export {
  type ColorName,
  color,
  colorEnabled,
  padVisible,
  setColorEnabled,
  stripAnsi,
  supportsColor,
  symbol,
  visibleLength,
} from "./ui/color.js"
export { type Column, type TableOptions, type TreeNode, table, tree } from "./ui/table.js"
