import { html } from "./html.js";

const PATHS = {
  activity: "M2 12h5l3-9 4 18 3-9h5",
  drive: "M3 13l2.5-8h13l2.5 8M5 13h14a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2zM7 16.5h.01M11 16.5h.01",
  layers: "M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5",
  cpu: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3",
  memory: "M2 6h20v11H2zM6 10v3m4-3v3m4-3v3m4-3v3M5 17v2m5-2v2m4-2v2m5-2v2",
  code: "m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM21 21l-6-6",
  magnet: "M5 9a7 7 0 0 1 14 0v11h-5V9a2 2 0 0 0-4 0v11H5zM5 15h5m4 0h5",
  settings: "M19.3 10L21.9 10.6L21.9 13.4L19.3 14L18.6 15.8L20 18L18 20L15.8 18.6L14 19.3L13.4 21.9L10.6 21.9L10 19.3L8.2 18.6L6 20L4 18L5.4 15.8L4.7 14L2.1 13.4L2.1 10.6L4.7 10L5.4 8.2L4 6L6 4L8.2 5.4L10 4.7L10.6 2.1L13.4 2.1L14 4.7L15.8 5.4L18 4L20 6L18.6 8.2zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M20 14.5A8.5 8.5 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z",
  themeAuto: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 3v18M12 7h4.5M12 11h6.8M12 15h6.2M12 19h3",
  upload: "M12 15V3M7 8l5-5 5 5M3 14v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4",
  download: "M12 3v12M7 10l5 5 5-5M3 14v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4",
  files: "M9 3h10a1 1 0 0 1 1 1v12H8V4a1 1 0 0 1 1-1ZM4 8v12a1 1 0 0 0 1 1h10M11 7h6m-6 4h4",
  file: "M14 3H6v18h12V7zM14 3v4h4",
  folder: "M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z",
  folderOpen: "M2 18V6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v2M2 18l2-8h19l-2 8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z",
  music: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  image: "M3 5h18v14H3zM3 16l5-5 5 5 3-3 5 5M15 9h.01",
  film: "M3 5h18v14H3zM7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4",
  play: "M7 4l13 8-13 8z",
  stop: "M6 6h12v12H6z",
  pause: "M8 5v14M16 5v14",
  copy: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM4.5 15A2 2 0 0 1 3 13V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 1.5",
  link: "M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7",
  check: "M5 12l5 5 9-10",
  x: "M6 6l12 12M18 6 6 18",
  loader: "M12 3a9 9 0 1 0 9 9",
};

export function Icon({ name, label, class: extra = "" }) {
  return html`<svg
    class=${"icon " + extra}
    viewBox="0 0 24 24"
    role=${label ? "img" : null}
    aria-label=${label || null}
    aria-hidden=${label ? null : "true"}
    focusable="false"
  ><path d=${PATHS[name]} /></svg>`;
}
