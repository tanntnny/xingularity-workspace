/** Builds a file: URL from an absolute path chosen in a dialog (POSIX or Windows). */
export function toFileUrl(absolutePath: string): string {
  const normalized = absolutePath.replace(/\\/g, '/')
  const withRoot = /^[a-zA-Z]:\//.test(normalized) ? `/${normalized}` : normalized
  return `file://${withRoot
    .split('/')
    .map((segment, index) => (index === 0 ? segment : encodeURIComponent(segment)))
    .join('/')}`
}

export function pathBaseName(absolutePath: string): string {
  const parts = absolutePath.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts[parts.length - 1] ?? absolutePath
}
