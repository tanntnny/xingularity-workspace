import * as React from 'react'

import { Folder, FolderOpen } from '@xingular/ui/ui/icons'
import { normalizeFolderColor, type FolderColor } from '../../../../shared/folderColors'

export type NotebookFolderIconVariant = 'closed' | 'open'

export interface NotebookFolderIconProps extends Omit<
  React.ComponentProps<typeof Folder>,
  'color' | 'height' | 'width' | 'viewBox'
> {
  variant?: NotebookFolderIconVariant
  size?: number | string
  color?: FolderColor | null
}

export const NotebookFolderIcon = React.forwardRef<SVGSVGElement, NotebookFolderIconProps>(
  ({ variant = 'closed', size = 24, color, ...props }, ref) => {
    const Icon = variant === 'open' ? FolderOpen : Folder

    return <Icon ref={ref} size={size} color={normalizeFolderColor(color) ?? undefined} {...props} />
  }
)

NotebookFolderIcon.displayName = 'NotebookFolderIcon'
