import { WorkspaceCore } from '../../src/core'

// Child process for the concurrency test: writes tasks while the parent writes too.
const [home, count, prefix] = process.argv.slice(2)
const core = WorkspaceCore.open({ home })
for (let index = 0; index < Number(count); index += 1) {
  core.execute('task.create', { title: `${prefix}-${index}` }, 'cli')
}
core.close()
