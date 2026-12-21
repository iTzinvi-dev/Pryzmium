export function PryzmiumLogo({ compactOnMobile = false }: { compactOnMobile?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 select-none">
      <span
        aria-hidden="true"
        className="inline-flex h-7 w-7 items-center justify-center rounded-lg"
        style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
      >
        <span className="font-display text-[15px] font-semibold leading-none">P</span>
      </span>
      <span
        className={`font-display text-[18px] font-semibold tracking-[-0.03em] theme-text-primary ${
          compactOnMobile ? 'hidden min-[430px]:inline' : ''
        }`}
      >
        Pryzmium
      </span>
    </span>
  );
}
