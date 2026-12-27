<script setup lang="ts">
import { ref, watch } from 'vue'
import { Button as VanButton } from 'vant'
import { dateLabel } from '../diary'
import Sheet from './Sheet.vue'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ day: string; steps: number | null; saving: boolean; error: string }>()
const emit = defineEmits<{ save: [day: string, steps: number | null] }>()
const value = ref('')
const date = ref('')
const invalid = ref(false)
const canClear = ref(false)

watch(open, shown => {
  if (!shown) return
  // Если во время ввода наступит полночь, сохраняем шаги за исходную дату.
  date.value = props.day
  value.value = props.steps?.toString() ?? ''
  canClear.value = props.steps !== null
  invalid.value = false
})

function submit() {
  const clean = value.value.trim().replace(/[\s\u00a0]/g, '')
  invalid.value = !/^\d{1,6}$/.test(clean)
  if (!invalid.value) emit('save', date.value, Number(clean))
}
</script>

<template>
  <Sheet v-model="open" title="Шаги" :locked="saving">
    <form @submit.prevent="submit">
      <label for="steps-done">Шаги за день</label>
      <input id="steps-done" v-model="value" type="text" inputmode="numeric" autocomplete="off"
        :disabled="saving" placeholder="Например, 6 420" @input="invalid = false">
      <p v-if="invalid || error" role="alert" class="note">{{ invalid ? 'Введите целое число от 0 до 999 999.' : error }}</p>
      <p v-if="date" class="note">Укажите итог за {{ dateLabel(date, { day: 'numeric', month: 'long', year: 'numeric' }) }}.
        Новое значение заменит предыдущее. Калории за шаги не вычитаются.</p>
      <VanButton class="primary" native-type="submit" round block :loading="saving">Сохранить</VanButton>
      <button v-if="canClear" type="button" class="text-btn" :disabled="saving" @click="emit('save', date, null)">Убрать запись о шагах</button>
    </form>
  </Sheet>
</template>

<style scoped>
label { font-weight: 720; }
input { font-size: 19px; font-weight: 750; padding: 14px; border-radius: 14px; margin-top: 9px; width: 100%; background: var(--page); }
input:focus { outline: 2px solid var(--accent); }
[role=alert] { color: var(--danger); }
</style>
