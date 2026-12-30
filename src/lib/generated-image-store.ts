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

export interface GeneratedImageRecord {
  imageId: string;
  prompt: string;
  mimeType: string;
  dataUri: string;
}

function imageRecordId(image: { imageId?: string; id?: string } | null | undefined): string {
  if (!image) return '';
  if (typeof image.imageId === 'string' && image.imageId) return image.imageId;
  if (typeof image.id === 'string' && image.id) return image.id;
  return '';
}

function usableDataUri(value: unknown): string {
  return typeof value === 'string' && value.startsWith('data:image/') ? value : '';
}

export function mergeGeneratedImages(
  incoming: Array<Partial<GeneratedImageRecord> & { id?: string }> | undefined,
  existing: Array<Partial<GeneratedImageRecord> & { id?: string }> | undefined
): GeneratedImageRecord[] {
  const merged = new Map<string, GeneratedImageRecord>();
  for (const image of [...(existing || []), ...(incoming || [])]) {
    const imageId = imageRecordId(image);
    if (!imageId) continue;
    const previous = merged.get(imageId);
    const dataUri = usableDataUri(image.dataUri) || usableDataUri(previous?.dataUri);
    if (!dataUri) continue;
    merged.set(imageId, {
      imageId,
      prompt: String(image.prompt || previous?.prompt || 'Generated image').slice(0, 800),
      mimeType: String(image.mimeType || previous?.mimeType || 'image/jpeg').slice(0, 40),
      dataUri
    });
  }
  return dedupeGeneratedImages([...merged.values()]);
}

export function imageGenerationFailureMessage(input: {
  activitySteps?: Array<{ status?: string; title?: string; detail?: string }>;
  toolTraceSummary?: string;
  generatedImages?: Array<{ dataUri?: string }>;
}): string | null {
  if (input.generatedImages?.some((image) => usableDataUri(image.dataUri))) return null;
  const failedStep = (input.activitySteps || []).find((step) => {
    const label = `${step.title || ''} ${step.detail || ''}`;
    return (
      (step.status === 'error' || step.status === 'running') &&
      /generate_image|generating image|image generation/i.test(label)
    );
  });
  if (failedStep) {
    const detail = String(failedStep.detail || '').trim();
    if (detail && detail !== 'generate_image') return detail.slice(0, 240);
    return String(failedStep.title || 'Image generation failed.').slice(0, 240);
  }
  if (/generate_image(?:\s+failed|[^\n]*\berror\b)/i.test(input.toolTraceSummary || '')) {
    return 'Image generation failed.';
  }
  return null;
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
