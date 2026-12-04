/** Fixture-only illustration, not a source image, provider sample or approval. */
export function OutreachCompositeExample() {
  return (
    <figure
      className="overflow-hidden rounded border border-slate-200 bg-white"
      aria-label="Outreach composite illustration"
    >
      <div className="flex items-center gap-3 border-b p-3">
        <div className="rounded border border-dashed p-2 text-xs">
          Logo (optional)
        </div>
        <div className="font-semibold">Example Shop</div>
      </div>
      <svg
        viewBox="0 0 1125 600"
        role="img"
        aria-label="One checkout product below the merchant header"
        className="w-full bg-slate-50"
      >
        <rect x="412" y="165" width="300" height="275" rx="18" fill="#94a3b8" />
        <path d="M412 215h300M562 165v275" stroke="#e2e8f0" strokeWidth="12" />
      </svg>
      <figcaption className="p-2 text-xs text-slate-600">
        Schematic composite only. The verified product is below the shop header.
        The message body below contains the actual clickable links and basket
        details.
      </figcaption>
    </figure>
  );
}
