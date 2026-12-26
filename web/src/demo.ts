import { createApp } from 'vue'
import { createRouter, createWebHashHistory } from 'vue-router'
import { Locale } from 'vant'
import ruRU from 'vant/es/locale/lang/ru-RU'
import '@fontsource-variable/manrope'
import 'vant/lib/index.css'
import './theme.css'
import App from './App.vue'
import People from './pages/People.vue'
import Requests from './pages/Requests.vue'
import Invites from './pages/Invites.vue'
import Settings from './pages/Settings.vue'
import Welcome from './pages/Welcome.vue'
import { installTheme } from './theme'

Locale.use('ru-RU', ruRU)
installTheme()

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/users' },
    { path: '/users', component: People, meta: { admin: true } },
    { path: '/requests', component: Requests, meta: { admin: true } },
    { path: '/invites', component: Invites, meta: { admin: true } },
    { path: '/settings', component: Settings },
    { path: '/join/:code?', component: Welcome },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  scrollBehavior: (_, __, saved) => saved ?? { top: 0 },
})

createApp(App).use(router).mount('#app')
