import { ReactElement } from 'react'
import { UnscheduledTaskList, type UnscheduledTaskListProps } from './UnscheduledTaskList'
import { WorkspacePanelStack } from '@xingular/ui/ui/document-workspace'
import { WorkspacePanelSection } from '@xingular/ui/ui/workspace-panel-section'

export type CalendarTaskPanelProps = UnscheduledTaskListProps

export function CalendarTaskPanel(props: CalendarTaskPanelProps): ReactElement {
  return (
    <WorkspacePanelStack data-testid="calendar-task-panel">
      <WorkspacePanelSection className="overflow-hidden p-0">
        <UnscheduledTaskList {...props} />
      </WorkspacePanelSection>
    </WorkspacePanelStack>
  )
}
