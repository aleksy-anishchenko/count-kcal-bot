<script setup lang="ts">
import { shallowRef } from 'vue'
import { Apple, Beef, ChevronDown, Coffee, EggFried, Fish, GlassWater, Milk, Salad, Sandwich, Soup, Utensils } from '@lucide/vue'
import type { Entry } from '../api'
import { entryTotal, quantity } from '../diary'

defineProps<{ entries: Entry[] }>()
const expanded = shallowRef<number>()

// Только иллюстрация к записи. Состав и пищевая ценность приходят из дневника.
const symbols = [
  [/кофе|чай|латте|какао|эспрессо|капучино/i, Coffee, 'apricot'],
  [/яблок|груш|банан|мандарин|апельсин|ягод/i, Apple, 'rose'],
  [/минтай|минтая|рыб|морепродукт|лосос|форел|треск|тун[еа]ц|тунца/i, Fish, 'sky'],
  [/овсян|каша|суп|борщ|лапша|греч|рис|пюре/i, Soup, 'sun'],
  [/яич|яйц|омлет/i, EggFried, 'sun'],
  [/салат|цезарь|овощ|авокад|огур|томат/i, Salad, 'green'],
  [/кефир|йогурт|творог|молоко/i, Milk, 'sky'],
  [/кури|котлет|говяд|стейк|индей/i, Beef, 'rose'],
  [/пицц|сэндвич|хлеб|бутерброд|тост/i, Sandwich, 'apricot'],
  [/вода|сок|смузи/i, GlassWater, 'sky'],
] as const
function symbol(name: string) {
  return symbols.find(([rule]) => rule.test(name)) ?? [null, Utensils, 'violet'] as const
}

const plurals = new Intl.PluralRules('ru')
function subtitle(e: Entry) {
  const count = e.food.length
  if (count === 1) return e.food[0].amount
  const form = plurals.select(count)
  return count + ' ' + (form === 'one' ? 'блюдо' : form === 'few' ? 'блюда' : 'блюд')
}
</script>

<template>
  <div class="paper meals">
    <article v-for="e of entries" :key="e.id">
      <button class="meal-line" :aria-expanded="expanded === e.id" @click="expanded = expanded === e.id ? undefined : e.id">
        <span class="food-symbol" :class="symbol(e.food[0].name)[2]">
          <component :is="symbol(e.food[0].name)[1]" :size="23" :stroke-width="1.85" />
        </span>
        <span class="meal-name">
          <strong>{{ e.food[0].name }}</strong>
          <small>{{ e.time }}<template v-if="subtitle(e)"> · {{ subtitle(e) }}</template></small>
        </span>
        <span class="cost">{{ quantity(entryTotal(e)) }} <span>ккал</span></span>
        <ChevronDown class="angle" :size="16" />
      </button>
      <ul v-if="expanded === e.id" class="details">
        <li v-for="f of e.food" :key="f.id">
          <div class="flex items-start justify-between gap-2">
            <strong>{{ f.name }}</strong>
            <span class="whitespace-nowrap">{{ quantity(f.kcal) }} ккал</span>
          </div>
          <p>
            <span v-if="f.amount">{{ f.amount }} · </span>
            Б {{ quantity(f.protein) }} · Ж {{ quantity(f.fat) }} · У {{ quantity(f.carbs) }} г
            <template v-if="f.fiber != null"> · Клетчатка {{ quantity(f.fiber) }} г</template>
          </p>
        </li>
      </ul>
    </article>
  </div>
</template>

<style scoped>
.meals { padding: 0 16px; }
.meals article + article, .details li + li { border-top: 1px solid var(--hairline); }
.meal-line { display: flex; width: 100%; gap: 11px; align-items: center; padding: 14px 0; text-align: left; min-height: 74px; }
.meal-line:active { opacity: .7; }
.meal-line[aria-expanded=true] .angle { transform: rotate(180deg); }
.meal-name { flex: 1; min-width: 0; }
.meal-name strong { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; line-height: 1.32; font-weight: 780; }
.meal-name small { color: var(--subtle); font-size: 12px; overflow-wrap: anywhere; }
.cost { font-size: 15px; font-weight: 780; }
.cost span { font-size: 12px; color: var(--subtle); font-weight: 630; }
.angle { margin-left: -6px; color: var(--subtle); transition: transform .18s; }
.food-symbol {
  width: 43px; height: 43px; border-radius: 15px;
  display: grid; place-items: center; color: var(--symbol, var(--accent));
  background: color-mix(in srgb, currentColor 12%, var(--surface));
}
.sky { --symbol: #2984cc; }
.sun { --symbol: #c67a13; }
.rose { --symbol: #dc5d6e; }
.apricot { --symbol: #bf6d3e; }
.green { --symbol: #159972; }
.van-theme-dark .food-symbol { color: color-mix(in srgb, var(--symbol, var(--accent)) 65%, white); }
.details { border-radius: 16px; padding: 1px 14px; margin-bottom: 14px; font-size: 13px; overflow-wrap: anywhere; background: var(--page); }
.details li { padding: 12px 0; }
.details p { margin-top: 4px; color: var(--subtle); }
@media (max-width: 360px) {
  .meals { padding: 0 12px; }
  .meal-line { gap: 8px; }
  .food-symbol { width: 36px; height: 38px; border-radius: 12px; }
  .meal-name strong { font-size: 14px; }
  .cost { font-size: 14px; }
}
</style>
