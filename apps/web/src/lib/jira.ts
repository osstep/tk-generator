export function extractJiraId(url: string): string | null {
  if (!url) return null;
  const match = url.match(/([A-Z]+-\d+)/);
  return match ? (match[1] ?? null) : null;
}
