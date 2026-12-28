import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dedupeGeneratedImages,
  joinImageChunks,
  splitImageDataUri,
  userRequestedMultipleImages
} from './generated-image-store.ts';

test('oversized image data URIs split into Firestore-safe chunks and reassemble', () => {
  const dataUri = `data:image/jpeg;base64,${'a'.repeat(1_600_000)}`;
  const chunks = splitImageDataUri(dataUri);
  assert.equal(chunks.length > 1, true);
  assert.equal(chunks.every((chunk) => chunk.length <= 700_000), true);
  assert.equal(joinImageChunks(chunks), dataUri);
});

test('generated images are deduplicated by id', () => {
  const unique = dedupeGeneratedImages([
    { imageId: 'img_1', dataUri: 'data:image/jpeg;base64,aaa' },
    { id: 'img_1', dataUri: 'data:image/jpeg;base64,aaa' },
    { imageId: 'img_2', dataUri: 'data:image/jpeg;base64,bbb' }
  ]);
  assert.deepEqual(
    unique.map((image) => image.imageId || image.id),
    ['img_1', 'img_2']
  );
});

test('multiple-image requests are detected from the user prompt', () => {
  assert.equal(userRequestedMultipleImages('generate an image of a harbor'), false);
  assert.equal(userRequestedMultipleImages('generate two images of a harbor'), true);
  assert.equal(userRequestedMultipleImages('create 3 pictures of Dhaka'), true);
});
