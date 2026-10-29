import { convertToExcalidrawElements } from '@excalidraw/excalidraw'
import type { AssistantDraft } from '../../../shared/assistant'

export function assistantExcalidrawElements(
  draft: Extract<AssistantDraft, { kind: 'drawing' }>
): ReturnType<typeof convertToExcalidrawElements> {
  return convertToExcalidrawElements(
    draft.elements.map((element) =>
      element.type === 'text'
        ? { type: 'text' as const, text: element.text ?? '', x: element.x, y: element.y }
        : element.type === 'arrow'
          ? {
              type: 'arrow' as const,
              x: element.x,
              y: element.y,
              points: [
                [0, 0],
                [element.width, element.height]
              ] as [number, number][]
            }
          : {
              type: element.type,
              x: element.x,
              y: element.y,
              width: element.width,
              height: element.height,
              ...(element.text ? { label: { text: element.text } } : {})
            }
    )
  )
}
