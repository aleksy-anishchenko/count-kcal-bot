<script setup lang="ts">
import { ref } from 'vue'
import { Button as VanButton, showConfirmDialog, showToast } from 'vant'
import { Check, Copy, Link2, Plus } from '@lucide/vue'
import { api, AppError, type Invite } from '../api'

const props = defineProps<{ initial: Invite[]; session: string }>()
const emit = defineEmits<{ expired: [] }>()
const invites = ref(props.initial)
const creating = ref(false)
const created = ref<{ id: number; url: string }>()
const field = ref<HTMLInputElement>()
const error = ref('')

async function update(item?: Invite) {
  if (creating.value) return
  if (item) {
    const used = item.usedBy !== null
    try {
      await showConfirmDialog({
        title: used ? 'Закрыть доступ по приглашению?' : 'Отозвать ссылку?',
        message: used ? 'Дневник сохранится. Если участник также в списке разрешённых, доступ через этот список останется.'
          : 'Друг больше не сможет войти по этой ссылке.',
        cancelButtonText: 'Отмена', confirmButtonText: used ? 'Закрыть доступ' : 'Отозвать',
        confirmButtonColor: 'var(--danger)',
      })
    } catch { return }
  }
  creating.value = true
  error.value = ''
  try {
    if (item) {
      invites.value = (await api.revoke(props.session, item)).invites
      if (created.value?.id === item.id) created.value = undefined
    } else {
      const result = await api.create(props.session)
      invites.value = result.invites
      created.value = { id: result.id, url: result.url }
    }
  } catch (e) {
    if (e instanceof AppError && ['auth', 'private'].includes(e.message)) emit('expired')
    else if (e instanceof AppError && e.message === 'changed') error.value = 'Статус ссылки изменился. Откройте приложение заново, чтобы проверить доступ.'
    else error.value = 'Не удалось подтвердить действие. Откройте приложение заново, чтобы проверить список.'
  } finally {
    creating.value = false
  }
}

async function copy() {
  if (!created.value) return
  try {
    await navigator.clipboard.writeText(created.value.url)
    showToast('Ссылка скопирована')
  } catch {
    field.value?.select()
    showToast('Скопируйте выделенную ссылку')
  }
}
</script>

<template>
  <section>
    <h2 class="section-title">Пригласить друга</h2>
    <p class="note">Одна ссылка для одного человека на 24 часа. Скопируйте её сразу после создания.</p>
    <VanButton v-if="!created" class="primary" block round :loading="creating" @click="update()">
      <Plus :size="19" /> Создать ссылку
    </VanButton>
    <div v-else class="panel card">
      <input ref="field" class="copy-url" :value="created.url" aria-label="Ссылка на приглашение" readonly @click="field?.select()" />
      <VanButton block class="primary" @click="copy"><Copy :size="17" /> Скопировать ссылку</VanButton>
      <button class="text-btn" @click="created = undefined">Готово</button>
    </div>
    <p v-if="error" class="note" role="alert">{{ error }}</p>
    <div v-if="invites.length" class="panel mt-4">
      <article v-for="item of invites" :key="item.id" class="row">
        <span class="token live"><component :is="item.usedBy ? Check : Link2" :size="19" /></span>
        <div class="grow min-w-0">
          <strong>Ссылка №{{ item.id }}</strong>
          <small v-if="item.usedBy" class="wrap-anywhere">ID {{ item.usedBy }}</small>
          <small v-else>До {{ new Date(item.expires).toLocaleString('ru', { dateStyle: 'short', timeStyle: 'short' }) }}</small>
        </div>
        <button class="revoke" :disabled="creating" @click="update(item)">{{ item.usedBy ? 'Закрыть доступ' : 'Отозвать' }}</button>
      </article>
    </div>
  </section>
</template>
