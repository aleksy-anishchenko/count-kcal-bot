<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ index: number }>()
const palette = [
  ['#c5ddff','#302a38','#ffd5af','#4478dc'], ['#ffd4c5','#a54028','#ffdcbd','#593696'],
  ['#ace2d0','#56342c','#eeb283','#1f645e'], ['#e0ceff','#30293c','#fcceac','#8757e9'],
  ['#ffdbaa','#38251d','#bf7855','#30314c'], ['#f9c9da','#ecc054','#ffdec6','#b14069'],
  ['#c0d8ff','#b34b27','#ffd3a5','#3377a6'], ['#b2e3e7','#462b24','#db9867','#218681'],
  ['#ebd3ff','#583644','#f8cb95','#713fbd'], ['#fcdfb5','#5f3024','#e8a47f','#be5047'],
  ['#bcebd7','#342736','#eeb58c','#1d896b'],
]
const c = computed(() => palette[props.index % palette.length])
const long = computed(() => [1,3,5,7,8,9].includes(props.index))
</script>

<template>
  <svg class="avatar" viewBox="0 0 64 64" aria-hidden="true">
    <rect width="64" height="64" :fill="c[0]" />
    <g :fill="c[1]">
      <circle v-if="[3,7,9].includes(index)" cx="40" cy="12" r="10" />
      <path v-if="long" d="M10 55Q17 44 14 29C13 2 50 0 50 27Q48 42 57 53Q37 63 10 55Z" />
      <path v-else d="M16 34C14 26 12 22 17 17L15 10L21 12Q24 6 36 9Q54 11 48 32L43 41H21Z" />
    </g>
    <path d="M6 67Q7 49 32 48Q56 49 59 67Z" :fill="c[3]" />
    <path d="M26 40L25 51Q32 59 39 51L38 40" :fill="c[2]" />
    <path d="M26 43L38 42L38 47Q31 51 26 48Z" fill="#6a291c" opacity=".19" />
    <g :fill="c[2]">
      <circle cx="18" cy="33" r="4" /><circle cx="46" cy="33" r="4" />
      <rect x="18" y="13" width="28" height="33" rx="14" />
    </g>
    <path :d="long ? 'M15 30Q12 10 33 10Q50 11 48 31Q39 28 34 17Q30 24 15 30Z' : 'M16 28L15 19L25 12L37 10L47 15L48 31L42 20Q30 24 21 20Z'" :fill="c[1]" />
    <path v-if="[2,6].includes(index)" d="M18 32Q24 41 28 38T37 38Q42 40 46 32Q46 48 32 48Q20 48 18 32Z" :fill="c[1]" />
    <path d="M26 30v2m12-2v2" stroke="#291e27" stroke-width="2.6" stroke-linecap="round" />
    <path d="M29 39q3 3 6 0" fill="none" stroke-linecap="round" stroke-width="1.6" :stroke="[2,6].includes(index) ? '#fff' : '#934432'" />
    <g v-if="[0,5,10].includes(index)" fill="none" stroke="#2b2838" stroke-width="1.8">
      <circle cx="25" cy="31" r="6" /><circle cx="39" cy="31" r="6" /><path d="M31 31h2" />
    </g>
  </svg>
</template>
