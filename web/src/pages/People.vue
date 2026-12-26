<script setup lang="ts">
import { computed, ref } from 'vue'
import { Search as VanSearch, Button as VanButton } from 'vant'
import { ChevronRight, Search, ShieldCheck, Ban, LockKeyholeOpen, SearchX } from '@lucide/vue'
import { busy, city, clock, commit, confirmChange, data, date } from '../state'
import { ownerId } from '../demo/data'
import Avatar from '../components/Avatar.vue'
import Sheet from '../components/Sheet.vue'
import InviteBanner from '../components/InviteBanner.vue'

const query = ref('')
const filters = [
  { id: 'all', label: 'Все' }, { id: 'active', label: 'Активные' }, { id: 'blocked', label: 'В блоке' },
] as const
const filter = ref<typeof filters[number]['id']>('all')
const people = computed(() => data.value.people.filter(p => p.status === 'active' || p.status === 'blocked'))
const searchKey = (s: string) => s.trim().toLowerCase().replaceAll('ё', 'е')
const found = computed(() => people.value.filter(p =>
  searchKey([p.name, p.handle, p.id].join(' ')).includes(searchKey(query.value))))
const matching = (key: string) => found.value.filter(p => key === 'all' || p.status === key)
const selectedId = ref('')
const selected = computed(() => people.value.find(p => p.id === selectedId.value))
const open = ref(false)

async function toggle() {
  const p = selected.value
  if (!p) return
  const block = p.status === 'active'
  const title = block ? 'Заблокировать доступ?' : 'Вернуть доступ?'
  const message = block ? p.name + ' потеряет доступ к боту. Дневник сохранится.' : p.name + ' снова сможет пользоваться ботом.'
  if (!(await confirmChange(title, message, block ? 'Заблокировать' : 'Разблокировать'))) return
  if (await commit({ kind: block ? 'block' : 'unblock', id: p.id }, block ? 'Доступ закрыт' : 'Доступ восстановлен')) {
    open.value = false
  }
}
</script>

<template>
  <h1>Пользователи</h1>
  <InviteBanner />
  <VanSearch v-model="query" placeholder="Имя, @ник или ID" aria-label="Поиск пользователей" clear-trigger="always">
    <template #left-icon><Search :size="19" /></template>
  </VanSearch>
  <div class="filters" role="group" aria-label="Фильтр по статусу">
    <button v-for="f in filters" :key="f.id" :aria-pressed="filter === f.id" @click="filter = f.id">
      {{ f.label }} <span>{{ matching(f.id).length }}</span>
    </button>
  </div>
  <div v-if="matching(filter).length" class="panel roster">
    <button v-for="p in matching(filter)" :key="p.id" class="person" @click="selectedId = p.id; open = true">
      <Avatar :index="p.avatar" />
      <div class="min-w-0 grow">
        <strong class="truncate">{{ p.name }}</strong>
        <small class="truncate">{{ p.handle }}</small>
      </div>
      <span v-if="p.id === ownerId" class="badge owner"><ShieldCheck :size="13" />Владелец</span>
      <span v-else-if="p.status === 'active'" class="badge good">Активен</span>
      <span v-else class="badge bad">В блоке</span>
      <ChevronRight class="chevron" :size="17" />
    </button>
  </div>
  <div v-else class="empty">
    <SearchX :size="34" /><h2>{{ query ? 'Никого не нашли' : 'Список пуст' }}</h2>
    <button class="text-btn" @click="filter = 'all'; query = ''">Сбросить фильтры</button>
  </div>
  <Sheet v-model="open" title="Профиль">
    <template v-if="selected">
      <div class="identity">
        <Avatar :index="selected.avatar" />
        <h2>{{ selected.name }}</h2>
        <p>{{ selected.handle }}</p>
      </div>
      <dl class="facts">
        <div><dt>Telegram ID</dt><dd>{{ selected.id }}</dd></div>
        <div><dt>Доступ</dt><dd>{{ selected.id === ownerId ? 'Владелец' : selected.status === 'active' ? 'Активен' : 'В блоке' }}</dd></div>
        <div><dt>Дата входа</dt><dd>{{ date(selected.added) }}</dd></div>
        <div><dt>Часовой пояс</dt><dd>{{ city(selected.zone) }} · {{ clock(selected.zone) }}</dd></div>
      </dl>
      <VanButton v-if="selected.id !== ownerId" block round :loading="busy"
        :class="selected.status === 'active' ? 'danger-btn' : 'primary'" @click="toggle">
        <template v-if="selected.status === 'active'"><Ban :size="17" />Заблокировать</template>
        <template v-else><LockKeyholeOpen :size="17" />Разблокировать</template>
      </VanButton>
    </template>
  </Sheet>
</template>
