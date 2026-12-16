// Compatibility command for agent tests. Both ordinary and isolated play use
// the regular campaign export, including the complete journal and sound bank.
import { fileURLToPath } from 'node:url'
import { buildCampaign } from './build.mjs'

const out = process.argv[2] ?? fileURLToPath(new URL('../../../../.cache/agent-check/', import.meta.url))
console.log(await buildCampaign(out))
