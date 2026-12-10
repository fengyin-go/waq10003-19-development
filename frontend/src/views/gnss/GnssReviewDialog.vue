<template>
  <div class="modal-backdrop gnss-review-backdrop" data-testid="gnss-review-dialog" @click.self="emit('close')">
    <div class="modal gnss-review-modal" role="dialog" aria-modal="true" aria-label="GNSS基线复测判定与成果签发">
      <header class="review-head">
        <div>
          <h3>GNSS基线复测判定与成果签发</h3>
          <p class="review-sub">
            原单 <strong data-testid="review-original-no">{{ verdict.originalNo }}</strong>
            ｜ 站对 {{ verdict.pairFrom }} → {{ verdict.pairTo }}
            ｜ 西台批次复测差值上限 {{ verdict.limitMm }} mm（刚好等于仍合格）
          </p>
        </div>
        <button class="btn ghost" type="button" data-testid="close-gnss-review" @click="emit('close')">关闭</button>
      </header>

      <!-- 一、两次原始读数与差值 -->
      <section class="review-section" data-testid="gnss-readings">
        <h4>一、初测 / 复测原始读数与差值</h4>
        <div class="reading-grid">
          <article class="reading-card" data-testid="reading-initial">
            <h5>原初测 · 原单第一次录入</h5>
            <dl class="reading-dl">
              <dt>记录编号</dt>
              <dd data-testid="initial-record-no">{{ verdict.initial.sheetNo }}</dd>
              <dt>站名</dt>
              <dd>{{ verdict.initial.from }} → {{ verdict.initial.to }}</dd>
              <dt>原始长度文本（保留）</dt>
              <dd class="raw-length" data-testid="initial-raw-length">{{ verdict.initial.length.raw }}</dd>
              <dt>同一单位换算</dt>
              <dd data-testid="initial-mm">{{ verdict.initial.length.valid ? `${verdict.initial.length.mm} mm` : '无法解析' }}</dd>
              <dt>原单旧附注</dt>
              <dd class="record-note" data-testid="initial-record-note">{{ verdict.initial.note || '—' }}</dd>
            </dl>
          </article>

          <article class="reading-card" data-testid="reading-retest">
            <template v-if="verdict.retest">
              <h5>已确认复测 · {{ verdict.retest.sheetNo }}</h5>
              <dl class="reading-dl">
                <dt>记录编号 / 状态</dt>
                <dd>
                  <span data-testid="retest-record-no">{{ verdict.retest.sheetNo }}</span>
                  <span class="status-pill is-confirmed">已确认</span>
                </dd>
                <dt>站名</dt>
                <dd>{{ verdict.retest.from }} → {{ verdict.retest.to }}</dd>
                <dt>原始长度文本（保留）</dt>
                <dd class="raw-length" data-testid="retest-raw-length">{{ verdict.retest.length.raw }}</dd>
                <dt>同一单位换算</dt>
                <dd data-testid="retest-mm">{{ verdict.retest.length.valid ? `${verdict.retest.length.mm} mm` : '无法解析' }}</dd>
                <dt>复测记录附注</dt>
                <dd class="record-note" data-testid="retest-record-note">{{ verdict.retest.note || '—' }}</dd>
              </dl>
            </template>
            <p v-else class="cal-missing" data-testid="retest-missing">未找到同一站对的已确认复测记录。</p>
          </article>
        </div>

        <div class="diff-bar" :data-ok="String(verdict.withinLimit)" data-testid="diff-bar">
          <span class="diff-label">复测差值</span>
          <strong class="diff-value" data-testid="diff-mm">{{ verdict.diffMm === null ? '无法计算' : `${verdict.diffMm} mm` }}</strong>
          <span class="diff-limit">上限 {{ verdict.limitMm }} mm</span>
          <span
            class="verdict-badge"
            :class="verdict.withinLimit ? 'is-pass' : 'is-fail'"
            data-testid="diff-verdict"
          >{{ verdict.withinLimit ? '合格（含等于上限）' : '超出上限或无法判定' }}</span>
        </div>
      </section>

      <!-- 二、用件与校准记录 -->
      <section class="review-section">
        <h4>二、各自实际用件与仪器校准记录核对</h4>
        <div class="cal-grid">
          <CalibrationRefCard :cal="verdict.initial.calibration" role-label="初测实际用件" testid="cal-initial" />
          <CalibrationRefCard :cal="verdict.retest?.calibration ?? null" role-label="复测实际用件" testid="cal-retest" />
        </div>
        <p class="review-hint">
          判定实时读取仪器校准台账：初测、复测必须分别指向各自用件实际采用且「已确认」的测距校准单及版次；
          同号校准单若属于备用仪器，即使已确认也不能当成实际用件。旧附注保留原值可供查阅。
        </p>
      </section>

      <!-- 三、判定结论 -->
      <section class="review-section" data-testid="adjudication-verdict" :data-ok="String(verdict.ok)">
        <h4>三、复测判定结论</h4>
        <div v-if="verdict.ok" class="verdict-ok" data-testid="adjudication-pass">
          <p>
            ✓ 同一站对的初测与已确认复测差值为 <strong>{{ verdict.diffMm }} mm</strong>，
            不超过上限 {{ verdict.limitMm }} mm；两份用件的校准单与版次均已确认、仪器一致且为主用件。
          </p>
          <p v-if="verdict.sourcesDiffer" class="tag-line">
            <span class="tag" data-testid="sources-differ">两次读数来源不同（仪器/校准单不同）</span>
            队里接受「初测长度」与「两次等权平均」两种口径，签发值须与所选口径一致。
          </p>
        </div>
        <ul v-else class="blocker-list" data-testid="adjudication-blockers">
          <li v-for="(issue, index) in verdict.issues" :key="`${issue.code}-${index}`" class="blocker-item" data-testid="blocker-item">
            {{ issue.message }}
          </li>
        </ul>
      </section>

      <!-- 四、口径选择与签发 -->
      <section v-if="verdict.ok" class="review-section issue-section">
        <h4>四、选择采用口径并签发本次采用长度</h4>
        <div class="mode-list">
          <label
            v-for="option in verdict.conventions"
            :key="option.key"
            class="mode-card"
            :class="{ selected: mode === option.key }"
            :data-testid="`mode-card-${option.key}`"
          >
            <input
              v-model="mode"
              type="radio"
              name="adopt-mode"
              :value="option.key"
              :data-testid="`adopt-mode-${option.key}`"
            />
            <span class="mode-text">
              <strong>{{ option.label }}</strong>
              <span class="mode-value" :data-testid="`adopted-preview-${option.key}`">
                采用长度 {{ option.adoptedText }}（{{ option.adoptedMmText }}）
              </span>
            </span>
          </label>
        </div>
        <p v-if="issueError" class="error-text issue-error" data-testid="issue-error">{{ issueError }}</p>
        <div class="issue-actions">
          <button
            class="btn primary issue-btn"
            type="button"
            data-testid="issue-adopted-length"
            :disabled="issuing"
            @click="doIssue"
          >
            {{ issuing ? '签发中…' : '签发采用长度' }}
          </button>
        </div>
      </section>

      <!-- 签发结果（含重开已签发原单） -->
      <section v-if="issued" class="review-section issued-panel" data-testid="issued-panel">
        <h4>签发成果</h4>
        <p class="issued-line">
          实际签发给计算人员的采用长度：
          <strong class="issued-length" data-testid="issued-adopted-length">{{ issued.length }}</strong>
          <span class="issued-mm" data-testid="issued-adopted-mm">{{ issuedMmText }}</span>
        </p>
        <p>采用口径：<span data-testid="issued-mode">{{ issued.modeLabel }}</span></p>
        <p class="basis-text" data-testid="issued-basis">{{ issued.basis }}</p>
        <p v-if="issued.issuedAt" class="review-hint">签发时间：{{ issued.issuedAt }}</p>
        <p class="review-hint">
          原单「基线长度」仍保留第一次录入的原始文本；重开本原单可核对参与判定的原测记录与校准单，计算人员直接采用上述签发值。
        </p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { issueGnssAdoption, reviewGnssEntry } from '@/api/local-service'
