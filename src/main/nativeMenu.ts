import { Menu, type MenuItemConstructorOptions } from 'electron'
import { z } from 'zod'

export const nativeMenuItemSchema: z.ZodType<{
  id?: string
  type?: 'normal' | 'separator' | 'submenu' | 'checkbox'
  label?: string
  enabled?: boolean
  checked?: boolean
  accelerator?: string
  submenu?: unknown
}> = z.lazy(() =>
  z.object({
    id: z.string().min(1).max(200).optional(),
    type: z.enum(['normal', 'separator', 'submenu', 'checkbox']).optional(),
    label: z.string().min(1).max(200).optional(),
    enabled: z.boolean().optional(),
    checked: z.boolean().optional(),
    accelerator: z.string().min(1).max(80).optional(),
    submenu: z.array(nativeMenuItemSchema).optional()
  })
)

export const nativeMenuRequestSchema = z.object({
  items: z.array(nativeMenuItemSchema).max(100),
  position: z.object({
    x: z.number().int().min(0).max(10000),
    y: z.number().int().min(0).max(10000)
  })
})

export function buildNativeMenuTemplate(
  items: Array<z.infer<typeof nativeMenuItemSchema>>,
  onSelect: (actionId: string) => void
): MenuItemConstructorOptions[] {
  return items.map((item) => {
    if (item.type === 'separator') {
      return { type: 'separator' }
    }

    if (item.type === 'submenu') {
      return {
        type: 'submenu',
        label: item.label ?? '',
        enabled: item.enabled ?? true,
        submenu: buildNativeMenuTemplate(
          (item.submenu as Array<z.infer<typeof nativeMenuItemSchema>>) ?? [],
          onSelect
        )
      }
    }

    if (item.type === 'checkbox') {
      return {
        type: 'checkbox',
        label: item.label ?? '',
        enabled: item.enabled ?? true,
        checked: item.checked ?? false,
        accelerator: item.accelerator,
        click: () => {
          if (item.id) {
            onSelect(item.id)
          }
        }
      }
    }

    return {
      type: 'normal',
      label: item.label ?? '',
      enabled: item.enabled ?? true,
      accelerator: item.accelerator,
      click: () => {
        if (item.id) {
          onSelect(item.id)
        }
      }
    }
  })
}

/** Shows a native context menu and resolves with the chosen action id, or null. */
export async function popupNativeMenu(
  window: Electron.BrowserWindow,
  request: z.infer<typeof nativeMenuRequestSchema>
): Promise<string | null> {
  let selectedActionId: string | null = null
  const menu = Menu.buildFromTemplate(
    buildNativeMenuTemplate(request.items, (actionId) => {
      selectedActionId = actionId
    })
  )
  await new Promise<void>((resolve) => {
    menu.popup({ window, x: request.position.x, y: request.position.y, callback: () => resolve() })
  })
  return selectedActionId
}
