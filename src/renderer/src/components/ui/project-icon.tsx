import { forwardRef } from 'react'
import type { FilledIcon, FilledIconProps } from '@xingular/ui/ui/icons'
import { cn } from '@xingular/ui/lib/utils'

export interface ProjectIconSvgProps extends FilledIconProps {
  icon: FilledIcon
  glyph: string
}

export const ProjectIconSvg = forwardRef<SVGSVGElement, ProjectIconSvgProps>(
  ({ icon: Icon, glyph, size = 24, className, ...props }, ref) => (
    <Icon ref={ref} size={size} className={cn(`project-icon-${glyph}`, className)} {...props} />
  )
)

ProjectIconSvg.displayName = 'ProjectIconSvg'