import type { AdoptModeKey, GnssAdjudication, IssuedSnapshot } from '@/domain/gnss'
import { parseLength } from '@/domain/gnss-length'
import CalibrationRefCard from './CalibrationRefCard.vue'

const props = defineProps<{ rowId: number }>()
const emit = defineEmits<{
  (event: 'close'): void
  (event: 'issued', rowId: number): void
}>()

// 组件挂载即同步完成判定：判定为纯函数计算，对话框内不使用任何定时器或异步等待。
const verdict = ref<GnssAdjudication>(reviewGnssEntry(props.rowId))
const mode = ref<AdoptModeKey>(verdict.value.issued?.modeKey || 'mean')
const issuing = ref(false)
const issueError = ref('')
const issued = ref<IssuedSnapshot | null>(verdict.value.issued)

const issuedMmText = computed(() => {
  if (!issued.value) return ''
  const parsed = parseLength(issued.value.length)
  return parsed.valid ? `（${parsed.mm} mm）` : ''
})

async function doIssue(): Promise<void> {
  issuing.value = true
  issueError.value = ''
  try {
    const result = issueGnssAdoption(props.rowId, mode.value)
    if (!result.ok) {
      issueError.value = result.message
      // 数据可能已被外部改动：重新读取判定，展示最新阻断原因。
      verdict.value = reviewGnssEntry(props.rowId)
      return
    }
    // 重新读取，确认持久化的采用长度与用件依据和本次签发完全一致。
    const fresh = reviewGnssEntry(props.rowId)
    verdict.value = fresh
    issued.value = fresh.issued
    emit('issued', props.rowId)
  } catch (error) {
    issueError.value = error instanceof Error ? error.message : '签发失败'
  } finally {
    issuing.value = false
  }
}
</script>
