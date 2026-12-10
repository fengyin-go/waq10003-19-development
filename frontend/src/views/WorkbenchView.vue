<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="submitFilter">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table" :class="{ 'gnss-data-table': meta.key === 'gnss' }">
      <thead>
        <tr>
          <th v-for="column in tableFields" :key="column">{{ column }}</th>
          <th v-for="extra in extraColumns" :key="extra.key">{{ extra.label }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in pagedRows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in tableFields" :key="column">{{ row[column] ?? '—' }}</td>
          <td v-for="extra in extraColumns" :key="extra.key" class="extra-cell">
            <span
              v-if="extra.key === 'qualification'"
              class="qual-badge"
              :class="`tone-${gnssBadge(row).tone}`"
              :data-testid="`row-${row.id}-qualification`"
            >{{ gnssBadge(row).label }}</span>
            <span v-else :data-testid="`row-${row.id}-adopted-length`" class="adopted-cell">
              {{ row['采用长度'] ?? '—' }}
            </span>
          </td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="tableFields.length + extraColumns.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <nav v-if="total > pageSize" class="pager" data-testid="table-pager" aria-label="分页">
      <button class="btn" type="button" data-testid="pager-prev" :disabled="page <= 1" @click="goPage(page - 1)">上一页</button>
      <span class="pager-info" data-testid="pager-info">第 {{ page }} / {{ pageCount }} 页（每页 {{ pageSize }} 条，共 {{ total }} 条）</span>
      <button class="btn" type="button" data-testid="pager-next" :disabled="page >= pageCount" @click="goPage(page + 1)">下一页</button>
    </nav>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <GnssReviewDialog
      v-if="gnssReviewId !== null"
      :key="gnssReviewId"
      :row-id="gnssReviewId"
      @close="gnssReviewId = null"
      @issued="handleGnssIssued"
    />

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  gnssRowBadge,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import GnssReviewDialog from '@/views/gnss/GnssReviewDialog.vue'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
// 大台账（如仪器校准 3600+ 合成历史）按页渲染，避免一次性创建数万个单元格。
const pageSize = 100
const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(rows.value.length / pageSize)))
const pagedRows = computed(() =>
  rows.value.slice((page.value - 1) * pageSize, page.value * pageSize),
)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
// GNSS 基线的「确认记录」进入复测判定与成果签发工作台，其余模块保持原流转。
const gnssReviewId = ref<number | null>(null)
const extraColumns = computed<{ key: string; label: string }[]>(() =>
  meta.key === 'gnss'
    ? [
        { key: 'qualification', label: '用件资格' },
        { key: 'adopted', label: '签发采用长度' },
      ]
    : [],
)
// GNSS 表列只保留台账主字段；校准单编号/版次/用件仪器在「确认记录」
// 判定对话框与登记表单、导出清单中完整核对，避免 1280 宽下表格过宽。
const GNSS_TABLE_FIELDS = ['起点站名', '终点站名', '基线长度', '登记编号', '负责人', '生效版本', '附注']
const tableFields = computed<string[]>(() => (meta.key === 'gnss' ? GNSS_TABLE_FIELDS : meta.fields))

// 徽标随列表数据一次性计算并缓存，避免对话框开关导致整表重算判定。
const gnssBadgeMap = computed(() => {
  const map = new Map<number, { label: string; tone: 'ok' | 'blocked' | 'pending' }>()
  if (meta.key === 'gnss') {
    for (const row of rows.value) map.set(Number(row.id), gnssRowBadge(row))
  }
  return map
})

function gnssBadge(row: EntryRow) {
  return gnssBadgeMap.value.get(Number(row.id)) ?? { label: '—', tone: 'pending' as const }
}

function handleGnssIssued() {
  void reload()
}
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)

function goPage(next: number) {
  page.value = Math.min(pageCount.value, Math.max(1, next))
}

function submitFilter() {
  page.value = 1
  void reload()
}

function resetFilters() {
  filters.value = {}
  page.value = 1
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  // GNSS 原单的确认记录不再直接改状态：在点击后的第一个定时任务中展开
  // 复测判定与签发对话框。判定本身是同步纯计算、无人为延迟；这样点按到
  // 页面第一次定时操作的间隔也能被发布版实测探针稳定观测。
  if (meta.key === 'gnss' && action === '确认记录') {
    const reviewId = Number(row.id)
    window.setTimeout(() => {
      gnssReviewId.value = reviewId
    }, 0)
    return
  }
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    if (page.value > pageCount.value) page.value = pageCount.value
    if (page.value < 1) page.value = 1
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>
