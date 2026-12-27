import {
  pgTable,
  text,
  timestamp,
  boolean,
  uuid,
  index,
  integer,
  jsonb,
  vector,
  uniqueIndex,
  date,
  check,
  customType,
  primaryKey,
  doublePrecision,
  real,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { CampCard } from '../camps/contract';
import type { EditedFields } from '../events/edits';
import type { AlertFilters } from '../emails/filters';
import type { ReviewSite } from '../food-trucks/types';

export const events = pgTable(
  'events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceId: text('source_id').notNull(), // ID from the source (e.g., "12345")
    source: text('source').notNull(), // "AVL_TODAY" | "EVENTBRITE"
    title: text('title').notNull(),
    description: text('description'),
    startDate: timestamp('start_date', { withTimezone: true }).notNull(),
    location: text('location'),
    zip: text('zip'), // Zip code for the event location
    organizer: text('organizer'),
    price: text('price'), // Stored as string for display: "$20.00", "Free"
    url: text('url').unique().notNull(), // Unique constraint to prevent duplicates
    imageUrl: text('image_url'),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(), // Set when event data changes
    lastSeenAt: timestamp('last_seen_at').defaultNow(), // Set every time scraper sees this event
    hidden: boolean('hidden').default(false), // Admin moderation flag
    tags: text('tags').array(), // Array of strings for tags
    interestedCount: integer('interested_count'), // Facebook: "maybe" / interested count
    goingCount: integer('going_count'), // Facebook: going count
    timeUnknown: boolean('time_unknown').default(false), // True if source only provided date, no time
    // Recurring event fields (for daily recurring like art installations)
    recurringType: text('recurring_type'), // 'daily' | null - daily events shown separately in UI
    recurringEndDate: timestamp('recurring_end_date', { withTimezone: true }), // When the recurring event ends
    // User engagement
    favoriteCount: integer('favorite_count').default(0), // Number of users who favorited this event
    // AI-generated fields for semantic search
    aiSummary: text('ai_summary'), // 1-2 sentence structured summary from the AI
    embedding: vector('embedding', { dimensions: 1536 }), // Gemini embedding of title + summary + tags + organizer
    // Event quality scoring (AI-generated, 0-30 total)
    score: integer('score'), // Total: rarity + unique + magnitude (0-30)
    scoreRarity: integer('score_rarity'), // 0-10: How rare/urgent is this event
    scoreUnique: integer('score_unique'), // 0-10: How cool/novel is this event
    scoreMagnitude: integer('score_magnitude'), // 0-10: Production scale/talent level
    scoreReason: text('score_reason'), // One-sentence AI reasoning for the score
    scoreOverride: jsonb('score_override'), // Admin overrides and curator boosts - see ScoreOverride type
    // Fields an admin edited, each mapped to its value before the edit; the scrape leaves them alone
    editedFields: jsonb('edited_fields').$type<EditedFields>().default({}).notNull(),
    // Secondary score dimensions (1-10, for future "Top 30" lists, not used for display/filtering)
    scoreAshevilleWeird: integer('score_asheville_weird'), // 1-10: How "Asheville weird" is this event
    scoreSocial: integer('score_social'), // 1-10: How good is this for meeting new people
    // AI tag/summary generation attempt tracking (backoff for repeat failures)
    aiAttempts: integer('ai_attempts').default(0).notNull(), // Failed tag/summary attempts so far
    aiLastAttemptAt: timestamp('ai_last_attempt_at', { withTimezone: true }), // When the last attempt ran
    aiNextAttemptAt: timestamp('ai_next_attempt_at', { withTimezone: true }), // Don't retry before this; NULL = eligible now
    // Event verification (via Jina Reader API)
    lastVerifiedAt: timestamp('last_verified_at', { withTimezone: true }), // When event source URL was last checked
    verifyAttempts: integer('verify_attempts').default(0).notNull(), // Verification attempts that didn't land (fetch failed, AI error, low confidence)
    verifyNextAttemptAt: timestamp('verify_next_attempt_at', { withTimezone: true }), // Don't retry before this; NULL = eligible now
    // Deduplication soft-delete (AI + rule-based dedup no longer hard-delete)
    dedupedAt: timestamp('deduped_at', { withTimezone: true }), // Set when removed as a duplicate; NULL = live. Excluded from feed + dedup input.
    deadAt: timestamp('dead_at', { withTimezone: true }), // Set when the source URL 404s; NULL = live. Excluded from feed. Clear to restore.
    dedupSkip: boolean('dedup_skip').default(false), // Manual "never auto-dedup this row" flag so a restore sticks
  },
  (table) => ({
    startDateIdx: index('events_start_date_idx').on(table.startDate),
    sourceIdx: index('events_source_idx').on(table.source),
    // GIN index for efficient tag array queries (e.g., filtering by tags)
    tagsIdx: index('events_tags_idx').using('gin', table.tags),
    // No vector index on `embedding`, on purpose: similarity search compares every upcoming
    // row (lib/db/similaritySearch.ts), and the HNSW index that was here was unused, 366 MB,
    // and slower than that scan. See drizzle/0031_drop_events_embedding_idx.sql before adding one.
  })
);

// Submitted events table for user-submitted event suggestions
export const submittedEvents = pgTable(
  'submitted_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    // Event details (similar to main events table)
    title: text('title').notNull(),
    description: text('description'),
    startDate: timestamp('start_date', { withTimezone: true }).notNull(),
    endDate: timestamp('end_date', { withTimezone: true }),
    location: text('location'),
    organizer: text('organizer'),
    price: text('price'),
    url: text('url'), // Link to original event page (optional)
    imageUrl: text('image_url'),

    // Submission metadata
    submitterEmail: text('submitter_email'), // Optional contact
    submitterName: text('submitter_name'), // Optional name
    notes: text('notes'), // Additional context from submitter

    // Review status
    status: text('status').default('pending').notNull(), // 'pending' | 'approved' | 'rejected'
    reviewedAt: timestamp('reviewed_at'),

    // Tracking
    createdAt: timestamp('created_at').defaultNow().notNull(),
    source: text('source').default('form').notNull(), // 'form' | 'api'
  },
  (table) => ({
    statusIdx: index('submitted_events_status_idx').on(table.status),
    createdAtIdx: index('submitted_events_created_at_idx').on(table.createdAt),
  })
);

