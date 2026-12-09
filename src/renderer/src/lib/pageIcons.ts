import type { AppPage } from '../app/navigation'
import {
  Box,
  ListTodo,
  NotebookPen,
  Settings2,
  Table,
  type FilledIcon
} from '@xingular/ui/ui/icons'

export const APP_PAGE_ICONS = {
  projects: Box,
  tasks: ListTodo,
  resources: Table,
  files: NotebookPen,
  settings: Settings2
} satisfies Record<AppPage, FilledIcon>
