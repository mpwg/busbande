// All geometry is in hundredths of the bus height or passenger tile.
// The atlas rasterizer can scale the standalone SVGs to its own density.
const INK = '#201d2d';
const PAPER = '#fff';
export const COLORS = ['#DA4800', '#FFFFFF', '#0056B3', '#00C49B', '#FFCE00', '#5E0F46'];
export const COLOR_NAMES = ['Zinnoberrot', 'Weiß', 'Blau', 'Mintgrün', 'Gelb', 'Pflaume'];
export const SIGN_NAMES = ['Herz', 'Raute', 'Kreis', 'Plus', 'Stern', 'Halbmond'];

// Keep the badges independent of fonts. Each silhouette fits around (0,0)
// in a 40-unit square and has the same orientation on every passenger.
const MARKS = [
  'M0 17C-6 12-19 4-19-6C-19-17-7-21 0-12C7-21 19-17 19-6C19 4 6 12 0 17Z',
  'M0-19L18 0 0 19-18 0Z',
  'M0-17A17 17 0 1 1 0 17A17 17 0 1 1 0-17Z',
  'M-6-18H6V-6H18V6H6V18H-6V6H-18V-6H-6Z',
  'M0-19L6-7 19-5 9 4 12 17 0 11-12 17-9 4-19-5-6-7Z',
  'M9-17C-4-10-3 9 13 13C3 23-17 17-17 0C-17-13-3-22 9-17Z',
];
const QUESTION = 'M-14-6C-14-22 14-24 14-9C14 1 5 1 5 6H-5C-5-3 4-3 4-9C4-13-4-14-5-6ZM0 9A5 5 0 1 1 0 19A5 5 0 1 1 0 9Z';

