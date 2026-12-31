<script setup lang="ts">
import BaseModal from './BaseModal.vue'
import { usePreferences } from '../../composables/usePreferences'

const props = defineProps<{
  open: boolean
  showAutoMove?: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  close: []
}>()

const { reducedMotion, autoMoveOnlyFree, nickname, resetPreferences } = usePreferences()

function handleClose() {
  emit('update:open', false)
  emit('close')
}
</script>

<template>
  <BaseModal :open="props.open" title="偏好设置" @update:open="emit('update:open', $event)" @close="handleClose">
    <div class="settings-list">
      <label class="setting-field">
        <span class="setting-label">
          <strong>默认呼号 / 昵称</strong>
          <small class="text-muted">1～12 个可见字符，建房或加入房间时自动填入</small>
        </span>
        <input
          v-model="nickname"
          type="text"
          maxlength="12"
          placeholder="例如：海鸥船长"
          class="setting-input"
        />
      </label>

      <label class="setting-row">
        <span class="setting-label">
          <strong>减少动态效果</strong>
          <small class="text-muted">关闭骰子滚动与跨海弧线动画，改用清晰静态提示</small>
        </span>
        <input v-model="reducedMotion" type="checkbox" class="setting-switch" />
      </label>

      <label v-if="showAutoMove !== false" class="setting-row">
        <span class="setting-label">
          <strong>唯一免费路线自动走</strong>
          <small class="text-muted">仅在全场只有 1 条合法且不耗票路线时自动提交</small>
        </span>
        <input v-model="autoMoveOnlyFree" type="checkbox" class="setting-switch" />
      </label>

      <div class="setting-note">
        当前测试版为静音模式（无音效资源），所有关键事件均提供完整视觉与文字提示。
      </div>
    </div>

    <template #footer>
      <div class="settings-actions">
        <button type="button" class="btn btn-ghost" @click="resetPreferences">恢复默认</button>
        <button type="button" class="btn btn-primary" @click="handleClose">完成</button>
      </div>
    </template>
  </BaseModal>
</template>

<style scoped>
.settings-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.setting-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-surface-2);
  border: 1px solid var(--ink-line);
  cursor: pointer;
}

.setting-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.setting-label strong {
  font-size: var(--text-md);
}

.setting-label small {
  font-size: var(--text-xs);
  line-height: 1.4;
}

.setting-input {
  width: 100%;
  min-height: 44px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--ink-line-strong);
  background: #ffffff;
  color: var(--ink);
}

.setting-switch {
  width: 24px;
  height: 24px;
  flex: none;
  accent-color: var(--lighthouse-ink);
  cursor: pointer;
}

.setting-note {
  font-size: var(--text-xs);
  color: var(--ink-soft);
  padding: var(--space-2) var(--space-3);
  border-left: 3px solid var(--lighthouse-ink);
  background: var(--lighthouse-soft);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.settings-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-3);
}
</style>
