import { describe, expect, it } from 'vitest'
import { manifestFiles, type Members, readAddon, readArena, readPackage } from '../src/packages'

const enc = (s: string) => new TextEncoder().encode(s)
const STAGE = ['TEXT\t\tTEST ARENA', 'PREVIEW\t\tTest_preview.big', 'LOADPIC\t\tTest_load.big', 'THUMB\t\tTest_thumb.xtile',
  'MISSION\t\tMP_TEST\t\tTest\t\tTest_MP', 'LOADSCREEN\t\tTest', 'INTRO\t\tmp_tst_cam_1.cut', 'EXTRO\t\tmp_end_win_1.cut', 'ENDMISSION'].join('\r\n')

function arenaFiles(): Members {
  return {
    'Stages/Test.stage': enc(STAGE),
    'Stages/Test_preview.big': Uint8Array.of(1),
    'Stages/Test_load.big': Uint8Array.of(2),
    'Stages/Test_thumb.xtile': Uint8Array.of(3),
    'Bundles/Test_MP.nmb': Uint8Array.of(4, 5),
    'Cutscenes/mp_tst_cam_1.cut': Uint8Array.of(6),
  }
}

async function pack(format: string, head: string, meta: object, files: Members, extra: object = {}, list?: Members): Promise<Members> {
  const manifest = { format, version: 1, [head]: meta, files: await manifestFiles(list ?? files), ...extra }
  return { 'manifest.json': enc(JSON.stringify(manifest)), ...files }
}

const arenaMeta = { internal_name: 'Test', display_name: 'TEST ARENA', author: 'Tester', description: 'A test.', requires_turlin: 190 }
const arena = (files = arenaFiles(), meta: object = arenaMeta) => pack('imperfectarena', 'arena', meta, files)

const addonMeta = { id: 'blood', display_name: 'Blood', author: 'Tester', description: 'Test blood.', requires_turlin: 190 }
const SHA = 'a'.repeat(64)
const cutPatches = { 'fm_x_1.cut': { file: 'Cutscenes/fm_x_1.cut', stock: SHA, result: SHA, hunks: [[4, 1, 'f0'], [10, 0, '0001']] } }
function addonFiles(): Members {
  return {
    'turlin_blood.nfx': enc('; blood'),
    'characters/zz_turlin_blood.nsa': enc('; mats'),
    'addons/blood/blood_pictures.xpr': Uint8Array.of(9),
    'addons/blood/cut_patches.json': enc(JSON.stringify(cutPatches)),
  }
}
const JOINS = { joins: [{ kind: 'global_xpr', file: 'addons/blood/blood_pictures.xpr' }, { kind: 'cut_patch', file: 'addons/blood/cut_patches.json' }] }
const addon = (files = addonFiles(), extra: object = JOINS, meta: object = addonMeta) => pack('imperfectaddon', 'addon', meta, files, extra)

const problems = (r: { ok: boolean; problems?: string[] }) => (r.ok ? [] : r.problems!)

describe('arena packages', () => {
  it('reads a good arena', async () => {
    const r = await readArena(await arena())
    expect(problems(r)).toEqual([])
    if (!r.ok) return
    expect(r.package).toMatchObject({ internal_name: 'Test', display_name: 'TEST ARENA', requires_turlin: 190, addons: [], stage: 'Stages/Test.stage' })
    expect(r.package.files).toHaveLength(6)
  })

  it('keeps the add-ons an arena needs', async () => {
    const r = await readArena(await arena(arenaFiles(), { ...arenaMeta, addons: ['chairs', 'chairs'] }))
    expect(r.ok && r.package.addons).toEqual(['chairs'])
    expect(problems(await readArena(await arena(arenaFiles(), { ...arenaMeta, addons: ['Chairs!'] })))).toEqual(['arena.addons must be a list of add-on ids'])
  })

  it('checks every file against the manifest', async () => {
    const m = await arena()
    m['Bundles/Test_MP.nmb'] = Uint8Array.of(4, 6)
    m['Misc/extra.not'] = Uint8Array.of(0)
    delete m['Cutscenes/mp_tst_cam_1.cut']
    expect(problems(await readArena(m))).toEqual([
      'Bundles/Test_MP.nmb: sha256 does not match',
      'Cutscenes/mp_tst_cam_1.cut: listed but not in the package',
      'Misc/extra.not: in the package but not listed',
    ])
  })

  it('refuses paths outside the arena folders', async () => {
    const f = { ...arenaFiles(), 'Materials/x.nsa': Uint8Array.of(0), 'Levels/sub/x.nil': Uint8Array.of(0), 'characters/x.character': Uint8Array.of(0) }
    expect(problems(await readArena(await arena(f)))).toEqual([
      'Levels/sub/x.nil: arenas may only add files directly in Bundles, Levels, Stages, Misc, Cutscenes',
      'Materials/x.nsa: arenas may only add files directly in Bundles, Levels, Stages, Misc, Cutscenes',
      'characters/x.character: arenas may only add files directly in Bundles, Levels, Stages, Misc, Cutscenes',
    ])
  })

  it('refuses unsafe paths in the manifest', async () => {
    const m = await arena()
    const j = JSON.parse(new TextDecoder().decode(m['manifest.json']))
    j.files.push({ path: '../evil', size: 0, sha256: SHA }, { path: 'Stages\\x', size: 0, sha256: SHA })
    m['manifest.json'] = enc(JSON.stringify(j))
    expect(problems(await readArena(m))).toEqual(['../evil: not a plain relative path', 'Stages\\x: not a plain relative path'])
  })

  it('needs one stage file named after the arena, with matching lines', async () => {
    const two = { ...arenaFiles(), 'Stages/Other.stage': enc(STAGE) }
    expect(problems(await readArena(await arena(two)))).toEqual(['needs exactly one Stages/*.stage file, found 2'])
    const bad = arenaFiles()
    bad['Stages/Test.stage'] = enc(STAGE.replace('LOADSCREEN\t\tTest', 'LOADSCREEN\t\tElse').replace('THUMB\t\tTest_thumb.xtile', 'THUMB\t\tGone.xtile'))
    expect(problems(await readArena(await arena(bad)))).toEqual([
      'Stages/Test.stage: LOADSCREEN Else is not Test',
      'Stages/Test.stage: THUMB Gone.xtile is not in the package',
    ])
    const renamed = arenaFiles()
    renamed['Stages/ZZ_Test.stage'] = renamed['Stages/Test.stage']
    delete renamed['Stages/Test.stage']
    expect(problems(await readArena(await arena(renamed)))).toEqual(['Stages/ZZ_Test.stage: must be named Stages/Test.stage'])
  })

  it('refuses cutscenes the stage does not name', async () => {
    const f = { ...arenaFiles(), 'Cutscenes/mp_ppd_cam_1.cut': Uint8Array.of(7) }
    expect(problems(await readArena(await arena(f)))).toEqual(['Cutscenes/mp_ppd_cam_1.cut: not named on an INTRO, EXTRO or FAIL line'])
  })

  it('refuses files that would replace the game disc', async () => {
    const isStock = (p: string) => p === 'Cutscenes/mp_tst_cam_1.cut'
    expect(problems(await readArena(await arena(), { isStock }))).toEqual(['Cutscenes/mp_tst_cam_1.cut: replaces a file on the game disc'])
  })

  it('checks the manifest head', async () => {
    expect(problems(await readArena(await arena(arenaFiles(), { ...arenaMeta, author: '', requires_turlin: 1.5, internal_name: 'a b' })))).toEqual([
      'arena.author is missing',
      'arena.requires_turlin is not a whole number',
      'arena.internal_name must be 1-40 letters, digits or _',
      'Stages/Test.stage: must be named Stages/a b.stage',
      'Stages/Test.stage: LOADSCREEN Test is not a b',
    ])
    const m = await arena()
    m['manifest.json'] = enc(JSON.stringify({ format: 'imperfectarena', version: 2 }))
    expect(problems(await readArena(m))).toEqual(['version 2 is not supported (expected 1)'])
  })
})

