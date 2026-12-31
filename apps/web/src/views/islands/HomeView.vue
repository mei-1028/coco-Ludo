<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { isValidRoomCode, normalizeRoomCode } from '@ludo/protocol'
import { AppIcon, PostcardHero, RulesHelpModal, SettingsModal, WealthEmblem } from '../../components/common'
import { ensureSession } from '../../services/apiClient'

const router = useRouter()
const helpOpen = ref(false)
const settingsOpen = ref(false)
const resumableRoomCode = ref('')
const roomInput = ref('')
const roomError = ref('')

const normalizedCode = computed(() => normalizeRoomCode(roomInput.value))
const canJoin = computed(() => isValidRoomCode(normalizedCode.value))

onMounted(async () => {
  try {
    const sess = await ensureSession()
    if (sess.resumableRoom?.roomCode && isValidRoomCode(sess.resumableRoom.roomCode)) {
      resumableRoomCode.value = normalizeRoomCode(sess.resumableRoom.roomCode)
    }
  } catch {
    // 弱网/离线失败不阻塞本地练习
  }
})

function onRoomInput(e: Event) {
  const raw = (e.target as HTMLInputElement).value
  const upper = normalizeRoomCode(raw).replace(/\s+/g, '').slice(0, 6)
  roomInput.value = upper
  roomError.value = ''
}

function joinByCode() {
  if (!canJoin.value) {
    roomError.value = '请输入 6 位有效房号（字母与数字）'
    return
  }
  router.push(`/r/${normalizedCode.value}`)
}
</script>

<template>
  <div class="home-view">
    <header class="top-bar">
      <div class="brand">
        <span class="brand-stamp">AIR MAIL</span>
        <h1>云海邮局</h1>
      </div>
      <div class="top-actions">
        <button type="button" class="btn-icon" aria-label="规则帮助" @click="helpOpen = true">
          <AppIcon name="circle-help" :size="22" />
        </button>
        <button type="button" class="btn-icon" aria-label="偏好设置" @click="settingsOpen = true">
          <AppIcon name="settings" :size="22" />
        </button>
      </div>
    </header>

    <main class="home-main">
      <button
        v-if="resumableRoomCode"
        type="button"
        class="resume-banner"
        @click="router.push(`/r/${resumableRoomCode}`)"
      >
        <AppIcon name="plane" :size="20" />
        <span>继续航班 · 房号 <strong class="room-code">{{ resumableRoomCode }}</strong></span>
        <AppIcon name="chevron-right" :size="20" />
      </button>

      <section class="hero-card postage-card">
        <PostcardHero />
        <div class="hero-caption">
          <p class="hero-kicker">四岛航空邮路 · 多人飞行棋</p>
          <p class="hero-desc">掷骰借风、跨海飞跃，把你的邮机队先一步送进中央邮局。</p>
        </div>
      </section>

      <section class="primary-actions" aria-label="开始游戏">
        <button type="button" class="btn-primary big-btn" @click="router.push('/create')">
          <AppIcon name="users" :size="20" />
          和朋友玩
        </button>
        <button type="button" class="btn-secondary big-btn" @click="router.push('/practice')">
          <AppIcon name="plane" :size="20" />
          马上试飞
        </button>
      </section>

      <form class="join-box" @submit.prevent="joinByCode">
        <label class="join-label" for="room-code-input">已有房号？直接进房</label>
        <div class="join-row">
          <input
            id="room-code-input"
            :value="roomInput"
            class="code-input mono"
            type="text"
            inputmode="text"
            autocomplete="off"
            maxlength="6"
            placeholder="输入 6 位房号"
            aria-label="6 位房号"
            @input="onRoomInput"
          />
          <button type="submit" class="btn-primary join-btn" :disabled="!canJoin">进房</button>
        </div>
        <p v-if="roomError" class="form-error" role="alert">{{ roomError }}</p>
      </form>

      <button type="button" class="boarding-pass trade-card" @click="router.push('/trade')">
        <div class="trade-stub">
          <WealthEmblem :size="48" />
          <span class="stub-code mono">PHASE 2</span>
        </div>
        <div class="trade-body">
          <div class="trade-title-row">
            <h2>空港商会 · 大富翁 × 飞行器</h2>
            <AppIcon name="arrow-right" :size="18" />
          </div>
          <p>独立 32 格快速单机经营 · 买地收租、经营商会航线</p>
        </div>
      </button>
    </main>

    <RulesHelpModal v-model:open="helpOpen" theme="islands" />
    <SettingsModal v-model:open="settingsOpen" />
  </div>
