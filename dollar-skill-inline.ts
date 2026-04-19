// Allows you to use $skillName to inline the skill block into the text.  Similar to Codex CLI.

import {
  CustomEditor,
  stripFrontmatter,
  type ExtensionAPI,
} from '@mariozechner/pi-coding-agent'
import {
  getKeybindings,
  SelectList,
  type EditorTheme,
  type SelectItem,
} from '@mariozechner/pi-tui'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'

type SkillEntry = {
  name: string
  description?: string
  filePath: string
  baseDir: string
}

type MentionContext = {
  line: number
  startCol: number
  prefix: string
}

function isSkillChar(char: string | undefined): boolean {
  return !!char && /[a-z0-9-]/i.test(char)
}

function buildSkillEntries(pi: ExtensionAPI): SkillEntry[] {
  const entries: SkillEntry[] = []
  for (const command of pi.getCommands()) {
    if (command.source !== 'skill') continue
    if (!command.name.startsWith('skill:')) continue

    const name = command.name.slice('skill:'.length).trim().toLowerCase()
    if (!name) continue

    const filePath = command.sourceInfo.path
    const baseDir = command.sourceInfo.baseDir ?? dirname(filePath)
    entries.push({
      name,
      description: command.description,
      filePath,
      baseDir,
    })
  }

  entries.sort((a, b) => a.name.localeCompare(b.name))
  return entries
}

function buildSkillBlock(entry: SkillEntry): string {
  const content = readFileSync(entry.filePath, 'utf-8')
  const body = stripFrontmatter(content).trim()
  return `<skill name="${entry.name}" location="${entry.filePath}">\nReferences are relative to ${entry.baseDir}.\n\n${body}\n</skill>`
}

function expandInlineSkillMentions(
  text: string,
  skillsByName: Map<string, SkillEntry>,
  getSkillBlock: (entry: SkillEntry) => string,
): { text: string; expanded: string[]; failed: string[] } {
  let output = ''
  let i = 0
  const expanded: string[] = []
  const failed: string[] = []

  while (i < text.length) {
    const current = text[i]
    const next = text[i + 1]

    // Escaped dollar: "\$" -> "$"
    if (current === '\\' && next === '$') {
      output += '$'
      i += 2
      continue
    }

    if (current === '$') {
      const prev = i > 0 ? text[i - 1] : undefined
      const hasBoundaryBefore =
        !prev || (!/[a-z0-9_-]/i.test(prev) && prev !== '$' && prev !== '\\')

      if (hasBoundaryBefore) {
        let end = i + 1
        while (end < text.length && isSkillChar(text[end])) {
          end += 1
        }

        // Require at least one skill character after '$'
        if (end > i + 1) {
          const skillName = text.slice(i + 1, end).toLowerCase()
          const entry = skillsByName.get(skillName)
          if (entry) {
            try {
              output += getSkillBlock(entry)
              expanded.push(skillName)
              i = end
              continue
            } catch {
              failed.push(skillName)
            }
          }
        }
      }
    }

    output += current
    i += 1
  }

  return { text: output, expanded, failed }
}

class DollarSkillEditor extends CustomEditor {
  private readonly editorTheme: EditorTheme
  private readonly getSkills: () => SkillEntry[]
  private mentionList: SelectList | null = null

  constructor(
    tui: ConstructorParameters<typeof CustomEditor>[0],
    theme: EditorTheme,
    keybindings: ConstructorParameters<typeof CustomEditor>[2],
    getSkills: () => SkillEntry[],
  ) {
    super(tui, theme, keybindings)
    this.editorTheme = theme
    this.getSkills = getSkills
  }

  private getMentionContext(): MentionContext | null {
    if (this.isShowingAutocomplete()) return null

    const { line, col } = this.getCursor()
    const currentLine = this.getLines()[line] ?? ''
    const beforeCursor = currentLine.slice(0, col)

    let idx = beforeCursor.length - 1
    while (idx >= 0 && isSkillChar(beforeCursor[idx])) {
      idx -= 1
    }

    if (idx < 0 || beforeCursor[idx] !== '$') {
      return null
    }

    const prev = idx > 0 ? beforeCursor[idx - 1] : undefined
    if (prev && (/[a-z0-9_-]/i.test(prev) || prev === '$' || prev === '\\')) {
      return null
    }

    return {
      line,
      startCol: idx,
      prefix: beforeCursor.slice(idx + 1),
    }
  }

