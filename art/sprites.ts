// SPDX-License-Identifier: AGPL-3.0-or-later

// All geometry is in hundredths of the bus height or passenger tile.
// The atlas rasterizer can scale the standalone SVGs to its own density.
const INK = '#201d2d'
const PAPER = '#fff'
export const COLORS = ['#DA4800', '#FFFFFF', '#0056B3', '#00C49B', '#FFCE00', '#5E0F46']
export const COLOR_NAMES = ['Zinnoberrot', 'Weiß', 'Blau', 'Mintgrün', 'Gelb', 'Pflaume']
export const SIGN_NAMES = ['Herz', 'Raute', 'Kreis', 'Plus', 'Stern', 'Halbmond']

// Keep the badges independent of fonts. Each silhouette fits around (0,0)
// in a 40-unit square and has the same orientation on every passenger.
const MARKS = [
  'M0 17C-6 12-19 4-19-6C-19-17-7-21 0-12C7-21 19-17 19-6C19 4 6 12 0 17Z',
  'M0-19L18 0 0 19-18 0Z',
  'M0-17A17 17 0 1 1 0 17A17 17 0 1 1 0-17Z',
  'M-6-18H6V-6H18V6H6V18H-6V6H-18V-6H-6Z',
  'M0-19L6-7 19-5 9 4 12 17 0 11-12 17-9 4-19-5-6-7Z',
  'M9-17C-4-10-3 9 13 13C3 23-17 17-17 0C-17-13-3-22 9-17Z',
]
const QUESTION =
  'M-14-6C-14-22 14-24 14-9C14 1 5 1 5 6H-5C-5-3 4-3 4-9C4-13-4-14-5-6ZM0 9A5 5 0 1 1 0 19A5 5 0 1 1 0 9Z'

