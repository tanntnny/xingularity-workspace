import * as React from 'react'
import { createPortal } from 'react-dom'
import type { PanelImperativeHandle } from 'react-resizable-panels'
import { MoreVertical, PanelRightClose, PanelRightOpen, Plus, X } from './icons'

import { cn } from '../../lib/utils'
import { ActionButtonGroup } from './button-group'
import { SelectionCounter } from './badge'
import { Button, type ButtonProps } from './button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from './dropdown-menu'
import { Shortcut, type ShortcutKey } from './kbd'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './resizable'
import { Separator } from './separator'
import { ToggleGroup, ToggleGroupItem } from './toggle-group'
import { WorkspaceTextFade, WorkspaceTextFadeContent } from './workspace-text-fade'

type WorkspaceTab = {
  id: string
  label: string
  icon?: React.ReactNode
  shortcut?: readonly ShortcutKey[]
  shortcutAria?: string
}

const workspaceTopbarControlClass =
  '[&_[role=group]]:rounded-[var(--radius-button-pill)] [&_button]:h-[var(--compact-control-height)] [&_button]:rounded-[var(--radius-button-pill)]'

const workspacePrimaryHeaderControlClass = [
  '[&_button]:border-0',
  '[&_button:not(.bg-accent)]:bg-transparent',
  '[&_button:not(.bg-accent):hover]:bg-muted',
  '[&_button:not(.bg-accent):focus-visible]:bg-muted'
].join(' ')

const workspaceSecondaryControlClass = [
  workspaceTopbarControlClass,
  '[&_[role=group]]:bg-panel',
  '[&_button:not([data-tab-toggle-group-item])]:bg-panel',
  '[&_button:not([data-tab-toggle-group-item]):hover]:bg-panel-hover',
  '[&_button:not([data-tab-toggle-group-item]):focus-visible]:bg-panel-hover',
  '[&_[data-state=on]:not([data-tab-toggle-group-item])]:bg-panel-hover',
  '[&_[data-active=true]:not([data-tab-toggle-group-item])]:bg-panel-hover',
  '[&_[data-toggle-group-indicator]:not([data-tab-toggle-group-item])]:bg-panel-hover'
].join(' ')

type WorkspaceHeaderActionAppearance = 'default' | 'muted' | 'plain'

const WorkspaceHeaderActionAppearanceContext =
  React.createContext<WorkspaceHeaderActionAppearance>('default')

interface WorkspaceIconButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  icon: React.ReactNode
  label?: string
  tooltip?: string
  tooltipWrapperClassName?: string
  active?: boolean
  bordered?: boolean
  borderless?: boolean
  variant?: ButtonProps['variant']
  counter?: number
  'data-testid'?: string
}

const WorkspaceIconButton = React.forwardRef<
  React.ElementRef<typeof Button>,
  WorkspaceIconButtonProps
>(
  (
    { className, icon, label, counter, active = false, type = 'button', variant, ...props },
    ref
  ) => {
    const { bordered = false, borderless = false, ...buttonProps } = props
    const actionAppearance = React.useContext(WorkspaceHeaderActionAppearanceContext)
    const isPlainAppearance = actionAppearance === 'plain'
    const isMutedAppearance = actionAppearance === 'muted'
    const hasLabel = Boolean(label)
    const hasCounter = counter !== undefined && counter > 0
    const hasContent = hasLabel || hasCounter
    const inferredLabel =
      label ??
      (typeof buttonProps['aria-label'] === 'string' ? buttonProps['aria-label'] : undefined) ??
      (typeof buttonProps.title === 'string' ? buttonProps.title : undefined)

    return (
      <Button
        ref={ref}
        type={type}
        variant={variant ?? (active ? 'secondary' : 'ghost')}
        size={hasContent ? 'sm' : 'icon'}
        data-active={active ? 'true' : 'false'}
        className={cn(
          'ui-compact-control shrink-0 rounded-[var(--radius-button-pill)] [&>svg]:size-[var(--control-icon-size)]',
          isPlainAppearance
            ? 'border-0'
            : bordered || (!hasContent && !borderless)
              ? 'border border-input'
              : undefined,
          isPlainAppearance && !active
            ? 'bg-transparent hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground'
            : undefined,
          isMutedAppearance && !hasLabel && !active
            ? 'text-muted-foreground hover:text-foreground focus-visible:text-foreground'
            : undefined,
          hasContent ? 'gap-1.5' : undefined,
          className
        )}
        tooltip={buttonProps.tooltip ?? inferredLabel}
        tooltipWrapperClassName={buttonProps.tooltipWrapperClassName}
        aria-label={buttonProps['aria-label'] ?? inferredLabel}
        title={buttonProps.title ?? inferredLabel}
        {...buttonProps}
      >
        {icon}
        {hasLabel ? (
          <WorkspaceTextFade className="min-w-0 flex-1">{label}</WorkspaceTextFade>
        ) : null}
        <SelectionCounter count={counter ?? 0} />
      </Button>
    )
  }
)
WorkspaceIconButton.displayName = 'WorkspaceIconButton'

interface WorkspaceTabManagerProps extends React.HTMLAttributes<HTMLElement> {
  tabs: readonly WorkspaceTab[]
  activeTabId: string
  onSelectTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onAddTab: () => void
  addShortcutLabel?: string
  addShortcutAria?: string
  addDisabled?: boolean
  macosTrafficLightInset?: boolean
}

