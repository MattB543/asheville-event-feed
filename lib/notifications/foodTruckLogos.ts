import { SITE_URL } from '@/lib/seo/site';
import { sendEmail } from './postmark';
import { sendFoodTruckLogosNotification } from './slack';

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Who reviews the logos: emailed, since not everyone who does is in the Slack */
const REVIEWERS = ['futzlarson@gmail.com'];

/** Tells Slack and the reviewers that logos are waiting for a look */
export async function notifyLogosWaiting(trucks: { name: string }[]): Promise<void> {
  const review = `${SITE_URL}/admin/food-truck-logos`;
  const count = `${trucks.length} food truck logo${trucks.length === 1 ? '' : 's'}`;
  await Promise.all([
    sendFoodTruckLogosNotification(trucks),
    ...REVIEWERS.map((to) =>
      sendEmail({
        to,
        subject: `${count} waiting for a look`,
        htmlBody: `<p>${trucks.map((truck) => escape(truck.name)).join('<br>')}</p><p><a href="${review}">Approve or reject them</a></p>`,
        textBody: `${trucks.map((truck) => truck.name).join('\n')}\n\nApprove or reject them: ${review}`,
      })
    ),
  ]);
}
