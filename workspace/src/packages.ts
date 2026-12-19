// .imperfectarena and .imperfectaddon: a zip of manifest.json plus files at their mods\ paths

export const PACKAGE_VERSION = 1
export const ARENA_EXT = '.imperfectarena'
export const ADDON_EXT = '.imperfectaddon'
export const MANIFEST = 'manifest.json'

export type Members = Record<string, Uint8Array>

export interface PackageFile {
  path: string
  size: number
  sha256: string
}

export interface Arena {
  format: 'imperfectarena'
  internal_name: string
  display_name: string
  author: string
  description: string
  requires_turlin: number
  addons: string[]
  stage: string
  files: PackageFile[]
}

export type Join = { kind: 'global_xpr'; file: string } | { kind: 'cut_patch'; file: string }

export interface CutPatch {
  file: string
  stock: string
  result: string
  hunks: [number, number, string][]
}

export interface Addon {
  format: 'imperfectaddon'
  id: string
  display_name: string
  author: string
  description: string
  requires_turlin: number
  files: PackageFile[]
  joins: Join[]
  outputs: string[]
}

export type Package = Arena | Addon

export interface ReadOptions {
  // true when the mods\ path is a file on the Xbox disc
  isStock?: (path: string) => boolean
}

export type ReadResult<T> = { ok: true; package: T } | { ok: false; problems: string[] }

const ARENA_DIRS = ['Bundles', 'Levels', 'Stages', 'Misc', 'Cutscenes']
const ADDON_ID = /^[a-z0-9][a-z0-9-]{0,31}$/
const INTERNAL = /^[A-Za-z0-9_]{1,40}$/
const SHA = /^[0-9a-f]{64}$/
const HEX = /^(?:[0-9a-f]{2})*$/
const GLOBAL_XPR = 'Bundles/global.xpr'

const text = (b: Uint8Array) => new TextDecoder().decode(b)
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (o: Record<string, unknown>, k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '')

async function sha256(b: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b as Uint8Array<ArrayBuffer>))
  return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('')
}

export function packageFormat(members: Members): string | null {
  const m = members[MANIFEST]
  if (!m) return null
  try {
    const j: unknown = JSON.parse(text(m))
    return isObject(j) && typeof j.format === 'string' ? j.format : null
  } catch {
    return null
  }
}

function safePath(p: string): boolean {
  return p !== '' && !p.startsWith('/') && !p.includes('\\') && !p.includes(':') && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..')
}

interface Common {
  head: Record<string, unknown>
  files: PackageFile[]
  manifest: Record<string, unknown>
}

async function common(members: Members, format: string, headKey: string, problems: string[]): Promise<Common | null> {
  const raw = members[MANIFEST]
  if (!raw) { problems.push(`no ${MANIFEST}`); return null }
  let manifest: unknown
  try { manifest = JSON.parse(text(raw)) } catch { problems.push(`${MANIFEST} is not valid JSON`); return null }
  if (!isObject(manifest)) { problems.push(`${MANIFEST} is not an object`); return null }
  if (manifest.format !== format) { problems.push(`format is not "${format}"`); return null }
  if (manifest.version !== PACKAGE_VERSION) { problems.push(`version ${String(manifest.version)} is not supported (expected ${PACKAGE_VERSION})`); return null }
  const head = manifest[headKey]
  if (!isObject(head)) { problems.push(`no "${headKey}" object`); return null }
  for (const k of ['display_name', 'author']) if (!str(head, k).trim()) problems.push(`${headKey}.${k} is missing`)
  if (head.description !== undefined && typeof head.description !== 'string') problems.push(`${headKey}.description is not text`)
  if (!Number.isInteger(head.requires_turlin) || (head.requires_turlin as number) < 1) problems.push(`${headKey}.requires_turlin is not a whole number`)

  const files: PackageFile[] = []
  if (!Array.isArray(manifest.files)) { problems.push('no "files" list'); return { head, files, manifest } }
  const listed = new Set<string>()
  const lower = new Set<string>()
  for (const f of manifest.files as unknown[]) {
    if (!isObject(f) || typeof f.path !== 'string' || !Number.isInteger(f.size) || typeof f.sha256 !== 'string') { problems.push('a "files" entry is not {path, size, sha256}'); continue }
    const p = f.path
    if (!safePath(p)) { problems.push(`${p}: not a plain relative path`); continue }
    if (p === MANIFEST) { problems.push(`${MANIFEST} is listed in "files"`); continue }
    if (lower.has(p.toLowerCase())) { problems.push(`${p}: listed twice`); continue }
    lower.add(p.toLowerCase())
    listed.add(p)
    const b = members[p]
    if (!b) { problems.push(`${p}: listed but not in the package`); continue }
    if (b.length !== f.size) { problems.push(`${p}: size ${b.length}, manifest says ${f.size as number}`); continue }
    if (!SHA.test(f.sha256) || (await sha256(b)) !== f.sha256) { problems.push(`${p}: sha256 does not match`); continue }
    files.push({ path: p, size: f.size as number, sha256: f.sha256 })
  }
  for (const p of Object.keys(members)) {
    if (p !== MANIFEST && !p.endsWith('/') && !listed.has(p)) problems.push(`${p}: in the package but not listed`)
  }
  return { head, files, manifest }
}

