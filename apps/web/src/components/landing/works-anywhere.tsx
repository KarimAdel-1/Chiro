import { Icon, type IconName } from "../icons";
import { FadeIn } from "../motion/reveal";
import { Container } from "../ui";

const PLACES: { icon: IconName; label: string }[] = [
  { icon: "team", label: "In the room" },
  { icon: "video", label: "Microsoft Teams" },
  { icon: "video", label: "Zoom" },
  { icon: "video", label: "Google Meet" },
  { icon: "video", label: "Webex" },
  { icon: "desktop", label: "Any video call" },
  { icon: "mic", label: "Phone screens" },
];

/**
 * A slow, seamless marquee: the desktop app works wherever the interview happens.
 * The track holds two identical halves, each wider than any screen (two copies of the list),
 * and slides by exactly one half, so there is never a gap at either edge.
 */
export function WorksAnywhere() {
  const half = [...PLACES, ...PLACES];
  return (
    <section aria-labelledby="works-anywhere" className="py-10">
      <Container>
        <FadeIn>
          <p id="works-anywhere" className="text-center text-[13px] text-muted">
            Works wherever you interview. No meeting bot joins your call.
          </p>
        </FadeIn>
      </Container>
      <div className="relative mt-6 overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_10%,#000_90%,transparent)]">
        <div className="animate-marquee flex w-max">
          {[0, 1].map((copy) => (
            <ul
              key={copy}
              aria-hidden={copy === 1 ? true : undefined}
              className="flex shrink-0 gap-3 pr-3"
            >
              {half.map((p, i) => (
                <li
                  key={`${p.label}-${i}`}
                  className="flex items-center gap-2 rounded-full border border-line bg-surface-raised/80 px-4 py-2 text-[13px] font-medium whitespace-nowrap text-ink/80"
                >
                  <Icon name={p.icon} className="h-4 w-4 text-subtle" />
                  {p.label}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}
