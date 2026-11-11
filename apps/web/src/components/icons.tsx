import type { SVGProps } from "react";

/**
 * One icon set for the whole product (our own simple line drawings, 24px grid, 1.6 stroke), so
 * marketing pages, the app shell and the desktop app look like one product.
 */
const paths = {
  home: "M4 10.5 12 4l8 6.5V20H4z M9.5 20v-5.5h5V20",
  candidates:
    "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3.5 19.5a5.5 5.5 0 0 1 11 0M16 5.5a2.6 2.6 0 0 1 0 5.2M17.5 14.2a4.6 4.6 0 0 1 3 4.8",
  roles: "M4 8h16v11H4zM9 8V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v2M4 13h16",
  interviews:
    "M5 5.5h14a1 1 0 0 1 1 1V15a1 1 0 0 1-1 1h-8l-4.5 3.5V16H5a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1z",
  reports: "M7 3.5h7l4.5 4.5v12.5H7zM14 3.5V8h4.5M10 12.5h5.5M10 16h4",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.3-.9-2 3.4 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7 7 0 0 0 2-1.2l2.3.9 2-3.4-2-1.5c.07-.4.1-.8.1-1.2z",
  logout: "M10 5H5.5v14H10M14 8l4 4-4 4M18 12H9",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0",
  spark:
    "M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9L12 3.5zM18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  check: "M5 12.5l4.5 4.5L19 7.5",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  arrowUpRight: "M7 17 17 7M9 7h8v8",
  arrowDown: "M12 5v14M6 13l6 6 6-6",
  chevronDown: "M6 9l6 6 6-6",
  plus: "M12 5v14M5 12h14",
  mic: "M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3.5",
  shield: "M12 3.5l7 2.8v5.4c0 4.2-2.9 7.4-7 8.8-4.1-1.4-7-4.6-7-8.8V6.3l7-2.8zM9 12l2 2 4-4",
  scale: "M12 4v16M7 20h10M5 8h14M7 8l-2.8 6a3 3 0 0 0 5.6 0L7 8zm10 0-2.8 6a3 3 0 0 0 5.6 0L17 8z",
  doc: "M7 3.5h7l4.5 4.5v12.5H7zM14 3.5V8h4.5M10 12.5h5.5M10 16h5.5",
  desktop: "M3.5 5h17v11h-17zM8.5 20h7M12 16v4",
  team: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm8.5 0a2.5 2.5 0 1 0 0-5M2.5 19.5a5.5 5.5 0 0 1 11 0M15 14a5 5 0 0 1 6.5 5.5",
  lock: "M6 10.5h12V20H6zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5",
  filter: "M4 6h16M7 12h10M10 18h4",
  calendar: "M4.5 6h15v14h-15zM4.5 10h15M8.5 3.5V7M15.5 3.5V7",
  clock: "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM12 7.5V12l3 2",
  upload: "M12 15V4.5M7.5 9 12 4.5 16.5 9M5 15v4.5h14V15",
  video: "M4 7h11v10H4zM15 10.5l5-3v9l-5-3",
  quote: "M9.5 7C7 7.8 5.5 9.8 5.5 12.5V17h4.5v-4.5H7.6M18.5 7c-2.5.8-4 2.8-4 5.5V17H19v-4.5h-2.4",
  globe:
    "M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM3.5 12h17M12 3.5c2.4 2.4 3.5 5.2 3.5 8.5s-1.1 6.1-3.5 8.5c-2.4-2.4-3.5-5.2-3.5-8.5S9.6 5.9 12 3.5z",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  close: "M6 6l12 12M18 6 6 18",
  menu: "M4 8h16M4 16h16",
  layers: "M12 3.5 21 8l-9 4.5L3 8l9-4.5zM3 12l9 4.5 9-4.5M3 16l9 4.5 9-4.5",
  bolt: "M13 3.5 5.5 13H12l-1 7.5L18.5 11H12l1-7.5z",
} as const;

export type IconName = keyof typeof paths;

export function Icon({
  name,
  className = "h-[18px] w-[18px]",
  strokeWidth = 1.6,
  ...props
}: { name: IconName; strokeWidth?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className} {...props}>
      <path
        d={paths[name]}
        stroke="currentColor"
        strokeWidth={name === "more" ? 2.6 : strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