const WorkspaceTabManager = React.forwardRef<HTMLElement, WorkspaceTabManagerProps>(
  (
    {
      className,
      tabs,
      activeTabId,
      onSelectTab,
      onCloseTab,
      onAddTab,
      addShortcutLabel,
      addShortcutAria,
      addDisabled = false,
      macosTrafficLightInset = false,
      ...props
    },
    ref
  ) => (
    <nav
      ref={ref}
      aria-label="Workspace tabs"
      className={cn(
        'app-drag-region flex h-[var(--workspace-chrome-height)] min-w-0 shrink-0 items-center py-2',
        macosTrafficLightInset && 'pl-24',
        className
      )}
      {...props}
    >
      <div className="app-drag-region min-w-0 flex-1 overflow-x-auto">
        <div className="app-no-drag flex w-max items-center gap-1">
          <ToggleGroup
            type="single"
            value={activeTabId}
            onValueChange={(value) => value && onSelectTab(value)}
            variant="outline"
            className="flex min-w-max items-center gap-2 border-0 bg-transparent p-0 pr-1"
            role="tablist"
            aria-label="Open pages"
            selectionIndicatorAnimated={false}
          >
            {tabs.map((tab) => {
              return (
                <div
                  key={tab.id}
                  role="presentation"
                  data-active={tab.id === activeTabId ? 'true' : 'false'}
                  data-has-shortcut={tab.shortcut ? 'true' : 'false'}
                  data-toggle-group-indicator-target="true"
                  data-testid={`workspace-tab-card:${tab.id}`}
                  className="workspace-tab-card group app-no-drag relative z-10 flex h-[var(--workspace-tab-control-height)] w-52 shrink-0 cursor-pointer items-center overflow-hidden rounded-sm bg-workspace data-[active=true]:bg-transparent"
                  onClick={(event) => {
                    const target = event.target
                    if (
                      target instanceof Element &&
                      target.closest('[role="tab"], [data-workspace-tab-close="true"]')
                    ) {
                      return
                    }

                    onSelectTab(tab.id)
                  }}
                  onAuxClick={(event) => {
                    if (event.button !== 1) {
                      return
                    }

                    event.preventDefault()
                    onCloseTab(tab.id)
                  }}
                >
                  <ToggleGroupItem
                    value={tab.id}
                    variant="outline"
                    id={`workspace-tab:${tab.id}`}
                    aria-label={tab.label}
                    title={tab.label}
                    tooltipWrapperClassName="min-w-0 w-full flex-1"
                    aria-selected={tab.id === activeTabId}
                    aria-keyshortcuts={tab.shortcutAria}
                    role="tab"
                    data-testid={`workspace-tab:${tab.id}`}
                    className="workspace-tab-trigger relative h-full w-full min-w-0 flex-1 justify-start rounded-none border-0 px-2 text-left text-xs font-semibold text-muted-foreground transition-none hover:bg-surface-subtle-hover hover:text-foreground data-[state=on]:border-0 data-[state=on]:bg-transparent data-[state=on]:text-foreground"
                  >
                    {tab.icon ? (
                      <span
                        aria-hidden="true"
                        data-testid={`workspace-tab-icon:${tab.id}`}
                        className="flex shrink-0 items-center justify-center text-muted-foreground [&>svg]:size-3.5 [&>svg]:shrink-0"
                      >
                        {tab.icon}
                      </span>
                    ) : null}
                    <span
                      data-testid={`workspace-tab-label:${tab.id}`}
                      className="workspace-text-fade workspace-tab-label-fade block max-w-full min-w-0 flex-1"
                    >
                      {tab.label}
                    </span>
                  </ToggleGroupItem>
                  {tab.shortcut ? (
                    <Shortcut
                      keys={tab.shortcut}
                      data-testid={`workspace-tab-shortcut:${tab.id}`}
                      className="workspace-tab-shortcut-overlay pointer-events-none absolute right-[var(--workspace-tab-control-height)] top-1/2 z-20 h-4 -translate-y-1/2 px-1 text-xs opacity-0 transition-opacity motion-reduce:transition-none group-hover:opacity-100 group-focus-within:opacity-100"
                      keyClassName="[&_svg]:h-2 [&_svg]:w-2"
                    />
                  ) : null}
                  <WorkspaceIconButton
                    variant="rowAction"
                    aria-label={`Close ${tab.label} tab`}
                    title={`Close ${tab.label} tab`}
                    data-testid={`workspace-tab-close:${tab.id}`}
                    data-workspace-tab-close="true"
                    borderless
                    className="workspace-tab-close-overlay absolute right-0 top-0 z-20 h-[var(--workspace-tab-control-height)] w-[var(--workspace-tab-control-height)] rounded-[var(--radius-button-pill)] opacity-0 transition-opacity motion-reduce:transition-none group-hover:opacity-100 group-focus-within:opacity-100 [&>svg]:size-3.5"
                    icon={<X size={14} aria-hidden="true" />}
                    onClick={() => onCloseTab(tab.id)}
                  />
                </div>
              )
            })}
          </ToggleGroup>
          <WorkspaceIconButton
            aria-label="New tab"
            aria-keyshortcuts={addShortcutAria}
            title={addShortcutLabel ? `New tab (${addShortcutLabel})` : 'New tab'}
            data-testid="workspace-tab-add"
            disabled={addDisabled}
            className="h-[var(--workspace-tab-control-height)] w-[var(--workspace-tab-control-height)] rounded-[var(--radius-button-pill)] [&>svg]:size-3.5"
            icon={<Plus size={14} aria-hidden="true" />}
            onClick={onAddTab}
          />
        </div>
      </div>
    </nav>
  )
)
WorkspaceTabManager.displayName = 'WorkspaceTabManager'

