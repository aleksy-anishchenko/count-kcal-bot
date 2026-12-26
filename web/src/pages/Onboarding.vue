<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Button as VanButton, Loading as VanLoading } from 'vant'
import { Clock3, Flame, LockKeyhole, MessageCircle, RefreshCw } from '@lucide/vue'
import { api, AppError, type Login } from '../api'
import { city } from '../cities'
import { host } from '../theme'
import OwnerInvites from '../components/OwnerInvites.vue'
import Plane from '../components/Plane.vue'

const login = ref<Login>()
const zone = ref('')
const error = ref('')
const id = ref<number>()
const busy = ref(false)
const now = ref(Date.now())
const timer = setInterval(() => { now.value = Date.now() }, 15_000)
onUnmounted(() => clearInterval(timer))

const time = computed(() => new Date(now.value).toLocaleTimeString('ru', {
  timeZone: zone.value, hour: '2-digit', minute: '2-digit',
}))
const errors: Record<string, [string, string]> = {
  outside: ['Откройте в Telegram', 'Перейдите по ссылке-приглашению или нажмите «Открыть Mini App» в чате с ботом.'],
  auth: ['Нужен повторный вход', 'Закройте приложение и откройте его заново из Telegram.'],
  private: ['Нужно приглашение', 'Попросите владельца прислать персональную ссылку и откройте её в Telegram.'],
  invite: ['Ссылка недоступна', 'Возможно, она уже использована, отозвана или истекла. Попросите владельца прислать новую.'],
  timeZone: ['Не удалось определить время', 'Проверьте часовой пояс на устройстве и попробуйте ещё раз.'],
  server: ['Нет связи с дневником', 'Проверьте интернет и повторите вход.'],
}
const issue = computed(() => errors[error.value] ?? errors.server)

async function connect() {
  if (busy.value) return
  if (!host?.initData) { error.value = 'outside'; return }
  busy.value = true
  error.value = ''
  id.value = undefined
  try {
    if (login.value?.status === 'invited') {
      login.value = await api.accept(login.value.session)
    } else {
      zone.value = Intl.DateTimeFormat().resolvedOptions().timeZone
      if (!zone.value) throw new AppError('timeZone')
      login.value = await api.open(host.initData, zone.value)
    }
  } catch (e) {
    error.value = e instanceof AppError ? e.message : 'server'
    if (e instanceof Error && typeof e.cause === 'number') id.value = e.cause
  } finally {
    busy.value = false
  }
}
onMounted(connect)

function openChat() {
  if (login.value?.status !== 'ready') return
  if (host?.openTelegramLink) {
    host.openTelegramLink(login.value.chatUrl)
    host.close?.()
  } else location.assign(login.value.chatUrl)
}
</script>

<template>
  <main class="entry-page">
    <header class="brand flex items-center">
      <span class="logo"><Flame :size="23" /></span><span class="brand-text">Ккал</span>
      <span class="ml-auto">Дневник питания</span>
    </header>
    <section v-if="error" class="empty" role="alert">
      <LockKeyhole :size="32" />
      <h2>{{ issue[0] }}</h2>
      <p class="note">{{ issue[1] }}</p>
      <small v-if="id">Ваш Telegram ID {{ id }}</small>
      <button v-if="['timeZone','server'].includes(error)" class="text-btn" @click="connect"><RefreshCw :size="17" />Повторить</button>
    </section>
    <section v-else-if="!login" class="empty" role="status"><VanLoading color="var(--primary)">Открываем дневник</VanLoading></section>
    <template v-else>
      <section class="panel welcome">
        <Plane />
        <h1>{{ login.status === 'ready' ? 'Доступ открыт' : 'Вас пригласили в «Ккал»' }}</h1>
        <p v-if="login.status === 'ready'" class="note">Напишите боту, что съели, или отправьте фото. Если открываете чат впервые, нажмите «Старт».</p>
        <p v-else class="note">Ведите дневник питания в чате. Бот посчитает калории, белки, жиры и углеводы.</p>
        <div class="time-row"><Clock3 :size="18" />{{ city(zone) }} · {{ time }}</div>
        <small>Местное время устройства</small>
        <VanButton v-if="login.status === 'invited'" class="primary" round block :loading="busy" @click="connect">
          Принять приглашение
        </VanButton>
        <VanButton v-else class="primary" round block @click="openChat"><MessageCircle :size="18" />Перейти в чат</VanButton>
      </section>
      <p class="note text-center">Для оценки калорий бот может передавать текст и фотографии еды в DeepSeek.</p>
      <OwnerInvites v-if="login.status === 'ready' && login.session && login.invites" :session="login.session"
        :initial="login.invites" @expired="error = 'auth'" />
    </template>
  </main>
</template>

<style scoped>
.entry-page {
  max-width: 500px;
  margin: auto;
  padding: calc(20px + var(--top)) var(--pad) calc(24px + var(--bottom));
}
.brand > span:last-child { color: var(--muted); font-size: 13px; }
.time-row { display: flex; align-items: center; gap: 7px; color: var(--accent); font-weight: 780; margin-bottom: 4px; }
.welcome .note { max-width: 330px; }
.welcome .van-button { margin-top: 22px; }
.entry-page > .note { font-size: 13px; }
</style>
