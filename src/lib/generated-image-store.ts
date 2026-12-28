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
