/* eslint-disable @typescript-eslint/explicit-function-return-type, @typescript-eslint/no-require-imports */

// Icons reach the app only through the shared registry in Xingular UI.
const fs = require('node:fs')
const path = require('node:path')

const rootDir = path.resolve(__dirname, '..')
const sourceRoots = [path.join(rootDir, 'src'), path.join(rootDir, 'tests')]
const forbiddenImports = [
  { pattern: /from\s+['"]lucide-react['"]/, message: 'imports lucide-react directly' },
  { pattern: /@tabler\/icons/, message: 'references Tabler icons' },
  { pattern: /from\s+['"]@solar-icons\/react(?:\/[^'"]*)?['"]/, message: 'imports Solar icons directly' }
]

const violations = []

function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      visit(filePath)
      continue
    }

    if (!/\.(ts|tsx)$/.test(entry.name)) {
      continue
    }

    const source = fs.readFileSync(filePath, 'utf8')
    for (const { pattern, message } of forbiddenImports) {
      if (pattern.test(source)) {
        violations.push(`${path.relative(rootDir, filePath)} ${message}`)
      }
    }
  }
}

for (const sourceRoot of sourceRoots) {
  visit(sourceRoot)
}

if (violations.length > 0) {
  console.error('Icon-set verification failed (import icons from @xingular/ui):')
  for (const violation of violations) {
    console.error(`- ${violation}`)
  }
  process.exit(1)
}

console.log('All app icons use the shared icon registry.')