// User preferences for authenticated users
// Synced from localStorage when user logs in
export const userPreferences = pgTable('user_preferences', {
  // Uses Supabase auth.users UUID
  userId: uuid('user_id').primaryKey(),

  // Content filtering preferences
  blockedHosts: text('blocked_hosts').array().default([]), // Organizers to hide
  blockedKeywords: text('blocked_keywords').array().default([]), // Keywords to hide
  hiddenEvents: jsonb('hidden_events').default([]), // Array of {title, organizer} fingerprints
  useDefaultFilters: boolean('use_default_filters').default(true),

  // User engagement
  favoritedEventIds: text('favorited_event_ids').array().default([]), // Event IDs

  // Optional: Filter settings (date, price, tags, etc.)
  // Stored as JSON for flexibility
  filterSettings: jsonb('filter_settings'),

  // Matching opt-in (profile matching)
  aiMatching: boolean('ai_matching').default(false),

  // Email digest preferences
  emailDigestFrequency: text('email_digest_frequency').default('none'), // 'none' | 'daily' | 'weekly'
  emailDigestLastSentAt: timestamp('email_digest_last_sent_at'), // When last digest was sent
  emailDigestTags: text('email_digest_tags').array().default([]), // Optional: only include events with these tags

  // Semantic personalization (Phase 1)
  // Array of {eventId: string, signalType: 'favorite', timestamp: string (ISO), active: boolean}
  // Note: Legacy signals may have 'calendar' | 'share' | 'viewSource' types, but new signals are only 'favorite'
  positiveSignals: jsonb('positive_signals').default([]),
  // Array of {eventId: string, timestamp: string (ISO), active: boolean}
  negativeSignals: jsonb('negative_signals').default([]),
  // Cached centroids for performance (1536-dimensional vectors)
  positiveCentroid: vector('positive_centroid', { dimensions: 1536 }),
  negativeCentroid: vector('negative_centroid', { dimensions: 1536 }),
  centroidUpdatedAt: timestamp('centroid_updated_at'),

  // Tracking
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Newsletter settings (independent from live feed filters)
export const newsletterSettings = pgTable('newsletter_settings', {
  userId: uuid('user_id').primaryKey(), // Supabase auth.users UUID
  frequency: text('frequency').default('none').notNull(), // 'none' | 'daily' | 'weekly'
  daySelection: text('day_selection').default('everyday').notNull(), // 'everyday' | 'weekend' | 'specific'
  selectedDays: integer('selected_days').array().default([]), // Day of week 0-6 when specific
  weekendEdition: boolean('weekend_edition').default(false).notNull(), // Daily only
  scoreTier: text('score_tier').default('all').notNull(), // 'all' | 'top50' | 'top10'
  filters: jsonb('filters'), // Stored newsletter filter settings (JSON)
  curatorUserIds: uuid('curator_user_ids').array().default([]), // Curators to include
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  // Top 30 notification preferences
  top30Subscription: text('top30_subscription').default('none').notNull(), // 'none' | 'live' | 'weekly'
  top30LastNotifiedAt: timestamp('top30_last_notified_at', { withTimezone: true }),
  top30LastEventIds: text('top30_last_event_ids').array().default([]), // Tracked top 30 event UUIDs plus durable notification keys
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Matching profiles for attendee/profile matching flows
export const matchingProfiles = pgTable(
  'matching_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull(),
    program: text('program').default('tedx').notNull(),
    displayName: text('display_name'),
    email: text('email'),
    source: text('source'),
    aiMatching: boolean('ai_matching').default(false).notNull(),
    consentAt: timestamp('consent_at', { withTimezone: true }),
    consentVersion: text('consent_version'),
    status: text('status').default('draft').notNull(), // 'draft' | 'submitted'
    allowEditing: boolean('allow_editing').default(true).notNull(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
    excludedProfileIds: text('excluded_profile_ids').array(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    userProgramUnique: uniqueIndex('matching_profiles_user_program_unique').on(
      table.userId,
      table.program
    ),
    programIdx: index('matching_profiles_program_idx').on(table.program),
  })
);

// Matching survey questions (DB-driven)
export const matchingQuestions = pgTable(
  'matching_questions',
  {
    id: text('id').primaryKey(), // e.g., 'resume', 'linkedin', 'q1'
    program: text('program').notNull(),
    version: text('version').notNull(),
    section: text('section').notNull(), // 'passive' | 'survey'
    order: integer('order').notNull(),
    prompt: text('prompt').notNull(),
    helpText: text('help_text'),
    required: boolean('required').default(false).notNull(),
    inputType: text('input_type').notNull(), // 'long_text' | 'short_text' | 'url' | 'multi_url' | 'multi_text' | 'file_markdown' | 'multi_image' | 'single_select' | 'multi_select' | 'ranking' | 'slider'
    maxLength: integer('max_length'),
    configJson: jsonb('config_json').default({}).notNull(),
    websearch: boolean('websearch').default(false).notNull(),
    active: boolean('active').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    programIdx: index('matching_questions_program_idx').on(table.program),
    programVersionIdx: index('matching_questions_program_version_idx').on(
      table.program,
      table.version
    ),
  })
);

// Matching survey answers
export const matchingAnswers = pgTable(
  'matching_answers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => matchingProfiles.id, { onDelete: 'cascade' }),
    questionId: text('question_id')
      .notNull()
      .references(() => matchingQuestions.id, { onDelete: 'cascade' }),
    answerText: text('answer_text'),
    answerJson: jsonb('answer_json'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    profileQuestionUnique: uniqueIndex('matching_answers_profile_question_unique').on(
      table.profileId,
      table.questionId
    ),
    profileIdIdx: index('matching_answers_profile_id_idx').on(table.profileId),
    questionIdIdx: index('matching_answers_question_id_idx').on(table.questionId),
  })
);

// Matching pipeline execution runs (internal, script-driven)
export const matchingRuns = pgTable(
  'matching_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    program: text('program').notNull(),
    cohortLabel: text('cohort_label'),
    status: text('status').notNull(), // 'created' | 'enriching' | 'synthesizing' | 'matching' | 'completed' | 'failed' | 'interrupted'
    configJson: jsonb('config_json').default({}).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    programIdx: index('matching_runs_program_idx').on(table.program),
    statusIdx: index('matching_runs_status_idx').on(table.status),
    startedAtIdx: index('matching_runs_started_at_idx').on(table.startedAt),
  })
);

