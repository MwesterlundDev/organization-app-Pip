/**
 * Links that add a task: pip://add?text=Buy%20milk. A shortcut can open one with dictated text,
 * from the lock screen or the Action button, with no dependence on Siri recognising the app.
 * Add `&source=voice` when the text was dictated.
 */
export function parseAddLink(url: string): { text: string; source: 'text' | 'voice' } | null {
  const match = /^pip:\/\/add\/?\?(.*)$/i.exec(url.trim());
  if (!match) return null;

  const params: Record<string, string> = {};
  for (const pair of (match[1] ?? '').split('&')) {
    const [key, ...rest] = pair.split('=');
    try {
      params[decodeURIComponent(key ?? '')] = decodeURIComponent(
        rest.join('=').replace(/\+/g, ' '),
      );
    } catch {
      return null; // A broken escape: better to ignore the link than save garbage.
    }
  }
  const text = params.text?.trim();
  if (!text) return null;
  return { text, source: params.source === 'voice' ? 'voice' : 'text' };
}
