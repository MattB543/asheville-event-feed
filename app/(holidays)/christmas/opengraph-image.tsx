import Fir from '@/components/holidays/christmas/Fir';
import { HOLIDAY_IMAGE_SIZE, holidayImage } from '@/lib/og/holidayImage';

export const alt = 'Christmas in Asheville: lights, markets, carols and Santa';
export const size = HOLIDAY_IMAGE_SIZE;
export const contentType = 'image/png';

export default function Image() {
  return holidayImage({
    art: <Fir size={230} />,
    title: 'Christmas in Asheville',
    subtitle: 'Lights, markets, Nutcrackers, carols and Santa',
    address: 'avlgo.com/christmas',
    font: { family: 'Bodoni Moda', weight: 700 },
    colors: {
      background: '#10291f',
      dots: 'rgba(246,239,226,.35)',
      frame: '#e7c873',
      title: '#f6efe2',
      text: '#d5dccf',
    },
  });
}