function stockCheck(files: PackageFile[], opts: ReadOptions, problems: string[]) {
  if (!opts.isStock) return
  for (const f of files) if (opts.isStock(f.path)) problems.push(`${f.path}: replaces a file on the game disc`)
}

// KEY<whitespace>value lines of a .stage file
export function stageLines(src: string): [string, string][] {
  const out: [string, string][] = []
  for (const line of src.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('//') || t.startsWith(';')) continue
    const m = /^(\S+)\s*(.*)$/.exec(t)
    if (m) out.push([m[1], m[2].trim()])
  }
  return out
}

export async function readArena(members: Members, opts: ReadOptions = {}): Promise<ReadResult<Arena>> {
  const problems: string[] = []
  const c = await common(members, 'imperfectarena', 'arena', problems)
  if (!c) return { ok: false, problems }
  const { head, files } = c
  const name = str(head, 'internal_name')
  if (!INTERNAL.test(name)) problems.push('arena.internal_name must be 1-40 letters, digits or _')
  const addons: string[] = []
  if (head.addons !== undefined) {
    if (!Array.isArray(head.addons) || !head.addons.every((a) => typeof a === 'string' && ADDON_ID.test(a))) problems.push('arena.addons must be a list of add-on ids')
    else addons.push(...new Set(head.addons as string[]))
  }

  for (const f of files) {
    const parts = f.path.split('/')
    if (parts.length !== 2 || !ARENA_DIRS.includes(parts[0])) problems.push(`${f.path}: arenas may only add files directly in ${ARENA_DIRS.join(', ')}`)
  }
  const stages = files.filter((f) => /^Stages\/[^/]+\.stage$/i.test(f.path))
  let stage = ''
  if (stages.length !== 1) problems.push(`needs exactly one Stages/*.stage file, found ${stages.length}`)
  else {
    stage = stages[0].path
    if (stage !== `Stages/${name}.stage`) problems.push(`${stage}: must be named Stages/${name}.stage`)
    const lines = stageLines(text(members[stage]))
    const get = (k: string) => lines.filter(([key]) => key === k).map(([, v]) => v)
    const loadscreen = get('LOADSCREEN')[0]
    if (loadscreen !== name) problems.push(`${stage}: LOADSCREEN ${loadscreen ?? '(none)'} is not ${name}`)
    if (get('MISSION').length !== 1) problems.push(`${stage}: needs one MISSION line`)
    for (const k of ['PREVIEW', 'LOADPIC', 'THUMB']) {
      const v = get(k)[0]
      if (!v) problems.push(`${stage}: no ${k} line`)
      else if (!members[`Stages/${v}`]) problems.push(`${stage}: ${k} ${v} is not in the package`)
    }
    const named = new Set(['INTRO', 'EXTRO', 'FAIL'].flatMap(get).map((v) => v.toLowerCase()))
    for (const f of files) {
      if (f.path.startsWith('Cutscenes/') && !named.has(f.path.slice(10).toLowerCase())) problems.push(`${f.path}: not named on an INTRO, EXTRO or FAIL line`)
    }
  }
  stockCheck(files, opts, problems)
  if (problems.length) return { ok: false, problems }
  return {
    ok: true,
    package: {
      format: 'imperfectarena', internal_name: name, display_name: str(head, 'display_name'), author: str(head, 'author'),
      description: str(head, 'description'), requires_turlin: head.requires_turlin as number, addons, stage, files,
    },
  }
}

