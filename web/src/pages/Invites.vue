<script setup lang="ts">
import { Link2, Link2Off, Clock3, CircleCheck } from '@lucide/vue'
import { busy, commit, confirmChange, data, dateTime, now } from '../state'
import { inviteStatus } from '../types'
import InviteBanner from '../components/InviteBanner.vue'

const states = {
  ready: { label: 'Активна', icon: Link2 }, expired: { label: 'Истекла', icon: Clock3 },
  revoked: { label: 'Отозвана', icon: Link2Off }, used: { label: 'Использована', icon: CircleCheck },
}
async function revoke(code: string) {
  if (await confirmChange('Отозвать ссылку?', 'Получить доступ по этой ссылке больше не получится.', 'Отозвать')) {
    await commit({ kind: 'revoke', code }, 'Ссылка отозвана')
  }
}
</script>

<template>
  <h1>Приглашения</h1>
  <InviteBanner />
  <p class="note">Скопировать ссылку можно только при создании. В демо она работает в этом браузере.</p>
  <section class="panel">
    <article v-for="(invite, i) of data.invites" :key="invite.code" class="row">
      <span :class="['token', { live: inviteStatus(invite, now) === 'ready' }]">
        <component :is="states[inviteStatus(invite, now)].icon" :size="21" />
      </span>
      <div class="grow min-w-0">
        <strong>Ссылка №{{ data.invites.length - i }}</strong>
        <small>{{ states[inviteStatus(invite, now)].label }} · {{ inviteStatus(invite, now) === 'ready' ? 'до ' + dateTime(invite.expires) : dateTime(invite.created) }}</small>
      </div>
      <button v-if="inviteStatus(invite, now) === 'ready'" class="revoke" :disabled="busy" @click="revoke(invite.code)">Отозвать</button>
    </article>
  </section>
</template>