describe('add-on packages', () => {
  it('reads a good add-on with its joins', async () => {
    const r = await readAddon(await addon())
    expect(problems(r)).toEqual([])
    if (!r.ok) return
    expect(r.package).toMatchObject({ id: 'blood', requires_turlin: 190 })
    expect(r.package.joins.map((j) => j.kind)).toEqual(['global_xpr', 'cut_patch'])
    expect(r.package.outputs).toEqual(['Bundles/global.xpr', 'Cutscenes/fm_x_1.cut'])
  })

  it('keeps add-on files to the engine add-on places', async () => {
    const f = { ...addonFiles(), 'Bundles/global.xpr': Uint8Array.of(0), 'characters/blood.nsa': Uint8Array.of(0), 'addons/other/x.bin': Uint8Array.of(0) }
    expect(problems(await readAddon(await addon(f)))).toEqual([
      'Bundles/global.xpr: add-ons may only add turlin_* files, characters/zz_*.nsa, or files under addons/blood/',
      'addons/other/x.bin: add-ons may only add turlin_* files, characters/zz_*.nsa, or files under addons/blood/',
      'characters/blood.nsa: add-ons may only add turlin_* files, characters/zz_*.nsa, or files under addons/blood/',
      'Bundles/global.xpr: also written by a join',
    ])
  })

  it('checks joins', async () => {
    const extra = { joins: [{ kind: 'unzip', file: 'addons/blood/blood_pictures.xpr' }, { kind: 'global_xpr', file: 'turlin_blood.nfx' }] }
    expect(problems(await readAddon(await addon(addonFiles(), extra)))).toEqual([
      'join kind unzip is not known',
      'join global_xpr: turlin_blood.nfx is not a file under addons/blood/',
    ])
    const f = addonFiles()
    f['addons/blood/cut_patches.json'] = enc(JSON.stringify({ x: { ...cutPatches['fm_x_1.cut'], hunks: [[10, 2, 'f0'], [4, 0, '']] } }))
    expect(problems(await readAddon(await addon(f)))).toEqual(['addons/blood/cut_patches.json: x: hunks overlap or go backwards'])
    f['addons/blood/cut_patches.json'] = enc(JSON.stringify({ x: { ...cutPatches['fm_x_1.cut'], file: 'Bundles/global.xpr' } }))
    expect(problems(await readAddon(await addon(f)))).toEqual(['addons/blood/cut_patches.json: x: Bundles/global.xpr is not a Cutscenes/*.cut file'])
  })

  it('needs a lowercase id', async () => {
    const f = { 'turlin_chairkit.bin': Uint8Array.of(1) }
    expect(problems(await readAddon(await addon(f, {}, { ...addonMeta, id: 'Chairs' })))).toEqual(['addon.id must be 1-32 lowercase letters, digits or -'])
    expect(problems(await readAddon(await addon(f, {}, { ...addonMeta, id: 'chairs' })))).toEqual([])
  })
})

describe('readPackage', () => {
  it('reads either kind by its format', async () => {
    expect((await readPackage(await arena())).ok && 'arena').toBe('arena')
    const r = await readPackage(await addon())
    expect(r.ok && r.package.format).toBe('imperfectaddon')
    expect(problems(await readPackage({ 'manifest.json': enc('{"format":"imperfect"}') }))).toEqual(['format "imperfect" is not known'])
    expect(problems(await readPackage({}))).toEqual(['no readable manifest.json'])
  })
})