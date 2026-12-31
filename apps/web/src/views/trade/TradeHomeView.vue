<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { Seat } from '@ludo/rules'
import { WealthEmblem, AppIcon, RulesHelpModal, SettingsModal, PlaneToken } from '../../components/common'
import { getSavedGameMeta, type TradeSaveMeta } from '../../composables/useTradeGame'
import { formatWan, TRADE_INITIAL_CASH, TRADE_TARGET_NET_WORTH, TRADE_MAX_ROUNDS } from '@ludo/rules'

const router = useRouter()

const helpOpen = ref(false)
const settingsOpen = ref(false)
const hintVariant = ref(true)
const savedMeta = ref<TradeSaveMeta | null>(null)

const canResume = computed(() => savedMeta.value !== null)

onMounted(() => {
  savedMeta.value = getSavedGameMeta()
})

function go(path: string) {
  try {
    const resolved = router.resolve(path)
    if (resolved.matched.length > 0) {
      void router.push(path)
      return
    }
  } catch {
    // Fallback below
  }
  window.location.href = path
}

function handleContinue() {
  go(`/trade/play?resume=1&variant=${hintVariant.value ? 'hint' : 'baseline'}`)
}

function handleNewGame() {
  const seats: Seat[] = ['A', 'B', 'C', 'D']
  const picked = seats[Math.floor(Math.random() * seats.length)] ?? 'A'
  const variant = hintVariant.value ? 'hint' : 'baseline'
  go(`/trade/play?fresh=1&seat=${picked}&variant=${variant}`)
}
</script>

<template>
  <div class="theme-trade home-page">
    <header class="home-topbar">
      <button type="button" class="btn btn-ghost back-btn" @click="go('/')">
        <AppIcon name="arrow-left" :size="17" /> 返回《云海邮局》
      </button>
      <div class="top-icons">
        <button type="button" class="btn-icon" aria-label="规则帮助" @click="helpOpen = true">
          <AppIcon name="circle-help" :size="20" />
        </button>
        <button type="button" class="btn-icon" aria-label="偏好设置" @click="settingsOpen = true">
          <AppIcon name="settings" :size="19" />
        </button>
      </div>
    </header>

    <main class="home-content">
      <section class="boarding-pass hero-pass">
        <div class="hero-body boarding-pass-body">
          <div class="hero-kicker">PHASE II · 大富翁 × 飞行器 · 独立单机版</div>
          <div class="hero-emblem-row">
            <WealthEmblem :size="108" />
            <div class="title-col">
              <h1>空港商会</h1>
              <p class="hero-sub">四航司竞逐商港航线，置业扩建、争单夺契，净资产突破 {{ formatWan(TRADE_TARGET_NET_WORTH) }} 登顶商会！</p>
            </div>
          </div>

          <div class="fleet-line" aria-hidden="true">
            <div v-for="s in (['A','B','C','D'] as const)" :key="s" class="fleet-item" :style="{ '--s-color': `var(--seat-t-${s.toLowerCase()})` }">
              <PlaneToken theme="trade" :seat="s" :size="34" :compact="true" />
              <span>{{ s }} 航司</span>
            </div>
          </div>
        </div>
      </section>

      <section class="rules-highlights paper-card">
        <h2>核心规则速览</h2>
        <ul class="highlight-list">
          <li>
            <AppIcon name="dices" :size="19" />
            <div>
              <strong>双骰航行 · 满圈分红</strong>
              <p>四家航司各携 {{ formatWan(TRADE_INITIAL_CASH) }} 启动金起飞；累计骰程每满 32 步领 {{ formatWan(65) }} 圈收入。</p>
            </div>
          </li>
          <li>
            <AppIcon name="compass" :size="19" />
            <div>
              <strong>产业连锁 · 同色跳航</strong>
              <p>集齐同产业 2 座以上，踩自家格可飞往下一座同色站（+8 格）：运货领 +1.2万，或免租抢购。</p>
            </div>
          </li>
          <li>
            <AppIcon name="shield" :size="19" />
            <div>
              <strong>争单暗选 · 客运或货运</strong>
              <p>来客与驻守方暗选路线：路线相同驻守方赢 1 万银行订单，不同则来客赢。</p>
            </div>
          </li>
          <li>
            <AppIcon name="coins" :size="19" />
            <div>
              <strong>24 轮速战 · 先破 60 万</strong>
              <p>第 1～{{ TRADE_MAX_ROUNDS - 1 }} 轮净资产率先达 {{ formatWan(TRADE_TARGET_NET_WORTH) }} 即刻夺魁；第 {{ TRADE_MAX_ROUNDS }} 轮结束按净资产结算。</p>
            </div>
          </li>
        </ul>
      </section>

      <section v-if="canResume" class="boarding-pass resume-pass">
        <div class="boarding-pass-body resume-body">
          <div class="resume-info">
            <strong>继续经营</strong>
            <p class="num">第 {{ savedMeta?.round }} 轮 · 净资产 {{ savedMeta?.netWorthText }}（{{ savedMeta?.humanSeat }} 公司）</p>
          </div>
          <button type="button" class="btn btn-trade" @click="handleContinue">
            <AppIcon name="play" :size="16" /> 继续经营（第 {{ savedMeta?.round }} 轮 · 净资产 {{ savedMeta?.netWorthText }}）
          </button>
        </div>
      </section>

      <label class="hint-toggle postage-card">
        <div class="hint-toggle-text">
          <strong>开启 AI 争单偏好提示（试玩变体）</strong>
          <small>公开各 AI 奇偶格偏好的客运/货运倾向（65%），辅助你博弈</small>
        </div>
        <input v-model="hintVariant" type="checkbox" class="hint-checkbox" />
      </label>

      <button type="button" class="btn btn-trade new-game-btn" @click="handleNewGame">
        <AppIcon name="plane" :size="20" />
        新开快速飞行经营（1 人 + 3 AI · 15～20 分钟）
      </button>

      <p class="local-note text-muted">纯本地单机经营 · 自动本地存档续玩 · 全程静音纯视觉反馈</p>
    </main>

    <RulesHelpModal :open="helpOpen" theme="trade" @update:open="helpOpen = $event" />
    <SettingsModal :open="settingsOpen" :show-auto-move="false" @update:open="settingsOpen = $event" />
  </div>
