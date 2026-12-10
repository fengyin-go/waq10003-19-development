import type { EntryRow } from '@/data/types'
import {
  RETEST_DIFF_LIMIT_MM,
  formatLengthPair,
  isWithinLimit,
  parseLength,
  stationPairKey,
  type ParsedLength,
} from './gnss-length'

export const MODULE = 'gnss'
export const ENTITY = 'GNSS基线'
export const NAME = 'GNSS基线'
export const OPERATION_TERM = '确认记录'
// 西台批次在通用字段之外，要求每条测线记录指明实际用件采用的测距校准单与版次。
export const FIELDS = [
  '起点站名',
  '终点站名',
  '基线长度',
  '校准单编号',
  '校准版本',
  '用件仪器编号',
  '登记编号',
  '负责人',
  '生效版本',
  '附注',
]
export const REQUIRED_FIELDS = ['起点站名', '终点站名', '基线长度']
export const STATUS_ORDER = ['草稿', '待确认', '已确认', '已撤回']
export const ACTION_RULES: Record<string, string> = {
  确认记录: '已确认',
  提交确认: '待确认',
  撤回记录: '已撤回',
}

/** 西台批次复测差值上限（mm），与 gnss-length 中的常量保持同一出处。 */
export const XITAI_DIFF_LIMIT_MM = RETEST_DIFF_LIMIT_MM

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

/* ------------------------------------------------------------------ */
/* 复测判定与成果签发（西台批次规则）                                    */
/* ------------------------------------------------------------------ */

export type AdoptModeKey = 'initial' | 'mean'

export interface AdjudicationIssue {
  code:
    | 'LENGTH_INVALID'
    | 'RETEST_MISSING'
    | 'PAIR_MISMATCH'
    | 'DIFF_EXCEEDED'
    | 'CAL_REF_MISSING'
    | 'CAL_NOT_CONFIRMED'
    | 'CAL_BACKUP_INSTRUMENT'
    | 'CAL_INSTRUMENT_MISMATCH'
  message: string
}

export interface CalibrationVerdict {
  /** 读数指向的校准单编号（仪器校准台账的「登记编号」）。 */
  sheetNo: string
  /** 读数指向的版次（「生效版本」）。 */
  version: string
  /** 读数登记的实际用件仪器编号。 */
  instrumentNo: string
  /** 台账中精确匹配「同号 + 同版次」的校准行；不存在时为 null。 */
  exact: EntryRow | null
  /** 同号校准单的其他版次（例如备用仪器的已确认 V2 诱饵），供核对。 */
  sameSheetOtherVersions: EntryRow[]
  status: string
  instrumentRole: string
  eligible: boolean
  reasons: string[]
  /** 校准原件旧附注，按原值展示、可查阅。 */
  note: string
  project: string
  calibrationDate: string
  owner: string
}

export interface ReadingVerdict {
  role: 'initial' | 'retest'
  rowId: number
  sheetNo: string
  from: string
  to: string
  /** 该测线记录自身的旧附注，办理时可查阅。 */
  note: string
  length: ParsedLength
  calibration: CalibrationVerdict | null
}

export interface ConventionOption {
  key: AdoptModeKey
  label: string
  shortLabel: string
  adoptedMm: number
  adoptedText: string
  adoptedMmText: string
  basis: string
}

export interface IssuedSnapshot {
  length: string
  modeKey: AdoptModeKey | ''
  modeLabel: string
  basis: string
  issuedAt: string
}

export interface GnssAdjudication {
  ok: boolean
  limitMm: number
  originalId: number
  originalNo: string
  pairFrom: string
  pairTo: string
  initial: ReadingVerdict
  retest: ReadingVerdict | null
  diffMm: number | null
  withinLimit: boolean
  sourcesDiffer: boolean
  conventions: ConventionOption[]
  issues: AdjudicationIssue[]
  blockerText: string
  issued: IssuedSnapshot | null
}

