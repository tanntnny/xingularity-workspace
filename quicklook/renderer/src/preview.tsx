import { Markdown } from '@xingular/ui/ui/markdown'
import { remarkXingularMarkdown } from '@workspace/markdownDialect'
import { remarkInertContent } from './security'

export function Preview({ markdown }: { markdown: string }) {
  return <main><Markdown remarkPlugins={[remarkXingularMarkdown, remarkInertContent]}>{markdown}</Markdown></main>
}
