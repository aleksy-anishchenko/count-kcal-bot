<script setup lang="ts">
import { Check } from '@lucide/vue'
import { quantity } from '../diary'
import type { AutoSource, BodyComposition, compareMaintenance } from '../planning'

defineProps<{
  comparison: NonNullable<ReturnType<typeof compareMaintenance>>
  composition: BodyComposition
  selected: AutoSource | null
}>()
defineEmits<{ select: [source: AutoSource] }>()
</script>

<template>
  <div class="comparison">
    <h2>Поддержание веса <span>ккал в сутки</span></h2>
    <div class="sources" role="group" aria-label="Способ расчёта">
      <button type="button" aria-label="По весу" :aria-pressed="selected === 'dri2023-v1'" @click="$emit('select', 'dri2023-v1')">
        По весу
        <strong>{{ quantity(comparison.standard) }} <Check v-if="selected === 'dri2023-v1'" :size="17" :stroke-width="3" /></strong>
      </button>
      <button type="button" aria-label="По составу тела" :aria-pressed="selected === 'dri2023-fm-v1'"
        :disabled="composition.method === 'estimate' || comparison.byComposition === null" @click="$emit('select', 'dri2023-fm-v1')">
        По составу тела
        <strong>{{ quantity(comparison.byComposition) }} <Check v-if="selected === 'dri2023-fm-v1'" :size="17" :stroke-width="3" /></strong>
      </button>
    </div>
    <p v-if="comparison.byComposition === null">Для этого замера расчёт по составу тела недоступен. Проверьте параметры.</p>
    <template v-else>
      <p v-if="composition.method === 'estimate'">Процент жира указан на глаз. Чтобы выбрать расчёт по составу тела, укажите замер в параметрах.</p>
      <p v-else>Выберите способ расчёта. В обоих вариантах уже учтена привычная активность.</p>
      <details v-if="comparison.examples.length">
        <summary>Как влияет доля жира в {{ composition.fatPercent.toLocaleString('ru-RU') }}%?</summary>
        <p>Если изменить долю жира на 2 процентных пункта при том же весе и активности, оценка поддержания изменится.</p>
        <div v-for="example in comparison.examples" :key="example.percent" class="example">
          <span>{{ example.percent.toLocaleString('ru-RU') }}% жира</span>
          <b>{{ quantity(example.kcal) }} ккал в сутки</b>
        </div>
        <p>Это примеры пересчёта. Погрешность конкретного замера может быть другой.</p>
      </details>
    </template>
    <h2>Режим питания</h2>
  </div>
</template>

<style scoped>
.comparison { margin: 18px 0 -5px; }
h2 { font-size: 16px; }
h2 span { color: var(--subtle); font-size: 12px; font-weight: 630; margin-left: 4px; white-space: nowrap; }
h2:last-child { margin-top: 20px; }
.sources { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; margin: 10px 0; }
button {
  background: var(--surface); box-shadow: var(--card-shadow); font-size: 13px; font-weight: 690;
  padding: 11px 12px; text-align: left; border: 2px solid transparent; border-radius: 17px;
}
button[aria-pressed=true] { border-color: var(--primary); background: var(--tint); color: var(--accent); }
button:disabled { opacity: 1; background: transparent; border: 1px dashed var(--muted); color: var(--subtle); }
strong { display: flex; justify-content: space-between; align-items: center; font-size: 22px; font-weight: 820; margin-top: 3px; }
p, details { font-size: 13px; color: var(--subtle); line-height: 1.5; }
summary { color: var(--accent); cursor: pointer; font-weight: 750; padding: 9px 0; }
.example { display: flex; justify-content: space-between; gap: 6px; margin: 6px 0; color: var(--ink); }
@media (max-width: 365px) {
  button { font-size: 12px; padding: 9px; }
  strong { font-size: 20px; }
}
</style>