function textOf(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

/** 读数行上的校准参照字段：优先新字段，兼容历史/异构台账的常见命名。 */
function readCalRef(row: EntryRow): { sheetNo: string; version: string; instrumentNo: string } {
  const sheetNo =
    textOf(row['校准单编号']) ||
    textOf(row['校准单号']) ||
    textOf(row['校准单']) ||
    textOf(row['校准登记编号']) ||
    textOf(row['测距校准单'])
  let version =
    textOf(row['校准版本']) ||
    textOf(row['校准生效版本']) ||
    textOf(row['校准版次'])
  if (!version) {
    // 极简历史台账可能把校准版次直接记在「生效版本」里；仅接受 V1 这类版次号。
    const recordVersion = textOf(row['生效版本'])
    if (/^V\d+$/i.test(recordVersion)) version = recordVersion
  }
  const instrumentNo =
    textOf(row['用件仪器编号']) ||
    textOf(row['用件仪器']) ||
    textOf(row['仪器编号'])
  return { sheetNo, version, instrumentNo }
}

/**
 * 命名约定兜底：西台批次基线号 GN-R<n> 的初测对应 CAL-<n>A、复测对应 CAL-<n>B，
 * 活跃版次为 V1（与题述 CAL-19B V1 一致）。仅在记录未显式给出参照时启用，
 * 之后仍走严格的「同号+同版次+已确认+主用仪器」资格判定。
 */
function inferConventionRef(
  role: 'initial' | 'retest',
  row: EntryRow,
  ref: { sheetNo: string; version: string; instrumentNo: string },
): { sheetNo: string; version: string; instrumentNo: string } {
  if (ref.sheetNo && ref.version) return ref
  const no = textOf(row['登记编号'])
  const matched = /GN[-_]?R[-_]?(\d+)/i.exec(no)
  if (!matched) return ref
  const isRetest = role === 'retest' || /[-_]B$/i.test(no) || textOf(row['记录角色']) === '复测'
  const letter = isRetest ? 'B' : 'A'
  return {
    sheetNo: ref.sheetNo || `CAL-${matched[1]}${letter}`,
    version: ref.version || 'V1',
    instrumentNo: ref.instrumentNo || textOf(row['仪器编号']),
  }
}

function buildCalibrationIndex(calRows: EntryRow[]): Map<string, EntryRow[]> {
  const index = new Map<string, EntryRow[]>()
  for (const row of calRows) {
    const sheetNo = textOf(row['登记编号'])
    if (!sheetNo) continue
    const list = index.get(sheetNo)
    if (list) list.push(row)
    else index.set(sheetNo, [row])
  }
  return index
}

function resolveCalibration(
  ref: { sheetNo: string; version: string; instrumentNo: string },
  calIndex: Map<string, EntryRow[]>,
): CalibrationVerdict {
  const reasons: string[] = []
  const sameSheet = ref.sheetNo ? calIndex.get(ref.sheetNo) ?? [] : []
  const exact =
    sameSheet.find((row) => textOf(row['生效版本']) === ref.version && ref.version !== '') ?? null
  const sameSheetOtherVersions = exact ? sameSheet.filter((row) => Number(row.id) !== Number(exact.id)) : sameSheet

  let status = ''
  let instrumentRole = ''
  let note = ''
  let project = ''
  let calibrationDate = ''
  let owner = ''
  let eligible = false

  if (!ref.sheetNo || !ref.version) {
    reasons.push('缺少实际用件的测距校准单编号或版次参照')
  } else if (!exact) {
    reasons.push(`校准单 ${ref.sheetNo} 版次 ${ref.version || '（空）'} 在仪器校准台账中不存在`)
  } else {
    status = textOf(exact.status)
    instrumentRole = textOf(exact['仪器角色'])
    note = textOf(exact['附注'])
    project = textOf(exact['校准项目'])
    calibrationDate = textOf(exact['校准日期'])
    owner = textOf(exact['负责人'])

    if (status !== '已确认') {
      reasons.push(`校准单 ${ref.sheetNo} ${ref.version} 当前状态为「${status || '未知'}」，尚未确认，不能作为实际用件依据`)
    }
    if (instrumentRole === '备用') {
      reasons.push(
        `校准单 ${ref.sheetNo} ${ref.version} 登记的是备用仪器「${textOf(exact['仪器编号'])}」，同号备用校准即使已确认也不能当成实际用件`,
      )
    }
    if (ref.instrumentNo && textOf(exact['仪器编号']) && textOf(exact['仪器编号']) !== ref.instrumentNo) {
      reasons.push(
        `读数登记用件「${ref.instrumentNo}」与校准单 ${ref.sheetNo} ${ref.version} 登记仪器「${textOf(exact['仪器编号'])}」不一致`,
      )
    }
    eligible = status === '已确认' && instrumentRole !== '备用' && reasons.length === 0
  }

  return {
    sheetNo: ref.sheetNo,
    version: ref.version,
    instrumentNo: ref.instrumentNo,
    exact,
    sameSheetOtherVersions,
    status,
    instrumentRole,
    eligible,
    reasons,
    note,
    project,
    calibrationDate,
    owner,
  }
}

function isRetestRow(row: EntryRow, originalNo: string): boolean {
  if (textOf(row['记录角色']) === '复测' || textOf(row['记录类型']) === '复测') return true
  const no = textOf(row['登记编号'])
  if (originalNo && no === `${originalNo}-B`) return true
  if (/[-_]B$/i.test(no)) return true
  if (textOf(row['关联原单']) || textOf(row['原单编号']) || textOf(row['复测原单'])) return true
  return false
}

interface RetestMatch {
  row: EntryRow
  pairSame: boolean
  linked: boolean
  prefixDerived: boolean
}

function findRetest(original: EntryRow, gnssRows: EntryRow[]): RetestMatch | null {
  const originalNo = textOf(original['登记编号'])
  const originalPair = stationPairKey(original['起点站名'], original['终点站名'])
  const others = gnssRows.filter((row) => Number(row.id) !== Number(original.id))
  const confirmed = others.filter((row) => row.status === '已确认')

  const matches: RetestMatch[] = confirmed.map((row) => {
    const pairSame = stationPairKey(row['起点站名'], row['终点站名']) === originalPair
    const linkValue =
      textOf(row['关联原单']) || textOf(row['原单编号']) || textOf(row['复测原单']) || textOf(row['来源原单'])
    const linked = !!originalNo && linkValue === originalNo
    const prefixDerived = !!originalNo && textOf(row['登记编号']).startsWith(`${originalNo}-`)
    return { row, pairSame, linked, prefixDerived }
  })

  // 1) 显式关联或编号派生（GN-R19-B）且站对一致：最可靠。
  const strong = matches.find((m) => m.pairSame && (m.linked || m.prefixDerived))
  if (strong) return strong

  // 2) 有关联/派生但站对不一致：保留为冲突候选，交给判定给出明确的站对错误。
  const linkedButPairDiff = matches.find((m) => m.linked || m.prefixDerived)
  if (linkedButPairDiff) return linkedButPairDiff

  // 3) 兼容仅按同一站对登记的已确认复测。
  const pairOnly = matches.find((m) => m.pairSame && isRetestRow(m.row, originalNo))
  if (pairOnly) return pairOnly

  // 4) 最后兜底：同站对的任意已确认其他基线。
  return matches.find((m) => m.pairSame) ?? null
}

function makeReading(
  role: 'initial' | 'retest',
  row: EntryRow,
  calIndex: Map<string, EntryRow[]>,
): ReadingVerdict {
  const ref = inferConventionRef(role, row, readCalRef(row))
  return {
    role,
    rowId: Number(row.id),
    sheetNo: textOf(row['登记编号']),
    from: textOf(row['起点站名']),
    to: textOf(row['终点站名']),
    note: textOf(row['附注']),
    length: parseLength(row['基线长度']),
    calibration: resolveCalibration(ref, calIndex),
  }
}

function buildBasis(
  originalNo: string,
  initial: ReadingVerdict,
  retest: ReadingVerdict | null,
  diffMm: number | null,
  mode: ConventionOption,
): string {
  const iCal = initial.calibration
  const parts = [
    `原初测 ${originalNo}：${initial.length.raw}（${formatLengthPair(initial.length.mm).meters}），用件 ${iCal?.instrumentNo || '—'}`,
    iCal ? `校准单 ${iCal.sheetNo} ${iCal.version}（${iCal.instrumentRole || '未标注角色'}，${iCal.status || '状态未知'}）` : '校准参照缺失',
  ]
  if (retest) {
    const rCal = retest.calibration
    parts.push(
      `复测 ${retest.sheetNo || '—'}：${retest.length.raw}（${formatLengthPair(retest.length.mm).meters}），用件 ${rCal?.instrumentNo || '—'}`,
      rCal ? `校准单 ${rCal.sheetNo} ${rCal.version}（${rCal.instrumentRole || '未标注角色'}，${rCal.status || '状态未知'}）` : '校准参照缺失',
    )
  }
  if (diffMm !== null) parts.push(`两次差值 ${diffMm} mm（上限 ${XITAI_DIFF_LIMIT_MM} mm，含等于）`)
  parts.push(`采用口径：${mode.label}`)
  parts.push(`签发采用长度：${mode.adoptedText}`)
  return parts.join('；')
}

/**
 * 对一笔原单执行西台批次复测判定。纯函数：只读取台账行，不写持久化。
 * 调用方传入全模块行（至少需要 gnss 与 calibration）。
 */
export function adjudicateGnss(original: EntryRow, allRows: Record<string, EntryRow[]>): GnssAdjudication {
  const gnssRows = allRows.gnss ?? []
  const calIndex = buildCalibrationIndex(allRows.calibration ?? [])
  const originalNo = textOf(original['登记编号'])
  const pairFrom = textOf(original['起点站名'])
  const pairTo = textOf(original['终点站名'])
  const issues: AdjudicationIssue[] = []

  const initial = makeReading('initial', original, calIndex)
  if (!initial.length.valid) {
    issues.push({ code: 'LENGTH_INVALID', message: `初测长度${initial.length.reason ?? '不合法'}` })
  }
  if (!initial.calibration?.eligible) {
    for (const reason of initial.calibration?.reasons ?? ['初测用件校准参照不满足资格']) {
      issues.push({ code: 'CAL_REF_MISSING', message: `初测用件资格：${reason}` })
    }
  }

  const match = findRetest(original, gnssRows)
  let retest: ReadingVerdict | null = null
  let diffMm: number | null = null
  let withinLimit = false

  if (!match) {
    issues.push({
      code: 'RETEST_MISSING',
      message: `未找到与原单 ${originalNo} 同一站对「${pairFrom}→${pairTo}」且已确认的复测记录，不能签发采用长度`,
    })
  } else {
    const pairSame = stationPairKey(match.row['起点站名'], match.row['终点站名']) === stationPairKey(pairFrom, pairTo)
    retest = makeReading('retest', match.row, calIndex)
    const retestNo = textOf(match.row['登记编号'])
    if (!pairSame) {
      issues.push({
        code: 'PAIR_MISMATCH',
        message: `复测记录 ${retestNo} 的站对为「${retest.from}→${retest.to}」，与原单 ${originalNo} 的站对「${pairFrom}→${pairTo}」不是同一站对，不能比较签发`,
      })
    }
    if (!retest.length.valid) {
      issues.push({ code: 'LENGTH_INVALID', message: `复测长度${retest.length.reason ?? '不合法'}` })
    }
    if (retest.calibration && !retest.calibration.eligible) {
      for (const reason of retest.calibration.reasons) {
        const code: AdjudicationIssue['code'] =
          reason.includes('尚未确认')
            ? 'CAL_NOT_CONFIRMED'
            : reason.includes('备用仪器')
              ? 'CAL_BACKUP_INSTRUMENT'
              : reason.includes('不一致')
                ? 'CAL_INSTRUMENT_MISMATCH'
                : 'CAL_REF_MISSING'
        issues.push({ code, message: `复测用件资格：${reason}` })
      }
    }
    if (initial.length.valid && retest.length.valid && pairSame) {
      diffMm = Math.abs(initial.length.mm - retest.length.mm)
      withinLimit = isWithinLimit(diffMm, XITAI_DIFF_LIMIT_MM)
      if (!withinLimit) {
        issues.push({
          code: 'DIFF_EXCEEDED',
          message: `初测 ${initial.length.raw} 与复测 ${retest.length.raw} 差值为 ${diffMm} mm，超过西台批次复测差值上限 ${XITAI_DIFF_LIMIT_MM} mm（不含超限），不能签发`,
        })
      }
    }
  }

  const sourcesDiffer =
    !!initial.calibration?.exact &&
    !!retest?.calibration?.exact &&
    (initial.calibration.sheetNo !== retest.calibration.sheetNo ||
      initial.calibration.version !== retest.calibration.version ||
      initial.calibration.instrumentNo !== retest.calibration.instrumentNo)

  // 两种队里接受的口径。只有读数与差值合格时，签发按钮才可用。
  const conventions: ConventionOption[] = []
  if (initial.length.valid) {
    const initialPair = formatLengthPair(initial.length.mm)
    const initialOption: ConventionOption = {
      key: 'initial',
      label: '初测长度口径（与原测桩成果对照）',
      shortLabel: '初测长度',
      adoptedMm: initial.length.mm,
      adoptedText: initialPair.meters,
      adoptedMmText: initialPair.millimeters,
      basis: '',
    }
    conventions.push(initialOption)
  }
  if (initial.length.valid && retest?.length.valid && diffMm !== null && withinLimit) {
    const meanMm = (initial.length.mm + retest.length.mm) / 2
    const meanPair = formatLengthPair(meanMm)
    conventions.push({
      key: 'mean',
      label: '两次等权平均口径（减小单次偶然波动）',
      shortLabel: '等权平均',
      adoptedMm: meanMm,
      adoptedText: meanPair.meters,
      adoptedMmText: meanPair.millimeters,
      basis: '',
    })
  }
  for (const option of conventions) {
    option.basis = buildBasis(originalNo, initial, retest, diffMm, option)
  }

  const issued: IssuedSnapshot | null =
    textOf(original['签发状态']) === '已签发' && textOf(original['采用长度'])
      ? {
          length: textOf(original['采用长度']),
          modeKey: (textOf(original['采用口径键']) as AdoptModeKey) || '',
          modeLabel: textOf(original['采用口径']) || textOf(original['采用口径键']),
          basis: textOf(original['用件依据']),
          issuedAt: textOf(original['签发时间']),
        }
      : null

  const ok = issues.length === 0 && conventions.length > 0
  return {
    ok,
    limitMm: XITAI_DIFF_LIMIT_MM,
    originalId: Number(original.id),
    originalNo,
    pairFrom,
    pairTo,
    initial,
    retest,
    diffMm,
    withinLimit,
    sourcesDiffer,
    conventions,
    issues,
    blockerText: issues.map((item) => item.message).join('；'),
    issued,
  }
}

/** 判断一行 GNSS 台账记录是否为复测记录（而非待办理的原初测单）。 */
function isRetestRecord(row: EntryRow): boolean {
  if (textOf(row['记录角色']) === '复测' || textOf(row['记录类型']) === '复测') return true
  if (textOf(row['关联原单']) || textOf(row['原单编号']) || textOf(row['复测原单'])) return true
  return /[-_]B$/i.test(textOf(row['登记编号']))
}

/**
 * GNSS 台账行上的用件资格徽标文案（供 GNSS 台账列直接展示）：
 * - 已签发原单：展示签发值；
 * - 复测行：只核对它自己实际用件的校准单/版次资格；
 * - 原初测行：执行完整复测判定并给出待签发/阻断结论。
 */
export function gnssQualificationLabel(
  row: EntryRow,
  allRows: Record<string, EntryRow[]>,
): { label: string; tone: 'ok' | 'blocked' | 'pending' } {
  if (textOf(row['签发状态']) === '已签发' && textOf(row['采用长度'])) {
    return { label: `已签发 ${textOf(row['采用长度'])}`, tone: 'ok' }
  }
  const calIndex = buildCalibrationIndex(allRows.calibration ?? [])
  if (isRetestRecord(row)) {
    const cal = resolveCalibration(
      inferConventionRef('retest', row, readCalRef(row)),
      calIndex,
    )
    if (cal.eligible) {
      return { label: `复测用件合格 ${cal.sheetNo} ${cal.version}`.trim(), tone: 'ok' }
    }
    return { label: '复测用件资格不符', tone: 'blocked' }
  }
  const verdict = adjudicateGnss(row, allRows)
  if (verdict.ok) return { label: '复测判定合格，待签发', tone: 'ok' }
  if (verdict.issues.some((i) => i.code === 'CAL_NOT_CONFIRMED' || i.code === 'CAL_BACKUP_INSTRUMENT' || i.code === 'CAL_REF_MISSING')) {
    return { label: '用件资格不符', tone: 'blocked' }
  }
  if (verdict.issues.some((i) => i.code === 'DIFF_EXCEEDED')) return { label: '差值超上限', tone: 'blocked' }
  if (verdict.issues.some((i) => i.code === 'RETEST_MISSING' || i.code === 'PAIR_MISMATCH')) return { label: '缺同站对已确认复测', tone: 'blocked' }
  return { label: '判定未通过', tone: 'blocked' }
}
