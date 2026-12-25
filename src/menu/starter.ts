import { transaction } from '../db/connection.ts';
import { readIndex, storeCard, storeIndex } from './cache.ts';
import type { MenuCard } from './types.ts';

// Минимальная копия на время самой первой загрузки или недоступности сайта.
// Никогда не подмешиваем эти блюда в загруженное меню и не обновляем им дату.
const prefix = 'https://vilka-lozhka.ru/catalog/detail/';
const dishes: (MenuCard & { category: string })[] = [
  {
    name: 'Филе минтая «Нежное»', category: 'Горячие блюда', url: prefix + 'file-mintaya-nezhnoe-2521-32051/',
    portion: 85, unit: 'g', kcal: 90, protein: 22.5, fat: 1.2, carbs: 3.2,
  },
  {
    name: 'Минтай запеченный с грибами', category: 'Горячие блюда', url: prefix + 'menu-87466d84c212fb698efa69f5/',
    portion: 125, unit: 'g', kcal: 277.37, protein: 19.5, fat: 21.37, carbs: 2,
  },
  {
    name: 'Котлета паровая минтай судак', category: 'Горячие блюда',
    url: prefix + 'kotleta-parovaya-mintay-sudak-90747-37150/',
    portion: 80, unit: 'g', kcal: 351.8, protein: 13.3, fat: 11.1, carbs: 12.6,
  },
  {
    name: 'Салат Цезарь с курицей домашнего копч.', category: 'Салаты',
    url: prefix + 'salat-tsezar-s-kuritsey-domashnego-kopcheniya-4981-35489/',
    portion: 130, unit: 'g', kcal: 270, protein: 8.5, fat: 21, carbs: 11,
  },
  {
    name: 'Картофельное пюре со сливочным маслом', category: 'Гарниры',
    url: prefix + 'kartofelnoe-pyure-so-slivochnym-maslom-173-279/',
    portion: 150, unit: 'g', kcal: 280, protein: 8, fat: 11, carbs: 39,
  },
];

export function installStarterMenu(): void {
  if (readIndex()) return;
  transaction(() => {
    const items = dishes.map(({ name, category, url }) => ({ name, category, url }));
    // Метка 0 сразу запускает обновление и требует подтверждения для неполного списка.
    storeIndex({ items, from: '2026-12-23', to: '2026-12-29' }, 0);
    for (const dish of dishes) storeCard(dish, Date.parse('2026-12-25T13:34:00Z'));
  });
}
