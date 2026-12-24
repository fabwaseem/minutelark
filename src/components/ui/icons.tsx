// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
import type { ReactNode } from "react";

/** Drawn for Minutelark on a 16 px grid with a 1.4 px pen. */
const icon = (body: ReactNode) =>
  // biome-ignore lint/correctness/noComponentHookFactories: only called here, once per icon.
  function Icon({ size = 16, className }: { size?: number; className?: string }) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={`shrink-0 ${className ?? ""}`}
      >
        {body}
      </svg>
    );
  };

export const Pad = icon(
  <>
    <path d="M3 4.5h10v9H3z" />
    <path d="M5.5 2.5v2M8 2.5v2M10.5 2.5v2M5.8 4.5v9" />
  </>,
);
export const Folder = icon(<path d="M2 12.5v-9h4l1.5 2H14v7z" />);
export const Person = icon(
  <>
    <circle cx="8" cy="5.2" r="2.6" />
    <path d="M3 13.5c.4-3 2.400-4 5-4s4.600 1 5 4" />
  </>,
);
export const Tag = icon(
  <>
    <path d="M2.500 7.500v-5h5l6 6-5 5z" />
    <path d="M5.200 5.200h.01" />
  </>,
);
export const Trash = icon(
  <path d="M3 4.500h10M6.500 4.500v-2h3v2M4.200 4.500l.6 9h6.400l.6-9M6.800 7v4M9.200 7v4" />,
);
export const Gear = icon(
  <>
    <path d="M2 4.500h6M12 4.500h2M2 11.500h2M8 11.500h6" />
    <circle cx="10" cy="4.500" r="1.800" />
    <circle cx="6" cy="11.500" r="1.800" />
  </>,
);
export const Search = icon(
  <>
    <circle cx="7" cy="7" r="4.200" />
    <path d="m10.200 10.200 3.300 3.300" />
  </>,
);
export const Plus = icon(<path d="M8 3v10M3 8h10" />);
export const Close = icon(<path d="m4 4 8 8M12 4l-8 8" />);
export const Check = icon(<path d="m3 8.500 3.200 3L13 4.500" />);
export const Down = icon(<path d="m4.500 6.500 3.500 3.500 3.500-3.500" />);
export const Right = icon(<path d="m6.500 4.500 3.500 3.500-3.500 3.500" />);
export const Up = icon(<path d="m4.500 9.500 3.500-3.500 3.500 3.500" />);
export const More = icon(<path d="M3.500 8h.01M8 8h.01M12.500 8h.01" strokeWidth="2.200" />);
export const Import = icon(<path d="M8 2.500v7M5 7l3 3 3-3M2.500 11v2.500h11V11" />);
export const Export = icon(<path d="M8 10V2.500M5 5.500l3-3 3 3M2.500 9.500v4h11v-4" />);
export const Undo = icon(<path d="M5.500 3 2.500 6l3 3M2.500 6H10a3.500 3.500 0 0 1 0 7H6" />);
export const Redo = icon(<path d="m10.500 3 3 3-3 3M13.500 6H6a3.500 3.500 0 0 0 0 7h4" />);
export const Play = icon(<path d="M4.500 2.800v10.400L13 8z" fill="currentColor" />);
export const Pause = icon(<path d="M5 3v10M11 3v10" strokeWidth="2.600" />);
export const Stop = icon(<path d="M4 4h8v8H4z" fill="currentColor" />);
export const Back5 = icon(<path d="M7.500 4 3.500 8l4 4M12.500 4l-4 4 4 4" />);
export const Fwd5 = icon(<path d="m8.500 4 4 4-4 4M3.500 4l4 4-4 4" />);
export const Mic = icon(
  <>
    <path d="M6 4.500a2 2 0 0 1 4 0v3a2 2 0 0 1-4 0z" />
    <path d="M3.500 7.500a4.500 4.500 0 0 0 9 0M8 12v2" />
  </>,
);
export const Speaker = icon(
  <path d="M2.500 6v4H5l3.500 3V3L5 6zM11 6c.8 1.200.8 2.800 0 4M13 4c1.500 2.500 1.500 5.500 0 8" />,
);
export const Pen = icon(<path d="m3 13 .7-3L10.500 3.200l2.300 2.300L6 12.300zM9 4.700 11.300 7" />);
export const Note = icon(<path d="M3 2.500h10v7l-4 4H3zM13 9.500H9v4M5.500 5.500h5M5.500 8h3" />);
export const Copy = icon(<path d="M5.500 5.500h8v8h-8zM10.500 5.500v-3h-8v8h3" />);
export const Split = icon(<path d="M8 2.500v11M5.500 8h-4M3 6 1 8l2 2M10.500 8h4M13 6l2 2-2 2" />);
export const Merge = icon(<path d="M8 13.500v-8M5 8l3-3 3 3M2.500 2.500h11" />);
export const Warn = icon(<path d="M8 2.500 14 13H2zM8 6.500V9M8 11h.01" />);
export const Info = icon(
  <>
    <circle cx="8" cy="8" r="5.800" />
    <path d="M8 7.500V11M8 5.200h.01" />
  </>,
);
export const Points = icon(<path d="M6 4h7.500M6 8h7.500M6 12h7.500M2.500 4h.5M2.500 8h.5M2.500 12h.5" />);
export const Refresh = icon(<path d="M13 5.500A5.500 5.500 0 1 0 13.500 9M13.500 2.500v3.300h-3.300" />);
export const Lock = icon(<path d="M3.500 7h9v6.500h-9zM5.500 7V5a2.500 2.500 0 0 1 5 0v2" />);
export const Swap = icon(
  <path d="M2.500 5.500h10M10 3l2.500 2.500L10 8M13.500 10.500h-10M6 8l-2.500 2.500L6 13" />,
);
export const Panes = icon(<path d="M2.5 3h11v10h-11zM6.500 3v10M4 5.500h1M4 7.500h1" />);
export const Flag = icon(<path d="M4 14V2.500h8.500L10 5.500l2.500 3H4" />);
export const Tick = icon(
  <>
    <path d="M2.500 2.500h11v11h-11z" />
    <path d="m5 8 2.200 2.200L11 6" />
  </>,
);
export const Diamond = icon(<path d="M8 3.500 12.500 8 8 12.500 3.500 8z" fill="currentColor" />);
export const Clock = icon(
  <>
    <circle cx="8" cy="8" r="5.500" />
    <path d="M8 4.800V8l2.200 1.600" />
  </>,
);
export const Outside = icon(<path d="M9 2.500h4.500V7M13.500 2.500 8 8M11.500 9.500v4h-9v-9h4" />);
