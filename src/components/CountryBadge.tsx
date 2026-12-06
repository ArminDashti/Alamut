import { countryToIso2 } from "@/lib/ipInfo";
import { cn } from "@/lib/utils";

type Props = {
  country: string | null | undefined;
  className?: string;
  /** Shown when country is missing. */
  empty?: string;
};

export function CountryBadge({ country, className, empty = "—" }: Props) {
  if (!country?.trim()) {
    return <span className={cn("text-[var(--color-muted-foreground)]", className)}>{empty}</span>;
  }

  const name = country.trim();
  const cc = countryToIso2(name);
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm", className)}>
      {cc && (
        <img
          src={`https://flagcdn.com/w40/${cc}.png`}
          srcSet={`https://flagcdn.com/w80/${cc}.png 2x`}
          className="h-3.5 w-5 shrink-0 rounded-[2px] object-cover"
          loading="lazy"
          decoding="async"
          alt=""
          title={name}
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      )}
      <span>{name}</span>
    </span>
  );
}
