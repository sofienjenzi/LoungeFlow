/** Monogramme DA (typographie, inspiré du menu) */
export function Logo({ size = 40, withText = false }: { size?: number; withText?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div
        className="flex items-center justify-center font-display leading-none font-bold text-rust-600"
        style={{ fontSize: size * 0.62, width: size, height: size, letterSpacing: '-0.06em' }}
        aria-label="DA Coffee"
      >
        DA
      </div>
      {withText && (
        <div className="leading-tight">
          <div className="font-display text-lg font-bold tracking-wide text-rust-700">DA COFFEE</div>
          <div className="text-[11px] tracking-[0.2em] text-ink-soft uppercase">Café · Restaurant · Lounge</div>
        </div>
      )}
    </div>
  );
}
