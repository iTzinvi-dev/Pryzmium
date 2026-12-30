import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dedupeGeneratedImages,
  imageGenerationFailureMessage,
  joinImageChunks,
  mergeGeneratedImages,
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

test('streamed images survive done and a stripped Firestore snapshot', () => {
  const dataUri = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const streamed = [
    {
      imageId: 'img_live',
      prompt: 'cyberpunk Dhaka skyline at sunset',
      mimeType: 'image/jpeg',
      dataUri
    }
  ];
  const committed = mergeGeneratedImages(streamed, []);
  const afterDone = mergeGeneratedImages(committed, streamed);
  const firestoreMessage = { messageId: 'msg_1', generatedImages: [{ imageId: 'img_live', prompt: 'cyberpunk Dhaka skyline at sunset', mimeType: 'image/jpeg' }] };
  const afterSnapshot = mergeGeneratedImages(firestoreMessage.generatedImages, afterDone);
  assert.equal(afterSnapshot.length, 1);
  assert.equal(afterSnapshot[0].dataUri, dataUri);

  const reloaded = mergeGeneratedImages(
    [{ imageId: 'img_live', prompt: 'cyberpunk Dhaka skyline at sunset', mimeType: 'image/jpeg', dataUri }],
    afterSnapshot
  );
  assert.equal(reloaded[0].dataUri, dataUri);
});

test('failed image generation stays visible instead of disappearing', () => {
  const failure = imageGenerationFailureMessage({
    activitySteps: [
      {
        status: 'error',
        title: 'generate_image failed',
        detail: 'Cloudflare image generation failed with HTTP 400.'
      }
    ],
    generatedImages: []
  });
  assert.equal(failure, 'Cloudflare image generation failed with HTTP 400.');
  assert.equal(
    imageGenerationFailureMessage({
      activitySteps: [{ status: 'done', title: 'Completed generate_image', detail: 'generate_image' }],
      generatedImages: [{ dataUri: 'data:image/jpeg;base64,abc' }]
    }),
    null
  );
});

test('multiple-image requests are detected from the user prompt', () => {
  assert.equal(userRequestedMultipleImages('generate an image of a harbor'), false);
  assert.equal(userRequestedMultipleImages('generate two images of a harbor'), true);
  assert.equal(userRequestedMultipleImages('create 3 pictures of Dhaka'), true);
});