const workspaceMainHeaderClass = 'grid h-24 min-h-24 shrink-0 grid-rows-[48px_48px]'

const workspacePanelHeaderClass =
  'app-drag-region flex h-10 shrink-0 items-center gap-2 border-b border-panel-border bg-card px-3'

interface WorkspaceHeaderContextValue {
  mainActionSlot: HTMLDivElement | null
  setMainActionSlot: (slot: HTMLDivElement | null) => void
  secondaryRightActionSlot: HTMLDivElement | null
  setSecondaryRightActionSlot: (slot: HTMLDivElement | null) => void
  panelActionSlot: HTMLDivElement | null
  setPanelActionSlot: (slot: HTMLDivElement | null) => void
  footerSlot: HTMLDivElement | null
  setFooterSlot: (slot: HTMLDivElement | null) => void
  hasPanel: boolean
  panelOpen: boolean
  onTogglePanel?: () => void
}

const WorkspaceHeaderContext = React.createContext<WorkspaceHeaderContextValue>({
  mainActionSlot: null,
  setMainActionSlot: () => undefined,
  secondaryRightActionSlot: null,
  setSecondaryRightActionSlot: () => undefined,
  panelActionSlot: null,
  setPanelActionSlot: () => undefined,
  footerSlot: null,
  setFooterSlot: () => undefined,
  hasPanel: false,
  panelOpen: false
})

interface WorkspaceContextProviderProps {
  children?: React.ReactNode
  hasPanel?: boolean
  panelOpen?: boolean
  onTogglePanel?: () => void
}

const WorkspaceContextProvider = ({
  children,
  hasPanel = false,
  panelOpen = true,
  onTogglePanel
}: WorkspaceContextProviderProps): React.ReactElement => {
  const [mainActionSlot, setMainActionSlot] = React.useState<HTMLDivElement | null>(null)
  const [secondaryRightActionSlot, setSecondaryRightActionSlot] =
    React.useState<HTMLDivElement | null>(null)
  const [panelActionSlot, setPanelActionSlot] = React.useState<HTMLDivElement | null>(null)
  const [footerSlot, setFooterSlot] = React.useState<HTMLDivElement | null>(null)
  const headerContextValue = React.useMemo(
    () => ({
      mainActionSlot,
      setMainActionSlot,
      secondaryRightActionSlot,
      setSecondaryRightActionSlot,
      panelActionSlot,
      setPanelActionSlot,
      footerSlot,
      setFooterSlot,
      hasPanel,
      panelOpen,
      onTogglePanel
    }),
    [
      footerSlot,
      hasPanel,
      mainActionSlot,
      onTogglePanel,
      panelActionSlot,
      panelOpen,
      secondaryRightActionSlot
    ]
  )

  return (
    <WorkspaceHeaderContext.Provider value={headerContextValue}>
      {children}
    </WorkspaceHeaderContext.Provider>
  )
}

interface DocumentWorkspaceProps extends React.HTMLAttributes<HTMLDivElement> {
  hasPanel?: boolean
}

const DocumentWorkspace = React.forwardRef<HTMLDivElement, DocumentWorkspaceProps>(
  ({ className, children, hasPanel = true, ...props }, ref) => (
    <div
      ref={ref}
      data-has-panel={hasPanel ? 'true' : 'false'}
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-shell border border-panel-border bg-workspace',
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
)
DocumentWorkspace.displayName = 'DocumentWorkspace'

const WorkspaceFooter = React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement>>(
  ({ className, ...props }, ref) => {
    const { setFooterSlot } = React.useContext(WorkspaceHeaderContext)

    return (
      <footer
        ref={ref}
        className={cn(
          'app-drag-region h-[var(--workspace-chrome-height)] shrink-0 bg-transparent',
          className
        )}
        {...props}
      >
        <div ref={setFooterSlot} className="app-no-drag flex h-full items-center py-1" />
      </footer>
    )
  }
)
WorkspaceFooter.displayName = 'WorkspaceFooter'

const DocumentWorkspaceMain = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <section
    ref={ref}
    className={cn(
      'relative flex min-h-0 min-w-0 flex-1 gap-2 overflow-hidden rounded-surface p-2',
      className
    )}
    {...props}
  />
))
DocumentWorkspaceMain.displayName = 'DocumentWorkspaceMain'

type WorkspacePanelMotionState = 'entering' | 'open' | 'exiting' | 'collapsed'

function parseTransitionTime(value: string): number {
  const normalized = value.trim()
  const amount = Number.parseFloat(normalized)
  if (!Number.isFinite(amount)) {
    return 0
  }

  return normalized.endsWith('ms') ? amount : normalized.endsWith('s') ? amount * 1000 : 0
}

