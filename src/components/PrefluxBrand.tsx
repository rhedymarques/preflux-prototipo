export function PrefluxIcon({
  className = "size-8",
  title,
}: {
  className?: string;
  title?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={`shrink-0 ${className}`}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <rect width="64" height="64" rx="14" fill="#0877B7" />
      <path
        d="M12 50C20 40 23 31 31 28C39 25 43 27 49 19L53 13V28C47 34 43 37 35 39C27 41 22 44 12 50Z"
        fill="#D8EAF7"
        fillOpacity="0.35"
      />
      <path
        d="M13 49C21 40 24 34 32 32C40 30 43 30 50 20"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="50.5" cy="19.5" r="4.2" fill="#EF8D2A" />
    </svg>
  );
}

export function PrefluxWordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`font-bold tracking-tight text-[#0877B7] ${className}`}>
      preflux<span className="text-[#EF8D2A]">.</span>
    </span>
  );
}

export function PrefluxBrand({
  iconClassName,
  textClassName,
  className = "",
}: {
  iconClassName?: string;
  textClassName?: string;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <PrefluxIcon className={iconClassName} />
      <PrefluxWordmark className={textClassName} />
    </span>
  );
}
