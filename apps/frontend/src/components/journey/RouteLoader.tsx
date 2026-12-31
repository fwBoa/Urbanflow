/** Attente du calcul : une ligne se trace entre deux stations. */
export default function RouteLoader({ label }: { label: string }) {
  const path =
    "M20 138H78Q92 138 100 128L148 64Q156 54 170 54H226Q240 54 248 45L262 29Q270 20 284 20H330";
  return (
    <div role="status" className="py-14">
      <svg viewBox="0 0 350 160" className="block w-full" aria-hidden="true">
        <g fill="none" strokeWidth="10" strokeLinecap="round">
          <path d={path} stroke="var(--color-border)" />
          <path d={path} pathLength={1} stroke="var(--color-primary)" className="uf-route-loader" />
        </g>
        <g fill="var(--color-background)" stroke="var(--color-text-primary)" strokeWidth="6">
          <circle cx="20" cy="138" r="11" />
          <circle cx="330" cy="20" r="11" />
        </g>
      </svg>
      <p className="mt-6 text-center font-semibold">{label}</p>
    </div>
  );
}