function getWorkspacePanelTransitionTimeout(element: HTMLElement): number {
  if (typeof window === 'undefined') {
    return 0
  }

  const styles = window.getComputedStyle(element)
  const durations = styles.transitionDuration.split(',').map(parseTransitionTime)
  const delays = styles.transitionDelay.split(',').map(parseTransitionTime)
  const duration = Math.max(0, ...durations)
  const delay = Math.max(0, ...delays)

  return duration + delay + 50
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

interface WorkspacePanelPresenceProps extends React.HTMLAttributes<HTMLDivElement> {
  motionState: WorkspacePanelMotionState
}

const WorkspacePanelPresence = React.forwardRef<HTMLDivElement, WorkspacePanelPresenceProps>(
  ({ className, motionState, ...props }, ref) => (
    <div
      ref={ref}
      data-panel-state={motionState}
      data-panel-resizable="true"
      aria-hidden={motionState !== 'open'}
      inert={motionState !== 'open' ? true : undefined}
      className={cn(
        'motion-workspace-panel flex h-full min-h-0 w-full min-w-0 shrink-0 flex-col overflow-hidden',
        className
      )}
      {...props}
    />
  )
)
WorkspacePanelPresence.displayName = 'WorkspacePanelPresence'

const DocumentWorkspacePanel = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn(
      'flex h-full min-h-0 w-full min-w-0 shrink-0 flex-col overflow-hidden bg-transparent',
      className
    )}
    {...props}
  />
))
DocumentWorkspacePanel.displayName = 'DocumentWorkspacePanel'

type WorkspaceRightPanelProps = React.HTMLAttributes<HTMLDivElement>

const WorkspaceRightPanel = React.forwardRef<HTMLDivElement, WorkspaceRightPanelProps>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-workspace-scrollport="true"
      className={cn(
        'flex h-full min-h-0 w-full min-w-0 shrink-0 flex-col gap-3 overflow-y-auto',
        className
      )}
      {...props}
    />
  )
)
WorkspaceRightPanel.displayName = 'WorkspaceRightPanel'

function useIsNarrowWorkspace(): boolean {
  const [isNarrow, setIsNarrow] = React.useState(() => {
    if (typeof window === 'undefined') {
      return false
    }

    return window.matchMedia('(max-width: 900px)').matches
  })

  React.useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 900px)')
    const handleChange = (): void => setIsNarrow(mediaQuery.matches)

    handleChange()
    mediaQuery.addEventListener('change', handleChange)
    return () => mediaQuery.removeEventListener('change', handleChange)
  }, [])

  return isNarrow
}

interface WorkspaceResizableLayoutProps extends React.HTMLAttributes<HTMLDivElement> {
  hasPanel?: boolean
  panelWidth: number
  panelKey?: string
  panelCollapsed?: boolean
  panelHidden?: boolean
  onPanelWidthChange?: (width: number) => void
  onPanelCollapsedChange?: (collapsed: boolean) => void
}

