import { accountUnsubscribe } from '@/lib/notifications/accountUnsubscribe';
export function GET(request: Request) {
  return accountUnsubscribe(request, 'top30');
}
export function POST(request: Request) {
  return accountUnsubscribe(request, 'top30');
}
