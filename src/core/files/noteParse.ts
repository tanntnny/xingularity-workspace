import { splitNoteContent } from '../../shared/noteContent'
import { listTagsFromMarkdown } from '../../shared/noteTags'
import { fileDisplayName, parentDir, stripFileExtension } from '../../shared/workspaceFiles'

export interface ParsedNote {
  title: string
  tags: string[]
  /** Root-relative link targets, lower-cased and without extension; `[[name]]` targets as written. */
  links: string[]
  body: string
}

const MENTION = /\[\[([^\]\n|#]+)(?:[|#][^\]\n]*)?\]\]/g
const MARKDOWN_LINK = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

function normalizeTarget(target: string): string {
  return stripFileExtension(target.trim())
    .replace(/^\/+|\/+$/g, '')
    .toLowerCase()
}

function resolveRelative(noteRelPath: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return null
  let decoded: string
  try {
    decoded = decodeURI(href.split('#')[0])
  } catch {
    return null
  }
  if (!/\.md$/i.test(decoded)) return null
  const segments = decoded.startsWith('/') ? [] : parentDir(noteRelPath).split('/').filter(Boolean)
  for (const part of decoded.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') segments.pop()
    else segments.push(part)
  }
  return segments.join('/')
}

export function parseNote(relPath: string, markdown: string): ParsedNote {
  const { body } = splitNoteContent(markdown)
  const heading = body
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.match(/^#{1,6}\s+(.+)$/)?.[1]?.trim() ?? '')
    .find((line) => line.length > 0)
  const links = new Set<string>()
  for (const match of body.matchAll(MENTION)) {
    const target = normalizeTarget(match[1])
    if (target) links.add(target)
  }
  for (const match of body.matchAll(MARKDOWN_LINK)) {
    const resolved = resolveRelative(relPath, match[1])
    if (resolved) links.add(normalizeTarget(resolved))
  }
  return {
    title: heading ?? fileDisplayName(relPath),
    tags: listTagsFromMarkdown(markdown),
    links: [...links],
    body
  }
}

/** True when a link target written in some note refers to `relPath`. */
export function linkMatches(target: string, relPath: string): boolean {
  const full = normalizeTarget(relPath)
  if (target === full) return true
  return !target.includes('/') && full.split('/').pop() === target
}