const WorkspaceResizableLayout = React.forwardRef<HTMLDivElement, WorkspaceResizableLayoutProps>(
  (
    {
      children,
      className,
      hasPanel = true,
      panelWidth,
      panelKey = 'workspace-panel',
      panelCollapsed = false,
      panelHidden = false,
      onPanelWidthChange,
      onPanelCollapsedChange,
      ...props
    },
    ref
  ) => {
    const isNarrow = useIsNarrowWorkspace()
    const panelRef = React.useRef<PanelImperativeHandle | null>(null)
    const panelElementRef = React.useRef<HTMLDivElement | null>(null)
    const panelPresenceRef = React.useRef<HTMLDivElement | null>(null)
    const latestPanelWidthRef = React.useRef(panelWidth)
    const persistLayoutFrameRef = React.useRef<number | null>(null)
    const [mainContent, ...panelContents] = React.Children.toArray(children)
    const hasPanelContent = panelContents.length > 0
    const rightPanelContent =
      panelContents.length === 0 ? null : panelContents.length === 1 ? (
        panelContents[0]
      ) : (
        <WorkspaceRightPanel>{panelContents}</WorkspaceRightPanel>
      )
    const shouldOpenPanel = hasPanel && hasPanelContent && !panelCollapsed && !panelHidden
    const initialPanelMotionState: WorkspacePanelMotionState = shouldOpenPanel
      ? 'entering'
      : 'collapsed'
    const [isPanelMounted, setIsPanelMounted] = React.useState(shouldOpenPanel)
    const [panelMotionState, setPanelMotionState] =
      React.useState<WorkspacePanelMotionState>(initialPanelMotionState)
    const [renderedPanelKey, setRenderedPanelKey] = React.useState(panelKey)
    const [renderedPanelContent, setRenderedPanelContent] =
      React.useState<React.ReactNode>(rightPanelContent)
    const motionStateRef = React.useRef(panelMotionState)
    const latestPanelKeyRef = React.useRef(panelKey)
    const latestPanelContentRef = React.useRef<React.ReactNode>(rightPanelContent)
    const desiredPanelOpenRef = React.useRef(shouldOpenPanel)
    const hasPanelRef = React.useRef(hasPanel)
    const hasPanelContentRef = React.useRef(hasPanelContent)
    const panelHiddenRef = React.useRef(panelHidden)
    const isNarrowRef = React.useRef(isNarrow)
    const transitionFrameRef = React.useRef<number | null>(null)
    const transitionTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
    const previousPanelKeyRef = React.useRef(panelKey)
    const lastAppliedPanelKeyRef = React.useRef<string | null>(null)

    const updateMotionState = React.useCallback((nextState: WorkspacePanelMotionState): void => {
      motionStateRef.current = nextState
      setPanelMotionState(nextState)
    }, [])

    const clearPanelMotion = React.useCallback((): void => {
      if (transitionFrameRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(transitionFrameRef.current)
        transitionFrameRef.current = null
      }

      if (transitionTimerRef.current !== null) {
        clearTimeout(transitionTimerRef.current)
        transitionTimerRef.current = null
      }
    }, [])

    const schedulePanelEnter = React.useCallback((): void => {
      clearPanelMotion()

      if (prefersReducedMotion()) {
        updateMotionState('open')
        return
      }

      transitionFrameRef.current = window.requestAnimationFrame(() => {
        transitionFrameRef.current = null
        if (desiredPanelOpenRef.current) {
          updateMotionState('open')
        }
      })
    }, [clearPanelMotion, updateMotionState])

    const finishPanelExit = React.useCallback((): void => {
      if (motionStateRef.current !== 'exiting') {
        return
      }

      clearPanelMotion()

      if (desiredPanelOpenRef.current) {
        setRenderedPanelContent(latestPanelContentRef.current)
        setRenderedPanelKey(latestPanelKeyRef.current)
        updateMotionState('entering')
        schedulePanelEnter()
        return
      }

      updateMotionState('collapsed')
      if (!isNarrowRef.current) {
        panelRef.current?.collapse()
      }
      if (!hasPanelRef.current || !hasPanelContentRef.current) {
        setIsPanelMounted(false)
      }
    }, [clearPanelMotion, schedulePanelEnter, updateMotionState])

    const startPanelExit = React.useCallback((): void => {
      if (
        motionStateRef.current === 'collapsed' ||
        motionStateRef.current === 'exiting' ||
        !isPanelMounted
      ) {
        return
      }

      clearPanelMotion()
      updateMotionState('exiting')

      if (prefersReducedMotion()) {
        finishPanelExit()
        return
      }

      const element = panelPresenceRef.current
      const timeout = element ? getWorkspacePanelTransitionTimeout(element) : 0
      if (timeout <= 0) {
        finishPanelExit()
        return
      }

      transitionTimerRef.current = setTimeout(() => {
        transitionTimerRef.current = null
        finishPanelExit()
      }, timeout)
    }, [clearPanelMotion, finishPanelExit, isPanelMounted, updateMotionState])

    React.useEffect(() => {
      latestPanelKeyRef.current = panelKey
      latestPanelContentRef.current = rightPanelContent
      desiredPanelOpenRef.current = shouldOpenPanel
      hasPanelRef.current = hasPanel
      hasPanelContentRef.current = hasPanelContent
      panelHiddenRef.current = panelHidden
      isNarrowRef.current = isNarrow
    }, [
      hasPanel,
      hasPanelContent,
      isNarrow,
      panelHidden,
      panelKey,
      rightPanelContent,
      shouldOpenPanel
    ])

    React.useEffect(() => {
      const panelKeyChanged = previousPanelKeyRef.current !== panelKey
      previousPanelKeyRef.current = panelKey

      if (!isPanelMounted) {
        if (shouldOpenPanel) {
          setIsPanelMounted(true)
          setRenderedPanelContent(latestPanelContentRef.current)
          setRenderedPanelKey(latestPanelKeyRef.current)
          updateMotionState('entering')
          schedulePanelEnter()
        }
        return
      }

      const currentState = motionStateRef.current
      if (!shouldOpenPanel) {
        if (currentState === 'collapsed') {
          if (!hasPanel || !hasPanelContent) {
            setIsPanelMounted(false)
          }
        } else {
          startPanelExit()
        }
        return
      }

      if (currentState === 'collapsed') {
        setRenderedPanelContent(latestPanelContentRef.current)
        setRenderedPanelKey(latestPanelKeyRef.current)
        updateMotionState('entering')
        schedulePanelEnter()
        return
      }

      if (currentState === 'entering') {
        schedulePanelEnter()
        return
      }

      if (panelKeyChanged && currentState !== 'exiting') {
        startPanelExit()
      }
    }, [
      hasPanel,
      hasPanelContent,
      isPanelMounted,
      panelKey,
      schedulePanelEnter,
      shouldOpenPanel,
      startPanelExit,
      updateMotionState
    ])

    React.useEffect(() => {
      return () => clearPanelMotion()
    }, [clearPanelMotion])

    React.useEffect(() => {
      if (!isPanelMounted) {
        lastAppliedPanelKeyRef.current = null
      }
    }, [isPanelMounted])

    React.useEffect(() => {
      if (isNarrow || !isPanelMounted) {
        return
      }

      const panel = panelRef.current
      if (!panel) {
        return
      }

      if (!shouldOpenPanel) {
        if (panelMotionState === 'collapsed') {
          panel.collapse()
        }
        return
      }

      if (panelMotionState !== 'entering' && panelMotionState !== 'open') {
        return
      }

      const wasCollapsed = panel.isCollapsed()
      if (wasCollapsed) {
        panel.expand()
      }

      if (
        renderedPanelKey === panelKey &&
        (wasCollapsed || lastAppliedPanelKeyRef.current !== panelKey)
      ) {
        panel.resize(`${panelWidth}px`)
        lastAppliedPanelKeyRef.current = panelKey
      }
    }, [
      isNarrow,
      isPanelMounted,
      panelKey,
      panelMotionState,
      panelWidth,
      renderedPanelKey,
      shouldOpenPanel
    ])

    const handlePanelTransitionEnd = React.useCallback(
      (event: React.TransitionEvent<HTMLDivElement>): void => {
        if (event.target !== event.currentTarget || event.propertyName !== 'transform') {
          return
        }

        finishPanelExit()
      },
      [finishPanelExit]
    )

    const handlePanelTransitionCancel = React.useCallback(
      (event: React.TransitionEvent<HTMLDivElement>): void => {
        if (event.target !== event.currentTarget || event.propertyName !== 'transform') {
          return
        }

        finishPanelExit()
      },
      [finishPanelExit]
    )

    const panelContentToRender =
      panelMotionState === 'exiting' || renderedPanelKey !== panelKey
        ? renderedPanelContent
        : rightPanelContent
    const panelPresence = (
      <WorkspacePanelPresence
        ref={panelPresenceRef}
        motionState={panelMotionState}
        onTransitionEnd={handlePanelTransitionEnd}
        onTransitionCancel={handlePanelTransitionCancel}
      >
        {panelContentToRender}
      </WorkspacePanelPresence>
    )

    React.useEffect(() => {
      return () => {
        if (persistLayoutFrameRef.current !== null) {
          window.cancelAnimationFrame(persistLayoutFrameRef.current)
        }
      }
    }, [])

    if (!isPanelMounted && !shouldOpenPanel) {
      return <>{mainContent}</>
    }

    if (isNarrow) {
      return (
        <>
          {mainContent}
          {panelPresence}
        </>
      )
    }

    return (
      <ResizablePanelGroup
        ref={ref}
        className={cn('min-h-0 min-w-0 flex-1 overflow-hidden', className)}
        orientation="horizontal"
        {...props}
        onLayoutChanged={() => {
          if (persistLayoutFrameRef.current !== null) {
            window.cancelAnimationFrame(persistLayoutFrameRef.current)
          }

          persistLayoutFrameRef.current = window.requestAnimationFrame(() => {
            persistLayoutFrameRef.current = null
            if (
              panelHidden ||
              !hasPanel ||
              panelMotionState !== 'open' ||
              panelRef.current?.isCollapsed()
            ) {
              return
            }

            const width =
              panelElementRef.current?.getBoundingClientRect().width ?? latestPanelWidthRef.current
            if (!width || width <= 0) {
              return
            }

            onPanelWidthChange?.(width)
            if (panelCollapsed) {
              onPanelCollapsedChange?.(false)
            }
          })
        }}
      >
        <ResizablePanel
          className="min-w-0"
          minSize={320}
          groupResizeBehavior="preserve-relative-size"
        >
          {mainContent}
        </ResizablePanel>
        <ResizableHandle
          id="workspace-right-panel-resize"
          data-testid="workspace-right-panel-resize"
          aria-label="Resize right sidebar"
          disableDoubleClick
        />
        <ResizablePanel
          id="workspace-right-panel"
          className="min-w-0"
          defaultSize={panelWidth}
          minSize={220}
          maxSize={480}
          collapsedSize={0}
          collapsible
          groupResizeBehavior="preserve-pixel-size"
          ref={panelElementRef}
          panelRef={panelRef}
          onResize={(size) => {
            latestPanelWidthRef.current = size.inPixels
            if (size.inPixels <= 0) {
              clearPanelMotion()
              updateMotionState('collapsed')
              if (hasPanel && !panelHiddenRef.current) {
                onPanelCollapsedChange?.(true)
              }
              return
            }
          }}
        >
          {panelPresence}
        </ResizablePanel>
      </ResizablePanelGroup>
    )
  }
)
WorkspaceResizableLayout.displayName = 'WorkspaceResizableLayout'

