import { encodeUnsubscribeToken } from '@/lib/notifications/unsubscribe-token';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import Link from 'next/link';
import { Mail, Shield, User, Heart, ChevronRight, Sparkles, Users, ListChecks } from 'lucide-react';
import Header from '@/components/Header';
import CuratorProfileSettings from '@/components/CuratorProfileSettings';
import EmailDigestSettings from '@/components/EmailDigestSettings';
import { MATCHING_OPEN, getMatchingProgramConfig } from '@/lib/matching/programs';
import { getSafeProgram, listMatchingProfilesForUser } from '@/lib/matching/utils';

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ unsubscribe?: string }>;
}) {
  const wantsUnsubscribe = (await searchParams).unsubscribe === 'true';
  const supabase = await createClient();

  // Server-side protection - always use getUser() not getSession()
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    redirect(
      wantsUnsubscribe ? '/login?next=' + encodeURIComponent('/profile?unsubscribe=true') : '/login'
    );
  }

  // Older digest messages linked here without a token. Confirm against the signed-in account.
  if (wantsUnsubscribe)
    redirect('/api/email-digest/unsubscribe?token=' + encodeUnsubscribeToken(user.id, 'digest'));

  let matchingProfileEntries: Awaited<ReturnType<typeof listMatchingProfilesForUser>> = [];
  try {
    matchingProfileEntries = await listMatchingProfilesForUser(user.id);
  } catch {
    // Matching profiles table may not exist yet — silently continue
  }

  // Extract user metadata
  const metadata = (user.user_metadata || {}) as Record<string, unknown>;
  const email = user.email || 'No email';
  const fullName =
    (metadata.full_name as string | undefined) || (metadata.name as string | undefined) || null;
  const avatarUrl =
    (metadata.avatar_url as string | undefined) || (metadata.picture as string | undefined) || null;
  const provider = String(user.app_metadata?.provider ?? 'email');

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950 flex flex-col">
      <Header />
      <div className="flex-1 py-8 px-4">
        <div className="max-w-2xl mx-auto">
          {/* Profile Card */}
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-lg border border-gray-200 dark:border-gray-800 overflow-hidden">
            {/* Header with avatar */}
            <div className="bg-gradient-to-r from-brand-600 to-brand-700 px-6 py-8">
              <div className="flex items-center gap-4">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={avatarUrl}
                    alt={fullName || 'Profile'}
                    className="w-20 h-20 rounded-full border-4 border-white shadow-lg"
                  />
                ) : (
                  <div className="w-20 h-20 rounded-full border-4 border-white shadow-lg bg-brand-500 flex items-center justify-center">
                    <User className="w-10 h-10 text-white" />
                  </div>
                )}
                <div>
                  <h1 className="text-2xl font-bold text-white">{fullName || 'AVL GO User'}</h1>
                  <p className="text-brand-100">{email}</p>
                </div>
              </div>
            </div>

            {/* Profile details */}
            <div className="p-6 space-y-6">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                Account Details
              </h2>

              <div className="space-y-4">
                {/* Email */}
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg">
                    <Mail className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                  </div>
                  <div>
                    <p className="text-sm text-gray-500 dark:text-gray-400">Email</p>
                    <p className="text-gray-900 dark:text-white">{email}</p>
                  </div>
                </div>

                {/* Full Name (if available) */}
                {fullName && (
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg">
                      <User className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                    </div>
                    <div>
                      <p className="text-sm text-gray-500 dark:text-gray-400">Name</p>
                      <p className="text-gray-900 dark:text-white">{fullName}</p>
                    </div>
                  </div>
                )}

                {/* Sign-in method */}
                <div className="flex items-start gap-3">
                  <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg">
                    <Shield className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                  </div>
                  <div>
                    <p className="text-sm text-gray-500 dark:text-gray-400">Sign-in Method</p>
                    <p className="text-gray-900 dark:text-white capitalize">
                      {provider === 'google' ? 'Google' : 'Magic Link (Email)'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Raw metadata for debugging (dev only) */}
              {process.env.NODE_ENV === 'development' && (
                <>
                  <hr className="border-gray-200 dark:border-gray-700" />
                  <details className="group">
                    <summary className="cursor-pointer text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300">
                      View raw account data
                    </summary>
                    <div className="mt-3 p-4 bg-gray-50 dark:bg-gray-800 rounded-lg overflow-x-auto">
                      <pre className="text-xs text-gray-600 dark:text-gray-300 whitespace-pre-wrap">
                        {JSON.stringify(
                          {
                            id: user.id,
                            email: user.email,
                            email_confirmed_at: user.email_confirmed_at,
                            created_at: user.created_at,
                            last_sign_in_at: user.last_sign_in_at,
                            app_metadata: user.app_metadata,
                            user_metadata: user.user_metadata,
                          },
                          null,
                          2
                        )}
                      </pre>
                    </div>
                  </details>
                </>
              )}
            </div>
          </div>

          {/* Your List */}
          <div className="mt-8">
            <Link
              href="/events/your-list"
              className="block bg-white dark:bg-gray-900 rounded-xl shadow-lg border border-gray-200 dark:border-gray-800 p-6 hover:border-brand-500 dark:hover:border-brand-600 transition-colors group"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-brand-50 dark:bg-brand-900/20 rounded-lg group-hover:bg-brand-100 dark:group-hover:bg-brand-900/30 transition-colors">
                    <ListChecks className="w-6 h-6 text-brand-600 dark:text-brand-400" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                      Your List
                    </h2>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                      Your favorites and recommended events
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-gray-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors" />
              </div>
            </Link>
          </div>

          {/* My Taste Profile */}
          <div className="mt-4">
            <Link
              href="/profile/taste"
              className="block bg-white dark:bg-gray-900 rounded-xl shadow-lg border border-gray-200 dark:border-gray-800 p-6 hover:border-brand-500 dark:hover:border-brand-600 transition-colors group"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-brand-50 dark:bg-brand-900/20 rounded-lg group-hover:bg-brand-100 dark:group-hover:bg-brand-900/30 transition-colors">
                    <Heart className="w-6 h-6 text-brand-600 dark:text-brand-400" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                      My Taste Profile
                    </h2>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                      View and manage your event preferences
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-gray-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors" />
              </div>
            </Link>
          </div>

          {/* Create Custom Feed */}
          <div className="mt-4">
            <Link
              href="/create"
              className="block bg-white dark:bg-gray-900 rounded-xl shadow-lg border border-gray-200 dark:border-gray-800 p-6 hover:border-brand-500 dark:hover:border-brand-600 transition-colors group"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-brand-50 dark:bg-brand-900/20 rounded-lg group-hover:bg-brand-100 dark:group-hover:bg-brand-900/30 transition-colors">
                    <Sparkles className="w-6 h-6 text-brand-600 dark:text-brand-400" />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                      Create Custom Feed
                    </h2>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                      Build a personalized event feed
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-gray-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors" />
              </div>
            </Link>
          </div>

          {/* Matching Profiles (only if started) */}
          {matchingProfileEntries.map((matchingProfile) => {
            const program = getSafeProgram(matchingProfile.program);
            const config = getMatchingProgramConfig(program);

            return (
              <div key={matchingProfile.id} className="mt-4">
                <Link
                  href={config.path}
                  className="block bg-white dark:bg-gray-900 rounded-xl shadow-lg border border-gray-200 dark:border-gray-800 p-6 hover:border-brand-500 dark:hover:border-brand-600 transition-colors group"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="p-3 bg-brand-50 dark:bg-brand-900/20 rounded-lg group-hover:bg-brand-100 dark:group-hover:bg-brand-900/30 transition-colors">
                        <Users className="w-6 h-6 text-brand-600 dark:text-brand-400" />
                      </div>
                      <div>
                        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                          {config.profileTitle}
                        </h2>
                        <p className="text-sm text-gray-600 dark:text-gray-400">
                          {!MATCHING_OPEN
                            ? 'View saved answers'
                            : matchingProfile.status === 'submitted'
                              ? matchingProfile.allowEditing
                                ? 'View or edit your submitted profile'
                                : 'View your submitted answers'
                              : 'Continue your matching profile'}
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="w-5 h-5 text-gray-400 group-hover:text-brand-600 dark:group-hover:text-brand-400 transition-colors" />
                  </div>
                </Link>
              </div>
            );
          })}

          {/* Email Digest Settings */}
          <div className="mt-8">
            <EmailDigestSettings email={email} />
          </div>

          {/* Curator Profile Settings */}
          <div className="mt-8">
            <CuratorProfileSettings userId={user.id} email={email} avatarUrl={avatarUrl} />
          </div>
        </div>
      </div>
    </main>
  );
}
