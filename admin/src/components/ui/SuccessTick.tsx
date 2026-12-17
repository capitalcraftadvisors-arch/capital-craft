// The tick on every green toast (the Toaster in app/layout.tsx) and beside a
// saved form (SettingsKit SaveBar): a green circle whose white tick draws in.

export default function SuccessTick({ size = 20 }: { size?: number }) {
  return (
    <span aria-hidden className="cc-tick inline-grid place-items-center shrink-0 rounded-full bg-cc-green text-white" style={{ width: size, height: size }}>
      <svg width={Math.round(size * 0.6)} height={Math.round(size * 0.6)} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="m5 12.5 4.5 4.5L19 7.5" />
      </svg>
    </span>
  );
}
