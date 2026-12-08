/**
 * Write recommendation audit JSON files and open the system share sheet.
 */
import { Platform, Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';

const DIR_NAME = 'seenzo-recommendation-audit';

export async function writeRecommendationAuditFiles(files) {
  const root = FileSystem.cacheDirectory || FileSystem.documentDirectory;
  if (!root) {
    throw new Error('No writable app directory available');
  }
  const dir = `${root}${DIR_NAME}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const written = [];
  const entries = Object.entries(files || {});
  for (let i = 0; i < entries.length; i += 1) {
    const [name, payload] = entries[i];
    const path = `${dir}${name}`;
    await FileSystem.writeAsStringAsync(path, JSON.stringify(payload, null, 2));
    written.push({ name, path, uri: path.startsWith('file://') ? path : `file://${path}` });
  }
  return { dir, written };
}

export async function shareRecommendationAuditFiles(writtenFiles, { summaryPath = null } = {}) {
  const list = Array.isArray(writtenFiles) ? writtenFiles : [];
  const summary = summaryPath
    || list.find((row) => row.name === 'recommendation-audit-summary.json')?.path
    || list[0]?.path;
  const pathLines = list.map((row) => row.path).join('\n');
  const message = [
    'Seenzo Recommendation Audit exported.',
    '',
    'Files:',
    pathLines,
    '',
    Platform.OS === 'android'
      ? 'On Android, use Files / Device File Explorer or share into Drive/Downloads.'
      : 'On iOS, use the share sheet (Save to Files / AirDrop).',
  ].join('\n');

  if (Platform.OS === 'ios' && summary) {
    await Share.share({
      url: summary.startsWith('file://') ? summary : `file://${summary}`,
      message,
      title: 'Seenzo Recommendation Audit',
    });
    return;
  }

  await Share.share({
    message,
    title: 'Seenzo Recommendation Audit',
  });
}
