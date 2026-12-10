import { describe, it, expect, beforeEach } from 'vitest'
import { issueGnssAdoption, reviewGnssEntry, gnssRowBadge } from '@/api/local-service'
import { resetRows, listRows, saveRows } from '@/data/local-store'
import { SEED_ROWS } from '@/data/seed'
import { parseLength } from '@/domain/gnss-length'
import { adjudicateGnss } from '@/domain/gnss'
import type { EntryRow } from '@/data/types'

function resetAll() {
  for (const key of Object.keys(SEED_ROWS)) resetRows(key)
}

function mutateRow(moduleKey: string, id: number, patch: Record<string, string | number | boolean>) {
  const rows = listRows(moduleKey).map((row) =>
    Number(row.id) === id ? { ...row, ...patch } : row,
  )
  saveRows(moduleKey, rows)
}

describe('长度解析：米/毫米同单位判定、带单位正数', () => {
  it('米与毫米精确换算到毫米', () => {
    expect(parseLength('632.000 m').mm).toBe(632000)
    expect(parseLength('632008 mm').mm).toBe(632008)
    expect(parseLength('632.000米').mm).toBe(632000)
    expect(parseLength('632008毫米').mm).toBe(632008)
    expect(parseLength('  518.250 m ').mm).toBe(518250)
  })

  it('拒绝无单位、非正数与不可解析文本', () => {
    for (const bad of ['632.000', '0 m', '-1 m', 'abc m', '632 km', '', '632.000cm']) {
      expect(parseLength(bad).valid, `应当无效: ${bad}`).toBe(false)
    }
  })
})

describe('西台批次三笔贴上限基线', () => {
  beforeEach(resetAll)

  it('种子包含 3600 条每条 320 汉字的合成校准历史', () => {
    const cal = SEED_ROWS.calibration
    const history = cal.filter((row) => String(row['登记编号']).startsWith('CALH-'))
    expect(history).toHaveLength(3600)
    for (const row of history.slice(0, 50)) {
      expect(String(row['附注']).length).toBe(320)
      expect(/^[一-鿿]+$/.test(String(row['附注']))).toBe(true)
    }
    // 7 条西台批次真实校准单（含 CAL-19B 同号 V1/V2）+ 3600 条合成历史
    expect(cal.length).toBe(3607)
  })

  it('三笔原单均判定合格且差值刚好 8 mm，两种口径值正确', () => {
    for (const [id, meanText] of [
      [1, '632.004 m'],
      [3, '518.254 m'],
      [5, '407.504 m'],
    ] as const) {
      const verdict = reviewGnssEntry(id)
      expect(verdict.ok, verdict.blockerText).toBe(true)
      expect(verdict.diffMm).toBe(8)
      expect(verdict.withinLimit).toBe(true)
      expect(verdict.conventions.map((c) => c.adoptedText)).toEqual(
        expect.arrayContaining([expect.any(String), meanText]),
      )
      const initial = verdict.conventions.find((c) => c.key === 'initial')!
      const mean = verdict.conventions.find((c) => c.key === 'mean')!
      expect(initial.adoptedText).toBe({ 1: '632.000 m', 3: '518.250 m', 5: '407.500 m' }[id])
      expect(mean.adoptedText).toBe(meanText)
      expect(verdict.sourcesDiffer).toBe(true)
      expect(verdict.initial.calibration?.eligible).toBe(true)
      expect(verdict.retest?.calibration?.eligible).toBe(true)
    }
  })

  it('GN-R19 完整核对两份读数与 CAL-19A/CAL-19B V1 用件依据', () => {
    const v = reviewGnssEntry(1)
    expect(v.initial.length.raw).toBe('632.000 m')
    expect(v.retest?.length.raw).toBe('632008 mm')
    expect(v.initial.calibration?.sheetNo).toBe('CAL-19A')
    expect(v.initial.calibration?.version).toBe('V1')
    expect(v.initial.calibration?.instrumentNo).toBe('GN-XT-01')
    expect(v.retest?.calibration?.sheetNo).toBe('CAL-19B')
    expect(v.retest?.calibration?.version).toBe('V1')
    expect(v.retest?.calibration?.instrumentNo).toBe('GN-XT-02')
    // 同号备用 V2 作为其他版次被列明，但不参与资格。
    const others = v.retest?.calibration?.sameSheetOtherVersions ?? []
    expect(others).toHaveLength(1)
    expect(String(others[0]['生效版本'])).toBe('V2')
    expect(String(others[0]['仪器角色'])).toBe('备用')
  })

  it('台账徽标：原单显示待签发，复测行只核对自身用件资格', () => {
    const original = listRows('gnss').find((r) => Number(r.id) === 1) as EntryRow
    const retest = listRows('gnss').find((r) => Number(r.id) === 2) as EntryRow
    expect(gnssRowBadge(original)).toEqual({ label: '复测判定合格，待签发', tone: 'ok' })
    expect(gnssRowBadge(retest).tone).toBe('ok')
    expect(gnssRowBadge(retest).label).toContain('CAL-19B V1')
  })

  it('CAL-19B V1 待确认时复测行徽标转为资格不符', () => {
    mutateRow('calibration', 2, { status: '待确认', pending: true })
    const retest = listRows('gnss').find((r) => Number(r.id) === 2) as EntryRow
    expect(gnssRowBadge(retest).tone).toBe('blocked')
    expect(gnssRowBadge(retest).label).toBe('复测用件资格不符')
  })
})

