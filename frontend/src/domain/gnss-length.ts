/**
 * GNSS 基线长度的单位判定与精确换算。
 *
 * 西台批次约定：米（m / 米）与毫米（mm / 毫米）输入按同一单位判定，
 * 长度必须是「带单位的正数」。所有差值比较统一换算到毫米，
 * 避免 632.000 m 与 632008 mm 这类跨单位文本被当成不同量级。
 */

/** 西台这批基线的复测差值上限（毫米），刚好等于上限仍判合格（含等于）。 */
export const RETEST_DIFF_LIMIT_MM = 8

export type LengthUnit = 'm' | 'mm'

export interface ParsedLength {
  /** 台账里的原始长度文本，判定与展示都保留原值。 */
  raw: string
  /** 解析出的数值（保留输入自身精度）。 */
  value: number
  unit: LengthUnit
  /** 统一换算后的毫米数（米输入按 1 m = 1000 mm 精确折算）。 */
  mm: number
  /** 是否为带单位的正数。 */
  valid: boolean
  /** 无效时的原因，用于办理界面明确提示。 */
  reason?: string
}

const LENGTH_PATTERN = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(mm|m|毫米|米)\s*$/i

function decimalToMm(numText: string, unit: LengthUnit): number {
  if (unit === 'mm') {
    // 毫米输入通常为整数；带小数时保留原始精度参与比较。
    return Number(numText)
  }
  // 米 -> 毫米：用字符串整数化，避免 0.1+0.2 一类浮点误差。
  const dot = numText.indexOf('.')
  const whole = dot === -1 ? numText : numText.slice(0, dot)
  const frac = dot === -1 ? '' : numText.slice(dot + 1)
  const fracPadded = (frac + '000').slice(0, 3)
  const extra = frac.length > 3 ? Number(`0.${frac.slice(3)}`) : 0
  const mmInt = Number(whole || '0') * 1000 + Number(fracPadded || '0')
  return extra > 0 ? mmInt + Math.round(extra) : mmInt
}

/** 解析一条长度文本；不合法时返回 valid=false 与原因，而不是抛异常。 */
export function parseLength(raw: unknown): ParsedLength {
  const text = raw === null || raw === undefined ? '' : String(raw).trim()
  if (!text) {
    return { raw: String(raw ?? ''), value: Number.NaN, unit: 'm', mm: Number.NaN, valid: false, reason: '长度为空' }
  }
  const match = LENGTH_PATTERN.exec(text)
  if (!match) {
    return {
      raw: text,
      value: Number.NaN,
      unit: 'm',
      mm: Number.NaN,
      valid: false,
      reason: `长度「${text}」缺少米(m/米)或毫米(mm/毫米)单位，或不是正数`,
    }
  }
  const numText = match[1]
  const unitToken = match[2].toLowerCase()
  // m / 米 -> 米；mm / 毫米 -> 毫米。正则已把 mm 放在 m 之前，不会把 mm 截成 m。
  const unit: LengthUnit = unitToken === 'm' || unitToken === '米' ? 'm' : 'mm'
  const value = Number(numText)
  if (!Number.isFinite(value) || value <= 0) {
    return { raw: text, value, unit, mm: Number.NaN, valid: false, reason: `长度「${text}」必须是大于 0 的正数` }
  }
  const mm = decimalToMm(numText, unit)
  if (!Number.isFinite(mm) || mm <= 0) {
    return { raw: text, value, unit, mm: Number.NaN, valid: false, reason: `长度「${text}」换算毫米失败` }
  }
  return { raw: text, value, unit, mm, valid: true }
}

/** 把毫米值格式化为带单位的签发文本：整数毫米 -> 三位小数米（测绘 mm 精度）。 */
export function formatMeters(mm: number): string {
  if (Number.isInteger(mm)) {
    return `${(mm / 1000).toFixed(3)} m`
  }
  return `${(mm / 1000).toFixed(4)} m`
}

/** 同时给出米口径文本与毫米文本，便于成果区分。 */
export function formatLengthPair(mm: number): { meters: string; millimeters: string } {
  return { meters: formatMeters(mm), millimeters: `${Number.isInteger(mm) ? mm : mm.toFixed(1)} mm` }
}

/** 同一站对的归一化键：忽略录入方向与首尾空白。 */
export function stationPairKey(from: unknown, to: unknown): string {
  const a = String(from ?? '').trim()
  const b = String(to ?? '').trim()
  return [a, b].sort().join('~')
}

/** 差值是否在限差内（含刚好等于上限）。 */
export function isWithinLimit(diffMm: number, limitMm: number = RETEST_DIFF_LIMIT_MM): boolean {
  return Number.isFinite(diffMm) && Math.abs(diffMm) <= limitMm + 1e-9
}
