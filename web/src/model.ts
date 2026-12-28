export interface Track {
  id: string
  title: string
  artist: string
  album?: string
  albumArtist?: string
  duration?: number
  art?: number
  favorite?: boolean
  item?: number
}
export type Playlist = { guid: string; name: string; count: number; reorderable: boolean; writable?:boolean; automatic?:boolean }
export type Point = { x: number; y: number }
export interface Preview {
  token: string
  source: string
  revision: number
  point: Point
  include_queue: boolean
  queue_count?: number
  tracks: Track[]
  total: number
}
export interface State {
  current: Track | null
  playing: boolean
  paused: boolean
  position: number
  seekable: boolean
  volume: number
  source: string
  source_name: string
  sourceItem?: number
  priorityCount?:number
  canUndoQueue?:boolean
  miniPlayer?:boolean
  point: Point
  revision: number
  enabled: boolean
  tools?: boolean
  nativeOrder?: number
  strategy?: 'round'|'free'
  desktopLyrics?: boolean
  desktopLocked?: boolean
  inLater?: boolean
  queueRevision: number
  lyricsRevision: number
  personalRevision: number
  artRevision?: number
  catalogRevision: number
  appearance: 'light' | 'dark'
  reduce: boolean
  playlists: Playlist[]
  preview: Preview | null
  preview_pending: boolean
}
export type Line = { t: number; text: string }
export type Album = { key: string; title: string; artist: string; songs: Track[] }
export type Page = { items: Track[]; total: number; revision?: number; loading?: boolean }
export type Request = Record<string, unknown>
export function playingRow(rows:Track[], state:Pick<State,'playing'|'current'|'source'|'sourceItem'>, guid?:string) {
  if (!state.playing || !state.current) return -1
  const at=state.sourceItem
  if (guid && guid===state.source && at!==undefined && rows[at]?.id===state.current.id) return at
  return rows.findIndex(t=>t.id===state.current?.id)
}
export function playbackName(state: Pick<State,'enabled'|'nativeOrder'>) {
  if (state.enabled) return '智能随机'
  return ['顺序播放','列表循环','单曲循环'][state.nativeOrder ?? 0] ?? '原生播放顺序'
}
export type Call = <T = void>(op: string, fields?: Request) => Promise<T>
export interface Player {
  call: Call
  subscribe: (listener: (s: State) => void) => () => void
  demo: boolean
}

export function buildIndex(items: Track[]) {
  const byId = new Map<string, Track>()
  const groups = new Map<string, Album>()
  for (const item of items) {
    if (byId.has(item.id)) continue
    byId.set(item.id, item)
    const artist = item.albumArtist || item.artist
    const key = JSON.stringify([item.album || item.id, artist])
    if (!groups.has(key)) groups.set(key, {key, title: item.album || item.title, artist, songs: []})
    groups.get(key)!.songs.push(item)
  }
  return { songs: [...byId.values()], albums: [...groups.values()], byId }
}

export function matches(song: Track, query: string) {
  const text = [song.title, song.artist, song.album, song.albumArtist].join(' ').toLowerCase()
  return query.trim().toLowerCase().split(/\s+/).every(term => text.includes(term))
}
export function pageKey(op: string, revision: number, guid: string, pageNumber?: number) {
  // Queue positions are actionable. Never expose the previous order while a new page loads.
  const stamp = op === 'priority' || op === 'upcoming' ? revision : ''
  return [op, guid, pageNumber ?? '', stamp].join('/')
}
export function canApply(state: State, point: Point) {
  const p = state.preview
  return !!p?.token && !state.preview_pending && p.source === state.source && p.revision === state.revision
    && p.include_queue === true && p.point.x === point.x && p.point.y === point.y
}
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
export function pointAt(x: number, y: number, width: number, height: number) {
  const snap = (n: number) => Math.round(clamp(n, -1, 1) * 100) / 100
  return { x: snap(x * 2 / width - 1), y: snap(1 - y * 2 / height) }
}
export function groupLines(lines: Line[], synced: boolean) {
  const result: { t: number; text: string[] }[] = []
  for (const line of lines) {
    if (!line.text.trim()) continue
    const prev = result.at(-1)
    if (synced && prev && prev.t === line.t) prev.text.push(line.text)
    else result.push({ t: line.t, text: [line.text] })
  }
  return result
}
export function findLine(lines: { t: number }[], position: number) {
  let start = 0, end = lines.length
  while (start < end) {
    const mid = Math.floor((start + end) / 2)
    if (lines[mid].t <= position) start = mid + 1
    else end = mid
  }
  return start - 1
}
export function reorder(length: number, selected: number[], before: number) {
  const moving = new Set(selected)
  const order = Array.from({length}, (_, i) => i)
  const rest = order.filter(i => !moving.has(i))
  rest.splice(before - selected.filter(i => i < before).length, 0, ...order.filter(i => moving.has(i)))
  return rest.every((value, index) => value === index) ? null : rest
}
export function formatTime(seconds = 0) {
  const time = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return Math.floor(time / 60) + ':' + String(time % 60).padStart(2, '0')
}
export function durationLabel(rows: Track[]) {
  let total = 0
  for (const row of rows) {
    if (!row.duration || row.duration < 0 || !Number.isFinite(row.duration)) return ''
    total += row.duration
  }
  if (!total) return ''
  if (total < 60) return Math.max(1, Math.round(total)) + ' 秒'
  const minutes = Math.round(total / 60)
  return [minutes >= 60 && Math.floor(minutes / 60) + ' 小时', minutes % 60 && minutes % 60 + ' 分钟']
    .filter(Boolean).join(' ')
}
// Pointer position is measured between the two stops of the 12 px thumb.
export function rangePreview(x: number, width: number, max: number) {
  return width > 12 ? clamp((x - 6) / (width - 12), 0, 1) * max : 0
}
// Each direction includes a 10% hold at each end. Limit motion to 24 CSS px/s.
export function titleScrollSeconds(overflow: number) {
  return overflow <= 1 ? 0 : Math.max(5, overflow / (24 * .8))
}
export const loudness = (db: number) => db <= -100 ? 0 : Math.round(100 * 10 ** (db / 40))
export const decibels = (value: number) => value > 0 ? 40 * Math.log10(value / 100) : -100
