#!/usr/bin/env node
/**
 * Deep Space Star Atlas SVG Generator (v3)
 *
 * Fetches the last 52 weeks of GitHub contributions via GraphQL and renders
 * two GitHub-safe animated SVGs (zero <script>, pure CSS/SMIL):
 * - dist/starmap-dark.svg
 * - dist/starmap-light.svg
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = join(__dirname, '..', '..')
const DIST_DIR = join(ROOT_DIR, 'dist')

const USERNAME = process.env.GITHUB_USER || process.env.GITHUB_REPOSITORY_OWNER || 'Tender-0730'
const TOKEN = process.env.GITHUB_TOKEN || ''
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const GREEK = ['α', 'β', 'γ', 'δ', 'ε']
const ROMAN = ['I', 'II', 'III', 'IV']

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hashString(str) {
  let h = 2166136261 >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

async function fetchContributionCalendar(username, token) {
  if (!token) {
    throw new Error('GITHUB_TOKEN is required to query the GitHub GraphQL API')
  }
  const query = `
    query($login: String!) {
      user(login: $login) {
        contributionsCollection {
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
                weekday
              }
            }
          }
        }
      }
    }
  `
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'star-atlas-generator',
    },
    body: JSON.stringify({ query, variables: { login: username } }),
  })
  if (!res.ok) {
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${await res.text()}`)
  }
  const json = await res.json()
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`)
  }
  const cal = json.data?.user?.contributionsCollection?.contributionCalendar
  if (!cal) {
    throw new Error(`Unable to read contributionCalendar for user "${username}"`)
  }
  return {
    totalContributions: cal.totalContributions,
    weeks: cal.weeks.slice(-52),
  }
}

function smoothPath(points) {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = p1.y + (p2.y - p0.y) / 6
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
  }
  return d
}

function summarize(calendar) {
  const weeklySums = calendar.weeks.map(w =>
    w.contributionDays.reduce((acc, d) => acc + d.contributionCount, 0),
  )
  const maxWeek = Math.max(1, ...weeklySums)
  let maxDay = 1
  let streak = 0
  let longestStreak = 0
  for (const w of calendar.weeks) {
    for (const d of w.contributionDays) {
      if (d.contributionCount > maxDay) maxDay = d.contributionCount
      if (d.contributionCount > 0) {
        streak++
        if (streak > longestStreak) longestStreak = streak
      } else {
        streak = 0
      }
    }
  }
  return { weeklySums, maxWeek, maxDay, longestStreak }
}

function buildConstellations(stars, maxDist = 76) {
  if (stars.length === 0) return { edges: [], clusters: [] }
  const pairs = []
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      const dist = Math.hypot(stars[i].x - stars[j].x, stars[i].y - stars[j].y)
      if (dist <= maxDist) pairs.push({ i, j, dist })
    }
  }
  pairs.sort((a, b) => a.dist - b.dist)

  const parent = stars.map((_, idx) => idx)
  const deg = new Array(stars.length).fill(0)
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])))
  const kept = []

  for (const e of pairs) {
    const ri = find(e.i)
    const rj = find(e.j)
    if (ri === rj) continue
    if (deg[e.i] >= 3 || deg[e.j] >= 3) continue
    parent[ri] = rj
    deg[e.i]++
    deg[e.j]++
    kept.push(e)
  }

  for (const e of pairs) {
    if (kept.length > stars.length * 1.15) break
    if (e.dist > maxDist * 0.58) continue
    if (deg[e.i] >= 3 || deg[e.j] >= 3) continue
    if (stars[e.i].intensity < 0.45 || stars[e.j].intensity < 0.45) continue
    const dup = kept.some(k => (k.i === e.i && k.j === e.j) || (k.i === e.j && k.j === e.i))
    if (!dup) {
      deg[e.i]++
      deg[e.j]++
      kept.push(e)
    }
  }

  const groups = new Map()
  stars.forEach((s, idx) => {
    const root = find(idx)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(s)
  })

  const clusters = [...groups.values()]
    .filter(g => g.length >= 3)
    .map((g) => {
      const cx = g.reduce((a, s) => a + s.x, 0) / g.length
      const cy = g.reduce((a, s) => a + s.y, 0) / g.length
      const minY = Math.min(...g.map(s => s.y))
      const maxX = Math.max(...g.map(s => s.x))
      const minX = Math.min(...g.map(s => s.x))
      const commits = g.reduce((a, s) => a + s.count, 0)
      return { stars: g, cx, cy, minY, minX, maxX, commits }
    })
    .sort((a, b) => a.cx - b.cx)

  return {
    edges: kept.map(e => ({ a: stars[e.i], b: stars[e.j], dist: e.dist })),
    clusters,
  }
}

const THEMES = {
  dark: {
    id: 'dark',
    bg0: '#040710',
    bg1: '#080e1d',
    bg2: '#050914',
    border: '#1d2b44',
    cornerAccent: '#38bdf8',
    astrolabe: '#253552',
    title: '#f8fafc',
    subtitle: '#64748b',
    statPrimary: '#bae6fd',
    statMuted: '#64748b',
    dustColors: ['#bae6fd', '#e2e8f0', '#c7d2fe'],
    nebula1: '#0284c7',
    nebula2: '#4f46e5',
    milkyWayA: '#0ea5e9',
    milkyWayB: '#6366f1',
    milkyWayC: '#38bdf8',
    starSuper: '#fef08a',
    starBright: '#7dd3fc',
    starMid: '#e0e7ff',
    starLow: '#94a3b8',
    starCore: '#ffffff',
    lineA: '#38bdf8',
    lineB: '#a5b4fc',
    lineC: '#fde68a',
    labelColor: '#fde68a',
    clusterLabel: '#7dd3fc',
    probeFill: '#ffffff',
    probeStroke: '#38bdf8',
    probeGlow: '#38bdf8',
    rulerLine: '#1e293b',
    tickMinor: '#1e293b',
    tickMajor: '#475569',
    monthText: '#64748b',
    shootingColor: '#ffffff',
  },
  light: {
    id: 'light',
    bg0: '#f8fafc',
    bg1: '#f1f5f9',
    bg2: '#eef2ff',
    border: '#cbd5e1',
    cornerAccent: '#0284c7',
    astrolabe: '#cbd5e1',
    title: '#0f172a',
    subtitle: '#64748b',
    statPrimary: '#0369a1',
    statMuted: '#64748b',
    dustColors: ['#94a3b8', '#64748b', '#818cf8'],
    nebula1: '#38bdf8',
    nebula2: '#818cf8',
    milkyWayA: '#0284c7',
    milkyWayB: '#6366f1',
    milkyWayC: '#0ea5e9',
    starSuper: '#d97706',
    starBright: '#0284c7',
    starMid: '#4f46e5',
    starLow: '#64748b',
    starCore: '#ffffff',
    lineA: '#0284c7',
    lineB: '#6366f1',
    lineC: '#d97706',
    labelColor: '#b45309',
    clusterLabel: '#0369a1',
    probeFill: '#0f172a',
    probeStroke: '#0284c7',
    probeGlow: '#38bdf8',
    rulerLine: '#cbd5e1',
    tickMinor: '#cbd5e1',
    tickMajor: '#64748b',
    monthText: '#475569',
    shootingColor: '#0284c7',
  },
}

function renderStarAtlas(calendar, themeName = 'dark') {
  const T = THEMES[themeName]
  const isLight = themeName === 'light'
  const W = 880
  const H = 300
  const epochYear = new Date().getUTCFullYear()
  const rand = mulberry32(hashString(`${USERNAME}:${epochYear}`))
  const { maxWeek, maxDay, longestStreak } = summarize(calendar)

  const skyLeft = 40
  const skyRight = W - 40
  const skyTop = 58
  const skyBottom = 242
  const skyW = skyRight - skyLeft
  const skyH = skyBottom - skyTop
  const cxMid = W * 0.5
  const cyMid = skyTop + skyH * 0.52

  const dustSvg = []
  for (let i = 0; i < 165; i++) {
    const x = skyLeft + rand() * skyW
    const y = skyTop + 4 + rand() * (skyH - 8)
    const bandY = skyTop + skyH * 0.66 - ((x - skyLeft) / skyW) * (skyH * 0.34)
    const nearBand = Math.abs(y - bandY) < 48
    const r = nearBand ? 0.5 + rand() * 1.05 : 0.38 + rand() * 0.65
    const opScale = isLight ? 0.65 : 1
    const baseOp = (nearBand ? 0.16 + rand() * 0.42 : 0.08 + rand() * 0.22) * opScale
    const tint = T.dustColors[Math.floor(rand() * T.dustColors.length)]
    const dur = (3 + rand() * 5.2).toFixed(1)
    const begin = (rand() * 4.5).toFixed(1)
    dustSvg.push(
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${tint}" opacity="${baseOp.toFixed(2)}">`
      + `<animate attributeName="opacity" values="${baseOp.toFixed(2)};${(baseOp * 0.22).toFixed(2)};${baseOp.toFixed(2)}" dur="${dur}s" begin="${begin}s" repeatCount="indefinite" />`
      + `</circle>`,
    )
  }

  const allCommitStars = []
  calendar.weeks.forEach((week, wi) => {
    const baseX = skyLeft + 8 + (wi / Math.max(1, calendar.weeks.length - 1)) * (skyW - 16)
    week.contributionDays.forEach((day, di) => {
      if (day.contributionCount <= 0) return
      const jitterX = (rand() - 0.5) * 9.5
      const jitterY = (rand() - 0.5) * 11
      const x = Math.max(skyLeft + 10, Math.min(skyRight - 10, baseX + jitterX))
      const eclipticCurve = Math.sin((wi / 52) * Math.PI * 1.6 - 0.45) * 14
      const rawY = skyTop + 20 + (di / 6) * (skyH - 40) + jitterY + eclipticCurve * 0.4
      const y = Math.max(skyTop + 14, Math.min(skyBottom - 14, rawY))
      const intensity = Math.sqrt(day.contributionCount / maxDay)
      allCommitStars.push({ x, y, count: day.contributionCount, date: day.date, wi, intensity })
    })
  })

  const sorted = [...allCommitStars].sort((a, b) => b.count - a.count)
  const anchors = []
  for (const s of sorted) {
    if (anchors.length >= 34) break
    if (anchors.every(e => Math.hypot(e.x - s.x, e.y - s.y) >= 19)) {
      anchors.push(s)
    }
  }
  const { edges, clusters } = buildConstellations(anchors, 76)

  const clusterNebulasSvg = clusters
    .map((cl, idx) => {
      const rx = Math.max(68, (cl.maxX - cl.minX) * 0.65 + 48)
      const ry = 56
      const fill = idx % 2 === 0 ? T.nebula1 : T.nebula2
      const op = isLight ? 0.10 : 0.20
      return `<ellipse cx="${cl.cx.toFixed(1)}" cy="${cl.cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${fill}" opacity="${op}" filter="url(#clusterBlur_${T.id})" />`
    })
    .join('\n    ')

  const clusterLabelsSvg = clusters
    .filter(cl => cl.commits >= 10)
    .slice(0, 4)
    .map((cl, idx) => {
      const labelY = Math.max(skyTop + 12, cl.minY - 12)
      const labelX = Math.max(skyLeft + 52, Math.min(skyRight - 52, cl.cx))
      return `<text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" fill="${T.clusterLabel}" font-size="8.2" letter-spacing="1.6" opacity="${isLight ? 0.72 : 0.62}" class="astro">SECTOR ${ROMAN[idx]} · ${cl.commits}★</text>`
    })
    .join('\n    ')

  const supergiants = []
  for (const s of sorted) {
    if (supergiants.length >= 4) break
    if (s.count < 3) break
    if (supergiants.every(e => Math.hypot(e.x - s.x, e.y - s.y) >= 82)) {
      supergiants.push(s)
    }
  }

  const orbitPts = []
  const segs = 9
  for (let i = 0; i <= segs; i++) {
    const frac = i / segs
    const x = skyLeft + 10 + frac * (skyW - 20)
    const centerW = Math.round(frac * (calendar.weeks.length - 1))
    let wSum = 0
    let yAcc = 0
    for (const s of allCommitStars) {
      const dw = Math.abs(s.wi - centerW)
      if (dw <= 4) {
        const w = (5 - dw) * (0.4 + s.intensity)
        wSum += w
        yAcc += s.y * w
      }
    }
    const baseArc = skyTop + skyH * 0.54 - Math.sin(frac * Math.PI * 1.75 - 0.35) * 32
    const y = wSum > 0 ? baseArc * 0.42 + (yAcc / wSum) * 0.58 : baseArc
    orbitPts.push({ x, y: Math.max(skyTop + 26, Math.min(skyBottom - 26, y)) })
  }
  const smoothOrbit = smoothPath(orbitPts)

  const edgesSvg = edges
    .map(({ a, b, dist }) => {
      const op = ((isLight ? 0.20 : 0.16) + (1 - dist / 86) * 0.32).toFixed(2)
      return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="url(#constLine_${T.id})" stroke-width="0.95" opacity="${op}" />`
    })
    .join('\n    ')

  const starsSvg = allCommitStars
    .map((s) => {
      const r = 1.2 + Math.pow(s.intensity, 0.85) * 3.1
      const isSuper = s.intensity >= 0.78
      const isBright = s.intensity >= 0.50

      const color = isSuper
        ? T.starSuper
        : isBright
          ? T.starBright
          : s.intensity >= 0.28
            ? T.starMid
            : T.starLow

      const haloOp1 = isLight ? 0.14 : 0.12
      const haloOp2 = isLight ? 0.22 : 0.24
      const halo = isSuper
        ? `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${(r * 4.0).toFixed(1)}" fill="${color}" opacity="${haloOp1}" />
           <circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${(r * 2.2).toFixed(1)}" fill="${color}" opacity="${haloOp2}" />`
        : isBright
          ? `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${(r * 2.4).toFixed(1)}" fill="${color}" opacity="${haloOp1}" />`
          : ''

      const flare = isSuper
        ? `<path d="M ${(s.x - r * 4.5).toFixed(1)} ${s.y.toFixed(1)} L ${(s.x + r * 4.5).toFixed(1)} ${s.y.toFixed(1)} M ${s.x.toFixed(1)} ${(s.y - r * 4.5).toFixed(1)} L ${s.x.toFixed(1)} ${(s.y + r * 4.5).toFixed(1)}" stroke="${color}" stroke-width="0.8" opacity="0.78" />
           <path d="M ${(s.x - r * 2.1).toFixed(1)} ${(s.y - r * 2.1).toFixed(1)} L ${(s.x + r * 2.1).toFixed(1)} ${(s.y + r * 2.1).toFixed(1)} M ${(s.x + r * 2.1).toFixed(1)} ${(s.y - r * 2.1).toFixed(1)} L ${(s.x - r * 2.1).toFixed(1)} ${(s.y + r * 2.1).toFixed(1)}" stroke="${T.starCore}" stroke-width="0.55" opacity="0.48" />`
        : ''

      const dur = (2.8 + rand() * 3.8).toFixed(1)
      const begin = (rand() * 3.2).toFixed(1)

      return `
      <g>
        ${halo}
        ${flare}
        <circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${r.toFixed(2)}" fill="${color}">
          <animate attributeName="opacity" values="1;0.54;1" dur="${dur}s" begin="${begin}s" repeatCount="indefinite" />
        </circle>
        ${isSuper ? `<circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="${(r * 0.44).toFixed(2)}" fill="${T.starCore}" />` : ''}
      </g>`
    })
    .join('')

  const superLabelsSvg = supergiants
    .map((s, idx) => {
      const label = `${GREEK[idx]}-${s.count}`
      const dx = s.x > W - 95 ? -13 : 11
      const anchor = s.x > W - 95 ? 'end' : 'start'
      const dy = s.y < skyTop + 30 ? 15 : -10
      return `
      <g class="astro" opacity="0.88">
        <circle cx="${s.x.toFixed(1)}" cy="${s.y.toFixed(1)}" r="9.5" fill="none" stroke="${T.labelColor}" stroke-width="0.75" stroke-dasharray="2.5 3" opacity="0.58">
          <animateTransform attributeName="transform" type="rotate" from="0 ${s.x.toFixed(1)} ${s.y.toFixed(1)}" to="360 ${s.x.toFixed(1)} ${s.y.toFixed(1)}" dur="${18 + idx * 4}s" repeatCount="indefinite" />
        </circle>
        <text x="${(s.x + dx).toFixed(1)}" y="${(s.y + dy).toFixed(1)}" text-anchor="${anchor}" fill="${T.labelColor}" font-size="8.6" font-weight="600" letter-spacing="0.6">${label}</text>
      </g>`
    })
    .join('')

  const distantGalaxies = `
    <g opacity="${isLight ? 0.25 : 0.32}" fill="none" stroke="${T.starBright}" stroke-width="0.65">
      <ellipse cx="478" cy="116" rx="11" ry="3.4" transform="rotate(-22 478 116)" />
      <circle cx="478" cy="116" r="1.4" fill="${T.starSuper}" stroke="none" />
      <ellipse cx="585" cy="194" rx="8" ry="2.6" transform="rotate(16 585 194)" stroke="${T.starMid}" />
      <circle cx="585" cy="194" r="1.1" fill="${T.starMid}" stroke="none" />
    </g>`

  const rulerY = 252
  const weekTicks = calendar.weeks
    .map((_, wi) => {
      const x = skyLeft + 8 + (wi / Math.max(1, calendar.weeks.length - 1)) * (skyW - 16)
      return `<line x1="${x.toFixed(1)}" y1="${rulerY}" x2="${x.toFixed(1)}" y2="${rulerY + 3}" stroke="${T.tickMinor}" stroke-width="1" />`
    })
    .join('\n    ')

  const monthMarks = []
  let lastM = -1
  calendar.weeks.forEach((w, wi) => {
    const dt = w.contributionDays[0]?.date
    if (!dt) return
    const m = Number(dt.slice(5, 7)) - 1
    if (m !== lastM && wi < calendar.weeks.length - 2) {
      const x = skyLeft + 8 + (wi / Math.max(1, calendar.weeks.length - 1)) * (skyW - 16)
      monthMarks.push(
        `<line x1="${x.toFixed(1)}" y1="${rulerY}" x2="${x.toFixed(1)}" y2="${rulerY + 6.5}" stroke="${T.tickMajor}" stroke-width="1" />`
        + `<text x="${x.toFixed(1)}" y="${rulerY + 18}" text-anchor="middle" fill="${T.monthText}" font-size="8.8" letter-spacing="1">${MONTHS[m]}</text>`,
      )
      lastM = m
    }
  })

  const peakMagLabel = Math.max(10, Math.round(maxDay * 0.75))

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${USERNAME} Deep Space Star Atlas">
  <defs>
    <linearGradient id="bg_${T.id}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${T.bg0}" />
      <stop offset="50%" stop-color="${T.bg1}" />
      <stop offset="100%" stop-color="${T.bg2}" />
    </linearGradient>

    <linearGradient id="milky_${T.id}" x1="0" y1="0.85" x2="1" y2="0.15">
      <stop offset="0%" stop-color="${T.milkyWayA}" stop-opacity="0" />
      <stop offset="28%" stop-color="${T.milkyWayA}" stop-opacity="${isLight ? 0.08 : 0.13}" />
      <stop offset="55%" stop-color="${T.milkyWayB}" stop-opacity="${isLight ? 0.09 : 0.15}" />
      <stop offset="82%" stop-color="${T.milkyWayC}" stop-opacity="${isLight ? 0.07 : 0.11}" />
      <stop offset="100%" stop-color="${T.milkyWayB}" stop-opacity="0" />
    </linearGradient>

    <linearGradient id="constLine_${T.id}" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${T.lineA}" />
      <stop offset="52%" stop-color="${T.lineB}" />
      <stop offset="100%" stop-color="${T.lineC}" />
    </linearGradient>

    <linearGradient id="orbitStroke_${T.id}" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${T.lineA}" stop-opacity="0.06" />
      <stop offset="24%" stop-color="${T.lineA}" stop-opacity="0.48" />
      <stop offset="55%" stop-color="${T.lineB}" stop-opacity="0.52" />
      <stop offset="86%" stop-color="${T.lineC}" stop-opacity="0.48" />
      <stop offset="100%" stop-color="${T.lineC}" stop-opacity="0.06" />
    </linearGradient>

    <linearGradient id="shootGrad_${T.id}" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${T.shootingColor}" stop-opacity="0" />
      <stop offset="72%" stop-color="${T.starBright}" stop-opacity="0.55" />
      <stop offset="100%" stop-color="${T.shootingColor}" stop-opacity="1" />
    </linearGradient>

    <filter id="milkyBlur_${T.id}" x="-20%" y="-50%" width="140%" height="200%">
      <feGaussianBlur stdDeviation="24" />
    </filter>
    <filter id="clusterBlur_${T.id}" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="28" />
    </filter>
    <filter id="probeGlow_${T.id}" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="3.0" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>

    <clipPath id="cardClip_${T.id}">
      <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="13.5" />
    </clipPath>
    <clipPath id="skyClip_${T.id}">
      <rect x="${skyLeft - 8}" y="${skyTop - 6}" width="${skyW + 16}" height="${skyH + 12}" />
    </clipPath>
    <style>
      .astro { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    </style>
  </defs>

  <g clip-path="url(#cardClip_${T.id})">
    <rect x="0" y="0" width="${W}" height="${H}" fill="url(#bg_${T.id})" />
    <ellipse cx="440" cy="174" rx="465" ry="46" transform="rotate(-8.5 440 174)" fill="url(#milky_${T.id})" filter="url(#milkyBlur_${T.id})" />
    ${clusterNebulasSvg}
  </g>

  <rect x="0.75" y="0.75" width="${W - 1.5}" height="${H - 1.5}" rx="14" fill="none" stroke="${T.border}" stroke-width="1.5" />
  <path d="M14 24 V14 H24 M${W - 24} 14 H${W - 14} V24 M14 ${H - 24} V${H - 14} H24 M${W - 24} ${H - 14} H${W - 14} V${H - 24}" fill="none" stroke="${T.cornerAccent}" stroke-width="1.1" opacity="0.48" />

  <g clip-path="url(#skyClip_${T.id})" fill="none" stroke="${T.astrolabe}" stroke-width="0.8" opacity="${isLight ? 0.6 : 0.52}">
    <ellipse cx="${cxMid}" cy="${cyMid}" rx="392" ry="82" stroke-dasharray="2 7" />
    <ellipse cx="${cxMid}" cy="${cyMid}" rx="258" ry="54" stroke-dasharray="1.5 7" />
    <circle cx="${cxMid}" cy="${cyMid}" r="32" stroke-dasharray="1 5" opacity="0.55" />
    <line x1="${skyLeft}" y1="${cyMid}" x2="${skyRight}" y2="${cyMid}" stroke-dasharray="2 10" opacity="0.35" />
    <line x1="${cxMid}" y1="${skyTop}" x2="${cxMid}" y2="${skyBottom}" stroke-dasharray="2 10" opacity="0.35" />
  </g>

  <g class="astro">
    <text x="36" y="30" fill="${T.title}" font-size="11.8" font-weight="700" letter-spacing="2.3">STAR ATLAS // ${USERNAME.toUpperCase()}</text>
    <text x="36" y="45" fill="${T.subtitle}" font-size="9" letter-spacing="1.4">EPOCH ${epochYear} · CELESTIAL CONTRIBUTION LOG</text>

    <text x="${W - 36}" y="30" text-anchor="end" fill="${T.statPrimary}" font-size="10.8" font-weight="700" letter-spacing="1.1">${calendar.totalContributions} STARS CHARTED</text>
    <text x="${W - 36}" y="45" text-anchor="end" fill="${T.statMuted}" font-size="9" letter-spacing="1">PEAK ${maxWeek}/WK · STREAK ${longestStreak}D</text>
  </g>

  <g clip-path="url(#skyClip_${T.id})">
    ${dustSvg.join('\n    ')}
    ${distantGalaxies}
  </g>

  <g clip-path="url(#skyClip_${T.id})" opacity="0">
    <rect x="0" y="0" width="56" height="1.5" rx="0.75" fill="url(#shootGrad_${T.id})" transform="rotate(14)" />
    <animateTransform attributeName="transform" type="translate" values="170,66; 410,126; 410,126" keyTimes="0;0.13;1" dur="10.5s" begin="1s" repeatCount="indefinite" />
    <animate attributeName="opacity" values="0;0.92;0;0" keyTimes="0;0.04;0.13;1" dur="10.5s" begin="1s" repeatCount="indefinite" />
  </g>
  <g clip-path="url(#skyClip_${T.id})" opacity="0">
    <rect x="0" y="0" width="42" height="1.2" rx="0.6" fill="url(#shootGrad_${T.id})" transform="rotate(19)" />
    <animateTransform attributeName="transform" type="translate" values="490,62; 670,124; 670,124" keyTimes="0;0.11;1" dur="13s" begin="6.2s" repeatCount="indefinite" />
    <animate attributeName="opacity" values="0;0.78;0;0" keyTimes="0;0.03;0.11;1" dur="13s" begin="6.2s" repeatCount="indefinite" />
  </g>

  <g clip-path="url(#skyClip_${T.id})">
    ${edgesSvg}
    ${clusterLabelsSvg}
  </g>

  <path id="orbitPath_${T.id}" d="${smoothOrbit}" fill="none" stroke="url(#orbitStroke_${T.id})" stroke-width="1.25" stroke-dasharray="4 5" />

  <g clip-path="url(#skyClip_${T.id})">
    ${starsSvg}
    ${superLabelsSvg}
  </g>

  <g clip-path="url(#skyClip_${T.id})">
    <circle r="1.6" fill="${T.starMid}" opacity="0.22">
      <animateMotion dur="16s" begin="-0.56s" repeatCount="indefinite"><mpath href="#orbitPath_${T.id}" /></animateMotion>
    </circle>
    <circle r="2.2" fill="${T.starBright}" opacity="0.38">
      <animateMotion dur="16s" begin="-0.36s" repeatCount="indefinite"><mpath href="#orbitPath_${T.id}" /></animateMotion>
    </circle>
    <circle r="3.0" fill="${T.starBright}" opacity="0.58">
      <animateMotion dur="16s" begin="-0.17s" repeatCount="indefinite"><mpath href="#orbitPath_${T.id}" /></animateMotion>
    </circle>
    <g filter="url(#probeGlow_${T.id})">
      <circle r="8.5" fill="${T.probeGlow}" opacity="0.24">
        <animate attributeName="r" values="6;10.5;6" dur="2.1s" repeatCount="indefinite" />
      </circle>
      <polygon points="8.5,0 -4.8,-4 -2.2,0 -4.8,4" fill="${T.probeFill}" stroke="${T.probeStroke}" stroke-width="0.9" />
      <animateMotion dur="16s" repeatCount="indefinite" rotate="auto"><mpath href="#orbitPath_${T.id}" /></animateMotion>
    </g>
  </g>

  <g class="astro">
    <line x1="${skyLeft}" y1="${rulerY}" x2="${skyRight}" y2="${rulerY}" stroke="${T.rulerLine}" stroke-width="1" />
    ${weekTicks}
    ${monthMarks.join('\n    ')}

    <g transform="translate(${W - 224}, ${H - 13})" font-size="8.5" fill="${T.monthText}">
      <text x="0" y="0" letter-spacing="0.8">MAG</text>
      <circle cx="34" cy="-3" r="1.4" fill="${T.starLow}" />
      <text x="41" y="0">1</text>
      <circle cx="62" cy="-3" r="2.1" fill="${T.starMid}" />
      <text x="70" y="0">4</text>
      <circle cx="92" cy="-3" r="2.7" fill="${T.starBright}" />
      <text x="101" y="0">8</text>
      <circle cx="123" cy="-3" r="3.4" fill="${T.starSuper}" />
      <text x="133" y="0">${peakMagLabel}+ COMMITS</text>
    </g>
  </g>
</svg>`
}

const calendar = await fetchContributionCalendar(USERNAME, TOKEN)
mkdirSync(DIST_DIR, { recursive: true })
writeFileSync(join(DIST_DIR, 'starmap-dark.svg'), renderStarAtlas(calendar, 'dark'), 'utf8')
writeFileSync(join(DIST_DIR, 'starmap-light.svg'), renderStarAtlas(calendar, 'light'), 'utf8')
console.log(
  `[star-atlas] generated dist/starmap-dark.svg & dist/starmap-light.svg for ${USERNAME} (${calendar.totalContributions} contributions)`,
)