function addonPath(p: string, id: string): boolean {
  if (/^turlin_[^/]+$/.test(p)) return true
  if (/^characters\/zz_[^/]+\.nsa$/.test(p)) return true
  return p.startsWith(`addons/${id}/`)
}

export function parseCutPatches(b: Uint8Array): CutPatch[] | string {
  let j: unknown
  try { j = JSON.parse(text(b)) } catch { return 'not valid JSON' }
  if (!isObject(j)) return 'not an object'
  const out: CutPatch[] = []
  for (const [k, v] of Object.entries(j)) {
    if (!isObject(v) || typeof v.file !== 'string' || typeof v.stock !== 'string' || typeof v.result !== 'string' || !Array.isArray(v.hunks)) return `${k}: not {file, stock, result, hunks}`
    if (!/^Cutscenes\/[^/]+\.cut$/.test(v.file)) return `${k}: ${v.file} is not a Cutscenes/*.cut file`
    if (!SHA.test(v.stock) || !SHA.test(v.result)) return `${k}: stock and result must be sha256`
    let at = 0
    for (const h of v.hunks as unknown[]) {
      if (!Array.isArray(h) || h.length !== 3 || !Number.isInteger(h[0]) || !Number.isInteger(h[1]) || typeof h[2] !== 'string' || !HEX.test(h[2])) return `${k}: a hunk is not [offset, removed, hex]`
      if (h[0] < at || h[1] < 0) return `${k}: hunks overlap or go backwards`
      at = h[0] + h[1]
    }
    out.push({ file: v.file, stock: v.stock, result: v.result, hunks: v.hunks as CutPatch['hunks'] })
  }
  return out
}

export async function readAddon(members: Members, opts: ReadOptions = {}): Promise<ReadResult<Addon>> {
  const problems: string[] = []
  const c = await common(members, 'imperfectaddon', 'addon', problems)
  if (!c) return { ok: false, problems }
  const { head, files, manifest } = c
  const id = str(head, 'id')
  if (!ADDON_ID.test(id)) problems.push('addon.id must be 1-32 lowercase letters, digits or -')
  for (const f of files) if (!addonPath(f.path, id)) problems.push(`${f.path}: add-ons may only add turlin_* files, characters/zz_*.nsa, or files under addons/${id}/`)
  stockCheck(files, opts, problems)

  const joins: Join[] = []
  const outputs = new Set<string>()
  if (manifest.joins !== undefined && !Array.isArray(manifest.joins)) problems.push('"joins" is not a list')
  for (const j of Array.isArray(manifest.joins) ? manifest.joins as unknown[] : []) {
    if (!isObject(j) || typeof j.file !== 'string') { problems.push('a join is not {kind, file}'); continue }
    const file = j.file
    if (!file.startsWith(`addons/${id}/`) || !members[file]) { problems.push(`join ${String(j.kind)}: ${file} is not a file under addons/${id}/`); continue }
    if (j.kind === 'global_xpr') {
      joins.push({ kind: 'global_xpr', file })
      outputs.add(GLOBAL_XPR)
    } else if (j.kind === 'cut_patch') {
      const p = parseCutPatches(members[file])
      if (typeof p === 'string') { problems.push(`${file}: ${p}`); continue }
      joins.push({ kind: 'cut_patch', file })
      for (const x of p) outputs.add(x.file)
    } else problems.push(`join kind ${String(j.kind)} is not known`)
  }
  for (const f of files) if (outputs.has(f.path)) problems.push(`${f.path}: also written by a join`)
  if (problems.length) return { ok: false, problems }
  return {
    ok: true,
    package: {
      format: 'imperfectaddon', id, display_name: str(head, 'display_name'), author: str(head, 'author'),
      description: str(head, 'description'), requires_turlin: head.requires_turlin as number, files, joins, outputs: [...outputs],
    },
  }
}

export async function readPackage(members: Members, opts: ReadOptions = {}): Promise<ReadResult<Package>> {
  const f = packageFormat(members)
  if (f === 'imperfectarena') return readArena(members, opts)
  if (f === 'imperfectaddon') return readAddon(members, opts)
  return { ok: false, problems: [f ? `format "${f}" is not known` : `no readable ${MANIFEST}`] }
}

export async function manifestFiles(members: Members): Promise<PackageFile[]> {
  const out: PackageFile[] = []
  for (const p of Object.keys(members).sort()) {
    if (p === MANIFEST || p.endsWith('/')) continue
    out.push({ path: p, size: members[p].length, sha256: await sha256(members[p]) })
  }
  return out
}