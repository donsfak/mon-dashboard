// Official app logos (public/icons): a small chip in the corner, and the same logo
// as the tile's backdrop — a blurred brand-coloured glow plus a large watermark.

export function LogoChip({ src, size = 'lg' }: { src: string; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-12 w-12 rounded-2xl' : 'h-9 w-9 rounded-xl';
  const img = size === 'lg' ? 'h-7 w-7' : 'h-5 w-5';
  return (
    <span className={`grid shrink-0 place-items-center bg-white/[0.06] shadow-sm ring-1 ring-inset ring-white/10 backdrop-blur ${box}`}>
      <img src={src} alt="" className={`${img} object-contain`} />
    </span>
  );
}

export function LogoBackdrop({ src, large = false }: { src: string; large?: boolean }) {
  return (
    <>
      {/* Brand colours, taken from the logo itself */}
      <img src={src} alt="" aria-hidden className="pointer-events-none absolute -right-12 -top-12 h-52 w-52 object-contain opacity-30 blur-3xl saturate-150" />
      {/* Watermark */}
      <img
        src={src}
        alt=""
        aria-hidden
        className={`pointer-events-none absolute -bottom-10 -right-8 object-contain opacity-[0.13] -rotate-12 transition-all duration-500 ease-out group-hover:-rotate-6 group-hover:scale-105 group-hover:opacity-25 motion-reduce:transition-none ${
          large ? 'h-60 w-60' : 'h-44 w-44'
        }`}
      />
    </>
  );
}
