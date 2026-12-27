<script setup lang="ts">
import { Popup as VanPopup } from 'vant'
import { X } from '@lucide/vue'
import { onMounted, onUnmounted } from 'vue'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ title: string; locked?: boolean }>()
function escape(e: KeyboardEvent) {
  if (!props.locked && e.key === 'Escape' && !document.querySelector('.van-dialog')?.getClientRects().length) open.value = false
}
onMounted(() => document.addEventListener('keydown', escape))
onUnmounted(() => document.removeEventListener('keydown', escape))
</script>

<template>
  <VanPopup v-model:show="open" :close-on-click-overlay="!locked" :close-on-popstate="!locked"
    position="bottom" round teleport="body" class="sheet" :aria-label="title">
    <div class="sheet-head flex items-center justify-between gap-3">
      <h2>{{ title }}</h2>
      <button class="icon-btn" aria-label="Закрыть" :disabled="locked" @click="open = false"><X :size="21" /></button>
    </div>
    <slot />
  </VanPopup>
</template>