describe('不合格场景：原确认不能签发采用长度', () => {
  beforeEach(resetAll)

  it('复测改为 632009 mm（差值 9 mm）时阻断', () => {
    mutateRow('gnss', 2, { 基线长度: '632009 mm' })
    const v = reviewGnssEntry(1)
    expect(v.ok).toBe(false)
    expect(v.diffMm).toBe(9)
    expect(v.issues.some((i) => i.code === 'DIFF_EXCEEDED')).toBe(true)
    const result = issueGnssAdoption(1, 'mean')
    expect(result.ok).toBe(false)
    const row = listRows('gnss').find((r) => Number(r.id) === 1) as EntryRow
    expect(row.status).toBe('待确认')
    expect(row['采用长度']).toBeUndefined()
  })

  it('复测终点改为南台（站对不一致）时阻断', () => {
    mutateRow('gnss', 2, { 终点站名: '南台' })
    const v = reviewGnssEntry(1)
    expect(v.ok).toBe(false)
    expect(v.issues.some((i) => i.code === 'PAIR_MISMATCH' || i.code === 'RETEST_MISSING')).toBe(true)
    expect(issueGnssAdoption(1, 'initial').ok).toBe(false)
  })

  it('CAL-19B V1 待确认、同号备用 V2 已确认时仍阻断', () => {
    // id=2 是 CAL-19B V1（主用 GN-XT-02），id=3 是 CAL-19B V2（备用 GN-BK-02）
    mutateRow('calibration', 2, { status: '待确认', pending: true })
    const v = reviewGnssEntry(1)
    expect(v.ok).toBe(false)
    expect(v.retest?.calibration?.exact?.status).toBe('待确认')
    expect(v.issues.some((i) => i.code === 'CAL_NOT_CONFIRMED')).toBe(true)
    // 已确认的备用 V2 不能救场
    const v2 = listRows('calibration').find((r) => Number(r.id) === 3)
    expect(v2?.status).toBe('已确认')
    expect(String(v2?.['仪器角色'])).toBe('备用')
    expect(issueGnssAdoption(1, 'mean').ok).toBe(false)
  })

  it('若读数直接指向备用仪器的 CAL-19B V2，也判定用件不合格', () => {
    mutateRow('gnss', 2, { 校准版本: 'V2', 用件仪器编号: 'GN-BK-02' })
    const v = reviewGnssEntry(1)
    expect(v.ok).toBe(false)
    expect(v.issues.some((i) => i.code === 'CAL_BACKUP_INSTRUMENT')).toBe(true)
  })

  it('缺少复测记录时阻断', () => {
    saveRows('gnss', listRows('gnss').filter((r) => Number(r.id) !== 2))
    const v = reviewGnssEntry(1)
    expect(v.ok).toBe(false)
    expect(v.issues.some((i) => i.code === 'RETEST_MISSING')).toBe(true)
  })
})

