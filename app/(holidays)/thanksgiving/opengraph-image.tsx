import Turkey from '@/components/holidays/thanksgiving/Turkey';
import { HOLIDAY_IMAGE_SIZE, holidayImage } from '@/lib/og/holidayImage';

export const alt = 'Thanksgiving in Asheville: dinners, turkey trots and Friendsgivings';
export const size = HOLIDAY_IMAGE_SIZE;
export const contentType = 'image/png';

export default function Image() {
  return holidayImage({
    art: <Turkey size={230} />,
    title: 'Thanksgiving in Asheville',
    subtitle: 'Dinners, turkey trots, Friendsgivings and shows',
    address: 'avlgo.com/thanksgiving',
    font: { family: 'Fraunces', weight: 900 },
    colors: {
      background: '#fffaf0',
      dots: 'rgba(143,29,44,.3)',
      frame: '#8f1d2c',
      title: '#2a1a14',
      text: '#6b5a50',
    },
  });
}
