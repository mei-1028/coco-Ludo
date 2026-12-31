<script setup lang="ts">
import { computed } from 'vue'
import { SEAT_META, type IslandsState, type Seat } from '@ludo/rules'
import { AppIcon, PlaneToken } from '../common'
import type { IslandsPlayerView } from '../../composables/useIslandsLocal'

const props = withDefaults(
  defineProps<{
    state: IslandsState
    players: Record<Seat, IslandsPlayerView>
    mySeat?: Seat | null
    longestFlight: number
    canRematch?: boolean
    isOnline?: boolean
  }>(),
  {
    mySeat: null,
    canRematch: true,
    isOnline: false,
  },
)

const emit = defineEmits<{
  rematch: []
  exit: []
  'view-board': []
}>()

const target = computed(() => (props.state.mode === 'express' ? 2 : 4))

const winner = computed<Seat>(() => props.state.winner ?? props.state.activeSeats[0] ?? 'A')

const rankings = computed(() =>
  [...props.state.activeSeats]
    .map((seat) => {
      const team = props.state.teams[seat]
      const p = props.players[seat]
      return {
        seat,
        color: SEAT_META[seat].colorHex,
        nickname: p?.nickname || SEAT_META[seat].squadronName,
        delivered: team.deliveredCount,
        target: target.value,
        tickets: team.tickets,
        isWinner: seat === winner.value,
      }
    })
    .sort((a, b) => b.delivered - a.delivered || Number(b.isWinner) - Number(a.isWinner)),
)
</script>

<template>
  <section class="settlement-wrap" aria-label="结算明信片">
    <div class="postcard">
      <div class="stamp" :style="{ '--stamp-color': SEAT_META[winner].colorHex }">
        <span>邮戳</span>
        <strong>{{ SEAT_META[winner].colorName }}队</strong>
      </div>

      <div class="winner-head">
        <div class="plane-badge">
          <PlaneToken :seat="winner" theme="islands" :size="64" />
        </div>
        <p class="eyebrow">云海邮局 · 投递完成</p>
        <h2>恭喜 {{ props.players[winner]?.nickname || SEAT_META[winner].islandName }} 率先集齐邮戳！</h2>
        <blockquote class="quote">「{{ SEAT_META[winner].quote }}」</blockquote>
      </div>

      <ul class="rank-list">
        <li v-for="(row, idx) in rankings" :key="row.seat" class="rank-row" :class="{ winner: row.isWinner }">
          <span class="rank-no">{{ idx + 1 }}</span>
          <span class="rank-color" :style="{ background: row.color }" />
          <span class="rank-name">
            {{ row.nickname }}
            <small v-if="row.seat === props.mySeat">（我）</small>
          </span>
          <span class="rank-progress">{{ row.delivered }}/{{ row.target }} 架</span>
        </li>
      </ul>

      <div class="stat-bar">
        <AppIcon name="wind" :size="16" />
        <span>最长单次前进：<strong>{{ props.longestFlight }}</strong> 格</span>
      </div>

      <div class="actions">
        <button type="button" class="btn-secondary" @click="emit('view-board')">
          <AppIcon name="map" :size="17" />
          <span>查看最终棋盘</span>
        </button>
        <button
          v-if="props.canRematch !== false"
          type="button"
          class="btn-primary"
          @click="emit('rematch')"
        >
          <AppIcon name="rotate-ccw" :size="17" />
          <span>原班再来一局</span>
        </button>
        <button type="button" class="btn-ghost" @click="emit('exit')">
          返回首页
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settlement-wrap {
  width: 100%;
  display: flex;
  justify-content: center;
  padding: 8px 0 16px;
}
.postcard {
  position: relative;
  width: 100%;
  max-width: 420px;
  background: var(--paper, #fff9e9);
  border: 3px solid #19334a;
  border-radius: 20px;
  padding: 18px 16px 16px;
  color: #19334a;
  box-shadow: 0 8px 0 rgba(25, 51, 74, 0.18);
  overflow: hidden;
}
.postcard::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 8px;
  background: repeating-linear-gradient(90deg, #d94b42 0 22px, #fff9e9 22px 32px, #2872bf 32px 54px, #fff9e9 54px 64px);
}
.stamp {
  position: absolute;
  top: 18px;
  right: 14px;
  width: 74px;
  height: 74px;
  border-radius: 50%;
  border: 3px double var(--stamp-color);
  outline: 2px dashed var(--stamp-color);
  outline-offset: -8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--stamp-color);
  transform: rotate(12deg);
  background: rgba(255, 249, 233, 0.9);
}
.stamp span { font-size: 10px; font-weight: 800; }
.stamp strong { font-size: 14px; font-weight: 900; }

.winner-head {
  padding-right: 80px;
}
.plane-badge { margin-bottom: 4px; }
.eyebrow {
  margin: 0;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  color: #41596e;
}
h2 {
  margin: 4px 0 6px;
  font-size: 18px;
  line-height: 1.35;
  font-weight: 900;
}
.quote {
  margin: 0 0 12px;
  font-size: 13px;
  font-weight: 700;
  color: #41596e;
}
.rank-list {
  list-style: none;
  margin: 10px 0 12px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.rank-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 10px;
  background: rgba(25, 51, 74, 0.05);
  font-size: 13px;
}
.rank-row.winner {
  background: #fff2cf;
  font-weight: 800;
}
.rank-no {
  width: 20px;
  font-weight: 900;
  color: #41596e;
}
.rank-color {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid #19334a;
  flex: 0 0 auto;
}
.rank-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 700;
}
.rank-name small { font-weight: 700; color: #41596e; }
.rank-progress { font-weight: 900; }
.stat-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 13px;
  padding: 6px;
  border-top: 1px dashed rgba(25, 51, 74, 0.25);
  border-bottom: 1px dashed rgba(25, 51, 74, 0.25);
  margin-bottom: 12px;
}
.actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.btn-primary, .btn-secondary, .btn-ghost {
  min-height: 48px;
  border-radius: 12px;
  font-size: 15px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
}
.btn-primary {
  border: 2.5px solid #19334a;
  background: #f2bb38;
  color: #19334a;
  box-shadow: 0 3px 0 #19334a;
}
.btn-secondary {
  border: 2px solid rgba(25, 51, 74, 0.35);
  background: #fff;
  color: #19334a;
}
.btn-ghost {
  background: transparent;
  border: none;
  color: #41596e;
  min-height: 44px;
}
</style>
