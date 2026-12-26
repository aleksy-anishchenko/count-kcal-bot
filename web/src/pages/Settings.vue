<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ChevronRight, Clock3, FlaskConical, Monitor, Moon, RotateCcw, Sun } from '@lucide/vue'
import { busy, city, clock, confirmChange, me, refresh, role } from '../state'
import { theme } from '../theme'
import Avatar from '../components/Avatar.vue'
import ZonePicker from '../components/ZonePicker.vue'

const router = useRouter()
const picking = ref(false)
const themes = [
  { id: 'system', label: 'Авто', icon: Monitor },
  { id: 'light', label: 'Светлая', icon: Sun },
  { id: 'dark', label: 'Тёмная', icon: Moon },
] as const
const roles = { owner: 'Владелец', participant: 'Участник', guest: 'Гость' }

function switchRole(id: keyof typeof roles) {
  role.value = id
  void router.replace({ owner: '/users', guest: '/join', participant: '/settings' }[id])
}
async function reset() {
  if (!await confirmChange('Сбросить демо?', 'Вернутся исходные пользователи, заявки и ссылки в этом браузере.', 'Сбросить')) return
  await refresh(true)
  switchRole('owner')
}
</script>

<template>
  <h1>Мои настройки</h1>
  <div class="panel">
    <div class="row">
      <Avatar :index="me?.avatar ?? 8" />
      <div>
        <strong>{{ me?.name ?? 'Саша Белова' }}</strong>
        <small>{{ me?.handle ?? '@sasha_demo' }}</small>
      </div>
    </div>
    <button v-if="me?.status === 'active'" class="row" @click="picking = true">
      <Clock3 class="accent" :size="23" />
      <span class="grow"><small>Часовой пояс · {{ me.autoZone ? 'авто' : 'вручную' }}</small><strong>{{ city(me.zone) }} · {{ clock(me.zone) }}</strong></span>
      <ChevronRight class="chevron" :size="18" />
    </button>
    <RouterLink v-else to="/join" class="row">
      <strong class="grow">{{ me?.status === 'blocked' ? 'Доступ закрыт' : 'Мой доступ' }}</strong>
      <ChevronRight class="chevron" :size="18" />
    </RouterLink>
  </div>
  <p v-if="me?.status === 'active'" class="note">В полночь по местному времени начинается новый день в дневнике. В демо меняется только время на экране.</p>
  <h2 class="section-title">Оформление</h2>
  <div class="options" role="group" aria-label="Тема">
    <button v-for="t of themes" :key="t.id" :aria-pressed="theme === t.id" @click="theme = t.id">
      <component :is="t.icon" :size="16" />{{ t.label }}
    </button>
  </div>
  <h2 class="section-title"><FlaskConical :size="19" />Демонстрация</h2>
  <p class="note">Выберите, от чьего имени открыть демо. Изменения хранятся в этом браузере и не влияют на доступ к боту.</p>
  <div class="options" role="group" aria-label="Тестовая роль">
    <button v-for="(label, id) of roles" :key="id" :aria-pressed="role === id" :disabled="busy" @click="switchRole(id)">{{ label }}</button>
  </div>
  <p v-if="role === 'guest' && me?.status === 'active'" class="note">Тестовый гость уже получил доступ. Чтобы пройти первый вход заново, сбросьте демо.</p>
  <button class="text-btn mt-3" :disabled="busy" @click="reset"><RotateCcw :size="16" />Сбросить демо</button>
  <ZonePicker v-model="picking" />
</template>