  private rebuildMentionList(): void {
    const context = this.getMentionContext()
    if (!context) {
      this.mentionList = null
      return
    }

    const prefix = context.prefix.toLowerCase()
    const matching = this.getSkills().filter((skill) =>
      skill.name.startsWith(prefix),
    )

    if (matching.length === 0) {
      this.mentionList = null
      return
    }

    const items: SelectItem[] = matching.map((skill) => ({
      value: skill.name,
      label: `$${skill.name}`,
      description: skill.description,
    }))
    this.mentionList = new SelectList(
      items,
      Math.min(8, items.length),
      this.editorTheme.selectList,
    )
  }

  private clearMentionList(): void {
    this.mentionList = null
  }

  private applyMentionSelection(skillName: string): void {
    const context = this.getMentionContext()
    if (!context) {
      this.clearMentionList()
      return
    }

    const deleteCount = this.getCursor().col - context.startCol
    for (let i = 0; i < deleteCount; i += 1) {
      super.handleInput('\x7f')
    }

    const replacement = `$${skillName}`
    for (const char of replacement) {
      super.handleInput(char)
    }

    this.clearMentionList()
  }

  override handleInput(data: string): void {
    const kb = getKeybindings()

    if (this.mentionList) {
      if (kb.matches(data, 'tui.select.cancel')) {
        this.clearMentionList()
        this.tui.requestRender()
        return
      }

      if (
        kb.matches(data, 'tui.select.up') ||
        kb.matches(data, 'tui.select.down')
      ) {
        this.mentionList.handleInput(data)
        this.tui.requestRender()
        return
      }

      if (
        kb.matches(data, 'tui.input.tab') ||
        kb.matches(data, 'tui.select.confirm')
      ) {
        const selected = this.mentionList.getSelectedItem()
        if (selected) {
          this.applyMentionSelection(selected.value)
        }
        this.tui.requestRender()
        return
      }
    }

    super.handleInput(data)
    this.rebuildMentionList()
    this.tui.requestRender()
  }

  override render(width: number): string[] {
    const lines = super.render(width)
    if (!this.mentionList) return lines

    const listLines = this.mentionList.render(width)
    return [...lines, ...listLines]
  }
}

export default function (pi: ExtensionAPI) {
  let skills: SkillEntry[] = []
  const skillBlockCache = new Map<string, string>()

  const refreshSkills = () => {
    skills = buildSkillEntries(pi)
    skillBlockCache.clear()
  }

  const getSkillBlock = (entry: SkillEntry): string => {
    const cached = skillBlockCache.get(entry.name)
    if (cached) return cached
    const block = buildSkillBlock(entry)
    skillBlockCache.set(entry.name, block)
    return block
  }

  pi.on('session_start', (_event, ctx) => {
    refreshSkills()
    ctx.ui.setEditorComponent(
      (tui, theme, keybindings) =>
        new DollarSkillEditor(tui, theme, keybindings, () => skills),
    )
  })

  pi.on('resources_discover', () => {
    refreshSkills()
  })

  pi.on('input', async (event, ctx) => {
    if (!event.text.includes('$')) {
      return { action: 'continue' }
    }

    const skillsByName = new Map(skills.map((skill) => [skill.name, skill]))
    const result = expandInlineSkillMentions(
      event.text,
      skillsByName,
      getSkillBlock,
    )

    if (result.failed.length > 0 && ctx.hasUI) {
      ctx.ui.notify(
        `$ skill expansion failed for: ${[...new Set(result.failed)].join(', ')}. Keeping original token(s).`,
        'warning',
      )
    }

    if (result.text === event.text) {
      return { action: 'continue' }
    }

    return {
      action: 'transform',
      text: result.text,
      images: event.images,
    }
  })
}
