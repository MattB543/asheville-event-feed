import { MATCHING_OPEN } from '@/lib/matching/programs';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { db } from '@/lib/db';
import { matchingProfiles, matchingAnswers } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { isRecord, isString } from '@/lib/utils/validation';
import { DEFAULT_PROGRAM } from '@/lib/matching/programs';
import {
  getSafeProgram,
  getLatestQuestions,
  getMatchingProfileForUser,
} from '@/lib/matching/utils';
import { isValidHttpsUrl } from '@/lib/matching/urlValidation';

export async function POST(request: NextRequest) {
  if (!MATCHING_OPEN)
    return NextResponse.json({ error: 'Matching has closed for this event.' }, { status: 410 });
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsed: unknown = await request.json().catch(() => null);
    const program =
      isRecord(parsed) && isString(parsed.program)
        ? getSafeProgram(parsed.program)
        : DEFAULT_PROGRAM;

    const profile = await getMatchingProfileForUser(user.id, program);

    if (!profile) {
      return NextResponse.json({ error: 'No matching profile found' }, { status: 404 });
    }

    if (!profile.allowEditing && profile.status === 'submitted') {
      return NextResponse.json({ success: true, profile });
    }

    if (!profile.allowEditing) {
      return NextResponse.json({ error: 'Profile editing is locked' }, { status: 403 });
    }

    if (!profile.displayName || !profile.displayName.trim()) {
      return NextResponse.json(
        { error: 'Display name is required before submitting' },
        { status: 400 }
      );
    }

    if (!profile.aiMatching || !profile.consentAt) {
      return NextResponse.json({ error: 'Consent required before submitting' }, { status: 400 });
    }

    const { questions, version } = await getLatestQuestions(program);
    if (!version) {
      return NextResponse.json({ error: 'No active questions found' }, { status: 400 });
    }

    const answers = await db
      .select()
      .from(matchingAnswers)
      .where(eq(matchingAnswers.profileId, profile.id));

    const answerMap = new Map(answers.map((answer) => [answer.questionId, answer]));
    const missingRequired: string[] = [];
    const invalidUrls: string[] = [];

    for (const question of questions) {
      const answer = answerMap.get(question.id);
      const hasAnswer = (() => {
        if (!answer) return false;

        if (
          question.inputType === 'multi_url' ||
          question.inputType === 'multi_text' ||
          question.inputType === 'multi_select' ||
          question.inputType === 'ranking'
        ) {
          const list = Array.isArray(answer.answerJson) ? answer.answerJson : [];
          return list.length > 0;
        }

        const text = typeof answer.answerText === 'string' ? answer.answerText.trim() : '';
        return text.length > 0;
      })();

      if (question.inputType === 'url' && hasAnswer) {
        const text = typeof answer?.answerText === 'string' ? answer.answerText.trim() : '';
        if (!isValidHttpsUrl(text)) {
          invalidUrls.push(question.id);
        }
      }

      if (!question.required) continue;
      if (!hasAnswer) {
        missingRequired.push(question.id);
      }
    }

    if (missingRequired.length > 0) {
      return NextResponse.json(
        { error: 'Missing required answers', missing: missingRequired },
        { status: 400 }
      );
    }

    if (invalidUrls.length > 0) {
      return NextResponse.json(
        {
          error: 'Invalid URL answers',
          invalidUrls,
        },
        { status: 400 }
      );
    }

    const now = new Date();
    const [updated] = await db
      .update(matchingProfiles)
      .set({
        status: 'submitted',
        submittedAt: profile.submittedAt || now,
        updatedAt: now,
        consentVersion: profile.consentVersion || version,
      })
      .where(eq(matchingProfiles.id, profile.id))
      .returning();

    return NextResponse.json({ success: true, profile: updated });
  } catch (error) {
    console.error('Error submitting matching profile:', error);
    return NextResponse.json({ error: 'Failed to submit profile' }, { status: 500 });
  }
}
