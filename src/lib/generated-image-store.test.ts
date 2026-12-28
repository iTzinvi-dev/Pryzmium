import assert from 'node:assert/strict';
import test from 'node:test';
import { joinImageChunks, splitImageDataUri } from './generated-image-store.ts';

test('oversized image data URIs split into Firestore-safe chunks and reassemble', () => {
  const dataUri = `data:image/jpeg;base64,${'a'.repeat(1_600_000)}`;
  const chunks = splitImageDataUri(dataUri);
  assert.equal(chunks.length > 1, true);
  assert.equal(chunks.every((chunk) => chunk.length <= 700_000), true);
  assert.equal(joinImageChunks(chunks), dataUri);
});
