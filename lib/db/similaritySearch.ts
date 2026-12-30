/**
 * Vector similarity search functions using pgvector.
 *
 * Provides semantic search and "similar events" functionality
 * using cosine similarity on event embeddings.
 */

import {
  cosineDistance,
  desc,
  asc,
  eq,
  gt,
  sql,
  ne,
  and,
  isNotNull,
  gte,
  lte,
  notInArray,
} from 'drizzle-orm';
import { db } from './index';
import { events } from './schema';
import { liveEvent } from '@/lib/db/liveEvent';

export interface SimilarEvent {
  id: string;
  sourceId: string;
  source: string;
  title: string;
  description: string | null;
  startDate: Date;
  location: string | null;
  organizer: string | null;
  price: string | null;
  url: string;
  imageUrl: string | null;
  tags: string[] | null;
  timeUnknown: boolean | null;
  recurringType: string | null;
  favoriteCount: number | null;
  aiSummary: string | null;
  score: number | null;
  similarity: number;
}

/**
 * An event's embedding, for a query that compares others with it. It stays in the database: sent
 * out as text it is 19 KB. The casts copy it into memory once; without them Postgres unpacks the
 * stored one again for every row it is compared with, which takes half as long again (measured
 * 2026-12-30: 106 ms against 71).
 */
export const embeddingOf = (eventId: string) =>
  db
    .select({ embedding: sql`${events.embedding}::text::vector` })
    .from(events)
    .where(eq(events.id, eventId));

/** 1 - cosine distance */
export const similarityTo = (embedding: number[] | ReturnType<typeof embeddingOf>) =>
  sql<number>`1 - (${cosineDistance(events.embedding, embedding)})`;

export interface SimilaritySearchOptions {
  limit?: number;
  minSimilarity?: number;
  excludeIds?: string[];
  futureOnly?: boolean;
  orderBy?: 'similarity' | 'date';
}

/**
 * Find events similar to a given event by its ID.
 * Uses vector cosine similarity on embeddings. Returns none for an event without one.
 */
export async function findSimilarEvents(
  eventId: string,
  options: SimilaritySearchOptions = {}
): Promise<SimilarEvent[]> {
  const {
    limit = 5,
    minSimilarity = 0.5,
    excludeIds = [],
    futureOnly = true,
    orderBy = 'similarity',
  } = options;

  const similarity = similarityTo(embeddingOf(eventId));

  // Build conditions
  const conditions = [
    ne(events.id, eventId), // Exclude source event
    isNotNull(events.embedding), // Only events with embeddings
    gt(similarity, minSimilarity), // Minimum similarity threshold
    // A hidden event 404s and a deduped copy is usually the closest match of all
    liveEvent,
  ];

  // Exclude specific IDs
  if (excludeIds.length > 0) {
    conditions.push(notInArray(events.id, excludeIds));
  }

  // Only future events
  if (futureOnly) {
    conditions.push(gte(events.startDate, new Date()));
  }

  const results = await db
    .select({
      id: events.id,
      sourceId: events.sourceId,
      source: events.source,
      title: events.title,
      description: events.description,
      startDate: events.startDate,
      location: events.location,
      organizer: events.organizer,
      price: events.price,
      url: events.url,
      imageUrl: events.imageUrl,
      tags: events.tags,
      timeUnknown: events.timeUnknown,
      recurringType: events.recurringType,
      favoriteCount: events.favoriteCount,
      aiSummary: events.aiSummary,
      score: events.score,
      similarity,
    })
    .from(events)
    .where(and(...conditions))
    .orderBy(orderBy === 'date' ? asc(events.startDate) : desc(similarity))
    .limit(limit);

  return results as SimilarEvent[];
}

/**
 * Find events similar to a given embedding vector.
 * Used for personalization when we already have the embedding.
 */
export async function findSimilarByEmbedding(
  embedding: number[],
  options: SimilaritySearchOptions & {
    startDate?: Date;
    endDate?: Date;
  } = {}
): Promise<SimilarEvent[]> {
  const { limit = 10, minSimilarity = 0.4, excludeIds = [], startDate, endDate } = options;

  const similarity = similarityTo(embedding);

  // Build conditions (live rows only, same as findSimilarEvents)
  const conditions = [isNotNull(events.embedding), gt(similarity, minSimilarity), liveEvent];

  // Exclude specific IDs
  if (excludeIds.length > 0) {
    conditions.push(notInArray(events.id, excludeIds));
  }

  // Date range filtering
  if (startDate) {
    conditions.push(gte(events.startDate, startDate));
  }
  if (endDate) {
    conditions.push(lte(events.startDate, endDate));
  }

  const results = await db
    .select({
      id: events.id,
      sourceId: events.sourceId,
      source: events.source,
      title: events.title,
      description: events.description,
      startDate: events.startDate,
      location: events.location,
      organizer: events.organizer,
      price: events.price,
      url: events.url,
      imageUrl: events.imageUrl,
      tags: events.tags,
      timeUnknown: events.timeUnknown,
      recurringType: events.recurringType,
      favoriteCount: events.favoriteCount,
      aiSummary: events.aiSummary,
      score: events.score,
      similarity,
    })
    .from(events)
    .where(and(...conditions))
    .orderBy(desc(similarity))
    .limit(limit);

  return results as SimilarEvent[];
}
