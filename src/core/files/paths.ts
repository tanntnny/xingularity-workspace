import fs from 'node:fs'
import path from 'node:path'
import { TRASH_DIR } from '../../shared/workspaceFiles'
import { CoreError } from '../errors'

/**
 * Normalizes a path given relative to a folder root. Rejects absolute paths, `..`, empty
 * segments and anything inside the folder's trash.
 */
export function normalizeRelPath(input: string): string {
  if (typeof input !== 'string' || input.includes('\0')) {
    throw new CoreError('invalid-input', 'Invalid file path')
  }
  const slashed = input.replace(/\\/g, '/').trim()
  if (slashed.startsWith('/') || /^[a-zA-Z]:\//.test(slashed)) {
    throw new CoreError('invalid-input', `Path must be relative to the folder: ${input}`)
  }
  const segments = slashed.split('/').filter((segment) => segment !== '' && segment !== '.')
  if (segments.length === 0) throw new CoreError('invalid-input', 'A file path is required')
  if (segments.some((segment) => segment === '..')) {
    throw new CoreError('invalid-input', `Path leaves the folder: ${input}`)
  }
  if (segments[0] === TRASH_DIR) {
    throw new CoreError('invalid-input', `Path is inside the folder trash: ${input}`)
  }
  return segments.join('/')
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/** Absolute path for a relative path, refusing symlinks that point outside the root. */
export function resolveInRoot(root: string, relPath: string): string {
  const normalized = normalizeRelPath(relPath)
  const target = path.resolve(root, ...normalized.split('/'))
  if (!isInside(root, target)) {
    throw new CoreError('invalid-input', `Path leaves the folder: ${relPath}`)
  }
  const realRoot = fs.realpathSync(root)
  let existing = target
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing)
    if (parent === existing) break
    existing = parent
  }
  if (!isInside(realRoot, fs.realpathSync(existing))) {
    throw new CoreError('invalid-input', `Path leaves the folder through a link: ${relPath}`)
  }
  return target
}

export function toRelPath(root: string, absolute: string): string {
  return path.relative(root, absolute).split(path.sep).join('/')
}
