<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Button as VanButton } from 'vant'
import { busy, city, clock, commit, data, dateTime, me, now } from '../state'
import { inviteStatus } from '../types'
import Plane from '../components/Plane.vue'

const route = useRoute()
const router = useRouter()
const code = computed(() => String(route.params.code ?? ''))
const invite = computed(() => data.value.invites.find(i => i.code === code.value))
const status = computed(() => {
  if (me.value?.status === 'blocked') return 'blocked'
  if (code.value) {
    const link = invite.value
    if (!link) return 'invalid'
    const state = inviteStatus(link, now.value)
    if (state !== 'ready') return state
    return me.value?.status === 'active' ? 'active' : 'ready'
  }
  return me.value?.status ?? 'guest'
})
const labels = {
  blocked: ['Доступ закрыт', 'Свяжитесь с владельцем бота.'],
  invalid: ['Ссылка не найдена', 'Тестовое приглашение работает в том браузере, где его создали.'],
  expired: ['Срок ссылки истёк', 'Попросите владельца прислать новую ссылку.'],
  revoked: ['Приглашение отозвано', 'Владелец отменил эту ссылку.'],
  used: ['Ссылка уже использована', 'Каждая ссылка даёт доступ один раз.'],
  ready: ['Вас пригласили вести дневник', 'При входе часовой пояс определится автоматически по устройству.'],
  guest: ['Добро пожаловать!', 'Для входа понадобится приглашение или одобрение владельца.'],
  pending: ['Заявка отправлена', 'Владелец рассмотрит её в разделе «Заявки».'],
  declined: ['Заявка отклонена', 'Обратитесь к владельцу за приглашением.'],
  active: ['Доступ открыт', 'Теперь можно написать боту, что вы съели, или отправить фото блюда.'],
}
async function accept() {
  if (await commit({ kind: 'accept', code: code.value })) {
    await router.replace('/join')
  }
}
</script>

<template>
  <section class="panel welcome">
    <Plane />
    <h1>{{ labels[status][0] }}</h1>
    <p class="note">{{ labels[status][1] }}</p>
    <template v-if="status === 'active' && me">
      <strong class="accent tabular-nums">{{ city(me.zone) }} · {{ clock(me.zone) }}</strong>
      <small>{{ me.autoZone ? 'Часовой пояс устройства' : 'Часовой пояс выбран вручную' }}</small>
    </template>
    <template v-else-if="status === 'ready' && invite">
      <p class="note">Действует до {{ dateTime(invite.expires) }}</p>
      <VanButton class="primary" block round :loading="busy" @click="accept">Принять приглашение</VanButton>
    </template>
    <VanButton v-else-if="status === 'guest'" block round class="primary" :loading="busy" @click="commit({ kind: 'request' })">Запросить доступ</VanButton>
    <RouterLink v-else-if="code" class="text-btn" to="/join">Мой доступ</RouterLink>
    <RouterLink v-else class="text-btn" to="/settings">Мои настройки</RouterLink>
  </section>
  <p class="note text-center">Демонстрация · {{ me?.name ?? 'Саша Белова' }}<br>Демо не выдаёт доступ к настоящему боту.</p>
</template>
