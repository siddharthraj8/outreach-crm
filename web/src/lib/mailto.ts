export function buildMailtoHref(
  email: string,
  subject: string | null,
  body: string,
): string {
  const params = new URLSearchParams();
  if (subject && subject.trim().length > 0) {
    params.set('subject', subject);
  }
  params.set('body', body);
  const query = params.toString().replaceAll('+', '%20');
  return `mailto:${encodeURIComponent(email)}?${query}`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
