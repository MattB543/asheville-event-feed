import { describe, expect, it } from 'vitest';
import sailingClub from '@/data/camps/extractions/asheville-sailing-club.json';
import { EXTRACTION_SCHEMA } from './extractionSchema';
import { conformToSchema } from './responses';

const schema = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    kind: { type: 'string', enum: ['day', 'overnight'] },
    price: { type: ['number', 'null'] },
    // How the extraction schema writes "this object or null"
    ages: {
      anyOf: [
        {
          type: 'object',
          properties: { min: { type: 'integer' }, max: { type: ['integer', 'null'] } },
          required: ['min', 'max'],
          additionalProperties: false,
        },
        { type: 'null' },
      ],
    },
    sessions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { start: { type: 'string' }, note: { type: ['string', 'null'] } },
        required: ['start', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['name', 'kind', 'price', 'ages', 'sessions'],
  additionalProperties: false,
};

function conform(value: unknown) {
  const problems: string[] = [];
  return { value: conformToSchema(value, schema, '$', problems), problems };
}

describe('conformToSchema', () => {
  it('passes a reply that fits', () => {
    const reply = {
      name: 'A',
      kind: 'day',
      price: 10,
      ages: { min: 5, max: null },
      sessions: [{ start: 'x', note: null }],
    };
    expect(conform(reply)).toEqual({ value: reply, problems: [] });
    expect(conform({ ...reply, ages: null }).problems).toEqual([]);
  });

  it('fills a missing nullable property and drops one the schema does not list', () => {
    const { value, problems } = conform({
      name: 'A',
      kind: 'day',
      extra: true,
      sessions: [{ start: 'x', also: 1 }],
    });
    expect(problems).toEqual([]);
    expect(value).toEqual({
      name: 'A',
      kind: 'day',
      price: null,
      ages: null,
      sessions: [{ start: 'x', note: null }],
    });
  });

  it('checks inside an anyOf, and fills what is missing there', () => {
    const base = { name: 'A', kind: 'day', price: null, sessions: [] };
    expect(conform({ ...base, ages: { min: 5 } }).value).toMatchObject({
      ages: { min: 5, max: null },
    });
    expect(conform({ ...base, ages: '5-10' }).problems).toEqual(['$.ages: expected object']);
    expect(conform({ ...base, ages: { max: 10 } }).problems).toEqual(['$.ages.min: missing']);
  });

  it('passes a stored extraction through the real schema unchanged', () => {
    const problems: string[] = [];
    const result = conformToSchema(sailingClub.extraction, EXTRACTION_SCHEMA, '$', problems);
    expect(problems).toEqual([]);
    expect(result).toEqual(sailingClub.extraction);
  });

  it('reports a wrong type, a value outside the enum and a missing required property', () => {
    const { problems } = conform({ kind: 'weekend', price: '10', sessions: [{ note: null }] });
    expect(problems).toEqual([
      '$.name: missing',
      '$.kind: "weekend" is not an allowed value',
      '$.price: expected number or null',
      '$.sessions[0].start: missing',
    ]);
  });
});