</template>

<style scoped>
.home-page {
  min-height: 100dvh;
  background: var(--color-bg);
  color: var(--ink);
  display: flex;
  flex-direction: column;
  padding-bottom: calc(20px + var(--safe-bottom));
}

.home-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: calc(var(--safe-top) + 8px) 12px 6px;
  gap: 8px;
}

.back-btn {
  font-size: var(--text-xs);
  padding: 4px 10px;
  min-height: 40px;
  gap: 4px;
}

.top-icons {
  display: flex;
  gap: 6px;
}

.top-icons .btn-icon {
  width: 40px;
  height: 40px;
  min-width: 40px;
  min-height: 40px;
}

.home-content {
  padding: 6px 12px 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.hero-pass {
  --ticket-stub-color: var(--trade-brass);
}

.hero-body {
  padding: 12px 14px 14px;
}

.hero-kicker {
  font-size: 10.5px;
  font-weight: 800;
  color: var(--trade-brass-ink);
  letter-spacing: 0.06em;
  margin-bottom: 6px;
}

.hero-emblem-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.title-col {
  flex: 1;
  min-width: 0;
}

.title-col h1 {
  margin: 0 0 4px;
  font-size: var(--text-3xl);
  letter-spacing: 0.04em;
  color: var(--trade-slate);
}

.hero-sub {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--ink-soft);
  line-height: 1.55;
}

.fleet-line {
  display: flex;
  justify-content: space-around;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 2px dashed rgba(122, 90, 20, 0.22);
}

.fleet-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  font-size: 11px;
  font-weight: 700;
  color: var(--s-color);
}

.rules-highlights {
  background: var(--trade-ticket);
  padding: 12px;
}

.rules-highlights h2 {
  margin: 0 0 8px;
  font-size: var(--text-sm);
  color: var(--trade-brass-ink);
}

.highlight-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.highlight-list li {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  color: var(--trade-brass-ink);
}

.highlight-list strong {
  font-size: var(--text-sm);
  color: var(--ink);
}

.highlight-list p {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--ink-soft);
  line-height: 1.45;
}

.resume-pass {
  border: 2px solid var(--trade-brass);
}

.resume-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
}

.resume-info {
  display: flex;
  flex-direction: column;
}

.resume-info strong {
  font-size: var(--text-xs);
  color: var(--trade-brass-ink);
}

.resume-info p {
  margin: 2px 0 0;
  font-size: var(--text-sm);
  font-weight: 700;
}

.hint-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  background: var(--trade-ticket);
  padding: 10px 12px;
  cursor: pointer;
}

.hint-toggle-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
}

.hint-toggle-text strong {
  font-size: var(--text-sm);
}

.hint-toggle-text small {
  font-size: 11px;
  color: var(--ink-soft);
  line-height: 1.4;
}

.hint-checkbox {
  width: 22px;
  height: 22px;
  accent-color: var(--trade-brass);
  flex-shrink: 0;
}

.new-game-btn {
  width: 100%;
  font-size: var(--text-sm);
  min-height: 54px;
  white-space: normal;
  line-height: 1.35;
  text-align: left;
  padding: 10px 14px;
}

.local-note {
  text-align: center;
  font-size: 11px;
  margin: 0;
}
</style>
