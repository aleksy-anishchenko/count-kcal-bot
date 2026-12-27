import { createApp } from 'vue'
import { Locale } from 'vant'
import ruRU from 'vant/es/locale/lang/ru-RU'
import '@fontsource-variable/manrope'
// Иконки рисует Lucide. Шрифты Vant с внешнего сервера при первом входе не нужны.
import 'vant/es/style/base.css'
import 'vant/es/loading/index.css'
import 'vant/es/button/index.css'
import 'vant/es/overlay/index.css'
import 'vant/es/popup/index.css'
import 'vant/es/dialog/index.css'
import 'vant/es/toast/index.css'
import './theme.css'
import './diary.css'
import { installTheme } from './theme'
import Onboarding from './pages/Onboarding.vue'

Locale.use('ru-RU', ruRU)
installTheme()
createApp(Onboarding).mount('#app')
