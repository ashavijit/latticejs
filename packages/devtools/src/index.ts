export { diffGraphs, type GraphDiff, type NodeChange } from "./diff.js"
export {
  type DoctorFinding,
  type DoctorOptions,
  type DoctorSeverity,
  type DoctorThresholds,
  doctorRules,
  runDoctor,
} from "./doctor.js"
export { dependenciesOf, dependentsOf, moduleSurface } from "./query.js"