describe('签发持久化与口径一致性', () => {
  beforeEach(resetAll)

  it('等权平均口径签发 632.004 m，原基线文本保留，依据一致', () => {
    const result = issueGnssAdoption(1, 'mean')
    expect(result.ok).toBe(true)
    const row = listRows('gnss').find((r) => Number(r.id) === 1) as EntryRow
    expect(row.status).toBe('已确认')
    expect(row.pending).toBe(false)
    expect(row['基线长度']).toBe('632.000 m') // 第一次录入的原始文本不动
    expect(row['采用长度']).toBe('632.004 m')
    expect(row['采用长度毫米']).toBe('632004')
    expect(row['采用口径键']).toBe('mean')
    expect(String(row['用件依据'])).toContain('CAL-19A V1')
    expect(String(row['用件依据'])).toContain('CAL-19B V1')
    expect(String(row['用件依据'])).toContain('632.004 m')
    // 重开原单可查到已签发快照
    const reopened = reviewGnssEntry(1)
    expect(reopened.issued?.length).toBe('632.004 m')
    expect(reopened.issued?.modeKey).toBe('mean')
  })

  it('初测口径签发 632.000 m，与原测桩成果对照一致', () => {
    const result = issueGnssAdoption(1, 'initial')
    expect(result.ok).toBe(true)
    const row = listRows('gnss').find((r) => Number(r.id) === 1) as EntryRow
    expect(row['采用长度']).toBe('632.000 m')
    expect(row['采用口径键']).toBe('initial')
    expect(String(row['用件依据'])).toContain('签发采用长度：632.000 m')
  })

  it('adjudicateGnss 是纯函数：不修改传入行', () => {
    const all = { gnss: listRows('gnss'), calibration: listRows('calibration') }
    const original = all.gnss.find((r) => Number(r.id) === 1)!
    const snapshot = JSON.stringify(original)
    adjudicateGnss(original, all)
    expect(JSON.stringify(original)).toBe(snapshot)
  })

  it('兼容极简历史台账：无显式校准参照时按 GN-R<n>↔CAL-<n>A/B 约定核对', () => {
    // 构造只有通用字段的原单与复测（沿用种子里的 CAL-19A/CAL-19B V1）
    const minimalOriginal: EntryRow = {
      id: 901, status: '待确认', pending: true, abnormal: false,
      起点站名: '西台', 终点站名: '北脊', 基线长度: '632.000 m',
      登记编号: 'GN-R19', 负责人: '历史员', 生效版本: 'V1', 附注: '旧文本',
    }
    const minimalRetest: EntryRow = {
      id: 902, status: '已确认', pending: false, abnormal: false,
      起点站名: '西台', 终点站名: '北脊', 基线长度: '632008 mm',
      登记编号: 'GN-R19-B', 负责人: '历史员', 生效版本: 'V1', 附注: '旧复测文本',
    }
    const all = { gnss: [minimalOriginal, minimalRetest], calibration: listRows('calibration') }
    const v = adjudicateGnss(minimalOriginal, all)
    expect(v.ok, v.blockerText).toBe(true)
    expect(v.initial.calibration?.sheetNo).toBe('CAL-19A')
    expect(v.retest?.calibration?.sheetNo).toBe('CAL-19B')
    expect(v.retest?.calibration?.version).toBe('V1')
    expect(v.conventions.find((c) => c.key === 'mean')?.adoptedText).toBe('632.004 m')
  })
})
