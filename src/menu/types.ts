export type MenuItem = { name: string; url: string; category: string };
export type MenuIndex = { items: MenuItem[]; from: string; to: string };

/** Порция в граммах или миллилитрах. Пищевая ценность на 100 тех же единиц. */
export type MenuCard = {
  name: string;
  url: string;
  portion: number | null;
  unit: 'g' | 'ml';
  kcal: number;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
};