function svg(width: number, content: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="100" viewBox="0 0 ${width} 100" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`
}

function badge(color: number, x: number, y: number, scale: number, angle = 0) {
  const white = color === 2 || color === 5 || color === -1
  const border = white ? INK : PAPER
  return `<path transform="translate(${x} ${y}) rotate(${-angle}) scale(${scale})"
    d="${MARKS[color] ?? QUESTION}" fill="${white ? PAPER : '#000'}"
    stroke="${border}" stroke-opacity="${white ? 0.7 : 0.36}" stroke-width="2.8" paint-order="stroke"/>`
}

export function sign(color: number) {
  return svg(100, badge(color, 50, 50, 2.35))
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
</defs>`

function sideWindows(length: number, seats: number) {
  const pitch = (length - 58) / seats
  const panes = []
  for (let i = 0; i < seats; ++i) {
    const x = 25 + pitch * i
    panes.push(`<g transform="translate(${x} 0)">
      <rect x="0" y="71" width="${pitch - 3}" height="13" rx="2.5" fill="url(#glass)" stroke-width="2.3"/>
      <path d="M4 82L13 73H18L9 82ZM12 82L21 73H23L14 82Z" fill="#fff" opacity=".58" stroke="none"/>
    </g>`)
  }
  return panes.join('')
}

function axles(length: number) {
  return [38, length - 48]
    .map(
      (x) => `<g transform="translate(${x} 0)">
    <rect x="-12" y="4" width="24" height="13" rx="5" fill="#373547"/>
    <rect x="-12" y="79" width="24" height="18" rx="9" fill="#2c293a"/>
  </g>`,
    )
    .join('')
}

function hubs(length: number) {
  return [38, length - 48]
    .map(
      (x) => `<g transform="translate(${x} 90)">
    <ellipse rx="11.5" ry="7.5" fill="#3e3948"/>
    <ellipse rx="6" ry="4.3" fill="#abaabc" stroke-width="2"/>
    <path d="M-3 -1Q-1 -3 2 -2" stroke="#fff" stroke-width="1.6" fill="none"/>
  </g>`,
    )
    .join('')
}

function cab(length: number) {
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
  </g>`
}

function arrow(color: number, cx: number, width: number) {
  const right = cx + width / 2
  const left = cx - width / 2
  const neck = right - 29
  return `<path d="M${left} 32H${neck}V19L${right} 41L${neck} 63V50H${left}Z"
    fill="${color === 1 ? '#000' : PAPER}" stroke="${color === 1 ? PAPER : INK}" stroke-width="3.7"/>`
}

// Front faces right. The renderer rotates the entire sprite clockwise in
// degrees, so counter-rotate the badge to keep it upright on the board.
export function bus(color: number, seats: number, symbols = true, angle = 0) {
  const w = seats === 6 ? 300 : 200
  const paint = COLORS[color]
  const body = `M29 8H${w - 36}Q${w - 5} 8 ${w - 5} 36V63Q${w - 5} 92 ${w - 34} 92H27Q5 92 5 71V30Q5 8 29 8Z`
  const roof = `M36 9H${w - 47}Q${w - 27} 9 ${w - 27} 29V54Q${w - 27} 72 ${w - 44} 72H34Q17 72 17 55V27Q17 9 36 9Z`
  const plate = `<path d="${roof}" fill="${paint}"/><path d="${roof}" fill="url(#enamel)" stroke="none"/>`
  const logo = symbols ? badge(color, w === 200 ? 51 : 69, 41, w === 200 ? 1.04 : 1.12, angle) : ''
  const arrowX = symbols ? (w === 200 ? 120 : 180) : w / 2 - 5
  return svg(
    w,
    `${COACH_FINISH}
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
  `,
  )
}

// Each hairstyle has a layer behind the head and a fringe in front. Keep
// the fringe above the eyes and leave the middle of the shirt clear.
function hair(style: number, paint: string) {
  switch (style) {
    case 0:
      return [
        `<path d="M25 42Q9 30 19 18Q19 7 32 9C39-1 48 6 53 5C62 3 68 7 69 12Q83 12 82 25Q90 33 82 42Q83 58 66 57H29Q13 55 25 42Z" fill="#6c3627"/>`,
        `<path d="M18 29Q15 23 19 17Q21 8 32 9Q41 1 50 6Q66 3 69 12Q81 13 79 25Q84 36 70 40Q62 39 61 29Q53 30 50 21Q43 30 32 23Q24 31 18 29Z" fill="#743921"/>
        <path d="M25 18Q27 14 32 15M39 12Q42 10 46 12M59 12Q63 12 65 17" stroke="#b56a42" stroke-width="4" fill="none"/>`,
      ]
    case 1:
      return [
        `<path d="M21 36Q13 18 34 10Q66-2 76 25Q80 49 67 51Z" fill="#34202b"/>`,
        `<path d="M20 24Q15 18 25 13C38 5 48 13 61 4Q64 9 61 13Q79 13 74 34L67 37Q58 35 59 23Q40 30 20 24Z" fill="#48303a"/>
        <path d="M30 18Q36 15 42 17M49 17L54 15" fill="none" stroke="#966451" stroke-width="3"/>`,
      ]
    case 2:
    case 4:
      return [
        `<path d="M22 30C15 9 57 9 73 18Q81 41 65 50L55 29Z" fill="#43232b"/>`,
        `<path d="M21 26Q19 9 40 6Q51 1 62 8Q79 13 76 32L59 32L43 22Z" fill="${paint}"/>
        <path d="M41 6Q61 10 59 30" stroke-width="2" fill="none" opacity=".58"/>
        <path d="M29 17Q32 11 42 11" stroke="#fff" opacity=".56" fill="none" stroke-width="4"/>
        <path d="M58 31Q35 26 15 30C7 30 9 24 16 22Q40 15 58 31Z" fill="${paint}"/>
        <path d="M17 25L27 23" stroke="#fff" opacity=".63" stroke-width="2"/>
        <path d="M57 31L68 32L65 38Q59 37 57 31Z" fill="#43232b" stroke-width="2"/>`,
      ]
    case 3:
      return [
        `<path d="M63 16Q70 4 83 11C99 21 79 36 90 44Q80 47 76 40Q68 39 70 21Z" fill="#352232"/>
        <path d="M24 35Q13 16 35 8C64-1 86 21 68 45L61 47Z" fill="#3c2731"/>
        <path d="M67 13L74 21" stroke="${paint}" stroke-width="6"/>`,
        `<path d="M20 31C14 17 26 8 43 6Q68 4 72 26Q74 34 64 37Q53 34 45 18Q40 28 31 29L32 23Q25 30 20 31Z" fill="#3c2731"/>
        <path d="M27 18Q31 13 39 12M53 12Q61 14 64 21" stroke="#865243" fill="none" stroke-width="3.5"/>`,
      ]
    case 5:
      return [
        `<path d="M18 31Q17 5 47 5Q74 5 76 34Q77 48 82 51Q76 59 50 55L20 54Q13 53 15 48Z" fill="#312331"/>`,
        `<path d="M18 32Q18 7 46 5Q73 5 76 31L73 41L63 43L57 25L54 27L42 26L39 19L37 27H21Z" fill="#3c2b43"/>
        <path d="M27 17Q35 10 43 11M52 11L57 13" stroke="#87607b" fill="none" stroke-width="4"/>`,
      ]
    default:
      return [
        `<path d="M15 37Q15 4 47 4Q81 4 81 39L88 57H12Z" fill="${paint}"/>`,
        `<path d="M21 31Q20 9 45 10Q73 11 72 34L63 31L58 21Q49 29 32 24Q27 30 21 31Z" fill="#4a4148"/>`,
      ]
  }
}

function face(skin: string) {
  return `
    <path d="M70 32C74 21 48 9 33 16Q22 19 20 33C15 45 26 56 44 56Q61 57 65 47C77 50 83 32 70 32Z" fill="${skin}"/>
    <path d="M69 39Q75 35 71 42" stroke="#813932" fill="none" stroke-width="2"/>
    <path d="M27 47Q51 60 65 40L68 45Q56 61 34 53Z" fill="#ba5747" opacity=".16" stroke="none"/>
    <g fill="#e36154" opacity=".51" stroke="none">
      <ellipse cx="25" cy="42" rx="4" ry="2.6"/>
      <ellipse cx="54" cy="42" rx="5.6" ry="3"/>
    </g>
    <g stroke="none" fill="#211626">
      <ellipse cx="30" cy="36" rx="2.9" ry="4.3"/>
      <ellipse cx="47" cy="36" rx="3" ry="4.3"/>
      <circle cx="29.2" cy="34.5" r="1" fill="#fff"/>
      <circle cx="46.2" cy="34.5" r="1" fill="#fff"/>
    </g>
    <path d="M33 44Q38 50 45 44" fill="none" stroke-width="2.4"/>`
}

function shirt(paint: string) {
  return `
    <path d="M25 81L23 92Q28 99 44 96Q49 95 48 89Q42 85 43 81Z
             M46 81L45 92Q49 99 66 96Q72 95 71 88L66 82Z" fill="#414056"/>
    <path d="M26 92L32 92M49 92L55 92" stroke="#aaaac2" stroke-width="2"/>
    <path d="M39 48C19 49 8 78 21 82L29 83C31 90 66 91 70 85Q84 87 81 73Q76 47 59 48Z" fill="${paint}"/>
    <path d="M28 66Q25 80 29 83M66 64L70 85" fill="none" stroke-width="2.6"/>
    <path d="M73 58L70 79Q78 81 81 76Q81 85 69 85Q45 93 29 84L27 79Q50 86 66 79Q67 70 65 63Z"
      stroke="none" fill="#3f1746" opacity=".19"/>
    <path d="M20 67L25 59M72 62L75 68" stroke="#fff" opacity=".49" stroke-width="3.8"/>`
}

// Hidden passengers share the very same silhouette and badge, even in
// symbols-off mode. No variation of the secret color reaches this SVG.
export function person(color: number, symbols = true) {
  const paint = COLORS[color] ?? '#555264'
  const skin = ['#ffd4a2', '#b96d43', '#ffbd89', '#f7a16d', '#a8603b', '#ffdda9'][color] ?? '#f0b788'
  const [back, front] = hair(color, paint)
  return svg(
    100,
    `
    <ellipse cx="50" cy="93" rx="33" ry="6" fill="#432a37" opacity=".24" stroke="none"/>
    ${back}${shirt(paint)}
    ${symbols || color === -1 ? badge(color, 47, 72, 0.76) : ''}
    ${face(skin)}${front}`,
  )
}