// Matching enrichment records (LinkedIn via Clay + URLs via Jina)
export const matchingEnrichmentItems = pgTable(
  'matching_enrichment_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => matchingRuns.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => matchingProfiles.id, { onDelete: 'cascade' }),
    sourceKind: text('source_kind').notNull(), // 'linkedin' | 'url' | 'topic_text'
    sourceValue: text('source_value').notNull(),
    sourceHash: text('source_hash').notNull(),
    provider: text('provider').notNull(), // 'clay' | 'jina' | 'manual'
    status: text('status').notNull(), // 'pending' | 'completed' | 'failed' | 'timeout' | 'skipped'
    sourceSurveyUpdatedAt: timestamp('source_survey_updated_at', { withTimezone: true }),
    externalId: text('external_id'),
    rawPayload: jsonb('raw_payload'),
    normalizedText: text('normalized_text'),
    httpStatus: integer('http_status'),
    errorText: text('error_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    runStatusIdx: index('matching_enrichment_items_run_status_idx').on(table.runId, table.status),
    runProviderHashIdx: index('matching_enrichment_items_run_provider_hash_idx').on(
      table.runId,
      table.provider,
      table.sourceHash
    ),
    externalIdIdx: index('matching_enrichment_items_external_id_idx').on(table.externalId),
    runProfileSourceUnique: uniqueIndex('matching_enrichment_items_run_profile_source_unique').on(
      table.runId,
      table.profileId,
      table.sourceKind,
      table.provider,
      table.sourceHash
    ),
  })
);

// Detailed attendee synthesis report per run (high-context profile understanding)
export const matchingProfileReports = pgTable(
  'matching_profile_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => matchingRuns.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => matchingProfiles.id, { onDelete: 'cascade' }),
    sourceSurveyUpdatedAt: timestamp('source_survey_updated_at', { withTimezone: true }),
    reportJson: jsonb('report_json').notNull(),
    reportText: text('report_text').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    runProfileUnique: uniqueIndex('matching_profile_reports_run_profile_unique').on(
      table.runId,
      table.profileId
    ),
    runIdIdx: index('matching_profile_reports_run_id_idx').on(table.runId),
  })
);

// Final LLM-ready profile cards per run
export const matchingProfileCards = pgTable(
  'matching_profile_cards',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => matchingRuns.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => matchingProfiles.id, { onDelete: 'cascade' }),
    sourceSurveyUpdatedAt: timestamp('source_survey_updated_at', { withTimezone: true }),
    cardJson: jsonb('card_json').notNull(),
    cardText: text('card_text').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    runProfileUnique: uniqueIndex('matching_profile_cards_run_profile_unique').on(
      table.runId,
      table.profileId
    ),
    runIdIdx: index('matching_profile_cards_run_id_idx').on(table.runId),
  })
);

// Top match output per attendee per run
export const matchingTopMatches = pgTable(
  'matching_top_matches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => matchingRuns.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => matchingProfiles.id, { onDelete: 'cascade' }),
    matchesJson: jsonb('matches_json').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    runProfileUnique: uniqueIndex('matching_top_matches_run_profile_unique').on(
      table.runId,
      table.profileId
    ),
    runIdIdx: index('matching_top_matches_run_id_idx').on(table.runId),
  })
);