</template>

<style scoped>
.home-view {
  min-height: 100dvh;
  padding: calc(var(--space-4) + var(--safe-top)) var(--space-4) calc(var(--space-8) + var(--safe-bottom));
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.brand {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.brand-stamp {
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.08em;
  color: var(--stamp-red);
  border: 2px solid var(--stamp-red);
  border-radius: var(--radius-xs);
  padding: 2px 5px;
  transform: rotate(-6deg);
  background: var(--paper);
}

.brand h1 {
  font-size: var(--text-2xl);
  letter-spacing: 0.06em;
}

.top-actions {
  display: flex;
  gap: var(--space-2);
}

.home-main {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.resume-banner {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  min-height: 52px;
  background: var(--lemon-soft);
  border: 2px solid var(--ink);
  border-radius: var(--radius-md);
  box-shadow: 0 3px 0 var(--ink);
  font-weight: var(--weight-bold);
  color: var(--ink);
}

.hero-card {
  overflow: hidden;
  padding: var(--space-3);
}

.hero-card :deep(svg.hero) {
  width: 100%;
  height: auto;
  border-radius: var(--radius-sm);
}

.hero-caption {
  padding: var(--space-3) var(--space-2) var(--space-1);
}

.hero-kicker {
  font-weight: var(--weight-bold);
  font-size: var(--text-md);
  color: var(--lighthouse-ink);
}

.hero-desc {
  margin-top: var(--space-1);
  font-size: var(--text-sm);
  color: var(--ink-soft);
}

.primary-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-3);
}

.big-btn {
  min-height: 54px;
  font-size: var(--text-lg);
  border-radius: var(--radius-lg);
}

.join-box {
  background: var(--paper);
  border: 1.5px solid var(--ink-line-strong);
  border-radius: var(--radius-lg);
  padding: var(--space-4);
  box-shadow: var(--shadow-sm);
}

.join-label {
  display: block;
  font-size: var(--text-sm);
  font-weight: var(--weight-semibold);
  color: var(--ink-soft);
  margin-bottom: var(--space-2);
}

.join-row {
  display: flex;
  gap: var(--space-2);
}

.code-input {
  flex: 1;
  min-width: 0;
  min-height: 48px;
  padding: 0 var(--space-3);
  font-size: var(--text-xl);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  background: var(--paper-warm);
  border: 2px solid var(--ink);
  border-radius: var(--radius-md);
  color: var(--ink);
}

.join-btn {
  min-height: 48px;
  min-width: 88px;
}

.form-error {
  margin-top: var(--space-2);
  font-size: var(--text-xs);
  color: var(--color-danger);
  font-weight: var(--weight-semibold);
}

.trade-card {
  width: 100%;
  display: flex;
  align-items: stretch;
  text-align: left;
  padding: 0;
  min-height: 92px;
  border: 2px solid #7a5a14;
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-brass);
  overflow: hidden;
  color: var(--ink);
}

.trade-stub {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: var(--space-3);
  background: var(--trade-brass-soft);
  border-right: 2px dashed var(--trade-brass-line);
  flex-shrink: 0;
}

.stub-code {
  font-size: 10px;
  font-weight: 700;
  color: var(--trade-brass-ink);
}

.trade-body {
  flex: 1;
  padding: var(--space-3) var(--space-4);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: var(--space-1);
  background: var(--trade-ticket);
}

.trade-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.trade-title-row h2 {
  font-size: var(--text-md);
  color: var(--trade-slate);
}

.trade-body p {
  font-size: var(--text-xs);
  color: var(--ink-soft);
}
</style>
