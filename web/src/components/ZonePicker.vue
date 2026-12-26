<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Search } from '@lucide/vue'
import { Search as VanSearch } from 'vant'
import { busy, cities, city, clock, commit, me } from '../state'
import { deviceZone } from '../demo/api'
import Sheet from './Sheet.vue'

const open = defineModel<boolean>({ required: true })
const query = ref('')
const device = deviceZone()
const zones = [...new Set([device, ...Object.keys(cities), ...(Intl.supportedValuesOf?.('timeZone') ?? [])])]
const matches = computed(() => {
  const q = query.value.toLowerCase().trim()
  return zones.filter(zone => [city(zone), zone, zone.replaceAll('_', ' ')].join(' ').toLowerCase().includes(q))
})
watch(open, () => { query.value = '' })

async function choose(zone: string | null) {
  if (me.value && await commit({ kind: 'zone', id: me.value.id, zone }, 'Часовой пояс сохранён')) {
    open.value = false
  }
}
</script>

<template>
  <Sheet v-model="open" title="Часовой пояс">
    <VanSearch v-model="query" placeholder="Город или Asia/Barnaul" aria-label="Поиск города">
      <template #left-icon><Search :size="19" /></template>
    </VanSearch>
    <div v-if="open" class="zone-list">
      <button v-if="!query.trim()" class="row" :disabled="busy" @click="choose(null)">
        <span class="grow min-w-0">
          <strong>Автоматически</strong>
          <small>По устройству · {{ city(device) }}</small>
        </span>
        <Check v-if="me?.autoZone" class="accent" :size="18" aria-label="Выбрано" />
        <span class="tabular-nums">{{ clock(device) }}</span>
      </button>
      <button v-for="zone of matches.slice(0, 30)" :key="zone" class="row" :disabled="busy" @click="choose(zone)">
        <span class="grow min-w-0">
          <strong>{{ city(zone) }}</strong>
        </span>
        <Check v-if="!me?.autoZone && zone === me?.zone" class="accent" :size="18" aria-label="Выбрано" />
        <span class="tabular-nums">{{ clock(zone) }}</span>
      </button>
      <p v-if="!matches.length" class="note">Город не найден. Попробуйте название на английском или ближайший крупный город.</p>
      <p v-else-if="matches.length > 30" class="note">Показаны первые 30 городов. Для остальных используйте поиск.</p>
    </div>
  </Sheet>
</template>
