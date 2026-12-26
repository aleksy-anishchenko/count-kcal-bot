<script setup lang="ts">
import { ref, computed } from 'vue'
import { Link2, Copy, ExternalLink, Plus } from '@lucide/vue'
import { Button as VanButton, showToast } from 'vant'
import { busy, commit, data, dateTime } from '../state'
import Plane from './Plane.vue'
import Sheet from './Sheet.vue'

const open = ref(false)
const created = ref('')
const invite = computed(() => data.value.invites.find(i => i.code === created.value))
const address = computed(() => location.href.split(/[?#]/)[0] + '#/join/' + created.value)
const field = ref<HTMLInputElement>()

async function generate() {
  if (await commit({ kind: 'create' })) created.value = data.value.invites[0].code
}
async function copy() {
  try {
    await navigator.clipboard.writeText(address.value)
    showToast('Ссылка скопирована')
  } catch {
    field.value?.select()
    showToast('Скопируйте выделенную ссылку')
  }
}
</script>

<template>
  <section class="banner">
    <Plane />
    <div class="relative">
      <h2>Пригласить друга</h2>
      <p>Одна ссылка на 24 часа</p>
      <VanButton class="primary" type="primary" round @click="created = ''; open = true">
        <Plus :size="18" :stroke-width="2.5" />Создать ссылку
      </VanButton>
    </div>
  </section>
  <Sheet v-model="open" :title="invite ? 'Ссылка готова' : 'Новое приглашение'">
    <template v-if="!invite">
      <div class="detail"><Link2 /> Одно приглашение для одного человека</div>
      <p class="note">Ссылка действует 24 часа. До активации её можно отозвать во вкладке «Ссылки».</p>
      <p class="note">В демо ссылка работает только в этом браузере и не даёт доступа к боту.</p>
      <VanButton class="primary" block round type="primary" :loading="busy" @click="generate">Создать приглашение</VanButton>
    </template>
    <template v-else>
      <p class="note">Действует до {{ dateTime(invite.expires) }}. Откройте как гость в этом же браузере, чтобы проверить вход.</p>
      <input ref="field" class="copy-url" :value="address" readonly aria-label="Ссылка на приглашение" @click="field?.select()" />
      <VanButton class="primary" block round type="primary" @click="copy"><Copy :size="18" />Скопировать ссылку</VanButton>
      <RouterLink class="text-btn" :to="'/join/' + created" @click="open = false">Открыть как гость <ExternalLink :size="17" /></RouterLink>
      <RouterLink class="text-btn" to="/invites" @click="open = false">Все приглашения</RouterLink>
    </template>
  </Sheet>
</template>
