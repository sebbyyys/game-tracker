/** Drawings for the three empty pages (EmptyState `art`). Decorative; each takes its accent from its section's colour. */

const INK = "var(--text3)";
const PAGE = "var(--page)";

const ART = {
  // A shelf with a gap on it.
  backlog: (
    <>
      <rect x="8" y="126" width="244" height="10" rx="3" fill={INK} />
      <rect x="8" y="132" width="244" height="4" rx="2" fill="#000" opacity=".25" />
      <g fill={INK}>
        <rect x="24" y="30" width="26" height="96" rx="4" opacity=".55" />
        <rect x="54" y="48" width="22" height="78" rx="4" opacity=".4" />
        <rect x="80" y="22" width="28" height="104" rx="4" opacity=".65" />
      </g>
      <g fill={PAGE} opacity=".7">
        <rect x="24" y="44" width="26" height="6" />
        <rect x="54" y="62" width="22" height="6" />
        <rect x="80" y="36" width="28" height="6" />
      </g>
      <rect x="116" y="27" width="64" height="96" rx="6" fill="none" stroke="var(--h-backlog)" strokeWidth="3" strokeDasharray="8 7" />
      <path d="M148 61v28M134 75h28" stroke="var(--h-backlog)" strokeWidth="5" strokeLinecap="round" />
      <g transform="rotate(-14 216 126)">
        <rect x="216" y="38" width="28" height="88" rx="4" fill="var(--h-backlog)" />
        <rect x="216" y="52" width="28" height="6" fill={PAGE} opacity=".7" />
      </g>
    </>
  ),
  // A handheld on pause. Its screen is always dark, so what is lit is a light tint in both themes (--art-lit).
  playing: (
    <>
      <ellipse cx="130" cy="134" rx="104" ry="8" fill="#000" opacity=".25" />
      <rect x="18" y="28" width="224" height="100" rx="30" fill={INK} />
      <path d="M18 88v10a30 30 0 0 0 30 30h164a30 30 0 0 0 30-30V88a30 30 0 0 1-30 30H48a30 30 0 0 1-30-30z" fill="#000" opacity=".2" />
      <rect x="74" y="40" width="112" height="72" rx="8" fill="#0c0c0e" />
      <path d="M82 40h42L96 112H82a8 8 0 0 1-8-8V48a8 8 0 0 1 8-8z" fill="#fff" opacity=".06" />
      <path d="M41 58h10v10h10v10H51v10H41V78H31V68h10z" fill={PAGE} />
      <circle cx="208" cy="82" r="7" fill="var(--art-lit)" />
      <circle cx="223" cy="65" r="7" fill="var(--art-lit)" />
      <g shapeRendering="crispEdges" fill="var(--art-lit)">
        <rect x="118" y="64" width="7" height="24" />
        <rect x="135" y="64" width="7" height="24" />
      </g>
    </>
  ),
  // A price tag with a heart on it.
  wishlist: (
    <>
      <path d="M62 6C62 34 76 40 88 58" fill="none" stroke={INK} strokeWidth="3" strokeLinecap="round" />
      <g transform="rotate(12 130 84)">
        <path d="M92 38h104a10 10 0 0 1 10 10v66a10 10 0 0 1-10 10H92L62 88a10 10 0 0 1 0-14z" fill={INK} opacity=".6" />
        <path d="M206 104v10a10 10 0 0 1-10 10H92L76 104z" fill="#000" opacity=".16" />
        <circle cx="86" cy="81" r="8" fill={PAGE} />
        <path transform="translate(120 54) scale(2.3)" d="M12 21C5 16.2 2 12.8 2 8.7A5.4 5.4 0 0 1 12 6a5.4 5.4 0 0 1 10 2.7C22 12.8 19 16.2 12 21z" fill="var(--h-wish)" />
      </g>
    </>
  ),
};

export function EmptyArt({ name }: { name: keyof typeof ART }) {
  return (
    <svg className="empty-art" data-art={name} viewBox="0 0 260 150" aria-hidden="true" focusable="false">
      {ART[name]}
    </svg>
  );
}
