<script setup lang="ts">
import BaseModal from './BaseModal.vue'

defineProps<{
  open: boolean
  theme: 'islands' | 'trade'
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  close: []
}>()
</script>

<template>
  <BaseModal
    :open="open"
    :title="theme === 'islands' ? '《云海邮局》规则速查' : '《空港商会》规则速查'"
    @update:open="emit('update:open', $event)"
    @close="emit('close')"
  >
    <div v-if="theme === 'islands'" class="rules-body">
      <section>
        <h3>基本航程</h3>
        <ul>
          <li><strong>借风快递（默认）</strong>：每人 2 架飞机（开局 1 架已在起点跑道），开局 1 张风票，上限 2 张，全部送达中央邮局获胜。</li>
          <li><strong>经典邮路</strong>：每人 4 架飞机，无风票，全部送达获胜。</li>
          <li><strong>起飞</strong>：停在机场的飞机需实际点数 <strong>5 或 6</strong> 起飞至本队起点；连续两投无任何合法路线时，下一投任意点数均可<strong>保底免费起飞</strong>。</li>
        </ul>
      </section>

      <section>
        <h3>风票与加投</h3>
        <ul>
          <li>看到原骰后可花 1 张风票将点数 <strong>+1 或 -1</strong>（范围 1～6，不越界）。</li>
          <li><strong>仅原骰掷出 6</strong> 可再投一次，每轮次最多投两次；花票改出 6 不加投，6 改 5 仍加投。</li>
          <li><strong>补票</strong>：被撞回机场的邮队获 1 张补偿票；快递模式每队<strong>首次送达第 1 架飞机</strong>额外补 1 张风票（先扣后补，上限 2 张）。</li>
          <li>仅机场有未送达飞机、未触发保底且有票、原骰为 4 时，须花 1 张风票调至 5 起飞。</li>
        </ul>
      </section>

      <section>
        <h3>飞跃、安全港与进站</h3>
        <ul>
          <li>踩中同色外圈通常跳 <strong>+4 格</strong>；自然落在跨海入口飞 <strong>+12 格</strong>。每投仅触发一次飞跃（p16 跳至 p20 停在入口不连飞）。</li>
          <li>仅在最终普通外圈格触发撞机，安全港内多队共存；<strong>双人局仅双方起点为安全港</strong>，三/四人局四角起点均为安全港。</li>
          <li>进中央邮局必须正好抵达，多余点数原路回弹。</li>
        </ul>
      </section>
    </div>

    <div v-else class="rules-body">
      <section>
        <h3>胜负目标（快速飞行经营）</h3>
        <ul>
          <li>4 家航空公司各持 <strong>18 万现金</strong>与 1 架飞机，在 32 格对称环道经营地产。</li>
          <li>第 1～23 轮每轮结束检查净资产，最高者达 <strong>60 万</strong> 立即胜出；第 24 轮结束按净资产排名。</li>
          <li><strong>净资产 = 现金 + 名下地产实付地价与实付扩建费</strong>。</li>
        </ul>
      </section>

      <section>
        <h3>移动、圈收入与特殊格</h3>
        <ul>
          <li>每回合掷双骰顺时针移动（同点不加投）。<strong>仅累计原始骰点</strong>，每满 32 格银行发放 <strong>6.5 万</strong> 圈收入（跳航/机场转场不刷圈）。</li>
          <li><strong>支线机场</strong>：目标旅游站空置且现金 ≥ 6.5 万时，可付 0.5 万航线费飞往前方 3 格原价 6 万购入。</li>
          <li><strong>邮运合同</strong>：自然落地领银行收入 1 万；<strong>起点 / 停机坪</strong>：安全休整。</li>
        </ul>
      </section>

      <section>
        <h3>同色跳航、争单与扩建</h3>
        <ul>
          <li><strong>同色跳航</strong>：自然落在自有地产且持有同产业 ≥ 2 站时，可选择停留、<strong>运货</strong>（飞下一同色站领 1.2 万分红）或<strong>抢购</strong>（目标空置时原价买下，放弃分红），两种飞法均免目标租金。</li>
          <li><strong>同格争单</strong>：自然落地产格遇对手时，双方暗选「客运」或「货运」；驻守方猜中得银行订单 1 万，否则来客得 1 万（无二次扣费）。</li>
          <li><strong>远程扩建</strong>：回合末可任选一块自有未满级地产花 1 万升一级（最高 L3），每级租金 +0.6 万，同产业 ≥ 2 块连锁每块再 +0.4 万。</li>
          <li><strong>强卖与重组</strong>：现金为负时按实付成本八折逐块卖地清偿；卖空仍负由银行填平并重置现金至 3 万，不淘汰。</li>
        </ul>
      </section>
    </div>

    <template #footer>
      <button type="button" class="btn btn-primary rules-close-btn" @click="emit('update:open', false); emit('close')">
        知道了
      </button>
    </template>
  </BaseModal>
</template>

<style scoped>
.rules-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  font-size: var(--text-sm);
  line-height: 1.55;
  max-height: 60dvh;
  overflow-y: auto;
  padding-right: 4px;
}

.rules-body h3 {
  font-size: var(--text-md);
  margin-bottom: var(--space-1);
  color: var(--ink);
}

.rules-body ul {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-left: 16px;
  list-style: disc;
  color: var(--ink-soft);
}

.rules-body strong {
  color: var(--ink);
}

.rules-close-btn {
  width: 100%;
}
</style>
