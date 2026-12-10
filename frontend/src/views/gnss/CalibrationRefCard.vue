<template>
  <article class="cal-card" :data-testid="testid" :data-eligible="String(cal?.eligible ?? false)">
    <h5>{{ roleLabel }}</h5>
    <template v-if="cal">
      <dl class="cal-dl">
        <dt>校准单 / 版次</dt>
        <dd>
          <span class="cal-sheet" :data-testid="`${testid}-sheet`">{{ cal.sheetNo || '—' }}</span>
          <span class="cal-version" :data-testid="`${testid}-version`">{{ cal.version || '—' }}</span>
        </dd>
        <dt>台账状态</dt>
        <dd>
          <span
            class="status-pill"
            :class="cal.status === '已确认' ? 'is-confirmed' : 'is-pending'"
            :data-testid="`${testid}-status`"
          >{{ cal.status || '—' }}</span>
        </dd>
        <dt>实际用件仪器</dt>
        <dd>
          <span :data-testid="`${testid}-instrument`">{{ cal.instrumentNo || '—' }}</span>
          <span class="role-pill" :class="cal.instrumentRole === '备用' ? 'is-backup' : 'is-primary'" :data-testid="`${testid}-role`">
            {{ cal.instrumentRole || '角色未标注' }}
          </span>
        </dd>
        <dt>校准项目 / 日期</dt>
        <dd>{{ cal.project || '—' }} ｜ {{ cal.calibrationDate || '—' }}</dd>
        <dt>负责人</dt>
        <dd>{{ cal.owner || '—' }}</dd>
      </dl>

      <p v-if="cal.reasons.length" class="cal-reasons" :data-testid="`${testid}-reasons`">
        <span v-for="(reason, index) in cal.reasons" :key="index" class="cal-reason">⚠ {{ reason }}</span>
      </p>
      <p v-else class="cal-ok-line" :data-testid="`${testid}-eligible`">✓ 用件资格合格：同号同版校准单已确认，且为该读数实际使用的主用仪器。</p>

      <details class="cal-note" :data-testid="`${testid}-note-detail`">
        <summary>查阅旧校准附注（按原值核对）</summary>
        <p :data-testid="`${testid}-note`">{{ cal.note || '（该校准单无附注）' }}</p>
      </details>

      <div v-if="cal.sameSheetOtherVersions.length" class="cal-others" :data-testid="`${testid}-other-versions`">
        <p class="cal-others-title">同号校准单的其他版次（不能替代所指版次）：</p>
        <ul>
          <li v-for="other in cal.sameSheetOtherVersions" :key="String(other.id)">
            <span class="cal-sheet">{{ String(other['登记编号'] ?? '') }}</span>
            <span class="cal-version">{{ String(other['生效版本'] ?? '') }}</span>
            <span class="status-pill" :class="other.status === '已确认' ? 'is-confirmed' : 'is-pending'">{{ String(other.status) }}</span>
            <span class="role-pill" :class="String(other['仪器角色']) === '备用' ? 'is-backup' : 'is-primary'">
              {{ String(other['仪器角色'] ?? '角色未标注') }} · {{ String(other['仪器编号'] ?? '') }}
            </span>
          </li>
        </ul>
      </div>
    </template>
    <p v-else class="cal-missing" :data-testid="`${testid}-missing`">该次读数缺少校准单与版次参照，无法核对用件资格。</p>
  </article>
</template>

<script setup lang="ts">
import type { CalibrationVerdict } from '@/domain/gnss'

defineProps<{
  cal: CalibrationVerdict | null
  roleLabel: string
  testid: string
}>()
</script>
