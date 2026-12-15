import { validationError } from './errors.js';

export const SUPPORTED_TEMPLATE_VARIABLES = [
  'first_name',
  'last_name',
  'company',
  'title',
] as const;

export type TemplateVariable = (typeof SUPPORTED_TEMPLATE_VARIABLES)[number];

const SUPPORTED_VARIABLE_SET = new Set<string>(SUPPORTED_TEMPLATE_VARIABLES);
const PLACEHOLDER_REGEX = /\{\{([^{}]*)\}\}/g;

function extractPlaceholders(text: string): string[] {
  const matches: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER_REGEX)) {
    matches.push((match[1] ?? '').trim());
  }
  return matches;
}

function isSupportedVariable(name: string): name is TemplateVariable {
  return SUPPORTED_VARIABLE_SET.has(name);
}

export function validateTemplateVariables(subject: string | null, body: string): void {
  const tokens = [...(subject ? extractPlaceholders(subject) : []), ...extractPlaceholders(body)];
  const unknown: string[] = [];
  const seenUnknown = new Set<string>();

  for (const token of tokens) {
    if (!isSupportedVariable(token) && !seenUnknown.has(token)) {
      seenUnknown.add(token);
      unknown.push(token);
    }
  }

  if (unknown.length > 0) {
    const formatted = unknown.map((name) => `{{${name}}}`).join(', ');
    throw validationError(`Unknown template variables: ${formatted}`);
  }
}

function collectUsedVariables(subject: string | null, body: string): TemplateVariable[] {
  const tokens = [...(subject ? extractPlaceholders(subject) : []), ...extractPlaceholders(body)];
  const used: TemplateVariable[] = [];
  const seen = new Set<TemplateVariable>();

  for (const token of tokens) {
    if (isSupportedVariable(token) && !seen.has(token)) {
      seen.add(token);
      used.push(token);
    }
  }

  return used;
}

function replacePlaceholders(
  text: string,
  values: Record<TemplateVariable, string | null>,
): string {
  return text.replace(PLACEHOLDER_REGEX, (_fullMatch, rawKey: string) => {
    const key = rawKey.trim() as TemplateVariable;
    return values[key] ?? '';
  });
}

export function renderTemplateText(
  template: { subject: string | null; body: string },
  values: Record<TemplateVariable, string | null>,
): { subject: string | null; body: string } {
  validateTemplateVariables(template.subject, template.body);
  const usedVariables = collectUsedVariables(template.subject, template.body);

  const missing = usedVariables.filter((variable) => {
    const value = values[variable];
    return value === null || value.trim().length === 0;
  });

  if (missing.length > 0) {
    throw validationError(`Missing lead values for template variables: ${missing.join(', ')}`);
  }

  return {
    subject: template.subject !== null ? replacePlaceholders(template.subject, values) : null,
    body: replacePlaceholders(template.body, values),
  };
}
