import assert from 'node:assert/strict';
import test from 'node:test';
import { streamChatWithActivity } from './chat-client.ts';

test('generated_image SSE events attach the data URI to the client result', async () => {
  const dataUri = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          [
            'event: generated_image',
            `data: ${JSON.stringify({
              id: 'img_test',
              imageId: 'img_test',
              prompt: 'cyberpunk Dhaka skyline at sunset',
              mimeType: 'image/jpeg',
              dataUri
            })}`,
            '',
            'event: generated_image',
            `data: ${JSON.stringify({
              id: 'img_test',
              imageId: 'img_test',
              prompt: 'cyberpunk Dhaka skyline at sunset',
              mimeType: 'image/jpeg',
              dataUri
            })}`,
            '',
            'event: result',
            `data: ${JSON.stringify({
              reply: 'I have successfully generated the cyberpunk Dhaka skyline at sunset for you',
              generatedImages: [
                {
                  imageId: 'img_test',
                  prompt: 'cyberpunk Dhaka skyline at sunset',
                  mimeType: 'image/jpeg',
                  dataUri
                }
              ]
            })}`,
            ''
          ].join('\n')
        )
      );
      controller.close();
    }
  });

  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' }
    })) as typeof fetch;

  try {
    const seen: string[] = [];
    const result = await streamChatWithActivity({
      headers: { 'Content-Type': 'application/json' },
      payload: {
        uid: 'usr_test',
        modelId: 'pryzmium/orchestrator-auto',
        message: 'generate an image of a cyberpunk Dhaka skyline at sunset',
        history: [],
        connectedProviders: ['system']
      },
      userSignal: new AbortController().signal,
      onGeneratedImage: (image) => seen.push(image.dataUri)
    });

    assert.equal(result.ok, true);
    assert.equal(seen[0], dataUri);
    assert.equal(result.data.generatedImages[0].imageId, 'img_test');
    assert.equal(result.data.generatedImages[0].dataUri, dataUri);
    assert.equal(result.data.generatedImages.length, 1);
    assert.equal(seen.length, 1);

    const assistantMessage = {
      role: 'assistant',
      content: String(result.data.reply || ''),
      generatedImages: result.data.generatedImages
    };
    assert.equal(assistantMessage.generatedImages[0].dataUri.startsWith('data:image/jpeg;base64,'), true);
    assert.equal(assistantMessage.content.includes('data:image/'), false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('generated_image SSE events survive a missing result payload', async () => {
  const dataUri = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          [
            'event: generated_image',
            `data: ${JSON.stringify({
              imageId: 'img_survive',
              prompt: 'a harbor at dusk',
              mimeType: 'image/jpeg',
              dataUri
            })}`,
            '',
            'event: result',
            `data: ${JSON.stringify({ reply: 'Done.' })}`,
            ''
          ].join('\n')
        )
      );
      controller.close();
    }
  });

  const previousFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' }
    })) as typeof fetch;

  try {
    const result = await streamChatWithActivity({
      headers: { 'Content-Type': 'application/json' },
      payload: {
        uid: 'usr_test',
        modelId: 'pryzmium/orchestrator-auto',
        message: 'generate an image of a harbor at dusk',
        history: [],
        connectedProviders: ['system']
      },
      userSignal: new AbortController().signal
    });
    assert.equal(result.ok, true);
    assert.equal(result.data.generatedImages[0].imageId, 'img_survive');
    assert.equal(result.data.generatedImages[0].dataUri, dataUri);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
