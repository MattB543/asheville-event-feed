import { getQuestionOptionLabel, parseMatchingQuestionConfig } from '@/lib/matching/questions';
import Link from 'next/link';
import { eq, asc } from 'drizzle-orm';
import Header from '@/components/Header';
import { db } from '@/lib/db';
import { matchingAnswers, matchingQuestions } from '@/lib/db/schema';
import { getMatchingProgramConfig, type MatchingProgram } from '@/lib/matching/programs';
import { getMatchingProfileForUser } from '@/lib/matching/utils';
import { createClient } from '@/lib/supabase/server';

export default async function ClosedMatching({ program }: { program: MatchingProgram }) {
  const config = getMatchingProgramConfig(program);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const profile = user && (await getMatchingProfileForUser(user.id, program));
  const answers = profile
    ? await db
        .select({
          prompt: matchingQuestions.prompt,
          options: matchingQuestions.configJson,
          text: matchingAnswers.answerText,
          values: matchingAnswers.answerJson,
        })
        .from(matchingAnswers)
        .innerJoin(matchingQuestions, eq(matchingQuestions.id, matchingAnswers.questionId))
        .where(eq(matchingAnswers.profileId, profile.id))
        .orderBy(asc(matchingQuestions.section), asc(matchingQuestions.order))
    : [];
  return (
    <>
      <Header />
      <main className="ph-no-capture ph-mask mx-auto max-w-2xl px-4 py-10">
        <h1 className="text-2xl font-semibold">{config.profileTitle}</h1>
        <p className="my-4">This event has ended. Matching sign-ups and edits are closed.</p>
        {!user && (
          <p className="mb-4">
            <Link className="underline" href={'/login?next=' + encodeURIComponent(config.path)}>
              Sign in to view your saved answers
            </Link>
          </p>
        )}
        {profile && (
          <>
            <h2 className="font-semibold">Your saved answers</h2>
            {answers.length === 0 && <p>You have no saved answers.</p>}
            <dl className="mb-6">
              {answers.map(({ prompt, text, values, options }, index) => (
                <div key={index}>
                  <dt className="mt-4 font-medium">{prompt}</dt>
                  <dd className="whitespace-pre-wrap break-words">
                    {(Array.isArray(values) && values.length > 0 ? values : [text])
                      .filter((v): v is string => typeof v === 'string')
                      .map((v) => getQuestionOptionLabel(parseMatchingQuestionConfig(options), v))
                      .join(', ')}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <Link className="underline" href="/events">
          Browse events
        </Link>
      </main>
    </>
  );
}