// Curator profiles for the Curate feature
export const curatorProfiles = pgTable(
  'curator_profiles',
  {
    userId: uuid('user_id').primaryKey(), // matches Supabase auth.users
    slug: text('slug').unique().notNull(), // e.g., "john-abc123"
    displayName: text('display_name').notNull(),
    title: text('title'), // Optional title/role (e.g., "Founder of XYZ")
    bio: text('bio'), // nullable, max 500 chars
    isPublic: boolean('is_public').default(false).notNull(),
    showProfilePicture: boolean('show_profile_picture').default(false).notNull(),
    avatarUrl: text('avatar_url'), // stored from auth provider when showProfilePicture is enabled
    // Verified curator status (admin controlled)
    isVerified: boolean('is_verified').default(false).notNull(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by'), // User ID of admin who verified
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => ({
    slugIdx: index('curator_profiles_slug_idx').on(table.slug),
  })
);

// Curated events for the Curate feature
export const curatedEvents = pgTable(
  'curated_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => curatorProfiles.userId, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    note: text('note'), // nullable, max 280 chars
    scoreBoost: jsonb('score_boost'), // { rarity?: number, unique?: number, magnitude?: number } - each -2 to +2
    curatedAt: timestamp('curated_at').defaultNow().notNull(),
  },
  (table) => ({
    userEventUnique: uniqueIndex('curated_events_user_event_unique').on(
      table.userId,
      table.eventId
    ),
    userIdIdx: index('curated_events_user_id_idx').on(table.userId),
    eventIdIdx: index('curated_events_event_id_idx').on(table.eventId),
  })
);

// User-uploaded event posters (one row per uploaded image)
export const posterUploads = pgTable(
  'poster_uploads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').notNull(), // Supabase auth.users UUID (no FK, repo convention)

    imagePath: text('image_path').notNull(), // Object path in the PRIVATE ingress bucket
    publicImageUrl: text('public_image_url'), // Set when published (copied to the public bucket)
    imageHash: text('image_hash').notNull(), // sha256 hex of the normalized JPEG - exact-duplicate guard
    fileSizeBytes: integer('file_size_bytes'),
    // Dimensions of the image actually PUBLISHED - the auto-crop when there is
    // one, otherwise the normalized JPEG. Written by publishPosterImage from
    // the blob it serves, so these never describe a different image than the
    // bucket holds. The masonry wall needs each poster's aspect ratio
    // server-side, before the image itself has loaded.
    imageWidth: integer('image_width'),
    imageHeight: integer('image_height'),

    // Single state machine:
    // 'processing'     - row created, pipeline running
    // 'failed'         - extraction/parse failed (kept for debugging; admin can see)
    // 'pending_review' - AI flagged inappropriate-for-13yo, flagged adult-audience,
    //                    OR Gemini hard-blocked
    // 'published'      - visible on /posters (AI said safe, or admin approved)
    // 'denied'         - admin denied; hidden forever
    status: text('status').default('processing').notNull(),

    safetyReason: text('safety_reason'), // Why flagged unsafe; 'GEMINI_BLOCKED:<reason>' for hard blocks
    adultReason: text('adult_reason'), // Why flagged adult-audience (21+, nightlife, suggestive)
    // Survives approval: the image stays out of the signed-out /posters feed even
    // once a moderator publishes it. Does NOT affect the events it creates.
    adult: boolean('adult').default(false).notNull(),
    errorMessage: text('error_message'), // Failure detail
    rawModelOutput: text('raw_model_output'), // Full model dump (the only record when parsing fails)
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }), // Set on approve/deny (audit)

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    posterUploadsCreatedAtIdx: index('poster_uploads_created_at_idx').on(table.createdAt),
    posterUploadsUserIdIdx: index('poster_uploads_user_id_idx').on(table.userId),
    posterUploadsStatusIdx: index('poster_uploads_status_idx').on(table.status),
    posterUploadsImageHashIdx: index('poster_uploads_image_hash_idx').on(table.imageHash),
  })
);

// One row per poster detected in an upload (multi-date flyers get one row per printed date)
export const posterExtractions = pgTable(
  'poster_extractions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    uploadId: uuid('upload_id')
      .notNull()
      .references(() => posterUploads.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').default(0).notNull(), // Stable display order within the upload

    title: text('title').notNull(),
    rawText: text('raw_text'), // Verbatim OCR of this poster (moderation queue only)
    startDate: timestamp('start_date', { withTimezone: true }), // NULL if unparseable
    timeUnknown: boolean('time_unknown').default(false).notNull(),
    location: text('location'),
    organizer: text('organizer'),
    description: text('description'),
    price: text('price'),

    // 'created' | 'matched_existing' | 'skipped_no_date' | 'skipped_past' | 'skipped_non_nc' | 'failed'
    outcome: text('outcome'),
    eventId: uuid('event_id').references(() => events.id, { onDelete: 'set null' }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    posterExtractionsUploadIdIdx: index('poster_extractions_upload_id_idx').on(table.uploadId),
    posterExtractionsEventIdIdx: index('poster_extractions_event_id_idx').on(table.eventId),
  })
);

// Cron job execution history for monitoring
export const cronJobRuns = pgTable(
  'cron_job_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    jobName: text('job_name').notNull(), // 'scrape', 'ai', 'cleanup', 'dedup', 'email-digest'
    status: text('status').notNull(), // 'running', 'success', 'failed'
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    durationMs: integer('duration_ms'),
    result: jsonb('result'), // Store stats or error info
  },
  (table) => ({
    jobNameIdx: index('cron_job_runs_job_name_idx').on(table.jobName),
    startedAtIdx: index('cron_job_runs_started_at_idx').on(table.startedAt),
    // The news-ai lease: one running news-ai row at a time (drizzle/0020_news_ai_lease.sql).
    oneRunningNewsAi: uniqueIndex('cron_job_runs_one_running_news_ai')
      .on(table.jobName)
      .where(sql`${table.status} = 'running' AND ${table.jobName} = 'news-ai'`),
  })
);

// ===== News =====
// Local news for /news (docs/news/05-v1-plan.md §5; SQL in drizzle/0019_news.sql).
// Every feed read goes through the live-only helpers in lib/news/db.ts.

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

// One row per outlet domain. `enabled` is the takedown switch (scripts/news/takedown.ts):
// a disabled domain's module doesn't run and its items are dropped from every module.
export const newsSources = pgTable(
  'news_sources',
  {
    domain: text('domain').primaryKey(), // e.g. 'wlos.com' - lowercased, no www.
    name: text('name').notNull(),
    kind: text('kind').notNull(), // 'outlet' | 'government' | 'institution' | 'community'
    homepage: text('homepage'),
    enabled: boolean('enabled').default(true).notNull(), // Ingest never flips this back on
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    kindCheck: check(
      'news_sources_kind_check',
      sql`${table.kind} IN ('outlet', 'government', 'institution', 'community')`
    ),
  })
);

