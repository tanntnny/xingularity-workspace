export type AgentChatEvent = {
  kind: string
  runId: string
  messageId?: string
  role?: string
  text?: string
  status?: string
}
export type AgentChatItem = { key: string; role: string; text: string }

export function mergeEvents(current: AgentChatItem[], events: AgentChatEvent[]): AgentChatItem[] {
  const items = [...current]
  for (const event of events) {
    if (event.kind !== 'message' && event.kind !== 'delta') continue
    const key = `${event.runId}:${event.messageId ?? ''}`
    const index = items.findIndex((item) => item.key === key)
    if (index < 0) items.push({ key, role: event.role ?? 'assistant', text: event.text ?? '' })
    else
      items[index] = {
        ...items[index],
        role: event.role ?? items[index].role,
        text: event.kind === 'delta' ? items[index].text + (event.text ?? '') : (event.text ?? '')
      }
  }
  return items
}
