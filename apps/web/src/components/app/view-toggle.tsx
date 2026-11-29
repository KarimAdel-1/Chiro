import Link from "next/link";
import { Icon, type IconName } from "../icons";
import { cx } from "../ui";

/** A segmented switch between views of one page (links, so the view is in the URL). */
export function ViewToggle({
  label,
  current,
  options,
}: {
  label: string;
  current: string;
  options: { id: string; label: string; href: string; icon: IconName }[];
}) {
  return (
    <nav aria-label={label} className="inline-flex rounded-full bg-white/70 p-1">
      {options.map((o) => (
        <Link
          key={o.id}
          href={o.href}
          scroll={false}
          aria-current={o.id === current ? "page" : undefined}
          className={cx(
            "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] transition-colors",
            o.id === current ? "bg-ink text-white" : "text-muted hover:text-ink",
          )}
        >
          <Icon name={o.icon} className="h-3.5 w-3.5" />
          {o.label}
        </Link>
      ))}
    </nav>
  );
}
