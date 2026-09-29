import * as React from 'react'

import { cn } from '../../lib/utils'

type WorkspaceCanvasProps = React.HTMLAttributes<HTMLDivElement>

const WorkspaceCanvas = React.forwardRef<HTMLDivElement, WorkspaceCanvasProps>(
  ({ children, className, ...props }, ref) => (
    <div
      ref={ref}
      data-workspace-layout="canvas"
      className={cn(
        'mx-2 mb-2 mr-4 mt-2 flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden',
        className
      )}
      {...props}
    >
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-shell border border-panel-border bg-workspace p-2">
        {children}
      </div>
      <footer
        aria-hidden="true"
        className="app-drag-region h-[var(--workspace-chrome-height)] shrink-0 bg-transparent"
      >
        <div className="app-no-drag flex h-full items-center py-1" />
      </footer>
    </div>
  )
)

WorkspaceCanvas.displayName = 'WorkspaceCanvas'

export { WorkspaceCanvas }