const WorkspacePanelStack = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      data-workspace-scrollport="true"
      className={cn('flex h-full min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto', className)}
      {...props}
    />
  )
)
WorkspacePanelStack.displayName = 'WorkspacePanelStack'

interface DocumentWorkspaceMainHeaderProps extends React.HTMLAttributes<HTMLElement> {
  breadcrumb?: React.ReactNode
  pageContextMenu?: React.ReactNode
  pageContextMenuTrailing?: React.ReactNode
  primaryRightActions?: React.ReactNode
  secondaryActions?: React.ReactNode
}

interface WorkspacePageContextMenuProps {
  children: React.ReactNode
}

const WorkspacePageContextMenu = ({
  children
}: WorkspacePageContextMenuProps): React.ReactElement => {
  const label = 'Open page context menu'

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <WorkspaceIconButton
          icon={<MoreVertical size={18} aria-hidden="true" />}
          aria-label={label}
          title={label}
          data-testid="workspace-page-context-menu-trigger"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        data-testid="workspace-page-context-menu"
        aria-label="Page actions"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const DocumentWorkspaceMainHeader = React.forwardRef<HTMLElement, DocumentWorkspaceMainHeaderProps>(
  (
    {
      className,
      breadcrumb,
      pageContextMenu,
      pageContextMenuTrailing,
      primaryRightActions,
      secondaryActions,
      ...props
    },
    ref
  ) => {
    const {
      hasPanel,
      onTogglePanel,
      panelOpen,
      setMainActionSlot,
      setPanelActionSlot,
      setSecondaryRightActionSlot
    } = React.useContext(WorkspaceHeaderContext)
    const mainActionSlotRef = React.useCallback(
      (slot: HTMLDivElement | null) => setMainActionSlot(slot),
      [setMainActionSlot]
    )
    const panelActionSlotRef = React.useCallback(
      (slot: HTMLDivElement | null) => setPanelActionSlot(slot),
      [setPanelActionSlot]
    )
    const secondaryRightActionSlotRef = React.useCallback(
      (slot: HTMLDivElement | null) => setSecondaryRightActionSlot(slot),
      [setSecondaryRightActionSlot]
    )

    return (
      <WorkspaceHeaderActionAppearanceContext.Provider value="muted">
        <header ref={ref} className={cn(workspaceMainHeaderClass, className)} {...props}>
          <div
            data-workspace-header-row="primary"
            className={cn(
              'app-drag-region flex min-w-0 items-center gap-1.5 border-b-0 px-3',
              workspacePrimaryHeaderControlClass
            )}
          >
            <div className="app-no-drag flex min-w-0 items-center gap-1.5">
              <div className="min-w-0">{breadcrumb}</div>
              {pageContextMenu || pageContextMenuTrailing ? (
                <div className="flex min-w-0 items-center gap-1.5">
                  {pageContextMenu ? <div className="shrink-0">{pageContextMenu}</div> : null}
                  {pageContextMenuTrailing ? (
                    <WorkspaceTextFadeContent className="min-w-0">
                      {pageContextMenuTrailing}
                    </WorkspaceTextFadeContent>
                  ) : null}
                </div>
              ) : null}
            </div>
            {primaryRightActions ? (
              <div
                className={cn(
                  'app-no-drag ml-auto flex min-w-0 shrink-0 items-center gap-1.5',
                  workspaceTopbarControlClass
                )}
              >
                {primaryRightActions}
              </div>
            ) : null}
          </div>
          <div
            data-workspace-header-row="secondary"
            className={cn(
              'app-drag-region flex min-w-0 items-center justify-between gap-2 px-3',
              workspaceSecondaryControlClass
            )}
          >
            <div
              className={cn(
                'app-no-drag flex min-w-0 items-center gap-1.5 overflow-x-auto scrollbar-none',
                workspaceTopbarControlClass
              )}
            >
              <div
                ref={mainActionSlotRef}
                className={cn('flex min-w-max items-center gap-1.5', workspaceTopbarControlClass)}
              />
              {secondaryActions}
            </div>
            <div
              className={cn(
                'app-no-drag ml-auto flex shrink-0 items-center gap-1.5',
                workspaceTopbarControlClass
              )}
            >
              <div
                ref={secondaryRightActionSlotRef}
                className={cn('flex shrink-0 items-center gap-1.5', workspaceTopbarControlClass)}
              />
              <div
                ref={panelActionSlotRef}
                className={cn('flex shrink-0 items-center gap-1.5', workspaceTopbarControlClass)}
              />
              {hasPanel && onTogglePanel ? (
                <WorkspaceIconButton
                  data-testid="workspace-right-panel-toggle"
                  data-panel-toggle-state={panelOpen ? 'open' : 'collapsed'}
                  aria-label={panelOpen ? 'Close right sidebar' : 'Open right sidebar'}
                  title={panelOpen ? 'Close right sidebar' : 'Open right sidebar'}
                  icon={
                    panelOpen ? (
                      <PanelRightClose
                        data-testid="workspace-right-panel-close-icon"
                        aria-hidden="true"
                      />
                    ) : (
                      <PanelRightOpen
                        data-testid="workspace-right-panel-open-icon"
                        aria-hidden="true"
                      />
                    )
                  }
                  onClick={onTogglePanel}
                />
              ) : null}
            </div>
          </div>
        </header>
      </WorkspaceHeaderActionAppearanceContext.Provider>
    )
  }
)
DocumentWorkspaceMainHeader.displayName = 'DocumentWorkspaceMainHeader'

const WorkspaceHeaderSecondaryActions = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, children, ...props }, ref) => {
  const { mainActionSlot } = React.useContext(WorkspaceHeaderContext)

  if (!mainActionSlot) {
    return null
  }

  return createPortal(
    <div
      ref={ref}
      className={cn(
        'workspace-header-secondary-actions flex min-w-max items-center gap-1.5',
        workspaceTopbarControlClass,
        className
      )}
      {...props}
    >
      {children}
    </div>,
    mainActionSlot
  )
})
WorkspaceHeaderSecondaryActions.displayName = 'WorkspaceHeaderSecondaryActions'

