<script setup lang="ts">
import { Button as VanButton } from 'vant'
import { Check, CheckCheck, X } from '@lucide/vue'
import { busy, commit, confirmChange, dateTime, pending } from '../state'
import type { Person } from '../types'
import Avatar from '../components/Avatar.vue'

async function decide(person: Person, allow: boolean) {
  if (!allow && !await confirmChange('Отклонить заявку?', person.name + ' не получит доступ к боту.', 'Отклонить')) return
  await commit({ kind: allow ? 'approve' : 'decline', id: person.id }, allow ? 'Доступ открыт' : 'Заявка отклонена')
}
</script>

<template>
  <h1>Заявки</h1>
  <p class="lead">Кто хочет получить доступ к боту</p>
  <div v-if="!pending.length" class="empty">
    <CheckCheck :size="38" /><h2>Все заявки рассмотрены</h2>
    <p>Здесь появятся новые запросы на доступ.</p>
  </div>
  <article v-for="p in pending" :key="p.id" class="panel card">
    <div class="flex items-center gap-3">
      <Avatar :index="p.avatar" />
      <div><strong>{{ p.name }}</strong><small>{{ p.handle }} · {{ dateTime(p.added) }}</small></div>
    </div>
    <div class="mt-4 flex gap-2">
      <VanButton round block type="primary" class="primary" :disabled="busy" @click="decide(p, true)"><Check :size="17" />Одобрить</VanButton>
      <VanButton round block class="soft-btn" :disabled="busy" @click="decide(p, false)"><X :size="17" />Отклонить</VanButton>
    </div>
  </article>
</template>
