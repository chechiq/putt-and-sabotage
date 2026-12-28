import type { CourseId } from '../types';

const paths = {
  play: 'M6 4Q6 2 8 3L21 11Q23 12 21 13L8 21Q6 22 6 20Z',
  people: 'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 21a8 7 0 0 1 16 0M18 5a4 4 0 0 1 0 7M19 15q3 1 3 6',
  plus: 'M4 12h16M12 4v16',
  join: 'M4 12h11m-5-5 5 5-5 5M14 3h7v18h-7',
  close: 'M6 6l12 12M6 18 18 6',
  sound: 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q6 7 0 14',
  muted: 'M3 9h4l5-5v16l-5-5H3zM16 9l6 6M16 15l6-6',
  settings: 'M10 2h4l.7 2.5 2 .9 2.4-1.1 2.2 3.4-1.7 2.1v4.4l1.7 2.1-2.2 3.4-2.4-1.1-2 .9L14 22h-4l-.7-2.5-2-.9-2.4 1.1-2.2-3.4 1.7-2.1V9.8L2.7 7.7l2.2-3.4 2.4 1.1 2-.9ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  edit: 'M4 15 16 3l5 5-12 12-6 1zM13 6l5 5',
  goal: 'M5 22V3l15 4-15 5M2 22h9',
  crown: 'M3 6 8 11 12 4 16 11 21 6 19 18H5ZM6 21H18',
  check: 'M4 12l5 5 11-11',
  copy: 'M8 8H21V21H8ZM16 4H4V16',
  help: 'M8 8a4 4 0 1 1 6 3.5q-2 1-2 3M12 19v.1',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2',
  tune: 'M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
};
export function icon(name: keyof typeof paths): string {
  return `<svg class="symbol" viewBox="0 0 24 24" fill="${name === 'play' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

// Two offset layers form the chunky navy extrusion behind the title.
export const logo = `<svg class="wordmark" role="img" aria-label="PUTT & SABOTAGE" viewBox="0 0 480 216">
<defs>
 <linearGradient id="sun" x2="0" y2="100%"><stop stop-color="#fff878"/><stop offset="1" stop-color="#ffb31e"/></linearGradient>
 <linearGradient id="snow" x2="0" y2="100%"><stop stop-color="#fff"/><stop offset=".65" stop-color="#fff"/><stop offset="1" stop-color="#bdeaff"/></linearGradient>
 <g id="title" font-family="'Russo One',sans-serif" stroke-linejoin="round" stroke="#132e53" paint-order="stroke fill">
  <text x="88" y="106" font-size="108" textLength="293" lengthAdjust="spacingAndGlyphs" fill="url(#snow)" stroke-width="16">PUTT</text>
  <text x="376" y="109" font-size="69" fill="#ff6551" stroke-width="14">&amp;</text>
  <text x="20" y="180" font-size="84" textLength="434" lengthAdjust="spacingAndGlyphs" fill="url(#sun)" stroke-width="16">SABOTAGE</text>
 </g>
</defs>
<g transform="skewX(-7) translate(16 0)">
 <path d="M37 67V10l48 16-48 18" fill="#ff5347" stroke="#132e53" stroke-width="8" stroke-linejoin="round"/>
 <path d="M43 18l22 8-22-3" fill="#ffb587"/>
 <circle cx="51" cy="90" r="36" fill="#163456"/><circle cx="51" cy="85" r="34" fill="#b5dded" stroke="#132e53" stroke-width="7"/>
 <ellipse cx="46" cy="79" rx="26" ry="24" fill="white"/>
 <path d="M27 89h.1M36 97h.1M47 100h.1M48 89h.1M39 82h.1M36 90h.1M57 94h.1" stroke="#afd8ef" stroke-width="5" stroke-linecap="round"/>
 <use href="#title" y="9"/><use href="#title"/>
</g></svg>`;

const layouts = {
  meadow: ['M-65 -11H11V-32H66V16H11V10H-11V33H-65Z', 49, -15, -55, 14,
    '<path d="M-25 16L-20 6M18 -4L25 -13" stroke="#1b8545" stroke-width="6" stroke-linecap="round"/>'],
  islands: ['M-70 -32H-12V32H-70ZM12 -32H70V32H12Z', 54, 18, -60, -14,
    '<path d="M-14 -7h28V8h-28Z" fill="#bb7540"/><path d="M-14 0h28" stroke="#ffca70" stroke-width="14" stroke-dasharray="4 1"/>'],
  bastion: ['M-57 -46H-14V-14H-26V15H57V46H-57V15H-46V-14H-57Z', 43, 29, -39, -35,
    '<path d="M-45 -15H-27V16H-45Z" fill="#9ce440"/><path d="M-42 -9l6 5 6-5M-42 2l6 5 6-5" fill="none" stroke="#fffacc" stroke-width="3"/>'],
  fork: ['M-66 -36H66V36H26V-11H-26V36H-66Z', 53, 18, -54, 18,
    '<path d="M-28 15H28" stroke="#8f492f" stroke-width="14"/><path d="M-28 15H28" stroke="#ffcc72" stroke-width="11" stroke-dasharray="5 1"/><path d="M-16 -29h.1M0 -16h.1M16 -29h.1" stroke="#9e5531" stroke-width="7" stroke-linecap="round"/>'],
  coliseum: ['M-28 -52H28L52 -28V28L28 52H-28L-52 28V-28Z', 0, 0, -42, 0,
    '<path d="M-29 -29H29V29H-29Z" fill="#61bf32"/><path d="M-29 -29L29 29M-29 29L29 -29" stroke="#fee984" stroke-width="3"/><path d="M-15 -15H15V15H-15Z" fill="#ade445" stroke="#ffe888" stroke-width="3"/>'],
} as const;

// Isometric miniatures use the actual silhouette of each hole.
export function thumbnail(course: CourseId): string {
  const [outline, x, z, teeX, teeZ, details] = layouts[course];
  const fx = 90 + .95 * x - .47 * z, fy = 49 + .19 * x + .56 * z;
  const tree = (tx: number, ty: number) => `<g transform="translate(${tx} ${ty})">
    <path d="M0 0v-8" stroke="#8f5236" stroke-width="4"/><path d="M-9-5L0-27 9-5Q1 2-9-5" fill="#128360"/>
    <path d="M-7-11L0-29 7-11Q-2-6-7-11" fill="#23ae69"/><path d="M-6-17L0-31 6-17Q-1-13-6-17" fill="#71db58"/></g>`;
  return `<svg class="mini" aria-hidden="true" viewBox="0 0 180 104"><path d="M0 40Q9 21 29 31T76 40M144 18Q155 3 170 14L180 18" fill="#fff" opacity=".8"/>
  <g transform="matrix(.95 .19 -.47 .56 90 49)" stroke-linejoin="round">
    <path d="${outline}" transform="translate(6 13)" fill="#884b32" stroke="#884b32" stroke-width="6"/>
    <path d="${outline}" transform="translate(3 7)" fill="#ca7338" stroke="#ca7338" stroke-width="6"/>
    <path d="${outline}" fill="#7ad33c" stroke="#ffbf5b" stroke-width="5"/>
    <path d="${outline}" fill="none" stroke="#ffdf91" stroke-width="2"/>
    ${details}
    <circle cx="${x}" cy="${z}" r="14" fill="#b9ee58"/><circle cx="${x}" cy="${z}" r="5" fill="#20354b"/>
    <circle cx="${teeX}" cy="${teeZ}" r="5" fill="#fff" stroke="#16534a" stroke-width="1.5"/>
  </g>
  ${tree(course === 'bastion' ? 77 : 56, course === 'bastion' ? 35 : 37)}${tree(36, 34)}${tree(30, 44)}
  <g transform="translate(${fx} ${fy})"><path d="M0 0V-36" stroke="#183451" stroke-width="3"/><path d="M1 -37l22 7-22 8" fill="#ff4742"/></g>
  </svg>`;
}

