import type { FunctionDeclaration } from '@google/genai';
import type { PromptSection } from './types.ts';

export class SystemPromptAssembler {
  private readonly sections = new Map<string, PromptSection>();

  register(section: PromptSection): void {
    this.sections.set(section.id, section);
  }

  assemble(tools: FunctionDeclaration[]): string {
    const ordered = [...this.sections.values()].sort((a, b) => a.order - b.order);
    const body = ordered
      .map((section) => section.content.trim())
      .filter(Boolean)
      .join('\n\n');

    if (tools.length === 0) {
      return body;
    }

    const catalog = tools
      .map((tool) => `- ${tool.name}: ${tool.description || 'No description'}`)
      .join('\n');

    return `${body}\n\nAvailable tools:\n${catalog}`;
  }
}
