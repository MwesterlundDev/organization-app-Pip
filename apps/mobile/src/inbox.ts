import { Directory, File, Paths } from 'expo-file-system';
import { store } from './db';

/**
 * Tasks added with Siri while the app was closed (plugins/siri). Each is a file named by its
 * task id, so importing one again after a crash does nothing.
 */
export async function importInbox(): Promise<number> {
  const inbox = new Directory(Paths.document, 'inbox');
  if (!inbox.exists) return 0;

  const entries: { file: File; text: string; createdAt: string }[] = [];
  for (const file of inbox.list()) {
    if (!(file instanceof File) || !file.name.endsWith('.json')) continue;
    try {
      const { text, createdAt } = JSON.parse(file.textSync()) as Record<string, string>;
      if (text?.trim()) entries.push({ file, text, createdAt: createdAt ?? '' });
    } catch (error) {
      // Leave it in place rather than lose what was said.
      console.warn(`Could not read ${file.name}`, error);
    }
  }

  let added = 0;
  for (const { file, text } of entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (store.captureOnce(file.name.replace(/\.json$/, ''), text, 'voice')) added++;
    file.delete();
  }
  return added;
}