const WorkspaceHeaderSecondaryActionsRight = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, children, ...props }, ref) => {
  const { secondaryRightActionSlot } = React.useContext(WorkspaceHeaderContext)

  if (!secondaryRightActionSlot) {
    return null
  }

  return createPortal(
    <div
      ref={ref}
      className={cn(
        'workspace-header-secondary-actions-right flex min-w-max items-center gap-1.5',
        workspaceTopbarControlClass,
        className
      )}
      {...props}
    >
      {children}
    </div>,
    secondaryRightActionSlot
  )
})
WorkspaceHeaderSecondaryActionsRight.displayName = 'WorkspaceHeaderSecondaryActionsRight'

interface DocumentWorkspacePanelHeaderProps extends React.HTMLAttributes<HTMLElement> {
  leading?: React.ReactNode
  actions?: React.ReactNode
}

const DocumentWorkspacePanelHeader = React.forwardRef<
  HTMLElement,
  DocumentWorkspacePanelHeaderProps
>(({ className, leading, actions, children, ...props }, ref) => {
  const { panelActionSlot } = React.useContext(WorkspaceHeaderContext)
  const resolvedLeading = leading ?? (!actions ? children : null)
  const panelActions = actions && panelActionSlot ? createPortal(actions, panelActionSlot) : null

  if (!resolvedLeading) {
    return panelActions
  }

  return (
    <>
      {panelActions}
      <header ref={ref} className={cn(workspacePanelHeaderClass, className)} {...props}>
        <div className="app-no-drag flex min-w-0 items-center gap-3">{resolvedLeading}</div>
      </header>
    </>
  )
})
DocumentWorkspacePanelHeader.displayName = 'DocumentWorkspacePanelHeader'

