const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { Arch } = require('builder-util')

module.exports = async function afterPackQuickLook(context) {
  if (context.electronPlatformName !== 'darwin') return
  const root = context.packager.projectDir
  const renderer = path.join(root, 'quicklook', 'renderer')
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const extension = path.join(app, 'Contents', 'PlugIns', 'XingularMarkdown.appex')
  const identity = context.packager.platformSpecificBuildOptions.identity || '-'
  const arch = Arch[context.arch]
  execFileSync(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', '--config', path.join(renderer, 'vite.config.mjs')], { cwd: root, stdio: 'inherit' })
  execFileSync('bash', [path.join(root, 'quicklook/native/build.sh'), extension, path.join(renderer, 'dist'), arch, identity], { cwd: root, stdio: 'inherit' })
}
