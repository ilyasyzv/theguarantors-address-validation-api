import Joi from 'joi';

export const configValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().integer().min(1).max(65535).default(3000),
  APP_VERSION: Joi.string().default('1.0.0'),
  REDIS_URL: Joi.string().uri({ scheme: ['redis', 'rediss'] }).required(),

  ADDRESS_PROVIDER: Joi.string().valid('usps', 'census', 'auto').default('auto'),

  USPS_API_BASE_URL: Joi.string().uri().default('https://apis.usps.com'),
  USPS_CLIENT_ID: Joi.when('ADDRESS_PROVIDER', {
    is: 'usps',
    then: Joi.string().trim().min(1).required(),
    otherwise: Joi.string().allow('').optional().default(''),
  }),
  USPS_CLIENT_SECRET: Joi.when('ADDRESS_PROVIDER', {
    is: 'usps',
    then: Joi.string().trim().min(1).required(),
    otherwise: Joi.string().allow('').optional().default(''),
  }),
  USPS_OAUTH_TOKEN_URL: Joi.string().uri().optional().allow(''),
  USPS_TOKEN_BUFFER_SECONDS: Joi.number().integer().min(0).default(60),

  CENSUS_API_BASE_URL: Joi.string().uri().default('https://geocoding.geo.census.gov'),
  CENSUS_BENCHMARK: Joi.string().default('Public_AR_Current'),
  CENSUS_HTTP_TIMEOUT_MS: Joi.number().integer().min(100).default(2000),

  CACHE_TTL_VALID_SECONDS: Joi.number().integer().min(1).default(604800),
  CACHE_TTL_UNVERIFIABLE_SECONDS: Joi.number().integer().min(1).default(3600),

  LOCK_TTL_SECONDS: Joi.number().integer().min(1).default(5),
  LOCK_POLL_INTERVAL_MS: Joi.number().integer().min(50).default(250),
  LOCK_POLL_TIMEOUT_MS: Joi.number().integer().min(100).default(2000),

  IDEMPOTENCY_TTL_SECONDS: Joi.number().integer().min(1).default(600),

  RATE_LIMIT_API_IP_POINTS: Joi.number().integer().min(1).default(60),
  RATE_LIMIT_API_IP_DURATION_SECONDS: Joi.number().integer().min(1).default(60),
  RATE_LIMIT_API_CLIENT_POINTS: Joi.number().integer().min(1).default(120),
  RATE_LIMIT_API_CLIENT_DURATION_SECONDS: Joi.number().integer().min(1).default(60),
  RATE_LIMIT_USPS_GLOBAL_POINTS: Joi.number().integer().min(1).default(10),
  RATE_LIMIT_USPS_GLOBAL_DURATION_SECONDS: Joi.number().integer().min(1).default(1),
  RATE_LIMIT_USPS_IP_POINTS: Joi.number().integer().min(1).default(30),
  RATE_LIMIT_USPS_IP_DURATION_SECONDS: Joi.number().integer().min(1).default(60),
  RATE_LIMIT_CENSUS_GLOBAL_POINTS: Joi.number().integer().min(1).default(20),
  RATE_LIMIT_CENSUS_GLOBAL_DURATION_SECONDS: Joi.number().integer().min(1).default(1),
  RATE_LIMIT_CENSUS_IP_POINTS: Joi.number().integer().min(1).default(60),
  RATE_LIMIT_CENSUS_IP_DURATION_SECONDS: Joi.number().integer().min(1).default(60),

  USPS_HTTP_TIMEOUT_MS: Joi.number().integer().min(100).default(2000),
  USPS_HTTP_RETRY_COUNT: Joi.number().integer().min(0).default(2),
  USPS_HTTP_RETRY_BASE_DELAY_MS: Joi.number().integer().min(1).default(150),
}).unknown(true);
