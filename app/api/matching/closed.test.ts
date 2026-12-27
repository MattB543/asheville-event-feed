import { expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { getMatchingProgramsForEvent } from '@/lib/matching/programs';
import { POST as profile } from './profile/route';
import { POST as answers } from './answers/route';
import { POST as submit } from './submit/route';
import { POST as resume } from './resume/route';
import { POST as images } from './transcribe-images/route';

it('closes sign-ups, including direct posts from stale tabs, before loading personal data', async () => {
  expect(getMatchingProgramsForEvent({ title: 'TEDxAsheville' })).toEqual([]);
  for (const post of [profile, answers, submit, resume, images]) {
    const response = await post(new NextRequest('https://example.org/', { method: 'POST' }));
    expect(response.status).toBe(410);
  }
});
