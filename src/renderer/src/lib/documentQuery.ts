export interface DocumentQuery {
  folderId: string
  relPath: string
}

/** The file a document window shows, read from its URL query, or null for the main window. */
export function readDocumentQuery(search: string): DocumentQuery | null {
  const params = new URLSearchParams(search)
  const folderId = params.get('document')
  const relPath = params.get('path')
  return folderId && relPath ? { folderId, relPath } : null
}
