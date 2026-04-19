// Removes the blank line above every tool call.

import type { ExtensionAPI } from '@mariozechner/pi-coding-agent'
import { ToolExecutionComponent } from '@mariozechner/pi-coding-agent'

const PATCH_STATE_KEY = Symbol.for('drew.pi.compact-tool-spacing')

function compactToolExecutionComponent(component: any) {
  if (!component || !Array.isArray(component.children)) return

  // ToolExecutionComponent adds a leading Spacer(1), which creates the blank
  // line above every tool call. Remove it.
  const firstChild = component.children[0]
  if (firstChild?.constructor?.name === 'Spacer') {
    component.children.shift()
  }

  // The default tool shell uses Box(1, 1) and fallback Text("", 1, 1), which
  // adds top/bottom padding inside every tool block. Zero those out.
  const contentBox = component.contentBox
  if (contentBox) {
    if (contentBox.paddingX !== 0 || contentBox.paddingY !== 0) {
      contentBox.paddingX = 0
      contentBox.paddingY = 0
      contentBox.invalidate?.()
    }
  }

  const contentText = component.contentText
  if (contentText) {
    if (contentText.paddingX !== 0 || contentText.paddingY !== 0) {
      contentText.paddingX = 0
      contentText.paddingY = 0
      contentText.invalidate?.()
    }
  }
}

export default function (_pi: ExtensionAPI) {
  const proto = (ToolExecutionComponent as any).prototype
  const globalState = globalThis as any
  const patchState = (globalState[PATCH_STATE_KEY] ??= {})

  patchState.originalRender ??= proto.render

  proto.render = function (width: number) {
    compactToolExecutionComponent(this)
    return patchState.originalRender.call(this, width)
  }
}
