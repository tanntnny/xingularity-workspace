import type { ReactElement } from 'react'
import { ProjectIconPicker as SharedProjectIconPicker } from '@xingular/ui/ui/project-icon'
import type { ProjectIconStyle } from '../../../shared/types'
import { resolveProjectIconGlyph, toSolarGlyph } from '../../../shared/projectIcons'

export interface ProjectIconPickerProps {
  icon: ProjectIconStyle
  onChange: (icon: ProjectIconStyle) => void
  testId?: string
  entityLabel?: string
  iconOptionTestIdPrefix?: string
  popoverAboveDialog?: boolean
}

export function ProjectIconPicker({ icon, onChange, ...props }: ProjectIconPickerProps): ReactElement {
  return <SharedProjectIconPicker
    {...props}
    seed="workspace-project"
    value={{ glyph: resolveProjectIconGlyph(icon), color: icon.color }}
    onChange={value => onChange({
      ...icon,
      ...value,
      glyph: ['briefcase', 'book-open', 'package', 'flask-conical'].includes(value.glyph)
        ? toSolarGlyph(value.glyph, 'lucide')
        : value.glyph,
      set: 'solar',
      shape: undefined,
      variant: 'outlined'
    })}
  />
}
