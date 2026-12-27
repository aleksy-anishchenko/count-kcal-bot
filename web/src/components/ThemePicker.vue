<script setup lang="ts">
import { Moon, Smartphone, Sun } from '@lucide/vue'
import { theme } from '../theme'

const options = [
  { id: 'system', label: 'Авто', icon: Smartphone },
  { id: 'light', label: 'Светлая', icon: Sun },
  { id: 'dark', label: 'Тёмная', icon: Moon },
] as const
</script>

<template>
  <div class="paper appearance">
    <h2 id="theme-title">Тема оформления</h2>
    <div class="choices" role="radiogroup" aria-labelledby="theme-title">
      <label v-for="item of options" :key="item.id">
        <input v-model="theme" type="radio" name="theme" :value="item.id" />
        <span><component :is="item.icon" :size="17" aria-hidden="true" />{{ item.label }}</span>
      </label>
    </div>
  </div>
</template>

<style scoped>
.appearance { padding: 16px; margin-bottom: 14px; }
.appearance h2 { font-size: 15px; font-weight: 760; letter-spacing: -.01em; margin-bottom: 12px; }
.choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 4px; background: var(--page); border-radius: 16px; }
label { position: relative; }
input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
span {
  display: flex; align-items: center; justify-content: center; gap: 6px; min-height: 40px;
  color: var(--subtle); font-size: 13px; font-weight: 710; border-radius: 12px;
}
input:checked + span { background: var(--primary); color: white; box-shadow: 0 2px 6px #5733bc25; }
input:focus-visible + span { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (max-width: 360px) {
  .appearance { padding: 14px 12px; }
  span { font-size: 12px; gap: 4px; }
}
</style>
