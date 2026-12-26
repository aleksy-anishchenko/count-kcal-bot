export const cities: Record<string, string> = {
  'Europe/Kaliningrad':'Калининград', 'Europe/Moscow':'Москва', 'Europe/Samara':'Самара',
  'Asia/Yekaterinburg':'Екатеринбург', 'Asia/Omsk':'Омск', 'Asia/Barnaul':'Барнаул',
  'Asia/Novosibirsk':'Новосибирск', 'Asia/Krasnoyarsk':'Красноярск', 'Asia/Irkutsk':'Иркутск',
  'Asia/Yakutsk':'Якутск', 'Asia/Vladivostok':'Владивосток', 'Asia/Magadan':'Магадан',
  'Asia/Kamchatka':'Петропавловск-Камчатский', 'Asia/Almaty':'Алматы', 'Asia/Tbilisi':'Тбилиси',
  'Europe/Minsk':'Минск', 'Europe/Berlin':'Берлин', 'Europe/London':'Лондон', 'Asia/Dubai':'Дубай', UTC:'UTC'
}
export const city = (zone: string) => cities[zone] ?? zone.replaceAll('_', ' ')
