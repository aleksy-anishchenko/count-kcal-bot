<script setup lang="ts">
import { Popup as VanPopup } from 'vant'
import { X } from '@lucide/vue'
import { onMounted, onUnmounted } from 'vue'

const open = defineModel<boolean>({ required: true })
defineProps<{ title: string }>()
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape' && !document.querySelector('.van-dialog')?.getClientRects().length) open.value = false
}
onMounted(() => document.addEventListener('keydown', escape))
onUnmounted(() => document.removeEventListener('keydown', escape))
</script>

<template>
  <VanPopup v-model:show="open" position="bottom" round teleport="body" class="sheet" :aria-label="title">
    <div class="sheet-head flex items-center justify-between gap-3">
      <h2>{{ title }}</h2>
      <button class="icon-btn" aria-label="Закрыть" @click="open = false"><X :size="21" /></button>
    </div>
    <slot />
  </VanPopup>
</template>
