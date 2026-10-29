import type { ReactElement } from 'react'
import { ProjectIcon } from '@xingular/ui/ui/project-icon'
import type { ProjectIconStyle } from '../../../shared/types'
import { resolveProjectIconGlyph } from '../../../shared/projectIcons'

export type ProjectIconSurface = 'none' | 'subtle'

interface NoteShapeIconProps {
  icon: ProjectIconStyle
  size?: number | string
  className?: string
  surface?: ProjectIconSurface
}

export function NoteShapeIcon({ icon, ...props }: NoteShapeIconProps): ReactElement {
  return <ProjectIcon {...props} seed="workspace-project" value={{ glyph: resolveProjectIconGlyph(icon), color: icon.color }} />
}
