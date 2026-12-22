import type { TruckCategory } from '@/lib/food-trucks/types';

/** Each cuisine's chip: a short name, its picture and its tile colour */
export const CUISINES: Record<TruckCategory, { label: string; food: string; tile: string }> = {
  'Mexican & Latin': { label: 'Latin', food: 'taco', tile: '#ffe08a' },
  'Burgers & American': { label: 'Burgers', food: 'burger', tile: '#ffc49b' },
  'BBQ & Southern': { label: 'BBQ', food: 'meat', tile: '#f3b38a' },
  'Pizza & Italian': { label: 'Pizza', food: 'pizza', tile: '#ffb0a0' },
  'Asian & Indian': { label: 'Asian', food: 'noodles', tile: '#a8dccb' },
  'Caribbean & African': { label: 'Caribbean', food: 'pineapple', tile: '#c6e88f' },
  'Mediterranean & European': { label: 'Mediterranean', food: 'pita', tile: '#b9d3ff' },
  'Coffee & Drinks': { label: 'Coffee', food: 'coffee', tile: '#dcc3a8' },
  'Sweets & Bakery': { label: 'Sweets', food: 'donut', tile: '#ffc6dc' },
  'Everything else': { label: 'Other', food: 'fork-knife', tile: '#d6cffb' },
};

/** Words in what a truck serves, and the picture each one gets */
const FOODS: [RegExp, string][] = [
  [/hot dog|currywurst/i, 'hot-dog'],
  [/grilled cheese|cuban|sandwich|cheesesteak|roast beef|italian beef|tortas?\b/i, 'sandwich'],
  [/burrito/i, 'burrito'],
  [/tacos?\b|birria|quesadilla/i, 'taco'],
  [/arepa|pupusa/i, 'flatbread'],
  [/empanada|dumpling/i, 'dumpling'],
  [/pizza/i, 'pizza'],
  [/burger/i, 'burger'],
  [/skewer/i, 'skewer'],
  [/wings|fried chicken|southern/i, 'drumstick'],
  [/bbq(?! skewer)|barbecue|brisket|pulled pork/i, 'meat'],
  [/curry|tandoori|biryani|indian|thai/i, 'curry'],
  [/ramen|noodle|pho\b/i, 'noodles'],
  [/bubble tea|boba/i, 'bubble-tea'],
  [/coffee|espresso|latte/i, 'coffee'],
  [/pastr|croissant|bakery|biscuit/i, 'croissant'],
  [/donut|doughnut/i, 'donut'],
  [/ice cream|gelato|popsicle|pops\b/i, 'ice-cream'],
  [/gyro|falafel|pita/i, 'pita'],
];

/** The picture for the first food a truck's blurb names, else its cuisine's */
export function foodPicture(serves: string | null, category: TruckCategory): string {
  let best: string | null = null;
  let at = Infinity;
  for (const [pattern, food] of FOODS) {
    const match = serves?.match(pattern);
    if (match && match.index! < at) {
      at = match.index!;
      best = food;
    }
  }
  return `/food-trucks/food/${best ?? CUISINES[category].food}.svg`;
}
