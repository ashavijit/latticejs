// Internal: drives load at a URL for profiling runs.
import autocannon from "autocannon"

await autocannon({ url: `${process.argv[2]}/users`, connections: 50, duration: 5 })
