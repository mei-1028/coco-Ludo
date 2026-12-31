<script setup lang="ts">
import { computed } from 'vue'
import { SEAT_META, type IslandsState, type Seat } from '@ludo/rules'
import { WindTicketBadge } from '../common'
import type { IslandsPlayerView } from '../../composables/useIslandsLocal'

const props = defineProps<{
  state: IslandsState
  players: Record<Seat, IslandsPlayerView>
  mySeat?: Seat | null
}>()

const target = computed(() => (props.state.mode === 'express' ? 2 : 4))

const cards = computed(() =>
  props.state.activeSeats.map((seat) => {
    const team = props.state.teams[seat]
    const p = props.players[seat]
    const meta = SEAT_META[seat]
    return {
      seat,
      color: meta.colorHex,
      shapeMark: meta.shapeMark,
      islandName: meta.islandName,
      nickname: p?.nickname || meta.squadronName,
      isBot: Boolean(p?.isBot),
      takeover: Boolean(p?.takeover),
      offline: Boolean(p && !p.connected),
      isMe: props.mySeat === seat,
      isTurn: props.state.currentSeat === seat && props.state.phase !== 'finished',
      delivered: team.deliveredCount,
      target: target.value,
      tickets: team.tickets,
      emptyStreak: team.emptyStreak,
    }
  }),
)
</script>

<template>
  <div class="player-strip" :style="{ '--cols': String(Math.min(4, Math.max(2, cards.length))) }">
    <div
      v-for="c in cards"
      :key="c.seat"
      class="player-card"
      :class="{ 'is-turn': c.isTurn, 'is-me': c.isMe }"
      :style="{ '--seat-color': c.color }"
    >
      <div class="row-top">
        <span class="shape-dot" :class="'shape-' + c.shapeMark" aria-hidden="true"></span>
        <span class="name" :title="c.nickname">{{ c.nickname }}</span>
      </div>
      <div class="row-tags">
        <span v-if="c.isMe" class="tag tag-me">我</span>
        <span v-if="c.isBot" class="tag">电脑</span>
        <span v-if="c.takeover" class="tag tag-warn">托管</span>
        <span v-if="c.offline" class="tag tag-off">离线</span>
        <span v-if="c.isTurn" class="tag tag-turn">行动中</span>
      </div>
      <div class="row-bottom">
        <div class="progress-wrap" :aria-label="'已送达 ' + c.delivered + ' / ' + c.target">
          <span class="progress-num">{{ c.delivered }}<small>/{{ c.target }}</small></span>
          <div class="progress-dots">
            <i
              v-for="i in c.target"
              :key="i"
              class="pdot"
              :class="{ on: i <= c.delivered }"
            />
          </div>
        </div>
        <WindTicketBadge v-if="state.mode === 'express'" :count="c.tickets" :size="44" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.player-strip {
  display: grid;
  grid-template-columns: repeat(var(--cols, 2), minmax(0, 1fr));
  gap: 6px;
  width: 100%;
}
.player-card {
  min-width: 0;
  background: var(--paper, #fff9e9);
  border: 2px solid rgba(25, 51, 74, 0.16);
  border-radius: 12px;
  padding: 5px 7px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: var(--ink, #19334a);
  box-shadow: 0 2px 0 rgba(25, 51, 74, 0.08);
}
.player-card.is-turn {
  border-color: var(--seat-color);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--seat-color) 35%, transparent);
  background: #fffdf6;
}
.player-card.is-me {
  border-bottom-width: 3px;
}
.row-top {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.shape-dot {
  flex: 0 0 auto;
  width: 11px;
  height: 11px;
  background: var(--seat-color);
  border: 1.5px solid #19334a;
}
.shape-circle { border-radius: 50%; }
.shape-triangle { clip-path: polygon(50% 0%, 100% 100%, 0% 100%); background: var(--seat-color); border: none; }
.shape-diamond { transform: rotate(45deg) scale(0.86); border-radius: 1px; }
.shape-square { border-radius: 2px; }
.name {
  font-size: 12px;
  font-weight: 800;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  min-height: 16px;
}
.tag {
  font-size: 9px;
  font-weight: 700;
  line-height: 1.5;
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(25, 51, 74, 0.09);
  color: #41596e;
  white-space: nowrap;
}
.tag-me { background: #19334a; color: #fff9e9; }
.tag-warn { background: #fff2cf; color: #7c5600; }
.tag-off { background: #fbe3df; color: #b8332b; }
.tag-turn { background: var(--seat-color); color: #fff9e9; }
.row-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  margin-top: 1px;
}
.progress-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.progress-num {
  font-size: 14px;
  font-weight: 900;
  line-height: 1;
}
.progress-num small {
  font-size: 10px;
  font-weight: 700;
  opacity: 0.75;
}
.progress-dots {
  display: flex;
  gap: 2px;
}
.pdot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: rgba(25, 51, 74, 0.16);
}
.pdot.on { background: var(--seat-color); }
</style>
