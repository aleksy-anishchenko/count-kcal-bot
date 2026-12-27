<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { UsersRound, Inbox, Link2, Settings2, ShieldCheck, FlaskConical, RefreshCw } from '@lucide/vue'
import logo from './diary-logo.svg?inline'
import { Loading as VanLoading, showToast } from 'vant'
import { failed, loading, me, now, pending, refresh, role } from './state'
import { storageKey } from './demo/api'
import { host } from './theme'
import Avatar from './components/Avatar.vue'

const router = useRouter()
const route = useRoute()
const admin = computed(() => role.value === 'owner' && !route.path.startsWith('/join/'))
const sections = computed(() => [
  ...(admin.value ? [
    { to: '/users', name: 'Люди', icon: UsersRound, count: 0 },
    { to: '/requests', name: 'Заявки', icon: Inbox, count: pending.value.length },
    { to: '/invites', name: 'Ссылки', icon: Link2, count: 0 },
  ] : [{ to: '/join', name: 'Мой доступ', icon: ShieldCheck, count: 0 }]),
  { to: '/settings', name: 'Настройки', icon: Settings2, count: 0 },
])
const canView = computed(() => !route.meta.admin || admin.value)
watch([() => route.path, role], () => {
  if (route.path.startsWith('/join/')) role.value = 'guest'
  if (!canView.value) void router.replace(role.value === 'guest' ? '/join' : '/settings')
  if (route.path === '/users' || route.path === '/join') host?.BackButton?.hide()
  else host?.BackButton?.show()
}, { immediate: true })

function sync(event: StorageEvent) {
  // Изменения в другой вкладке только читаем, чтобы обе вкладки не меняли зону по кругу.
  if (event.key === storageKey) void refresh(false, false)
}
async function reset() {
  await refresh(true)
  if (failed.value) showToast('Разрешите хранение данных в браузере')
}
const timer = setInterval(() => { now.value = Date.now() }, 15000)
onMounted(() => {
  window.addEventListener('storage', sync)
  host?.BackButton?.onClick(() => router.back())
  void router.isReady().then(() => refresh())
})
onUnmounted(() => {
  window.removeEventListener('storage', sync)
  clearInterval(timer)
})
</script>

<template>
  <div class="shell">
    <header class="brand flex items-center">
      <img class="logo" :src="logo" alt="" />
      <span class="brand-text">Дневник калорий</span>
      <RouterLink class="demo" to="/settings" aria-label="Настройки демонстрации"><FlaskConical :size="13" /> Демо</RouterLink>
      <RouterLink to="/settings" class="phone-profile ml-auto" aria-label="Профиль">
        <Avatar :index="me?.avatar ?? 8" />
      </RouterLink>
    </header>
    <nav class="navigation" aria-label="Разделы">
      <RouterLink v-for="s of sections" :key="s.to" :to="s.to" class="nav-link" :class="{ 'router-link-active': s.to === '/join' && route.path.startsWith('/join/') }">
        <span class="relative">
          <component :is="s.icon" :size="22" />
          <span v-if="s.count" class="count">{{ s.count }}</span>
        </span>
        {{ s.name }}
      </RouterLink>
    </nav>
    <RouterLink class="desktop-profile" to="/settings">
      <Avatar :index="me?.avatar ?? 8" />
      <div><strong>{{ me?.name ?? 'Саша Белова' }}</strong><small>{{ role === 'owner' ? 'Владелец' : me?.status === 'active' ? 'Участник' : 'Гость' }}</small></div>
    </RouterLink>
    <main>
      <div v-if="loading" class="empty" role="status"><VanLoading color="var(--primary)">Загрузка</VanLoading></div>
      <section v-else-if="failed" class="empty" role="alert">
        <h2>Не удалось открыть демо</h2>
        <p>Проверьте доступ к локальному хранилищу браузера.</p>
        <button class="text-btn" @click="refresh()"><RefreshCw :size="17" />Повторить</button>
        <button class="text-btn" @click="reset">Сбросить тестовые данные</button>
      </section>
      <RouterView v-else-if="canView" />
    </main>
  </div>
</template>
