export const FIRESTORE_IMAGE_INLINE_LIMIT = 800_000;
export const FIRESTORE_IMAGE_CHUNK_SIZE = 700_000;
export const MAX_DISPLAY_DATA_URI_CHARS = 7_000_000;

export function splitImageDataUri(dataUri: string): string[] {
  if (dataUri.length <= FIRESTORE_IMAGE_INLINE_LIMIT) return [dataUri];
  const chunks: string[] = [];
  for (let offset = 0; offset < dataUri.length; offset += FIRESTORE_IMAGE_CHUNK_SIZE) {
    chunks.push(dataUri.slice(offset, offset + FIRESTORE_IMAGE_CHUNK_SIZE));
  }
  return chunks;
}

export function joinImageChunks(chunks: string[]): string {
  return chunks.join('');
}

export function dedupeGeneratedImages<T extends { imageId?: string; id?: string }>(images: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const image of images) {
    const imageId = typeof image.imageId === 'string' && image.imageId ? image.imageId : typeof image.id === 'string' ? image.id : '';
    if (!imageId || seen.has(imageId)) continue;
    seen.add(imageId);
    unique.push(image);
  }
  return unique;
}

export function userRequestedMultipleImages(message: string): boolean {
  const text = message.trim();
  if (!text) return false;
  return (
    /\b(?:[2-9]|two|three|four|five|multiple|several|a few|pair of)\b[\s\S]{0,48}\b(?:images?|pictures?|photos?|illustrations?|artworks?|drawings?)\b/i.test(
      text
    ) || /\b(?:images|pictures|photos|illustrations|artworks|drawings)\b/i.test(text)
  );
}