const DocumentWorkspaceFooterStatus = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => {
  const { footerSlot } = React.useContext(WorkspaceHeaderContext)

  if (!footerSlot) {
    return null
  }

  return createPortal(
    <div ref={ref} className={cn('text-xs text-muted-foreground', className)} {...props} />,
    footerSlot
  )
})
DocumentWorkspaceFooterStatus.displayName = 'DocumentWorkspaceFooterStatus'

const WorkspaceHeaderActions = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    appearance?: WorkspaceHeaderActionAppearance
  }
>(({ className, appearance = 'muted', ...props }, ref) => (
  <WorkspaceHeaderActionAppearanceContext.Provider value={appearance}>
    <div
      ref={ref}
      data-workspace-header-appearance={appearance}
      className={cn('flex items-center gap-1.5', workspaceTopbarControlClass, className)}
      {...props}
    />
  </WorkspaceHeaderActionAppearanceContext.Provider>
))
WorkspaceHeaderActions.displayName = 'WorkspaceHeaderActions'

const WorkspaceHeaderActionGroup = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof ActionButtonGroup>
>(({ className, dividers, ...props }, ref) => {
  const actionAppearance = React.useContext(WorkspaceHeaderActionAppearanceContext)
  const isPlainAppearance = actionAppearance === 'plain'
  const showDividers = dividers ?? !isPlainAppearance

  return (
    <ActionButtonGroup
      ref={ref}
      dividers={showDividers}
      className={cn(
        'ui-compact-control rounded-[var(--radius-button-pill)]',
        workspaceTopbarControlClass,
        isPlainAppearance && 'border-0 bg-transparent',
        className
      )}
      {...props}
    />
  )
})
WorkspaceHeaderActionGroup.displayName = 'WorkspaceHeaderActionGroup'

const WorkspaceHeaderActionDivider = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <Separator
    ref={ref}
    orientation="vertical"
    className={cn('h-5 bg-sidebar-border', className)}
    {...props}
  />
))
WorkspaceHeaderActionDivider.displayName = 'WorkspaceHeaderActionDivider'

const DocumentWorkspaceMainContent = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement>
>(({ className, ...props }, ref) => (
  <main
    ref={ref}
    data-workspace-scrollport="true"
    className={cn(
      'document-workspace-main-content h-full min-h-0 min-w-0 w-full max-w-none flex-1 overflow-auto px-2',
      className
    )}
    {...props}
  />
))
DocumentWorkspaceMainContent.displayName = 'DocumentWorkspaceMainContent'

const DocumentWorkspacePanelContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', className)}
    {...props}
  />
))
DocumentWorkspacePanelContent.displayName = 'DocumentWorkspacePanelContent'

export {
  WorkspaceContextProvider,
  DocumentWorkspace,
  WorkspaceTabManager,
  type WorkspaceTab,
  DocumentWorkspaceMain,
  DocumentWorkspaceMainHeader,
  WorkspaceHeaderSecondaryActions,
  WorkspaceHeaderSecondaryActionsRight,
  DocumentWorkspaceMainContent,
  DocumentWorkspacePanel,
  WorkspaceRightPanel,
  WorkspaceResizableLayout,
  WorkspacePanelStack,
  DocumentWorkspacePanelHeader,
  DocumentWorkspacePanelContent,
  DocumentWorkspaceFooterStatus,
  WorkspaceFooter,
  WorkspaceHeaderActions,
  WorkspaceHeaderActionGroup,
  WorkspaceHeaderActionDivider,
  WorkspaceIconButton,
  WorkspacePageContextMenu,
  WorkspaceIconButton as WorkspaceActionButton
}
