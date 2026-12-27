<script setup lang="ts">
import { ref, watch } from 'vue'
import { Button as VanButton } from 'vant'
import type { Visibility } from '../api'
import { displayedMetrics } from '../metrics'
import Sheet from './Sheet.vue'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ visible: Visibility; saving: boolean; error: string }>()
defineEmits<{ save: [visible: Visibility] }>()
const draft = ref({ ...props.visible })
watch(open, shown => {
  if (shown) draft.value = { ...props.visible }
})
</script>

<template>
  <Sheet v-model="open" title="Показатели на экране" :locked="saving">
    <form @submit.prevent="$emit('save', { ...draft })">
      <p class="note">Выберите, что показывать над записями в дневнике. Скрытые показатели и их цели сохранятся.</p>
      <label v-for="item of displayedMetrics" :key="item.key">
        <component :is="item.icon" :size="19" :color="'var(--' + item.key + ')'" aria-hidden="true" />
        {{ item.name }}
        <input v-model="draft[item.key]" type="checkbox" :disabled="saving" />
      </label>
      <p v-if="error" role="alert" class="note">{{ error }}</p>
      <VanButton class="primary mt-4" native-type="submit" round block :loading="saving">Сохранить</VanButton>
    </form>
  </Sheet>
</template>

<style scoped>
.note { font-size: 13px; margin: -8px 0 12px; }
label { display: flex; align-items: center; gap: 10px; min-height: 51px; cursor: pointer; font-weight: 720; }
label + label { border-top: 1px solid var(--line); }
input { appearance: none; margin-left: auto; width: 46px; height: 28px; padding: 3px; border-radius: 20px; cursor: pointer; background: color-mix(in srgb, var(--muted) 50%, var(--surface)); }
input::before { content: ''; display: block; width: 22px; height: 22px; border-radius: 50%; background: white; box-shadow: 0 1px 3px #0002; }
input:checked { background: var(--primary); }
input:checked::before { transform: translateX(18px); }
input:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
[role=alert] { color: var(--danger); margin: 8px 0 0; }
@media (prefers-reduced-motion: no-preference) { input::before { transition: transform .18s; } }
</style>
