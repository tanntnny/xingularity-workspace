interface Node {
  type: string
  value?: string
  alt?: string | null
  children?: Node[]
}

// Remove links and images in the syntax tree, before the browser can load or navigate.
export function remarkInertContent() {
  return (tree: Node): void => {
    function visit(node: Node): void {
      if (!node.children) return
      node.children = node.children.flatMap((child) => {
        visit(child)
        if (child.type === 'image' || child.type === 'imageReference') {
          return [{ type: 'text', value: child.alt || '[Image]' }]
        }
        if (child.type === 'link' || child.type === 'linkReference') return child.children ?? []
        return [child]
      })
    }
    visit(tree)
  }
}
