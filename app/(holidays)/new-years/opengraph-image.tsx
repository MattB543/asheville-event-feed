import DiscoBallArt from '@/components/holidays/newyear/DiscoBallArt';
import { HOLIDAY_IMAGE_SIZE, holidayImage } from '@/lib/og/holidayImage';

export const alt = "New Year's Eve in Asheville: parties, shows, dinners and countdowns";
export const size = HOLIDAY_IMAGE_SIZE;
export const contentType = 'image/png';

export default function Image() {
  return holidayImage({
    art: <DiscoBallArt size={250} />,
    title: "New Year's Eve in Asheville",
    subtitle: 'Parties, shows, dinners and countdowns',
    address: 'avlgo.com/new-years',
    font: { family: 'Limelight', weight: 400 },
    colors: {
      background: '#0b1026',
      dots: 'rgba(233,207,138,.45)',
      frame: '#e9cf8a',
      title: '#fff6d6',
      text: '#c9cfdc',
    },
  });
}
