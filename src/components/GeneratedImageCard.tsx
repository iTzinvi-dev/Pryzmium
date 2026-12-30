import { useEffect, useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';

export interface GeneratedImageView {
  imageId: string;
  prompt: string;
  mimeType: string;
  dataUri: string;
}

export function GeneratedImageSkeleton() {
  return (
    <div
      aria-label="Generating image"
      className="mt-3 overflow-hidden rounded-xl border theme-border theme-canvas"
    >
      <div className="aspect-square w-full max-w-md animate-pulse theme-subtle" />
    </div>
  );
}

export function GeneratedImageErrorCard({ message }: { message: string }) {
  return (
    <div
      role="alert"
      aria-label="Image generation failed"
      className="mt-3 max-w-md rounded-xl border theme-border theme-canvas px-3 py-3"
    >
      <p className="text-sm font-medium theme-text-primary">Image generation failed</p>
      <p className="mt-1 text-xs theme-text-muted">{message}</p>
    </div>
  );
}

export function GeneratedImageCard({
  image,
  onReady
}: {
  image: GeneratedImageView;
  onReady?: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const downloadName = `${image.imageId}.${image.mimeType === 'image/png' ? 'png' : image.mimeType === 'image/webp' ? 'webp' : 'jpg'}`;

  useEffect(() => {
    if (failed) onReady?.();
  }, [failed, onReady]);

  if (failed) {
    return <GeneratedImageErrorCard message="The generated image could not be displayed." />;
  }

  return (
    <figure className="mt-3 max-w-md overflow-hidden rounded-xl border theme-border theme-canvas">
      <img
        src={image.dataUri}
        alt={image.prompt || 'Generated image'}
        className="block h-auto min-h-40 w-full bg-black/20 object-contain"
        onLoad={() => onReady?.()}
        onError={() => {
          setFailed(true);
          onReady?.();
        }}
      />
      <figcaption className="flex flex-wrap items-center gap-2 border-t theme-border px-3 py-2">
        <a
          href={image.dataUri}
          download={downloadName}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-2.5 text-xs font-medium theme-text-primary"
        >
          <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
          Download
        </a>
        <button
          type="button"
          onClick={() => {
            const opened = window.open(image.dataUri, '_blank', 'noopener,noreferrer');
            if (!opened) window.location.assign(image.dataUri);
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-2.5 text-xs font-medium theme-text-primary"
        >
          <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
          Open full size
        </button>
      </figcaption>
    </figure>
  );
}