function svg(width, content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="100" viewBox="0 0 ${width} 100" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`;
}

function badge(color, x, y, scale, angle = 0) {
  const white = color === 2 || color === 5 || color === -1;
  const border = white ? INK : PAPER;
  return `<path transform="translate(${x} ${y}) rotate(${-angle}) scale(${scale})"
    d="${MARKS[color] ?? QUESTION}" fill="${white ? PAPER : '#000'}"
    stroke="${border}" stroke-opacity="${white ? .7 : .36}" stroke-width="2.8" paint-order="stroke"/>`;
}

export function sign(color) {
  return svg(100, badge(color, 50, 50, 2.35));
}

const COACH_FINISH = `<defs>
  <linearGradient id="glass" x2="0%" y2="100%">
    <stop stop-color="#4f98cb"/><stop offset=".54" stop-color="#b5ecfd"/><stop offset="1" stop-color="#79b7e9"/>
  </linearGradient>
  <linearGradient id="enamel" x2="0%" y2="100%">
    <stop stop-color="#ffffed" stop-opacity=".45"/>
    <stop offset=".17" stop-color="#fff" stop-opacity="0"/>
    <stop offset=".75" stop-color="#342236" stop-opacity="0"/>
    <stop offset="1" stop-color="#351434" stop-opacity=".25"/>
  </linearGradient>
</defs>`;

function sideWindows(length, seats) {
  const pitch = (length - 58) / seats;
  const panes = [];
  for (let i = 0; i < seats; ++i) {
    const x = 25 + pitch * i;
    panes.push(`<g transform="translate(${x} 0)">
      <rect x="0" y="71" width="${pitch - 3}" height="13" rx="2.5" fill="url(#glass)" stroke-width="2.3"/>
      <path d="M4 82L13 73H18L9 82ZM12 82L21 73H23L14 82Z" fill="#fff" opacity=".58" stroke="none"/>
    </g>`);
  }
  return panes.join('');
}

function axles(length) {
  return [38, length - 48].map(x => `<g transform="translate(${x} 0)">
    <rect x="-12" y="4" width="24" height="13" rx="5" fill="#373547"/>
    <rect x="-12" y="79" width="24" height="18" rx="9" fill="#2c293a"/>
  </g>`).join('');
}

function hubs(length) {
  return [38, length - 48].map(x => `<g transform="translate(${x} 90)">
    <ellipse rx="11.5" ry="7.5" fill="#3e3948"/>
    <ellipse rx="6" ry="4.3" fill="#abaabc" stroke-width="2"/>
    <path d="M-3 -1Q-1 -3 2 -2" stroke="#fff" stroke-width="1.6" fill="none"/>
  </g>`).join('');
}

function cab(length) {
  return `<g transform="translate(${length} 0)">
    <path d="M-26 20L-18 6M-26 81L-18 94" fill="none" stroke-width="5"/>
    <rect x="-22" y="2" width="13" height="7" rx="3" fill="#526078" stroke-width="2.6"/>
    <rect x="-22" y="90" width="13" height="7" rx="3" fill="#526078" stroke-width="2.6"/>
    <path d="M-36 19Q-10 9-10 43V58Q-11 78-36 76Z" fill="url(#glass)" stroke-width="3.5"/>
    <path d="M-29 22L-15 35V43L-29 30ZM-29 35L-15 48V51L-29 38ZM-29 56L-17 66L-22 70L-29 64Z"
      fill="#fff" opacity=".68" stroke="none"/>
    <path d="M-18 28Q-12 41-15 57" fill="none" stroke="#fff" opacity=".8" stroke-width="1.8"/>
    <path d="M-6 36L-6 62" fill="none" stroke-width="2" opacity=".56"/>
    <path d="M-19 15Q-14 11-9 20L-7 27Q-7 31-12 30L-20 21Q-22 18-19 15Z
      M-19 83Q-14 87-9 78L-7 71Q-7 67-12 68L-20 77Q-22 80-19 83Z" fill="#ffb31e" stroke-width="2.5"/>
    <path d="M-17 18L-12 24M-17 80L-12 74" stroke="#fffbc7" stroke-width="3.3"/>
    <path d="M-26 22Q-27 44-26 67" stroke="#336087" stroke-width="2" opacity=".7"/>
  </g>`;
}

function arrow(color, cx, width) {
  const right = cx + width / 2;
  const left = cx - width / 2;
  const neck = right - 29;
  return `<path d="M${left} 32H${neck}V19L${right} 41L${neck} 63V50H${left}Z"
    fill="${color === 1 ? '#000' : PAPER}" stroke="${color === 1 ? PAPER : INK}" stroke-width="3.7"/>`;
}

// Front faces right. The renderer rotates the entire sprite clockwise in
// degrees, so counter-rotate the badge to keep it upright on the board.
export function bus(color, seats, symbols = true, angle = 0) {
  const w = seats === 6 ? 300 : 200;
  const paint = COLORS[color];
  const body = `M29 8H${w - 36}Q${w - 5} 8 ${w - 5} 36V63Q${w - 5} 92 ${w - 34} 92H27Q5 92 5 71V30Q5 8 29 8Z`;
  const roof = `M36 9H${w - 47}Q${w - 27} 9 ${w - 27} 29V54Q${w - 27} 72 ${w - 44} 72H34Q17 72 17 55V27Q17 9 36 9Z`;
  const plate = `<path d="${roof}" fill="${paint}"/><path d="${roof}" fill="url(#enamel)" stroke="none"/>`;
  const logo = symbols ? badge(color, w === 200 ? 51 : 69, 41, w === 200 ? 1.04 : 1.12, angle) : '';
  const arrowX = symbols ? (w === 200 ? 120 : 180) : w / 2 - 5;
  return svg(w, `${COACH_FINISH}
    <rect x="6" y="13" width="${w - 10}" height="84" rx="27" fill="#432a37" opacity=".19" stroke="none"/>
    ${axles(w)}
    <path d="${body}" stroke-width="4.3" fill="${paint}"/>
    <path d="${body}" fill="url(#enamel)" stroke="none"/>
    <path d="M9 29Q9 23 23 23V66Q9 67 9 58Z" fill="url(#glass)" stroke-width="2.7"/>
    <path d="M13 46L19 38V43L13 51Z" fill="#fff" stroke="none"/>
    <path d="M10 22L16 15M10 71L15 79" stroke-width="7.5"/>
    <path d="M10 22L16 15M10 71L15 79" stroke="#ff4637" stroke-width="3.3"/>
    <path d="M20 74H${w - 32}" stroke-width="18" opacity=".18"/>
    ${sideWindows(w, seats)}
    ${hubs(w)}${cab(w)}
    ${plate}
    <path d="M22 30Q22 14 37 14H${w - 56}M${w - 48} 14L${w - 44} 14M22 36V43"
      stroke="#fff" fill="none" opacity=".68" stroke-width="2.6"/>
    <path d="M27 60Q29 66 40 66H${w - 47}Q${w - 34} 66 ${w - 33} 54"
      stroke="#fff" fill="none" opacity=".28" stroke-width="2.2"/>
    ${logo}${arrow(color, arrowX, w === 200 ? 77 : 125)}
  `);
}
