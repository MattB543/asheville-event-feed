/** Approve or reject a food truck logo (admins only): `{ id, approve }` */

import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isAdmin } from '@/lib/utils/admin';
import { reviewLogo } from '@/lib/db/queries/foodTruckLogos';
import { invalidateFoodTrucksCache } from '@/lib/db/queries/foodTrucks';
import { isRecord } from '@/lib/utils/validation';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Sign in required' }, { status: 401 });
  if (!isAdmin(user.id)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const body: unknown = await request.json().catch(() => null);
  if (
    !isRecord(body) ||
    typeof body.id !== 'string' ||
    !UUID_PATTERN.test(body.id) ||
    typeof body.approve !== 'boolean'
  ) {
    return NextResponse.json({ error: 'Unknown logo' }, { status: 400 });
  }
  if (!(await reviewLogo(body.id, body.approve))) {
    return NextResponse.json({ error: 'That logo was already reviewed' }, { status: 409 });
  }
  invalidateFoodTrucksCache();
  return NextResponse.json({ ok: true });
}
