import nock from 'nock';

import { AppException } from '../common/errors/app.exception';

import { CensusClient } from './census.client';

const BASE_URL = 'https://census.example.com';

const createConfigService = (overrides: Record<string, string | number> = {}) => ({
  get: (key: string, fallback?: string | number) => {
    const defaults: Record<string, string | number> = {
      CENSUS_API_BASE_URL: BASE_URL,
      CENSUS_BENCHMARK: 'Public_AR_Current',
      CENSUS_HTTP_TIMEOUT_MS: 200,
    };

    return overrides[key] ?? defaults[key] ?? fallback;
  },
});

describe('CensusClient', () => {
  const logger = {
    setContext: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    nock.cleanAll();
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it('returns unmatched result when Census has no candidates', async () => {
    nock(BASE_URL)
      .get('/geocoder/locations/onelineaddress')
      .query({
        address: 'Unknown address',
        benchmark: 'Public_AR_Current',
        format: 'json',
      })
      .reply(200, {
        result: {
          addressMatches: [],
        },
      });

    const client = new CensusClient(createConfigService() as never, logger as never);

    const result = await client.validateAddress({ freeform: 'Unknown address' });

    expect(result.provider).toBe('CENSUS');
    expect(result.deliverable).toBe(false);
    expect(result.warnings).toEqual(['No match found']);
    expect(result.standardizedAddress.street).toBeNull();
  });

  it('maps first match and adds warning for multiple matches', async () => {
    nock(BASE_URL)
      .get('/geocoder/locations/onelineaddress')
      .query({
        address: '1600 pennsylvania ave nw washington dc',
        benchmark: 'Public_AR_Current',
        format: 'json',
      })
      .reply(200, {
        result: {
          addressMatches: [
            {
              matchedAddress: '1600 PENNSYLVANIA AVE NW, WASHINGTON, DC, 20500-0003',
              addressComponents: {
                houseNumber: '1600',
                preDirection: 'NW',
                streetName: 'PENNSYLVANIA',
                suffixType: 'AVE',
                city: 'WASHINGTON',
                state: 'DC',
                zip: '20500',
              },
            },
            {
              matchedAddress: '1600 PENNSYLVANIA AVE, WASHINGTON, DC, 20500',
            },
          ],
        },
      });

    const client = new CensusClient(createConfigService() as never, logger as never);

    const result = await client.validateAddress({
      freeform: '1600 pennsylvania ave nw washington dc',
    });

    expect(result.provider).toBe('CENSUS');
    expect(result.deliverable).toBe(true);
    expect(result.standardizedAddress.number).toBe('1600');
    expect(result.standardizedAddress.street).toBe('NW PENNSYLVANIA AVE');
    expect(result.standardizedAddress.city).toBe('WASHINGTON');
    expect(result.standardizedAddress.state).toBe('DC');
    expect(result.standardizedAddress.zip).toBe('20500');
    expect(result.standardizedAddress.zip4).toBe('0003');
    expect(result.warnings).toEqual(['Multiple matches found; first returned']);
  });

  it('maps timeout to USPS_UPSTREAM_ERROR with CENSUS upstream details', async () => {
    nock(BASE_URL)
      .get('/geocoder/locations/onelineaddress')
      .query(true)
      .delay(100)
      .reply(200, {
        result: {
          addressMatches: [],
        },
      });

    const client = new CensusClient(
      createConfigService({ CENSUS_HTTP_TIMEOUT_MS: 10 }) as never,
      logger as never,
    );

    try {
      await client.validateAddress({ freeform: 'timeout sample' });
      throw new Error('expected validateAddress to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      expect(error).toMatchObject({
        errorCode: 'USPS_UPSTREAM_ERROR',
        details: {
          upstream: 'CENSUS',
          retryable: true,
        },
      });
    }
  });

  it('falls back to matchedAddress street parsing and ZIP+4 extraction', async () => {
    nock(BASE_URL)
      .get('/geocoder/locations/onelineaddress')
      .query({
        address: '77 broadway new york ny',
        benchmark: 'Public_AR_Current',
        format: 'json',
      })
      .reply(200, {
        result: {
          addressMatches: [
            {
              matchedAddress: '77 BROADWAY, NEW YORK, NY, 10010-1234',
              addressComponents: {
                fromAddress: '77',
                city: 'NEW YORK',
                state: 'ny',
                zip: '10010-1234',
              },
            },
          ],
        },
      });

    const client = new CensusClient(createConfigService() as never, logger as never);

    const result = await client.validateAddress({ freeform: '77 broadway new york ny' });

    expect(result.standardizedAddress.number).toBe('77');
    expect(result.standardizedAddress.street).toBe('BROADWAY');
    expect(result.standardizedAddress.state).toBe('NY');
    expect(result.standardizedAddress.zip).toBe('10010');
    expect(result.standardizedAddress.zip4).toBe('1234');
  });

  it('uses matchedAddress before comma when number does not prefix the street segment', async () => {
    nock(BASE_URL)
      .get('/geocoder/locations/onelineaddress')
      .query({
        address: '88 broadway sample',
        benchmark: 'Public_AR_Current',
        format: 'json',
      })
      .reply(200, {
        result: {
          addressMatches: [
            {
              matchedAddress: 'BROADWAY, NEW YORK, NY, 10010',
              addressComponents: {
                fromAddress: '88',
                city: 'NEW YORK',
                state: 'NY',
                zip: '10010',
              },
            },
          ],
        },
      });

    const client = new CensusClient(createConfigService() as never, logger as never);

    const result = await client.validateAddress({ freeform: '88 broadway sample' });

    expect(result.standardizedAddress.number).toBe('88');
    expect(result.standardizedAddress.street).toBe('BROADWAY');
  });

  it('returns null street when matchedAddress and street components are unavailable', async () => {
    nock(BASE_URL)
      .get('/geocoder/locations/onelineaddress')
      .query({
        address: 'city only sample',
        benchmark: 'Public_AR_Current',
        format: 'json',
      })
      .reply(200, {
        result: {
          addressMatches: [
            {
              addressComponents: {
                city: 'NEW YORK',
                state: 'NY',
              },
            },
          ],
        },
      });

    const client = new CensusClient(createConfigService() as never, logger as never);

    const result = await client.validateAddress({ freeform: 'city only sample' });

    expect(result.standardizedAddress.street).toBeNull();
    expect(result.standardizedAddress.zip).toBeNull();
    expect(result.standardizedAddress.zip4).toBeNull();
  });

  it('maps non-timeout axios errors to USPS_UPSTREAM_ERROR with retryable=false on 4xx', async () => {
    nock(BASE_URL)
      .get('/geocoder/locations/onelineaddress')
      .query(true)
      .reply(400, { message: 'bad request' });

    const client = new CensusClient(createConfigService() as never, logger as never);

    await expect(client.validateAddress({ freeform: 'bad request sample' })).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
      details: {
        upstream: 'CENSUS',
        retryable: false,
        status: 400,
      },
    });
  });

  it('maps non-axios failures to generic Census upstream error', async () => {
    const client = new CensusClient(createConfigService() as never, logger as never);
    const httpClient = (client as unknown as { httpClient: { get: jest.Mock } }).httpClient;

    jest.spyOn(httpClient, 'get').mockRejectedValue(new Error('unexpected failure'));

    await expect(client.validateAddress({ freeform: 'plain error sample' })).rejects.toMatchObject({
      errorCode: 'USPS_UPSTREAM_ERROR',
      message: 'Census upstream error',
      details: {
        upstream: 'CENSUS',
        retryable: false,
      },
    });
  });
});