// One row per publisher URL. The outlet's own text is kept forever but only ever
// shown as link labels; the ai_* fields are ours.
export const newsArticles = pgTable(
  'news_articles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    url: text('url').unique().notNull(), // Canonical publisher URL - the only ingest identity
    source: text('source').notNull(), // Module key, e.g. 'BPR'
    sourceId: text('source_id').notNull(), // The source's own id (RSS guid, WP post id)
    // From articleIdentity(): an aggregator item belongs to its publisher
    outletDomain: text('outlet_domain').notNull(),
    outletName: text('outlet_name').notNull(),
    kind: text('kind').notNull(), // 'outlet' | 'government' | 'institution' | 'community'
    title: text('title').notNull(),
    dek: text('dek'),
    contentText: text('content_text'),
    author: text('author'),
    imageUrl: text('image_url'),
    linkedUrl: text('linked_url'), // Community link posts: what the post points at
    categories: text('categories')
      .array()
      .default(sql`'{}'`)
      .notNull(),
    engagement: jsonb('engagement').$type<{ score?: number; comments?: number }>(), // Refreshed each scrape
    paywalled: boolean('paywalled').default(false).notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
    // 'none_needed' | 'pending' | 'fetched' | 'unavailable' | 'failed'
    fulltextStatus: text('fulltext_status').notNull(),
    fulltextAttempts: integer('fulltext_attempts').default(0).notNull(), // Gives up after 3
    // sha256 of title + dek + content_text (lib/news/db.ts). Differs from
    // enriched_hash -> the article needs enrichment.
    inputHash: text('input_hash').notNull(),
    enrichedHash: text('enriched_hash'),
    state: text('state').default('pending').notNull(), // 'pending' | 'live' | 'skipped' | 'hidden'
    skipReason: text('skip_reason'), // 'not_local', 'opinion', ..., 'ai_failed', 'takedown'
    aiHeadline: text('ai_headline'),
    aiSummary: text('ai_summary'),
    whatHappened: text('what_happened'),
    entities: text('entities')
      .array()
      .default(sql`'{}'`)
      .notNull(),
    topics: text('topics')
      .array()
      .default(sql`'{}'`)
      .notNull(),
    place: text('place'),
    buncombe: text('buncombe'), // 'core' | 'affects' | 'mentions' | 'none'
    importance: integer('importance'), // 0-10
    communityImportant: boolean('community_important'),
    aiAttempts: integer('ai_attempts').default(0).notNull(), // At 3 -> skipped/ai_failed
    aiError: text('ai_error'),
    enrichedAt: timestamp('enriched_at', { withTimezone: true }),
    embedding: vector('embedding', { dimensions: 1536 }), // NULL whenever enrichment reruns
    storyId: uuid('story_id').references(() => newsStories.id, { onDelete: 'set null' }),
    clusterReason: text('cluster_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    publishedAtIdx: index('news_articles_published_at_idx').on(table.publishedAt),
    storyIdIdx: index('news_articles_story_id_idx').on(table.storyId),
    stateIdx: index('news_articles_state_idx').on(table.state),
    outletDomainIdx: index('news_articles_outlet_domain_idx').on(table.outletDomain),
    sourceSourceIdIdx: index('news_articles_source_source_id_idx').on(table.source, table.sourceId),
    kindCheck: check(
      'news_articles_kind_check',
      sql`${table.kind} IN ('outlet', 'government', 'institution', 'community')`
    ),
    stateCheck: check(
      'news_articles_state_check',
      sql`${table.state} IN ('pending', 'live', 'skipped', 'hidden')`
    ),
    fulltextStatusCheck: check(
      'news_articles_fulltext_status_check',
      sql`${table.fulltextStatus} IN ('none_needed', 'pending', 'fetched', 'unavailable', 'failed')`
    ),
  })
);

