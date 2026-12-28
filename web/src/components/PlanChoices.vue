<script setup lang="ts">
import { Check, Equal, TrendingDown, TrendingUp } from '@lucide/vue'
import { quantity } from '../diary'
import type { compareModes, Intent } from '../goalPlan'

const icons = { lose: TrendingDown, keep: Equal, gain: TrendingUp }
defineProps<{ options: ReturnType<typeof compareModes>; selected: Intent | null }>()
defineEmits<{ select: [intent: Intent] }>()
</script>

<template>
  <div class="paper plan-choices" role="group" aria-label="Режим питания">
    <button v-for="o in options" :key="o.key" type="button" :aria-label="o.label"
      :aria-pressed="selected === o.key" :disabled="'error' in o.result" @click="$emit('select', o.key)">
      <component :is="icons[o.key]" :size="19" :color="o.tone" aria-hidden="true" />
      <span>{{ o.name }}<small v-if="'error' in o.result">{{ o.result.error }}</small></span>
      <b v-if="'goal' in o.result">{{ quantity(o.result.goal) }} <i>ккал</i></b>
      <span class="radio" aria-hidden="true"><Check v-if="selected === o.key" :size="13" :stroke-width="3" /></span>
    </button>
  </div>
</template>

<style scoped>
.plan-choices { margin: 15px 0; }
button {
  display: flex; align-items: center; gap: 10px; text-align: left; width: 100%; padding: 14px;
  min-height: 52px; font-size: 15px; font-weight: 720;
}
button + button { border-top: 1px solid var(--hairline); }
button[aria-pressed=true] { background: color-mix(in srgb, var(--tint) 75%, var(--surface)); color: var(--accent); }
button:disabled { opacity: 1; color: var(--subtle); }
small { font-size: 12px; color: var(--subtle); line-height: 1.45; }
b { margin-left: auto; font-size: 16px; font-weight: 820; font-variant-numeric: tabular-nums; white-space: nowrap; }
i { font-style: normal; font-size: 12px; font-weight: 650; }
.radio {
  flex: none; width: 19px; height: 19px; border-radius: 50%; border: 1.5px solid var(--muted);
  display: grid; place-items: center;
}
[aria-pressed=true] .radio { background: var(--primary); border-color: var(--primary); color: white; }
@media (max-width: 365px) {
  button { font-size: 13px; padding: 12px 10px; gap: 7px; }
  b { font-size: 14px; }
}
</style>
