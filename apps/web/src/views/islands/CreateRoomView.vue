<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { IslandsMode } from '@ludo/rules'
import { AppIcon } from '../../components/common'
import { createRoom } from '../../services/apiClient'
import { usePreferences } from '../../composables/usePreferences'
import { useToast } from '../../composables/useToast'

const router = useRouter()
const prefs = usePreferences()
const toast = useToast()

const mode = ref<IslandsMode>('express')
const playerCount = ref<2 | 3 | 4>(2)
const creating = ref(false)

const cleanNickname = computed(() => prefs.nickname.value.trim())
const canSubmit = computed(() => {
  const len = Array.from(cleanNickname.value).length
  return !creating.value && len >= 1 && len <= 12
})

async function submitCreate() {
  if (!canSubmit.value) {
    toast.error('请填写 1～12 个字符的呼号/昵称')
    return
  }
  creating.value = true
  try {
    prefs.setNickname(cleanNickname.value)
    const res = await createRoom({
      mode: mode.value,
      playerCount: playerCount.value,
      nickname: cleanNickname.value,
    })
    router.push('/r/' + res.roomCode)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '创建房间失败，请稍后重试')
  } finally {
    creating.value = false
  }
}
</script>

<template>
  <div class="create-view">
    <header class="top-bar">
      <button type="button" class="btn-icon" aria-label="返回首页" @click="router.push('/')">
        <AppIcon name="arrow-left" :size="22" />
      </button>
      <h1>创建好友房</h1>
      <span class="top-spacer" aria-hidden="true"></span>
    </header>

    <main class="form-body">
      <section class="section-card">
        <label class="field-label" for="nickname-input">呼号 / 昵称</label>
        <input
          id="nickname-input"
          v-model="prefs.nickname.value"
          class="text-input"
          type="text"
          maxlength="12"
          placeholder="1～12 个字符，例如：海鸥机长"
          autocomplete="nickname"
        />
        <p class="field-hint">这名字会展示在好友的候机厅与棋盘上</p>
      </section>

      <section class="section-card">
        <h2 class="section-title">选择邮路模式</h2>
        <div class="mode-list" role="radiogroup" aria-label="邮路模式">
          <button
            type="button"
            class="mode-card"
            :class="{ selected: mode === 'express' }"
            role="radio"
            :aria-checked="mode === 'express'"
            @click="mode = 'express'"
          >
            <div class="mode-head">
              <strong>借风快递（默认）</strong>
              <span v-if="mode === 'express'" class="tag-pill">推荐</span>
            </div>
            <p>2 架/人 · 开局 1 张风票 · 短局（约 4～12 分钟）</p>
          </button>

          <button
            type="button"
            class="mode-card"
            :class="{ selected: mode === 'classic' }"
            role="radio"
            :aria-checked="mode === 'classic'"
            @click="mode = 'classic'"
          >
            <div class="mode-head">
              <strong>经典邮路</strong>
            </div>
            <p>4 架/人 · 无风票 · 长局（约 10～30 分钟）</p>
          </button>
        </div>
      </section>

      <section class="section-card">
        <h2 class="section-title">人数上限</h2>
        <div class="count-row" role="radiogroup" aria-label="人数上限">
          <button
            v-for="n in ([2, 3, 4] as const)"
            :key="n"
            type="button"
            class="count-btn"
            :class="{ active: playerCount === n }"
            role="radio"
            :aria-checked="playerCount === n"
            @click="playerCount = n"
          >
            {{ n }} 人
          </button>
        </div>
        <p class="field-hint">双人仅两座机场有安全岛；三、四人局四座机场均有安全岛。</p>
      </section>

      <button type="button" class="btn-primary submit-btn" :disabled="!canSubmit" @click="submitCreate">
        <AppIcon name="plane" :size="20" />
        {{ creating ? '正在创建…' : '创建房间' }}
      </button>
    </main>
  </div>
</template>

<style scoped>
.create-view {
  min-height: 100dvh;
  padding: calc(var(--space-4) + var(--safe-top)) var(--space-4) calc(var(--space-8) + var(--safe-bottom));
}

.top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-5);
}

.top-bar h1 {
  font-size: var(--text-xl);
}

.top-spacer {
  width: 44px;
}

.form-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.section-card {
  background: var(--paper);
  border: 1.5px solid var(--ink-line-strong);
  border-radius: var(--radius-lg);
  padding: var(--space-4);
  box-shadow: var(--shadow-sm);
}

.field-label,
.section-title {
  display: block;
  font-size: var(--text-base);
  font-weight: var(--weight-bold);
  margin-bottom: var(--space-3);
}

.text-input {
  width: 100%;
  min-height: 48px;
  padding: 0 var(--space-3);
  background: var(--paper-warm);
  border: 2px solid var(--ink);
  border-radius: var(--radius-md);
}

.field-hint {
  margin-top: var(--space-2);
  font-size: var(--text-xs);
  color: var(--ink-soft);
}

.mode-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.mode-card {
  width: 100%;
  text-align: left;
  padding: var(--space-3) var(--space-4);
  border: 2px solid var(--ink-line-strong);
  border-radius: var(--radius-md);
  background: var(--paper-warm);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.mode-card.selected {
  border-color: var(--coral-ink);
  background: var(--coral-soft);
  box-shadow: 0 0 0 1px var(--coral-ink);
}

.mode-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--text-base);
}

.mode-card p {
  font-size: var(--text-sm);
  color: var(--ink-soft);
}

.tag-pill {
  font-size: var(--text-xs);
  color: #fff;
  background: var(--coral-ink);
  padding: 2px 8px;
  border-radius: var(--radius-pill);
}

.count-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2);
}

.count-btn {
  min-height: 48px;
  border: 2px solid var(--ink-line-strong);
  border-radius: var(--radius-md);
  background: var(--paper-warm);
  font-weight: var(--weight-bold);
  font-size: var(--text-base);
}

.count-btn.active {
  border-color: var(--lighthouse-ink);
  background: var(--lighthouse-soft);
  color: var(--lighthouse-ink);
}

.submit-btn {
  width: 100%;
  min-height: 54px;
  font-size: var(--text-lg);
  margin-top: var(--space-2);
}
</style>