// A cluster of articles about one thing. Only state = 'live' is ever shown.
export const newsStories = pgTable(
  'news_stories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shortId: text('short_id').unique().notNull(), // 8 chars [a-z0-9], random, never reused (share links)
    tier: text('tier').notNull(), // 'newsroom' | 'community'
    state: text('state').default('pending').notNull(), // 'pending' (not shown) | 'live' | 'hidden'
    headline: text('headline').notNull(), // Ours
    summary: text('summary').notNull(), // Ours
    imageUrl: text('image_url'),
    topics: text('topics')
      .array()
      .default(sql`'{}'`)
      .notNull(),
    place: text('place'),
    importance: integer('importance').default(0).notNull(),
    score: integer('score').default(0).notNull(),
    topRank: integer('top_rank'), // Non-null = a Top story on its filing day
    filingDay: date('filing_day').notNull(), // ET, 'YYYY-MM-DD'
    leadArticleId: uuid('lead_article_id'),
    articleCount: integer('article_count').default(0).notNull(), // Newsroom-tier members only
    outletCount: integer('outlet_count').default(0).notNull(), // Distinct outlet_domain
    firstPublishedAt: timestamp('first_published_at', { withTimezone: true }).notNull(),
    lastArticleAt: timestamp('last_article_at', { withTimezone: true }).notNull(),
    dirty: boolean('dirty').default(true).notNull(), // Needs recompute
    searchTsv: tsvector('search_tsv').generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(headline, '') || ' ' || coalesce(summary, ''))`
    ),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    filingDayIdx: index('news_stories_filing_day_idx').on(table.filingDay),
    stateIdx: index('news_stories_state_idx').on(table.state),
    dirtyIdx: index('news_stories_dirty_idx')
      .on(table.dirty)
      .where(sql`${table.dirty}`),
    searchTsvIdx: index('news_stories_search_tsv_idx').using('gin', table.searchTsv),
    tierCheck: check('news_stories_tier_check', sql`${table.tier} IN ('newsroom', 'community')`),
    stateCheck: check(
      'news_stories_state_check',
      sql`${table.state} IN ('pending', 'live', 'hidden')`
    ),
  })
);

// The per-day "short version": one sentence per Top story, in rank order.
export const newsDays = pgTable('news_days', {
  day: date('day').primaryKey(), // ET, 'YYYY-MM-DD'
  summary: jsonb('summary').$type<Array<{ storyId: string; text: string }>>().notNull(), // storyId = short_id
  // Hash of the ordered Top stories' short ids, headlines and summaries; a mismatch means regenerate
  inputHash: text('input_hash').notNull(),
  generatedAt: timestamp('generated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Group Directory (/groups). One row per recurring community group, seeded from the committed
// data/groups/directory.json by scripts/groups/seed-groups.ts. Events are NOT linked by a column or
// join table: a group page matches events at read time by `matchKeys` (see lib/groups/matchKeys.ts),
// so a renamed or newly scraped event never needs relinking.
export const groups = pgTable(
  'groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // Stable identity across re-seeds: the research record key of the surviving listing
    // ('c:<candidate slug>' | 'm:<meetup urlname>'). The slug can change; this cannot.
    directoryKey: text('directory_key').unique().notNull(),
    slug: text('slug').unique().notNull(),
    name: text('name').notNull(),
    description: text('description'),
    category: text('category').notNull(), // One of GROUP_CATEGORIES in lib/groups/categories.ts
    website: text('website'), // The group's own site or social page (never an event aggregator)
    meetupUrl: text('meetup_url'),
    schedule: text('schedule'), // e.g. "Weekly on Wednesdays"
    homeBase: text('home_base'), // e.g. "Liberty Bicycles, West Asheville"
    // 'meetup:<urlname>' | 'series:<normalized title>|<normalized organizer>'
    matchKeys: text('match_keys').array().default([]).notNull(),
    hidden: boolean('hidden').default(false).notNull(), // Moderation kill switch; the seed never overwrites it
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    groupsCategoryIdx: index('groups_category_idx').on(table.category),
  })
);

// Weekly Spotify playlist (/playlist). See drizzle/0021_playlist.sql.

// One row per music event the weekly job has looked at: the headliner the AI read
// from the title (or why it skipped the show), then the Spotify track for that
// headliner. A row is never re-asked; a recurring show reuses an earlier row with
// the same title.
export const eventTracks = pgTable('event_tracks', {
  eventId: uuid('event_id')
    .primaryKey()
    .references(() => events.id, { onDelete: 'cascade' }),
  artist: text('artist'), // Null when skipped
  skipReason: text('skip_reason'), // e.g. 'non_headliner', 'tribute'; null when an artist was found
  spotifyTrackId: text('spotify_track_id'), // Null when skipped or Spotify had no match
  trackName: text('track_name'),
  spotifyArtist: text('spotify_artist'), // The artist name as Spotify has it
  note: text('note'), // Why it was skipped, or how the track was matched
  checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
});

// Each week's playlist in order, so the page lists exactly what's on Spotify.
export const playlistPicks = pgTable(
  'playlist_picks',
  {
    weekStart: date('week_start').notNull(), // ET date the playlist was built (the cron runs Sundays)
    position: integer('position').notNull(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    spotifyTrackId: text('spotify_track_id').notNull(),
    soldOut: boolean('sold_out').default(false).notNull(), // Checked when the playlist was built
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.weekStart, table.position] }),
  })
);

// Hand edits to a holiday page: add, hide, or give an event a poster (drizzle/0023)
export const seasonPicks = pgTable(
  'season_picks',
  {
    season: text('season').notNull(),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    added: boolean('added').default(false).notNull(),
    hidden: boolean('hidden').default(false).notNull(),
    posterUrl: text('poster_url'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.season, table.eventId] }),
  })
);

// An admin's dates and banner for a season, over the defaults in lib/seasons.ts (drizzle/0029)
export const seasonSettings = pgTable('season_settings', {
  key: text('key').primaryKey(),
  startDay: text('start_day').notNull(),
  endDay: text('end_day').notNull(),
  short: text('short').notNull(),
  banner: text('banner').notNull(),
  enabled: boolean('enabled').default(true).notNull(),
  color: text('color').notNull(),
  fade: boolean('fade').default(false).notNull(),
  icon: text('icon'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Signatures on an open letter (/plan), one per letter and user (drizzle/0024).
// Counted unless rejected; shown only when public and approved.
export const letterSignatures = pgTable(
  'letter_signatures',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    letter: text('letter').notNull(), // e.g. 'outage-plan'
    userId: uuid('user_id').notNull(), // Supabase auth.users UUID (no FK, repo convention)
    name: text('name').notNull(),
    neighborhood: text('neighborhood'),
    role: text('role'),
    isPublic: boolean('is_public').notNull(),
    wantsUpdates: boolean('wants_updates').default(false).notNull(),
    // 'pending' | 'approved' | 'rejected' (SignatureStatus in lib/letter/outagePlan.ts)
    status: text('status').default('pending').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }), // Set when the admin sets a status
    // Goes up on every edit and review, so a review applies only to the version the admin saw
    revision: integer('revision').default(0).notNull(),
  },
  (table) => ({
    letterUserIdx: uniqueIndex('letter_signatures_letter_user_idx').on(table.letter, table.userId),
    letterStatusIdx: index('letter_signatures_letter_status_idx').on(table.letter, table.status),
  })
);

// The daily head-to-head order of the Top 30 "Meet people" and "Asheville weird" lists
// (drizzle/0028, lib/top30/headToHead.ts). `title` is the title that was ranked.
export const top30Ranks = pgTable(
  'top30_ranks',
  {
    category: text('category').notNull(), // 'social' | 'weird'
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    rank: integer('rank').notNull(),
    title: text('title').notNull(),
    rankedAt: timestamp('ranked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.category, table.eventId] }),
  })
);

// A one-line explanation of an unusual genre tag, for the /playlist tooltip.
// A null note means the genre is common enough to need none.
export const genreNotes = pgTable('genre_notes', {
  genre: text('genre').primaryKey(),
  note: text('note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// Summer camps (/camps): docs/camps/04-v2-plan.md §4 (drizzle/0025). One card per program, as Sol
// extracted it (`card`), plus Matt's fixes (`override`); the columns beside them are copied from the
// effective card ({...card, ...override}) so the pages can filter in SQL. Written by
// lib/camps/importCamps.ts (scripts/camps/import.ts and the refresh cron) and the /admin/camps
// actions in lib/db/queries/camps.ts.

// One row per provider from discovery (data/camps/providers.json).
export const campProviders = pgTable('camp_providers', {
  key: text('key').primaryKey(), // Provider.key: a stable slug, never changed once assigned
  name: text('name').notNull(),
  websiteUrl: text('website_url'), // As the extraction found it
  urls: text('urls').array().default([]).notNull(), // Official camp pages that seed extraction
  area: text('area'),
  discoveredBy: text('discovered_by').array().default([]).notNull(),
  hidden: boolean('hidden').default(false).notNull(), // Hides every camp it runs; the import never writes it
  notes: text('notes'), // The extraction's notes on the provider
  extractedAt: timestamp('extracted_at', { withTimezone: true }),
  sourceHash: text('source_hash'), // One hash of source_lines, for the logs
  // The fact-line hashes of the pages the newest extraction read (lib/camps/sourceLines.ts,
  // drizzle/0030): a refresh re-extracts when lines were added or removed. Null until the first
  // check that stores them.
  sourceLines: text('source_lines').array(),
  // The extraction's fingerprint: prompt + schema, or 'webtrac:...'
  extractionFingerprint: text('extraction_fingerprint'),
  // Refresh bookkeeping (lib/camps/refresh.ts, drizzle/0026); the import never writes these.
  // Last time the refresh read the pages and compared them; a failed read doesn't advance it
  checkedAt: timestamp('checked_at', { withTimezone: true }),
  checkError: text('check_error'), // Why the last check failed; null once one succeeds
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const camps = pgTable(
  'camps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // '<provider key>:<slug of program name>' (campKeyFor). Never changes.
    campKey: text('camp_key').unique().notNull(),
    slug: text('slug').unique().notNull(), // Assigned once on first import and never changed
    providerKey: text('provider_key')
      .notNull()
      .references(() => campProviders.key),
    card: jsonb('card').$type<CampCard>().notNull(), // As extracted
    // Matt's fixes: top-level CampCard keys that replace the extracted ones
    override: jsonb('override').$type<Partial<CampCard>>(),
    // From here to season_end, copied from the effective card
    name: text('name').notNull(),
    type: text('type').notNull(), // CAMP_TYPES
    categories: text('categories').array().default([]).notNull(), // CAMP_CATEGORIES
    confidence: text('confidence').notNull(), // 'high' | 'medium' | 'low'
    reviewNotes: text('review_notes'),
    ageMin: integer('age_min'),
    ageMax: integer('age_max'),
    gradeMin: integer('grade_min'), // Pre-K -1, K 0, 1st 1 ...
    gradeMax: integer('grade_max'),
    seasonYear: integer('season_year').notNull(),
    seasonStart: date('season_start'),
    seasonEnd: date('season_end'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }), // When Matt confirmed it
    // cardHash of the effective card he confirmed: a re-extraction that changes it re-queues the camp
    reviewedHash: text('reviewed_hash'),
    hidden: boolean('hidden').default(false).notNull(), // Moderation; the import never writes it
    // The provider extraction this camp was last in (drizzle/0027). Live only while it equals the
    // provider's extracted_at: a program the newest extraction drops is retired, never deleted.
    lastExtractedAt: timestamp('last_extracted_at', { withTimezone: true }),
    // Set when the camp was first missing from its provider's new extraction (drizzle/0030): it
    // stays live for that one, and is retired when the next extraction lacks it too.
    missedAt: timestamp('missed_at', { withTimezone: true }),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(), // Card or override changed
  },
  (table) => ({
    campsProviderIdx: index('camps_provider_idx').on(table.providerKey),
    campsHiddenIdx: index('camps_hidden_idx').on(table.hidden),
  })
);

// Where campers are dropped off, one row per provider and site name; cards point at sites by name.
export const campSites = pgTable(
  'camp_sites',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    providerKey: text('provider_key')
      .notNull()
      .references(() => campProviders.key),
    name: text('name').notNull(),
    address: text('address'),
    town: text('town'),
    state: text('state'),
    lat: doublePrecision('lat'), // Null until placed (geocoder miss: Matt pastes a pin in /admin/camps)
    lng: doublePrecision('lng'),
    geocodeSource: text('geocode_source'), // 'census' | 'ors' | 'hand'; the import never overwrites 'hand'
    geocodeLabel: text('geocode_label'), // The match the geocoder returned, for checking
    driveMinutes: doublePrecision('drive_minutes'), // From Pack Square (ORS, no traffic); unrounded for D3
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    campSitesProviderNameIdx: uniqueIndex('camp_sites_provider_name_idx').on(
      table.providerKey,
      table.name
    ),
  })
);

// Popularity: one row per camp per Eastern day; the page shows the last 14 days.
export const campViews = pgTable(
  'camp_views',
  {
    campId: uuid('camp_id')
      .notNull()
      .references(() => camps.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    count: integer('count').default(0).notNull(),
  },
  (table) => ({
    pk: primaryKey({ name: 'camp_views_pk', columns: [table.campId, table.day] }),
  })
);

// A subscribable calendar feed of saved camps, addressed by an unguessable token (no sign-in).
export const campCalendars = pgTable('camp_calendars', {
  token: text('token').primaryKey(),
  campIds: uuid('camp_ids').array().default([]).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  lastFetchedAt: timestamp('last_fetched_at', { withTimezone: true }), // Last calendar-app poll
});

// Dated food truck stops for /food-trucks, one row per truck, date and place as one source lists
// it (drizzle/0032). Trucks and places are in data/food-trucks/*.json.
export const foodTruckStops = pgTable(
  'food_truck_stops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    source: text('source').notNull(), // StopSource.key
    truckKey: text('truck_key'), // Null when the name matched no truck in trucks.json
    truckName: text('truck_name').notNull(), // As the source writes it
    stopDate: date('stop_date', { mode: 'string' }).notNull(), // Eastern date
    startTime: text('start_time'), // Eastern 'HH:MM'; null when the source gives no time
    endTime: text('end_time'),
    placeKey: text('place_key'), // Null when the place matched none in places.json
    placeName: text('place_name').notNull(),
    address: text('address'),
    lat: doublePrecision('lat'),
    lng: doublePrecision('lng'),
    url: text('url'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    foodTruckStopsDateIdx: index('food_truck_stops_date_idx').on(table.stopDate),
    foodTruckStopsSourceDateIdx: index('food_truck_stops_source_date_idx').on(
      table.source,
      table.stopDate
    ),
  })
);

const bytea = customType<{ data: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

// A truck's logo, found by the weekly check (lib/food-trucks/logos.ts) and shown once an admin
// approves it. The picture is in the row: logos are small, and a bucket would need its own cleanup.
export const foodTruckLogos = pgTable(
  'food_truck_logos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    truckKey: text('truck_key').notNull(),
    status: text('status').notNull(), // 'pending' | 'approved' | 'rejected' | 'replaced'
    source: text('source').notNull(), // 'facebook', or the image's address on the truck's site
    look: text('look').notNull(), // 8x8 grey fingerprint, so the check knows a picture it has seen
    bg: text('bg').notNull(), // The colour around the logo, for the rest of its tile
    image: bytea('image').notNull(), // 480px WebP
    foundAt: timestamp('found_at', { withTimezone: true }).defaultNow().notNull(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  },
  (table) => ({
    foodTruckLogosTruckIdx: index('food_truck_logos_truck_idx').on(table.truckKey),
  })
);

// A truck's review score on one site, read every three weeks (scripts/food-trucks/reviews.ts)
export const foodTruckReviews = pgTable(
  'food_truck_reviews',
  {
    truckKey: text('truck_key').notNull(),
    site: text('site').$type<ReviewSite>().notNull(), // 'google' | 'facebook'
    score: real('score').notNull(), // Stars out of 5 on Google, % who recommend it on Facebook
    count: integer('count').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.truckKey, table.site] }),
  })
);

// Email alerts anyone can sign up for with just an address (drizzle/0034, lib/emails). One row
// per address; nothing goes to it until its owner confirms from the link in the first email.
export const emailSubscribers = pgTable(
  'email_subscribers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(), // Lower-cased
    // 'pending' | 'confirmed' | 'unsubscribed' | 'bounced' (Postmark refuses the address)
    status: text('status').default('pending').notNull(),
    token: text('token').notNull(), // The private link in every email: /emails/manage?t=<token>
    signedUpOn: text('signed_up_on').notNull(), // SignupPlace in lib/emails/filters.ts
    // The Eastern date of their last email. Set before sending, so no one gets two in a day
    lastSentOn: date('last_sent_on', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    unsubscribedAt: timestamp('unsubscribed_at', { withTimezone: true }),
  },
  (table) => ({
    emailIdx: uniqueIndex('email_subscribers_email_idx').on(table.email),
    tokenIdx: uniqueIndex('email_subscribers_token_idx').on(table.token),
  })
);

// What one person asked for
export const emailAlerts = pgTable(
  'email_alerts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    subscriberId: uuid('subscriber_id')
      .notNull()
      .references(() => emailSubscribers.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // 'search' | 'thursday' | 'top30'
    filters: jsonb('filters').$type<AlertFilters>().default({}).notNull(), // {} unless a search
    label: text('label').notNull(), // The filters in words, written by describeFilters
    frequency: text('frequency').notNull(), // 'daily' | 'weekly' (Thursday)
    // An event is new to this alert when we first listed it after this
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    // Null until the address's owner confirms it, also when someone else typed the address in
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (table) => ({
    distinctIdx: uniqueIndex('email_alerts_distinct_idx').on(
      table.subscriberId,
      table.kind,
      table.filters
    ),
  })
);

// Events already sent for an alert, so none goes out twice. Written before the email is sent.
export const emailAlertEvents = pgTable(
  'email_alert_events',
  {
    alertId: uuid('alert_id')
      .notNull()
      .references(() => emailAlerts.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ name: 'email_alert_events_pk', columns: [table.alertId, table.eventId] }),
    // Deleting an event looks up its rows here
    eventIdx: index('email_alert_events_event_id_idx').on(table.eventId),
  })
);

// One row per sign-up attempt, whoever the address belongs to, for the hourly limit per connection
// and the daily one on confirmation emails per mailbox. Keyed hashes, cleared after a day.
export const emailSignups = pgTable(
  'email_signups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ipHash: text('ip_hash').notNull(),
    mailboxHash: text('mailbox_hash'), // Only when a confirmation email was due
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    ipHashIdx: index('email_signups_ip_hash_idx').on(table.ipHash),
    mailboxHashIdx: index('email_signups_mailbox_hash_idx').on(table.mailboxHash),
  })
);
