import { accountUnsubscribe } from '@/lib/notifications/accountUnsubscribe';
export function GET(request: Request) {
  return accountUnsubscribe(request, 'digest');
}
export function POST(request: Request) {
  return accountUnsubscribe(request, 'digest');
}
