// Ícones vetoriais SVG minimalistas — zero emojis na interface

const svg = (paths: string, size = 16, cls = ''): string =>
  `<svg class="ico ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const ICONS = {
  ore: (s = 15) =>
    svg('<polygon points="12 2 20 8.5 17 20 7 20 4 8.5 12 2"/>', s),
  gem: (s = 15) =>
    svg('<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M2 9h20"/>', s),
  flame: (s = 15) =>
    svg('<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>', s),
  shield: (s = 14) =>
    svg('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/>', s),
  bolt: (s = 15) =>
    svg('<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>', s),
  play: (s = 18) =>
    svg('<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>', s),
  chest: (s = 16) =>
    svg('<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M3 12h18"/><path d="M12 8v12"/><path d="M7 8V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2"/>', s),
  trophy: (s = 16) =>
    svg('<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>', s),
  shop: (s = 16) =>
    svg('<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>', s),
  calendar: (s = 14) =>
    svg('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>', s),
  lantern: (s = 18) =>
    svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/>', s),
  replay: (s = 14) =>
    svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>', s),
  video: (s = 16) =>
    svg('<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4V8Z"/>', s),
  upgrade: (s = 15) =>
    svg('<path d="m12 19V5"/><path d="m5 12 7-7 7 7"/>', s),
  share: (s = 15) =>
    svg('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>', s),
  copy: (s = 15) =>
    svg('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', s),
  check: (s = 15) =>
    svg('<polyline points="20 6 9 17 4 12"/>', s),
  close: (s = 16) =>
    svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', s),
  home: (s = 15) =>
    svg('<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>', s),
  external: (s = 14) =>
    svg('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>', s),
  crown: (s = 15) =>
    svg('<path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7z"/><path d="M5 20h14"/>', s),
  artifact: (id: string, s = 22) => {
    switch (id) {
      case 'lamp_brass':
        return ICONS.lantern(s);
      case 'compass_iron':
        return svg('<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>', s);
      case 'crystal_prism':
        return ICONS.gem(s);
      case 'drill_core':
        return svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4m-2.9-7.1-2.8 2.8m-8.6 8.6-2.8 2.8m0-14.2 2.8 2.8m8.6 8.6 2.8 2.8"/>', s);
      case 'canary_bell':
        return svg('<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>', s);
      case 'magma_heart':
        return ICONS.flame(s);
      case 'abyss_eye':
        return svg('<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>', s);
      case 'crown_deep':
        return ICONS.crown(s);
      default:
        return ICONS.ore(s);
    }
  },
} as const;
